import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { ConfirmService } from '../../core/confirm.service';
import { BrandProfile, decodeBrandProfile } from '../../models/brand-profile.models';
import { BrandProfileService } from '../../services/brand-profile.service';
import { WorkspaceMembershipService } from '../../services/workspace-membership.service';
import { BrandSettingsDrawerComponent } from './brand-settings-drawer.component';

function profile(overrides: Record<string, unknown> = {}): BrandProfile {
  return decodeBrandProfile({
    id: 'p1',
    brandName: "Sam's Kitchen",
    shortDescription: null,
    defaultAudience: null,
    locale: null,
    timeZoneId: null,
    defaultPictureCount: null,
    channelDefaults: [],
    links: [],
    assets: [],
    revision: 1,
    createdAt: '2026-09-30T12:00:00Z',
    updatedAt: '2026-09-30T12:00:00Z',
    concurrencyToken: 'tok-1',
    ...overrides,
  })!;
}

/** The page the drawer is opened from: mounted under the workspace's route, as the long-form writer is. */
@Component({
  standalone: true,
  imports: [BrandSettingsDrawerComponent],
  template: `<button type="button" (click)="open.set(true)">Open</button>
    <cp-brand-settings-drawer
      [open]="open()"
      (closed)="open.set(false); closed = closed + 1"
      (saved)="saved = saved + 1"
    />`,
})
class HostComponent {
  readonly open = signal(false);
  closed = 0;
  saved = 0;
}

let harness: RouterTestingHarness;
let update: jasmine.Spy;
let confirm: jasmine.Spy;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await delay(0);
    harness.detectChanges();
  }
}

function host(): HostComponent {
  return harness.routeDebugElement!.componentInstance as HostComponent;
}

/** The drawer moves itself to the body while open, so it is looked for in the document. */
function drawer(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

async function openDrawer(): Promise<void> {
  (harness.routeNativeElement as HTMLElement).querySelector('button')!.click();
  await settle();
}

async function typeAudience(value: string): Promise<void> {
  const control = document.getElementById('brand-default-audience') as HTMLTextAreaElement;
  control.value = value;
  control.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

describe('BrandSettingsDrawerComponent', () => {
  beforeEach(async () => {
    update = jasmine.createSpy('update').and.resolveTo({
      status: 'saved',
      profile: profile({ revision: 2, concurrencyToken: 'tok-2', defaultAudience: 'Busy cooks' }),
      replayed: false,
    });
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':workspaceSlug/workflows/long-form', component: HostComponent }]),
        {
          provide: BrandProfileService,
          useValue: {
            getBrandProfile: () => Promise.resolve({ status: 'found', profile: profile() }),
            updateBrandProfile: update,
            listContentChannels: () => Promise.resolve({ status: 'found', channels: [] }),
          },
        },
        {
          provide: WorkspaceMembershipService,
          useValue: {
            state: signal({
              status: 'ready',
              memberships: [
                {
                  workspaceId: 'w1',
                  workspaceSlug: 'sams-kitchen',
                  workspaceName: 'Sams',
                  membershipId: 'm1',
                  role: 'Editor',
                  status: 'Active',
                },
              ],
            }),
            ensureLoaded: () => Promise.resolve(),
          },
        },
        { provide: ConfirmService, useValue: { confirm } },
      ],
    }).compileComponents();

    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sams-kitchen/workflows/long-form', HostComponent);
    await settle();
  });

  afterEach(() => TestBed.resetTestingModule());

  it('draws nothing until it is opened, and then the brand settings form in a drawer', async () => {
    expect(drawer()).toBeNull();
    expect(document.getElementById('brand-name')).toBeNull();

    await openDrawer();

    expect(drawer()?.textContent).toContain('Brand settings');
    expect((document.getElementById('brand-name') as HTMLInputElement).value).toBe("Sam's Kitchen");
    expect(drawer()?.textContent).toContain('Save changes');
  });

  it('is the form without the page head or a card of its own: the page owns the one h1', async () => {
    await openDrawer();

    expect(drawer()?.querySelector('h1')).toBeNull();
    expect(drawer()?.querySelector('cp-page-head')).toBeNull();
    expect(drawer()?.querySelector('form cp-card')).toBeNull();
  });

  it('saves through the same one Save, tells its host the brand changed, and closes', async () => {
    await openDrawer();
    await typeAudience('Busy cooks');

    Array.from(drawer()!.querySelectorAll('button'))
      .find((each) => each.textContent?.includes('Save changes'))!
      .click();
    await settle();

    expect(update).toHaveBeenCalledTimes(1);
    expect(update.calls.mostRecent().args[0]).toBe('sams-kitchen');
    expect(update.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ defaultAudience: 'Busy cooks' }));
    expect(host().saved).toBe(1);
    expect(host().closed).toBe(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(drawer()).toBeNull();
  });

  it('closes at once when nothing was changed', async () => {
    await openDrawer();

    drawer()!.querySelector<HTMLButtonElement>('button.close')!.click();
    await settle();

    expect(confirm).not.toHaveBeenCalled();
    expect(host().closed).toBe(1);
    expect(drawer()).toBeNull();
  });

  it('asks before throwing away edits, and stays open and keeps them when the creator says keep editing', async () => {
    confirm.and.resolveTo(false);
    await openDrawer();
    await typeAudience('Half a thought');

    drawer()!.querySelector<HTMLButtonElement>('button.close')!.click();
    await settle();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(host().closed).toBe(0);
    expect(drawer()).not.toBeNull();
    expect((document.getElementById('brand-default-audience') as HTMLTextAreaElement).value).toBe('Half a thought');
  });

  it('closes after the creator agrees to discard their edits', async () => {
    await openDrawer();
    await typeAudience('Half a thought');

    drawer()!.querySelector<HTMLButtonElement>('button.close')!.click();
    await settle();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(host().closed).toBe(1);
    expect(drawer()).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});
