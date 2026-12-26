import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  CpComboboxComponent,
  CpComboboxOption,
  CpDialogComponent,
  CpSelectFieldComponent,
  CpSkeletonComponent,
} from '@creator-pantry/ui';

import { CreateWorkspaceFormComponent } from './create-workspace-form.component';
import { MyWorkspaceMembership } from '../models/auth.models';
import { WorkspaceMembershipService } from '../services/workspace-membership.service';

/** The list's last entry, which creates rather than switches. No slug holds a '+', so none can collide with it. */
const CREATE_ID = '+create';

/**
 * Switching workspaces only changes the route's :workspaceSlug segment — it never sends WorkspaceId in
 * a header or body (see .claude/rules/tenancy.md). Every switch (including after creating a new
 * workspace from here) lands on that workspace's dashboard rather than preserving the current section,
 * since the section you were on may not exist or make sense for the newly selected workspace.
 *
 * The control is the library's `cp-combobox`, the one dropdown. It is controlled by the route, so choosing
 * "Create workspace…" opens the dialog and the current workspace stays shown.
 */
@Component({
  selector: 'cp-workspace-switcher',
  standalone: true,
  imports: [
    CpComboboxComponent,
    CpDialogComponent,
    CpSelectFieldComponent,
    CpSkeletonComponent,
    CreateWorkspaceFormComponent,
  ],
  template: `
    <!-- Always present, outside the busy line (AU.7): the one place the switcher says it is still loading. -->
    <span class="cp-sr-only" role="status">{{ isLoading() ? 'Loading workspaces…' : '' }}</span>
    @if (isLoading()) {
      <!-- The switcher as it will arrive: one line its width. -->
      <div class="loading" aria-busy="true"><cp-skeleton shape="line" /></div>
    } @else if (isError()) {
      <span class="status status--error">Workspaces unavailable</span>
    } @else if (memberships().length > 0) {
      <cp-select-field label="Switch workspace" forId="cp-workspace-switcher">
        <cp-combobox
          inputId="cp-workspace-switcher"
          [searchable]="false"
          placeholder="Choose a workspace"
          [options]="options()"
          [selectedId]="currentSlug() ?? ''"
          (selectedIdChange)="onSelect($event)"
        />
      </cp-select-field>
    } @else {
      <span class="status">No workspaces</span>
    }

    <cp-dialog [open]="creatingWorkspace()" title="Create a new workspace" (closed)="creatingWorkspace.set(false)">
      <cp-create-workspace-form (created)="onWorkspaceCreated($event)" />
    </cp-dialog>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .status {
        color: var(--cp-text-muted);
        font-size: var(--cp-font-size-sm);
      }
      .status--error {
        color: var(--cp-danger);
      }
      .loading {
        display: flex;
        align-items: center;
        min-height: 2.5rem;
        max-width: 12rem;
      }
      .loading cp-skeleton {
        flex: 1;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceSwitcherComponent {
  private readonly router = inject(Router);
  private readonly membershipService = inject(WorkspaceMembershipService);

  readonly currentSlug = input<string | null>(null);

  readonly creatingWorkspace = signal(false);

  readonly isLoading = computed(() => this.membershipService.state().status === 'loading');
  readonly isError = computed(() => this.membershipService.state().status === 'error');
  readonly memberships = computed<readonly MyWorkspaceMembership[]>(() => {
    const state = this.membershipService.state();
    return state.status === 'ready' ? state.memberships : [];
  });
  readonly options = computed<readonly CpComboboxOption[]>(() => [
    ...this.memberships().map((membership) => ({ id: membership.workspaceSlug, label: membership.workspaceName })),
    { id: CREATE_ID, label: '+ Create workspace…' },
  ]);

  onSelect(id: string): void {
    if (id === CREATE_ID) {
      this.creatingWorkspace.set(true);
      return;
    }
    void this.router.navigate(['/', id, 'dashboard']);
  }

  async onWorkspaceCreated(workspaceSlug: string): Promise<void> {
    this.creatingWorkspace.set(false);
    await this.router.navigate(['/', workspaceSlug, 'dashboard']);
  }
}
