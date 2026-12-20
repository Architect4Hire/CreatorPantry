import { Component, inject } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ConfirmRequest, ConfirmService } from '../../core/confirm.service';
import { BrandStyleGuideDetail, BrandStyleGuideVersionRow } from '../../models/brand-style-guide.models';
import { BrandSourceDocumentService } from '../../services/brand-source-document.service';
import {
  BrandStyleGuideDetailOutcome,
  BrandStyleGuideEditSessionOutcome,
  BrandStyleGuideService,
  BrandStyleGuideVersionsOutcome,
} from '../../services/brand-style-guide.service';
import { BrandGuideEditorHost } from './brand-guide-editor-host';
import { BRAND_GUIDE_AUTOSAVE_DELAY_MS, BrandGuideEditorComponent } from './brand-guide-editor.component';

const GUIDE: BrandStyleGuideDetail = {
  id: 'g1',
  displayName: 'House voice',
  purpose: 'Everyday',
  isArchived: false,
  concurrencyToken: 'guide-token',
  workingVersion: {
    id: 'v3',
    versionNumber: 3,
    changeReason: null,
    createdAt: '2026-09-20T10:00:00Z',
    isApproved: false,
    sections: [{ sectionKey: 'Voice', channelKey: null, body: 'Plain.' }],
    rules: [],
    sources: [],
  },
  activeVersionId: null,
  activeVersionNumber: null,
};

const ROW: BrandStyleGuideVersionRow = {
  id: 'v3',
  versionNumber: 3,
  status: 'Draft',
  sourceCount: 0,
  staleSourceCount: 0,
  changeReason: null,
  createdAt: '2026-09-20T10:00:00Z',
  isActive: false,
};

/** Which guide the editor asked for: all it is told by its host. */
const asked: { slug: string; guideId: string }[] = [];

class StubGuideService {
  getDetail(slug: string, guideId: string): Promise<BrandStyleGuideDetailOutcome> {
    asked.push({ slug, guideId });

    return Promise.resolve({ status: 'ok', guide: GUIDE });
  }

  listVersions(): Promise<BrandStyleGuideVersionsOutcome> {
    return Promise.resolve({ status: 'ok', page: { items: [ROW], nextCursor: null } });
  }

  getEditSession(): Promise<BrandStyleGuideEditSessionOutcome> {
    return Promise.resolve({ status: 'none' });
  }
}

@Component({
  imports: [BrandGuideEditorComponent],
  providers: [BrandGuideEditorHost],
  template: '<cp-brand-guide-editor />',
})
class HostComponent {
  constructor() {
    const host = inject(BrandGuideEditorHost);
    host.workspaceSlug = 'cozy-fall';
    host.guideId = 'g1';
  }
}

describe('BrandGuideEditorComponent, hosted in a drawer (BrandGuideEditorHost)', () => {
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;
  let confirm: jasmine.Spy<(request: ConfirmRequest) => Promise<boolean>>;

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    asked.length = 0;
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);

    await TestBed.configureTestingModule({
      providers: [
        // Nothing here is the guide's own route: the guide comes from the host, not from the address.
        provideRouter([]),
        { provide: BrandStyleGuideService, useValue: new StubGuideService() },
        { provide: BrandSourceDocumentService, useValue: { get: () => Promise.resolve({ status: 'not_found' }) } },
        { provide: ConfirmService, useValue: { confirm } },
        { provide: BRAND_GUIDE_AUTOSAVE_DELAY_MS, useValue: 0 },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    await settle();
  });

  const editor = (): BrandGuideEditorComponent =>
    fixture.debugElement.children[0].componentInstance as BrandGuideEditorComponent;

  it('reads the guide its host names, not one from the route', () => {
    expect(asked).toEqual([{ slug: 'cozy-fall', guideId: 'g1' }]);
    expect((el.querySelector('#cp-guide-part-Voice-body') as HTMLTextAreaElement).value).toBe('Plain.');
  });

  it('draws the form alone: no page head, card, way back, or link to another page', () => {
    expect(el.querySelector('cp-page-head')).toBeNull();
    expect(el.querySelector('a[cpBackLink]')).toBeNull();
    expect(el.querySelector('cp-card')).toBeNull();
    expect(el.querySelector('a[href*="history"]')).withContext('a link out of the drawer').toBeNull();
    expect(el.querySelector('form.editor')).not.toBeNull();
    expect(
      Array.from(el.querySelectorAll('button')).some((b) => b.textContent?.includes('Save new version')),
    ).toBeTrue();
  });

  it('lets the creator close without asking while nothing is typed', async () => {
    expect(await editor().confirmDiscardIfDirty()).toBeTrue();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before it is closed over changes that are not a saved version, and closes only on a yes', async () => {
    const box = el.querySelector('#cp-guide-part-Voice-body') as HTMLTextAreaElement;
    box.value = 'Plain, and warm.';
    box.dispatchEvent(new Event('input'));
    await settle();

    confirm.and.resolveTo(false);
    expect(await editor().confirmDiscardIfDirty()).toBeFalse();
    expect(confirm).toHaveBeenCalledTimes(1);

    confirm.and.resolveTo(true);
    expect(await editor().confirmDiscardIfDirty()).toBeTrue();
  });
});
