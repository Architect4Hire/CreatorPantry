import { Component, forwardRef, inject } from '@angular/core';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { BrandGuideDrawerComponent } from './brand-guide-drawer.component';
import { BrandGuideEditorHost } from './brand-guide-editor-host';
import { BrandGuideEditorComponent } from './brand-guide-editor.component';

let discardAnswer = true;
let discardAsked = 0;
const madeWith: { slug: string; guideId: string }[] = [];

/** The guide editor, as far as the drawer reads it: the real one is a form of its own, tested on its own. */
@Component({
  selector: 'cp-brand-guide-editor',
  template: '<p>editor</p>',
  providers: [{ provide: BrandGuideEditorComponent, useExisting: forwardRef(() => StubGuideEditor) }],
})
class StubGuideEditor {
  private readonly host = inject(BrandGuideEditorHost);

  constructor() {
    madeWith.push({ slug: this.host.workspaceSlug, guideId: this.host.guideId });
  }

  confirmDiscardIfDirty(): Promise<boolean> {
    discardAsked += 1;

    return Promise.resolve(discardAnswer);
  }
}

@Component({
  imports: [BrandGuideDrawerComponent],
  template: `<cp-brand-guide-drawer
    [open]="open()"
    workspaceSlug="cozy-fall"
    [guideId]="guideId()"
    title="My voice"
    (closed)="events.push('closed')"
  />`,
})
class HostComponent {
  readonly open = signal(false);
  readonly guideId = signal('g1');
  readonly events: string[] = [];
}

describe('BrandGuideDrawerComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const editor = (): StubGuideEditor | undefined =>
    fixture.debugElement.query(By.directive(StubGuideEditor))?.componentInstance;

  async function settle(): Promise<void> {
    for (let turn = 0; turn < 6; turn += 1) {
      fixture.detectChanges();
      await Promise.resolve();
    }
    fixture.detectChanges();
  }

  beforeEach(async () => {
    discardAnswer = true;
    discardAsked = 0;
    madeWith.length = 0;

    TestBed.overrideComponent(BrandGuideDrawerComponent, {
      remove: { imports: [BrandGuideEditorComponent] },
      add: { imports: [StubGuideEditor] },
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await settle();
  });

  afterEach(() => fixture.destroy());

  it('mounts nothing while closed', () => {
    expect(editor()).toBeUndefined();
    expect(madeWith.length).toBe(0);
  });

  it('shows the named guide, hosted, under its name, and says a save is a draft', async () => {
    host.open.set(true);
    await settle();

    expect(editor()).toBeDefined();
    expect(madeWith).toEqual([{ slug: 'cozy-fall', guideId: 'g1' }]);
    expect(document.body.textContent).toContain('My voice');
    expect(document.body.textContent).toContain('Saving writes a new draft version.');
  });

  it('reads the guide again at each opening, with a fresh editor', async () => {
    host.open.set(true);
    await settle();
    host.open.set(false);
    await settle();
    expect(editor()).toBeUndefined();

    host.guideId.set('g2');
    host.open.set(true);
    await settle();

    expect(madeWith.map((made) => made.guideId)).toEqual(['g1', 'g2']);
  });

  it('asks before closing, and closes only when the creator says so', async () => {
    host.open.set(true);
    await settle();

    discardAnswer = false;
    document.querySelector<HTMLElement>('button.close')?.click();
    await settle();
    expect(discardAsked).toBe(1);
    expect(host.events).toEqual([]);

    discardAnswer = true;
    document.querySelector<HTMLElement>('button.close')?.click();
    await settle();
    expect(discardAsked).toBe(2);
    expect(host.events).toEqual(['closed']);
  });

  it('leaves nothing in the guide pinned: it is one document that scrolls as a whole', async () => {
    host.open.set(true);
    await settle();

    const hosted = document.querySelector('cp-brand-guide-editor')!;
    expect(getComputedStyle(hosted).getPropertyValue('--cp-sticky-position').trim()).toBe('static');
  });
});
