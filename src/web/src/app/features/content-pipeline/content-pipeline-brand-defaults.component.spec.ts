import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { of } from 'rxjs';

import { ConfirmService } from '../../core/confirm.service';
import { VisibilityService } from '../../core/visibility.service';
import { BrandProfile, decodeBrandProfile } from '../../models/brand-profile.models';
import { BrandVisualGuide } from '../../models/brand-visual-guide.models';
import { ContentPipelineConfig, emptyContentPipelineConfig } from '../../models/content-pipeline.models';
import { BrandProfileService } from '../../services/brand-profile.service';
import { BrandVisualGuideOutcome, BrandVisualGuideService } from '../../services/brand-visual-guide.service';
import { BrandSourceDocumentService } from '../../services/brand-source-document.service';
import { BrandStyleGuideService } from '../../services/brand-style-guide.service';
import { DamAssetService } from '../../services/dam-asset.service';
import { BRAND_GUIDE_AUTOSAVE_DELAY_MS } from '../brand/brand-guide-editor.component';
import { MyMembershipsState, WorkspaceMembershipService } from '../../services/workspace-membership.service';
import {
  ContentPipelineBrandDefaultsComponent,
  ContentPipelineBrandStatus,
} from './content-pipeline-brand-defaults.component';

const GUIDE: BrandVisualGuide = {
  activeGuide: {
    guideId: 'g1',
    name: 'House style',
    versionNumber: 3,
    approvedAt: '2026-09-20T10:00:00Z',
    isStale: false,
    staleSourceCount: 0,
    appliedSections: ['PhotographyDirection'],
  },
  hasVisualGuidance: true,
  styleLines: [{ label: 'Photography direction', summary: 'Soft window light, linen, nothing glossy.' }],
  negativeGuidance: 'No studio flash.',
  references: [],
  referencesTruncated: false,
  referencesAvailable: true,
};

@Component({
  imports: [ContentPipelineBrandDefaultsComponent],
  template: `<cp-content-pipeline-brand-defaults
    [workspaceSlug]="slug()"
    [config]="config()"
    [brandStatus]="status()"
    [brandChannelKeys]="channelKeys()"
    [brandPictureCount]="pictureCount()"
    [showAdjust]="showAdjust()"
    (changed)="apply($event)"
    (brandSaved)="savedBrands.push($event)"
  />`,
})
class HostComponent {
  readonly slug = signal('cozy-fall');
  readonly showAdjust = signal(true);
  readonly config = signal<ContentPipelineConfig>(emptyContentPipelineConfig());
  readonly status = signal<ContentPipelineBrandStatus>('ready');
  readonly channelKeys = signal<readonly string[]>(['instagram', 'blog']);
  readonly pictureCount = signal<number | null>(3);
  readonly emitted: ContentPipelineConfig[] = [];
  readonly savedBrands: BrandProfile[] = [];

  apply(next: ContentPipelineConfig): void {
    this.emitted.push(next);
    this.config.set(next);
  }
}

let fixture: ComponentFixture<HostComponent>;
let host: HostComponent;
let guide: BrandVisualGuideOutcome;
let guideReads: string[];

async function settle(): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function mount(arrange: (host: HostComponent) => void = () => undefined): Promise<void> {
  fixture = TestBed.createComponent(HostComponent);
  host = fixture.componentInstance;
  arrange(host);
  await settle();
}

/** The panel itself: the drawer moves its content to `<body>` while open, so that is read from the document. */
const panel = (): HTMLElement => fixture.nativeElement.querySelector('cp-form-section');
const text = (): string => (panel().textContent ?? '').replace(/\s+/g, ' ');
const fact = (label: string): string => {
  const term = Array.from(panel().querySelectorAll('dt')).find((each) => each.textContent?.trim() === label);

  // `innerText`, which reads a value and the words beside it as the separate things they are on screen.
  return (term?.parentElement?.querySelector<HTMLElement>('dd')?.innerText ?? '').replace(/\s+/g, ' ').trim();
};

function buttonWith(label: string, within: ParentNode = document): HTMLButtonElement {
  return Array.from(within.querySelectorAll('button')).find(
    (each) => each.textContent?.trim() === label,
  ) as HTMLButtonElement;
}

