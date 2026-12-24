import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  CpButtonComponent,
  CpCardComponent,
  CpEmptyStateComponent,
  CpPageBodyComponent,
  CpPageHeadComponent,
  CpSkeletonComponent,
} from '@creator-pantry/ui';

import { injectRouteTitle } from '../core/route-title';
import { CreateWorkspaceFormComponent } from './create-workspace-form.component';
import { WorkspaceMembershipService } from '../services/workspace-membership.service';

/**
 * The '' index route inside the shell. Resolves the signed-in user's workspace memberships and either
 * redirects into the first one, or — for a brand-new account with no active membership yet, or a failed
 * fetch — renders the appropriate state right here instead of redirecting nowhere. A brand-new account
 * gets a form to create its first workspace, becoming its Owner atomically (POST /api/v1/workspaces).
 */
@Component({
  selector: 'cp-workspace-gate',
  standalone: true,
  imports: [
    CpPageBodyComponent,
    CpPageHeadComponent,
    CpCardComponent,
    CpEmptyStateComponent,
    CpButtonComponent,
    CpSkeletonComponent,
    CreateWorkspaceFormComponent,
  ],
  template: `
    <cp-page-head [heading]="pageTitle" />
    <cp-page-body>
      @let state = memberships.state();
      <!-- Always present, and outside the busy card (AU.7): one place the page says what it is waiting on. -->
      <p class="cp-sr-only" role="status">{{ statusWords() }}</p>
      <!--
      The latch is read before the status, not inside 'ready': creating the workspace refreshes the memberships,
      and the refresh passes through 'loading' on its way back to 'ready'. Inside the switch that pass tore the form
      down while create() was still in flight, its (created) output was dropped (NG0953), and the creator was left
      on this page with a workspace they could only reach from the switcher.
    -->
      @if (firstUse()) {
        <cp-empty-state
          title="Create your first workspace"
          description="You don't belong to a workspace yet. Create one to get started, or ask a workspace owner to invite you."
          variant="first-use"
          icon="✦"
        >
          <cp-create-workspace-form cpEmptyStateActions (created)="onCreated($event)" />
        </cp-empty-state>
      } @else {
        @switch (state.status) {
          @case ('loading') {
            <!-- The page as it will arrive: a card. -->
            <cp-card
              ><div aria-busy="true"><cp-skeleton shape="line" [count]="3" /></div
            ></cp-card>
          }
          @case ('error') {
            <cp-empty-state
              title="Couldn't load your workspaces"
              description="Check your connection and try again."
              icon="⚠"
            >
              <div cpEmptyStateActions>
                <button cpButton (click)="retry()">Try again</button>
              </div>
            </cp-empty-state>
          }
          @case ('ready') {
            <!-- On the way to the dashboard: the same card, until the route changes. -->
            <cp-card
              ><div aria-busy="true"><cp-skeleton shape="line" [count]="3" /></div
            ></cp-card>
          }
        }
      }
    </cp-page-body>
  `,
  styles: [
    `
      :host {
        display: block;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceGateComponent {
  private readonly router = inject(Router);
  readonly memberships = inject(WorkspaceMembershipService);
  readonly pageTitle = injectRouteTitle();

  private readonly redirected = signal(false);

  /**
   * Latched once the gate has seen an account with no workspace yet, and never re-read from the
   * membership state afterwards. Creating the first workspace refreshes that state before `create()`
   * resolves, so a branch that kept reading it would tear the form down in the same change-detection
   * pass that its `(created)` output fires in — the output would be dropped against a destroyed
   * component (NG0953), nothing would navigate, and the creator would be left on a blank page with
   * their new workspace only reachable from the switcher.
   */
  protected readonly firstUse = signal(false);

  /** What the page is waiting on, said once: the workspaces, or the trip into the first of them. */
  protected readonly statusWords = computed(() => {
    const status = this.memberships.state().status;
    if (status === 'loading') return 'Loading your workspaces…';

    return status === 'ready' && !this.firstUse() ? 'Taking you to your workspace…' : '';
  });

  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    void this.loadAndRedirect(() => this.memberships.ensureLoaded());
  }

  retry(): void {
    // An explicit user-initiated retry always forces a fresh load(), rather than relying on
    // ensureLoaded()'s "only reload from loading/error" semantics.
    void this.loadAndRedirect(() => this.memberships.load());
  }

  async onCreated(workspaceSlug: string): Promise<void> {
    if (this.redirected()) return;
    this.redirected.set(true);
    await this.router.navigate(['/', workspaceSlug, 'dashboard']);
  }

  private async loadAndRedirect(load: () => Promise<void>): Promise<void> {
    await load();
    // If the user navigated away manually while this load was in flight, don't yank them back —
    // a fire-and-forget async redirect from the constructor has no other way to be cancelled.
    if (this.destroyed) return;

    const state = this.memberships.state();
    if (state.status !== 'ready') return;

    // The one place the membership count decides which state this page is in. After this, the page
    // either navigates away or stays on the create form until it has made a workspace.
    if (state.memberships.length === 0) {
      this.firstUse.set(true);
      return;
    }

    if (!this.redirected()) {
      this.redirected.set(true);
      await this.router.navigate(['/', state.memberships[0].workspaceSlug, 'dashboard']);
    }
  }
}
