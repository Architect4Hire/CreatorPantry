import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  CpBackLinkComponent,
  CpButtonComponent,
  CpEmptyStateComponent,
  CpPageBodyComponent,
  CpPageHeadComponent,
  CpSkeletonComponent,
  CpStatusPillComponent,
  CpStatusPillTone,
  CpTopicCardComponent,
} from '@creator-pantry/ui';

import { injectRouteTitle } from '../../core/route-title';
import { RECIPE_STATUS_LABELS } from '../../models/recipe-readiness.models';
import { RecipeDetail } from '../../models/recipe.models';
import { RecipeService } from '../../services/recipe.service';
import { ShellNavIconComponent } from '../../shared/nav-icon/shell-nav-icon.component';
import { RecipePublishPanelComponent } from './recipe-publish-panel.component';
import { RecipeReadinessComponent } from './recipe-readiness.component';

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly recipe: RecipeDetail }
  | { readonly status: 'not_found' }
  | { readonly status: 'unavailable' };

/**
 * "Ready to share": is the saved recipe ready, and the files it can go out as.
 *
 * A detail page about one recipe, under the recipe's own page. Two topics, in the order the work happens: whether
 * the recipe is ready (the server's checks, and the moves that approve it) and what can be downloaded once it is.
 * They were two tabs of the recipe page; they are one page because the second only opens once the first has
 * done its work, and a creator who is told "not approved" has to be able to approve without hunting for where.
 *
 * **It reads and moves the saved recipe, never the form.** It loads the recipe itself, so unsaved edits in the
 * editor are not here — leaving the editor for this page is the editor's own leave-guard to confirm. The two panels
 * are the same ones the tabs held: the checks and every move are the server's, and an export is made there from the
 * approved version. Nothing here decides readiness, approves, or builds a file.
 *
 * A move the server confirms returns the recipe as it now stands, which this page takes as its own: the status in the
 * head, the token the next move quotes, and the version the downloads are read for.
 */
@Component({
  selector: 'cp-recipe-share',
  standalone: true,
  imports: [
    RouterLink,
    CpBackLinkComponent,
    CpButtonComponent,
    CpEmptyStateComponent,
    CpPageBodyComponent,
    CpPageHeadComponent,
    CpSkeletonComponent,
    CpStatusPillComponent,
    CpTopicCardComponent,
    RecipePublishPanelComponent,
    RecipeReadinessComponent,
    ShellNavIconComponent,
  ],
  templateUrl: './recipe-share.component.html',
  styleUrl: './recipe-share.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipeShareComponent {
  /** The page's name, from its own route: the `h1` for a state that has no title of its own. */
  protected readonly pageTitle = injectRouteTitle();
  private readonly recipeService = inject(RecipeService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly workspaceSlug = this.resolveWorkspaceSlug();
  readonly recipeId = this.route.snapshot.paramMap.get('recipeId') ?? '';

  private readonly loadStateSignal = signal<LoadState>({ status: 'loading' });
  readonly loadState = this.loadStateSignal.asReadonly();

  protected readonly statusLabels = RECIPE_STATUS_LABELS;

  /** The recipe's version number as the page knows it, so the downloads are read again when a move writes one. */
  protected readonly versionNumber = computed(() => {
    const state = this.loadState();
    return state.status === 'ready' ? (state.recipe.currentVersion?.versionNumber ?? null) : null;
  });

  constructor() {
    void this.load();
  }

  /** Approved reads as done; every other state is where the recipe is on its way, not a verdict. */
  protected statusTone(recipe: RecipeDetail): CpStatusPillTone {
    return recipe.status === 'Approved' ? 'success' : 'neutral';
  }

  async load(): Promise<void> {
    this.loadStateSignal.set({ status: 'loading' });

    const outcome = await this.recipeService.getRecipeDetail(this.workspaceSlug, this.recipeId);

    this.loadStateSignal.set(
      outcome.status === 'found' ? { status: 'ready', recipe: outcome.recipe } : { status: outcome.status },
    );
  }

  /** A move the server confirmed: the recipe as it now stands. */
  onTransitioned(recipe: RecipeDetail): void {
    this.loadStateSignal.set({ status: 'ready', recipe });
  }

  /**
   * A check's evidence names a record of the recipe; the only surface for any of them is the form, so this goes
   * to the recipe's own page.
   */
  onEvidenceActivated(): void {
    void this.router.navigate(['/', this.workspaceSlug, 'recipes', this.recipeId]);
  }

  private resolveWorkspaceSlug(): string {
    for (let node: ActivatedRoute | null = this.route; node; node = node.parent) {
      const slug = node.snapshot.paramMap.get('workspaceSlug');
      if (slug) return slug;
    }
    throw new Error('RecipeShareComponent route is missing a workspaceSlug segment.');
  }
}