describe('ContentPipelineBrandDefaultsComponent', () => {
  beforeEach(() => {
    guide = { status: 'found', guide: GUIDE };
    guideReads = [];

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: BrandProfileService,
          useValue: {
            listContentChannels: () =>
              Promise.resolve({
                status: 'found',
                channels: [
                  { key: 'instagram', displayName: 'Instagram', isActive: true },
                  { key: 'blog', displayName: 'Blog', isActive: true },
                ],
              }),
          },
        },
        {
          provide: BrandVisualGuideService,
          useValue: {
            get: (slug: string) => {
              guideReads.push(slug);
              return Promise.resolve(guide);
            },
          },
        },
      ],
    });
  });

  it('shows where the posts go, how many pictures to try and the look, each from the brand', async () => {
    await mount();

    expect(fact('Posts are written for')).toBe('Instagram Blog');
    expect(fact('Pictures to try')).toBe('3 pictures');
    expect(fact('The look')).toContain('House style');
    expect(fact('The look')).toContain('Version 3');
    expect(fact('The look')).toContain('Soft window light, linen, nothing glossy.');
    expect(fact('The look')).toContain('No studio flash.');
    expect(text()).not.toContain('Added for this run');
  });

  it('shows the product’s own count, without a label, when the brand states none', async () => {
    await mount((each) => each.pictureCount.set(null));

    expect(fact('Pictures to try')).toBe('2 pictures');
  });

  it('says a count, a channel and added lines are this run’s, beside what the brand says', async () => {
    await mount((each) =>
      each.config.set({
        ...emptyContentPipelineConfig(),
        channelKey: 'blog',
        variantCount: 1,
        variantCountChosen: true,
        scene: ['A marble board'],
        style: ['Moody'],
      }),
    );

    expect(fact('Pictures to try')).toBe('1 picture For this run');
    expect(text()).not.toContain('are read from your brand');
    expect(fact('This picture is for')).toBe('Blog For this run');
    expect(fact('Added for this run')).toBe('A marble board Moody');
    // The brand's own answers are still shown: a run adds to them, it does not replace them.
    expect(fact('Posts are written for')).toBe('Instagram Blog');
  });

  it('carries on without a brand, and says the run is using the product’s defaults', async () => {
    await mount((each) => {
      each.status.set('none');
      each.channelKeys.set([]);
      each.pictureCount.set(null);
    });

    // No brand, so nothing is said about one: no heading, no notice, no link to settings for it.
    expect(text()).not.toContain('From your brand');
    expect(text()).not.toContain('No brand settings yet');
    expect(buttonWith('Brand settings', panel())).toBeUndefined();
    // A fact with nothing behind it is left out, not printed as an absence.
    expect(fact('Posts are written for')).toBe('');
    expect(panel().textContent).not.toContain('No default channels');
    // The run's own picture count, and the way to change it, stay, under a heading that already says whose they are.
    expect(text()).toContain('For this run');
    expect(fact('Pictures to try')).toBe('2 pictures');
    expect(buttonWith('Adjust for this run', panel())).toBeTruthy();

    host.status.set('unavailable');
    await settle();

    // A brand that could not be read may still exist, so it is still called the brand's.
    expect(text()).toContain('From your brand');
    expect(text()).toContain('could not be loaded');
    expect(text()).not.toContain('No brand settings yet');
    expect(buttonWith('Brand settings', panel())).toBeTruthy();
    expect(buttonWith('Adjust for this run', panel())).toBeTruthy();
  });

  it('reads a run with no brand as a strip of short facts, each link beside its own fact, and the rest under a rule', async () => {
    await mount((each) => {
      each.status.set('none');
      each.channelKeys.set([]);
    });

    const facts = panel().querySelector('dl[cpFacts]')!;
    expect(facts.getAttribute('data-layout')).toBe('across');
    // "Edit the look" acts on the look, so it is in the look's value, not among the run's buttons.
    const edit = Array.from(panel().querySelectorAll('button')).find(
      (link) => link.textContent?.trim() === 'Edit the look',
    )!;
    expect(edit.closest('[cpFact]')?.getAttribute('label')).toBe('The look');
    const footer = panel().querySelector('.run-actions')!;
    expect(footer.textContent).toContain('Adjust for this run');
    expect(footer.textContent).not.toContain('Edit the look');
  });

  it('keeps a brand’s several facts stacked', async () => {
    await mount();

    expect(panel().querySelector('dl[cpFacts]')!.getAttribute('data-layout')).toBe('stacked');
  });

  describe('for a host that opens the adjustments from a menu of its own', () => {
    it('draws no Adjust button of its own, and keeps what the brand says', async () => {
      await mount((each) => each.showAdjust.set(false));

      expect(buttonWith('Adjust for this run', panel())).toBeUndefined();
      expect(fact('Pictures to try')).toBe('3 pictures');
      expect(text()).toContain('From your brand');
      expect(buttonWith('Brand settings', panel())).toBeTruthy();
    });

    it('draws no section at all when there is no brand, since there is nothing left to put in it', async () => {
      await mount((each) => {
        each.showAdjust.set(false);
        each.status.set('none');
        each.channelKeys.set([]);
        each.pictureCount.set(null);
      });

      expect(fixture.nativeElement.querySelector('cp-form-section')).toBeNull();
      expect(fixture.nativeElement.textContent).not.toContain('Pictures to try');
      expect(fixture.nativeElement.textContent).not.toContain('No brand settings yet');
    });

    it('opens the same drawer when the host asks, and the choices in it are kept as they are made', async () => {
      await mount((each) => {
        each.showAdjust.set(false);
        each.status.set('none');
      });

      fixture.debugElement.children[0].componentInstance.openAdjust();
      await settle();

      const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
      expect(drawer.textContent).toContain('Adjust for this run');
      expect(drawer.textContent).toContain('For this run only. Your brand settings stay as they are.');

      const four = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]')).find(
        (each) => each.value === '4',
      )!;
      four.click();
      await settle();

      expect(host.emitted[host.emitted.length - 1]).toEqual(
        jasmine.objectContaining({ variantCount: 4, variantCountChosen: true }),
      );

      buttonWith('Done').click();
      await settle();
      expect(document.querySelector('cp-content-pipeline-setup-step')).toBeNull();
    });
  });

  it('leaves the look out when no style guide is active, rather than inventing one', async () => {
    guide = {
      status: 'found',
      guide: { ...GUIDE, activeGuide: null, hasVisualGuidance: false, styleLines: [], negativeGuidance: null },
    };
    await mount();

    expect(fact('The look')).toBe('');
    expect(panel().textContent).not.toContain('No style guide');
    expect(buttonWith('Edit the look', panel())).toBeUndefined();
  });

  it('opens a drawer that changes this run only, keeping each change as it is made', async () => {
    await mount();
    const adjust = buttonWith('Adjust for this run', panel());

    adjust.click();
    await settle();

    const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(drawer.textContent).toContain('Adjust for this run');
    expect(document.activeElement === adjust || drawer.contains(document.activeElement)).toBeTrue();
    // The brand's count is the answer already given, and only a choice here replaces it.
    expect((document.querySelector('input[type="radio"]:checked') as HTMLInputElement).value).toBe('3');

    const four = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]')).find(
      (each) => each.value === '4',
    )!;
    four.click();
    await settle();

    expect(host.emitted[host.emitted.length - 1]).toEqual(
      jasmine.objectContaining({ variantCount: 4, variantCountChosen: true }),
    );
    expect(fact('Pictures to try')).toBe('4 pictures For this run');

    buttonWith('Done').click();
    await settle();

    expect(document.querySelector('cp-content-pipeline-setup-step')).toBeNull();
  });

  it('reads the look again for another workspace, and shows nothing of the first while it does', async () => {
    await mount();
    expect(guideReads).toEqual(['cozy-fall']);

    guide = {
      status: 'found',
      guide: { ...GUIDE, activeGuide: { ...GUIDE.activeGuide!, guideId: 'g2', name: 'Their style' }, styleLines: [] },
    };
    host.slug.set('other-kitchen');
    fixture.detectChanges();

    expect(fact('The look')).not.toContain('House style');

    await settle();

    expect(guideReads).toEqual(['cozy-fall', 'other-kitchen']);
    expect(fact('The look')).toContain('Their style');
    expect(fact('The look')).not.toContain('Soft window light');
  });
});

