import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { CpButtonComponent, CpNoticeComponent, CpSkeletonComponent } from '@creator-pantry/ui';

import { BrandGuideDrawerComponent } from '../../brand/brand-guide-drawer.component';
import { BrandTestDriveDrawerComponent } from '../../brand/brand-test-drive-drawer.component';
import { WorkflowRun } from '../../../models/workflow-run.models';
import { BrandStyleGuideService } from '../../../services/brand-style-guide.service';
import { LoadedGuide, NO_GUIDE_YET, loadGuide } from './brand-voice-guide';
import { WorkflowStepPort } from '../../../shared/workflow-shell/workflow-step-port';

/** Which page of the guide this step opens. */
export type BrandVoiceGuideStepMode = 'review' | 'try';

/**
 * "Read your guide and change anything" and "Try it on a real piece" in "Create my brand voice" (13A.17): the
 * guide's name and version, and a button that opens what does the step in a drawer beside it — the guide's editor, or Test
 * my style on the guide's current version. Optional, and done on the creator's word.
 */
@Component({
  selector: 'cp-brand-voice-guide-step',
  standalone: true,
  imports: [
    BrandGuideDrawerComponent,
    BrandTestDriveDrawerComponent,
    CpButtonComponent,
    CpNoticeComponent,
    CpSkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Always present, and outside the busy lines (APP-003): the one place this step says it is still loading. -->
    <p class="cp-sr-only" role="status">{{ loaded().status === 'loading' ? 'Reading your guide…' : '' }}</p>
    @switch (loaded().status) {
      @case ('loading') {
        <!-- The guide arriving, as a few lines. -->
        <div aria-busy="true"><cp-skeleton shape="line" [count]="4" /></div>
      }
      @case ('missing') {
        <cp-notice tone="warning" role="status">{{ noGuide }}</cp-notice>
      }
      @case ('unavailable') {
        <cp-notice tone="error" role="alert">
          Your guide couldn’t be read just now.
          <button cpButton type="button" variant="secondary" size="sm" (click)="load()">Try again</button>
        </cp-notice>
      }
      @case ('ready') {
        @if (guide(); as guide) {
          <p class="plain">
            <strong>{{ guide.displayName }}</strong
            >, version {{ guide.workingVersion.versionNumber }}.
            @if (mode() === 'review') {
              It’s your guide: change any word that doesn’t sound like you. Every version you save is kept.
            } @else {
              See a short piece written with this version before you decide. Nothing is saved to your recipes, posts or
              guide.
            }
          </p>
          <div class="cp-actions">
            <!-- Both open here, beside the step, rather than on a page of their own. -->
            <button cpButton type="button" variant="primary" (click)="openDrawer($event)">
              {{ mode() === 'review' ? 'Open your guide' : 'Try it out' }}
            </button>
          </div>
          <p class="plain cp-muted">When you’re done, close it and carry on here.</p>
          @if (mode() === 'review') {
            <cp-brand-guide-drawer
              [open]="drawerOpen()"
              [workspaceSlug]="workspaceSlug()"
              [guideId]="guide.id"
              (closeRequested)="closeDrawer()"
            />
          } @else {
            <cp-brand-test-drive-drawer
              [open]="drawerOpen()"
              [workspaceSlug]="workspaceSlug()"
              [guideId]="guide.id"
              [versionNumber]="guide.workingVersion.versionNumber"
              (closeRequested)="closeDrawer()"
            />
          }
        }
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--cp-space-4);
    }

    .plain {
      margin: 0;
    }
  `,
})
export class BrandVoiceGuideStepComponent implements OnInit {
  readonly run = input.required<WorkflowRun>();
  readonly workspaceSlug = input.required<string>();
  readonly mode = input.required<BrandVoiceGuideStepMode>();

  private readonly guides = inject(BrandStyleGuideService);

  protected readonly loaded = signal<LoadedGuide>({ status: 'loading' });
  protected readonly noGuide = NO_GUIDE_YET;
  protected readonly drawerOpen = signal(false);
  /** The button that opened the drawer, so closing it puts focus back there. */
  private opener: HTMLElement | null = null;

  protected readonly guide = computed(() => {
    const loaded = this.loaded();
    return loaded.status === 'ready' ? loaded.guide : null;
  });

  constructor() {
    // The guide's pages keep their own work; this step holds none.
    const unregister = inject(WorkflowStepPort).register({
      unsaved: signal(false).asReadonly(),
      flush: () => Promise.resolve(true),
    });
    inject(DestroyRef).onDestroy(unregister);
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loaded.set({ status: 'loading' });
    this.loaded.set(await loadGuide(this.guides, this.workspaceSlug(), this.run()));
  }

  protected openDrawer(event: Event): void {
    // A click does not focus a button in every browser, and a drawer gives focus back to whatever held it.
    const opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    opener?.focus();
    this.opener = opener;
    this.drawerOpen.set(true);
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
    this.opener?.focus();
    // A version saved in the guide's drawer changes the number this step names, so the guide is read again — quietly,
    // with no skeleton, since the step is still on screen. Trying a guide changes nothing.
    if (this.mode() !== 'review') return;
    void loadGuide(this.guides, this.workspaceSlug(), this.run()).then((next) => {
      if (next.status === 'ready') this.loaded.set(next);
    });
  }
}