/**
 * The "Brand settings" button opens the brand's own form in a drawer on the page the creator is already on (a
 * guided workflow), instead of sending them to the settings page and losing their place. Routed, because the form
 * finds its workspace from the route it sits under, as it does on the settings page.
 */
describe('ContentPipelineBrandDefaultsComponent brand settings drawer', () => {
  const saved = (overrides: Record<string, unknown> = {}): BrandProfile =>
    decodeBrandProfile({
      id: 'p1',
      brandName: "Sam's Kitchen",
      shortDescription: null,
      defaultAudience: null,
      locale: 'en-US',
      timeZoneId: 'America/Chicago',
      defaultPictureCount: 3,
      channelDefaults: [{ channelKey: 'instagram' }],
      links: [],
      assets: [],
      revision: 1,
      createdAt: '2026-09-30T12:00:00Z',
      updatedAt: '2026-09-30T12:00:00Z',
      concurrencyToken: 'tok-1',
      ...overrides,
    })!;

  let routed: RouterTestingHarness;
  let page: HostComponent;
  let update: jasmine.Spy;
  let confirm: jasmine.Spy;

  const tick = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve));
    routed.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    routed.detectChanges();
  };

  /** The drawer moves its content to `<body>`, and the adjust drawer is another dialog: this one is told by its words. */
  const brandDrawer = (): HTMLElement | undefined =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).find((each) =>
      each.textContent?.includes('apply to every run in this workspace'),
    );

  const typeName = async (value: string): Promise<void> => {
    const field = document.getElementById('brand-name') as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
  };

  beforeEach(async () => {
    update = jasmine.createSpy('update').and.callFake(() =>
      Promise.resolve({
        status: 'saved',
        profile: saved({
          brandName: 'Cozy Fall Kitchen',
          defaultPictureCount: 4,
          channelDefaults: [{ channelKey: 'blog' }],
          revision: 2,
          concurrencyToken: 'tok-2',
        }),
        replayed: false,
      }),
    );
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':workspaceSlug/run', component: HostComponent }]),
        {
          provide: BrandProfileService,
          useValue: {
            getBrandProfile: () => Promise.resolve({ status: 'found', profile: saved() }),
            updateBrandProfile: update,
            createBrandProfile: update,
            listContentChannels: () =>
              Promise.resolve({
                status: 'found',
                channels: [
                  { key: 'instagram', displayName: 'Instagram', isActive: true },
                  { key: 'blog', displayName: 'Blog', isActive: true },
                ],
              }),
          },
        },
        {
          provide: WorkspaceMembershipService,
          useValue: {
            state: signal<MyMembershipsState>({
              status: 'ready',
              memberships: [
                {
                  workspaceId: 'w1',
                  workspaceSlug: 'cozy-fall',
                  workspaceName: 'Cozy Fall',
                  membershipId: 'm1',
                  role: 'Owner',
                  status: 'Active',
                },
              ],
            }),
            ensureLoaded: () => Promise.resolve(),
          },
        },
        { provide: ConfirmService, useValue: { confirm } },
        {
          provide: BrandVisualGuideService,
          useValue: { get: () => Promise.resolve({ status: 'found', guide: GUIDE }) },
        },
        {
          provide: BrandStyleGuideService,
          useValue: {
            getDetail: () =>
              Promise.resolve({
                status: 'ok',
                guide: {
                  id: 'g1',
                  displayName: 'House style',
                  purpose: 'Everyday',
                  isArchived: false,
                  concurrencyToken: 'guide-token',
                  activeVersionId: 'v1',
                  activeVersionNumber: 1,
                  workingVersion: {
                    id: 'v1',
                    versionNumber: 1,
                    changeReason: null,
                    createdAt: '2026-09-20T10:00:00Z',
                    isApproved: false,
                    sections: [{ sectionKey: 'Voice', channelKey: null, body: 'Plain.' }],
                    rules: [],
                    sources: [],
                  },
                },
              }),
            listVersions: () => Promise.resolve({ status: 'ok', page: { items: [], nextCursor: null } }),
            getEditSession: () => Promise.resolve({ status: 'none' }),
            saveEditSession: () =>
              Promise.resolve({
                status: 'kept',
                session: { rowVersion: 'draft-1', isStale: false, updatedUtc: '2026-09-21T09:00:00Z' },
              }),
            discardEditSession: () => Promise.resolve(undefined),
          },
        },
        { provide: BrandSourceDocumentService, useValue: { get: () => Promise.resolve({ status: 'not_found' }) } },
        { provide: BRAND_GUIDE_AUTOSAVE_DELAY_MS, useValue: 0 },
        {
          provide: DamAssetService,
          useValue: {
            detail: () => of({ status: 'gone' }),
            content: () => of({ status: 'gone' }),
            versionContent: () => of({ status: 'gone' }),
            search: () => of({ status: 'found', page: { items: [], nextCursor: null, totalCount: 0 } }),
          },
        },
        { provide: VisibilityService, useValue: { whenNearViewport: () => of(undefined) } },
      ],
    });

    routed = await RouterTestingHarness.create();
    await routed.navigateByUrl('/cozy-fall/run', HostComponent);
    page = routed.routeDebugElement!.componentInstance as HostComponent;
    await tick();
  });

  const openDrawer = async (): Promise<void> => {
    buttonWith('Brand settings', routed.routeNativeElement as HTMLElement).click();
    await tick();
  };

  it('opens the settings form in a drawer and leaves the page where it is', async () => {
    await openDrawer();

    const drawer = brandDrawer()!;
    expect(drawer).toBeDefined();
    expect(TestBed.inject(Router).url).toBe('/cozy-fall/run');
    // The same form: the creator's own brand, ready to edit.
    expect((document.getElementById('brand-name') as HTMLInputElement).value).toBe("Sam's Kitchen");
    // The drawer names itself, so the form prints no page head and no links away to other pages.
    expect(drawer.querySelector('h1')).toBeNull();
    expect(drawer.textContent).not.toContain('Create my voice');
    expect(drawer.textContent).not.toContain('Brand library');
  });

  it('hands the saved defaults back to the page, and stays open to say it was saved', async () => {
    await openDrawer();
    await typeName('Cozy Fall Kitchen');

    buttonWith('Save changes', brandDrawer()!).click();
    await tick();

    expect(update).toHaveBeenCalledTimes(1);
    expect(page.savedBrands.length).toBe(1);
    expect(page.savedBrands[0].defaultPictureCount).toBe(4);
    expect(page.savedBrands[0].channelDefaults).toEqual(['blog']);
    expect(brandDrawer()!.textContent).toContain('Brand settings saved.');
  });

  it('closes at once when nothing was changed', async () => {
    await openDrawer();

    buttonWith('Done', brandDrawer()!).click();
    await tick();

    expect(confirm).not.toHaveBeenCalled();
    expect(brandDrawer()).toBeUndefined();
  });

  it('asks before closing over edits that were not saved, and keeps the drawer if the creator keeps editing', async () => {
    await openDrawer();
    await typeName('Half-typed name');

    confirm.and.resolveTo(false);
    buttonWith('Done', brandDrawer()!).click();
    await tick();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(brandDrawer()).toBeDefined();
    expect((document.getElementById('brand-name') as HTMLInputElement).value).toBe('Half-typed name');

    confirm.and.resolveTo(true);
    buttonWith('Done', brandDrawer()!).click();
    await tick();

    expect(brandDrawer()).toBeUndefined();
  });

  describe('"Edit the look"', () => {
    const lookDrawer = (): HTMLElement | undefined =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).find((each) =>
        each.textContent?.includes('Saving writes a new draft version'),
      );

    /** The drawer's own close control: Escape, the scrim and this all ask to close, and the guide drawer asks first. */
    const closeLook = async (): Promise<void> => {
      lookDrawer()!.querySelector<HTMLElement>('button.close')!.click();
      await tick();
    };

    const openLook = async (): Promise<void> => {
      buttonWith('Edit the look', routed.routeNativeElement as HTMLElement).click();
      await tick();
    };

    it('opens the style guide editor in a drawer and leaves the page where it is', async () => {
      await openLook();

      const drawer = lookDrawer()!;
      expect(drawer).toBeDefined();
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/run');
      // The same editor, on the guide the card names: its own words, ready to edit.
      expect((document.getElementById('cp-guide-part-Voice-body') as HTMLTextAreaElement).value).toBe('Plain.');
      // The drawer names itself, so the editor prints no page head and no link away; the guide's marks stay.
      expect(drawer.querySelector('h1')).toBeNull();
      expect(drawer.textContent).not.toContain('Version history and comparison');
      expect(drawer.textContent).toContain('Version 1');
    });

    it('closes at once when nothing was changed', async () => {
      await openLook();

      await closeLook();

      expect(confirm).not.toHaveBeenCalled();
      expect(lookDrawer()).toBeUndefined();
    });

    it('asks before closing over words that are not saved as a version, and keeps the drawer if the creator keeps editing', async () => {
      await openLook();
      const part = document.getElementById('cp-guide-part-Voice-body') as HTMLTextAreaElement;
      part.value = 'Plain, and warm.';
      part.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();

      confirm.and.resolveTo(false);
      await closeLook();

      expect(confirm).toHaveBeenCalledTimes(1);
      expect(lookDrawer()).toBeDefined();

      confirm.and.resolveTo(true);
      await closeLook();

      expect(lookDrawer()).toBeUndefined();
    });
  });
});
