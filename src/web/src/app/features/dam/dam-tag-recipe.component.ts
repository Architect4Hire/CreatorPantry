import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  CpButtonComponent,
  CpComboboxComponent,
  CpComboboxOption,
  CpDrawerComponent,
  CpFieldComponent,
  CpNoticeComponent,
  CpSkeletonComponent,
} from '@creator-pantry/ui';
import { debounce, filter, of, switchMap, timer } from 'rxjs';

import { DEFAULT_RECIPE_SEARCH_QUERY, RecipeSummary } from '../../models/recipe.models';
import { RecipeService } from '../../services/recipe.service';
import { RecipeEditorHost } from '../recipes/recipe-editor-host';
import { RecipeEditorComponent } from '../recipes/recipe-editor.component';

type Found =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'ready'; readonly recipes: readonly RecipeSummary[] };

/** How long typing pauses before the library is asked again. */
const SEARCH_PAUSE_MS = 250;

/**
 * "Tag a recipe": where a workspace's first tags are made, from a guided step that has none to offer.
 *
 * <p>A tag has no page of its own. It is made when a recipe is saved with a tag name on it, so this opens the
 * recipe editor — the same form, the same save, the same validation — on the recipe's Details, in a drawer, once
 * the creator has found the recipe. Nothing here makes a tag, writes a recipe or knows what a tag is: the editor
 * does, and the host reads the workspace's tags again when this closes ({@link closed}).</p>
 *
 * <p>Closing with edits that were not saved asks first, through the editor's own discard confirmation, and so
 * does choosing another recipe.</p>
 */
@Component({
  selector: 'cp-dam-tag-recipe',
  standalone: true,
  imports: [
    RouterLink,
    CpButtonComponent,
    CpComboboxComponent,
    CpDrawerComponent,
    CpFieldComponent,
    CpNoticeComponent,
    CpSkeletonComponent,
    RecipeEditorComponent,
  ],
  providers: [RecipeEditorHost],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <cp-drawer
      [open]="open()"
      heading="Tag a recipe"
      description="A tag is made when you tag a recipe. Choose one, add a tag under Details, and save it."
      size="wide"
      closeLabel="Close"
      (closeRequested)="requestClose()"
    >
      <div class="body">
        <p class="cp-sr-only" role="status">{{ found().status === 'loading' ? 'Finding your recipes…' : '' }}</p>
        @switch (found().status) {
          @case ('unavailable') {
            <cp-notice tone="error" role="alert">
              Your recipes couldn’t be read just now.
              <button cpButton type="button" variant="secondary" size="sm" (click)="retry()">Try again</button>
            </cp-notice>
          }
          @default {
            @if (noRecipes()) {
              <p class="plain">
                You have no recipes yet, and a tag is made when you tag one.
                <a [routerLink]="['/', workspaceSlug(), 'workflows']">Create a recipe first</a>.
              </p>
            } @else {
              <cp-field label="Recipe" [forId]="inputId" hint="Search by name.">
                <cp-combobox
                  [inputId]="inputId"
                  mode="restricted"
                  placeholder="Start typing a recipe name…"
                  [options]="options()"
                  [filterLocally]="false"
                  [value]="query()"
                  (valueChange)="query.set($event)"
                  [selected]="selectedOption()"
                  (selectedChange)="pick($event)"
                />
              </cp-field>
              @if (found().status === 'loading') {
                <div aria-busy="true"><cp-skeleton shape="line" /></div>
              }
            }
          }
        }

        @for (recipe of editing(); track recipe.id) {
          <cp-recipe-editor />
        }
      </div>

      <button cpDrawerActions cpButton type="button" variant="secondary" (click)="requestClose()">Done</button>
    </cp-drawer>
  `,
  styles: `
    .body {
      display: grid;
      gap: var(--cp-space-6);
      min-width: 0;
    }

    .plain {
      margin: 0;
    }
  `,
})
export class DamTagRecipeComponent {
  readonly open = input(false);
  readonly workspaceSlug = input.required<string>();

  /** The drawer was closed, with whatever was edited in it saved or knowingly discarded. */
  readonly closed = output<void>();

  private readonly recipes = inject(RecipeService);
  private readonly editorHost = inject(RecipeEditorHost);
  private readonly editor = viewChild(RecipeEditorComponent);

  protected readonly inputId = 'cp-dam-tag-recipe-pick';

  /** What the creator typed to find a recipe. */
  protected readonly query = signal('');
  protected readonly found = signal<Found>({ status: 'loading' });
  private readonly retries = signal(0);

  /** The recipe being tagged, or null while none is chosen. */
  private readonly chosen = signal<{ readonly id: string; readonly title: string } | null>(null);

  protected readonly editing = computed(() => {
    const recipe = this.chosen();
    return recipe ? [recipe] : [];
  });

  protected readonly selectedOption = computed<CpComboboxOption | null>(() => {
    const recipe = this.chosen();
    return recipe ? { id: recipe.id, label: recipe.title } : null;
  });

  protected readonly options = computed<readonly CpComboboxOption[]>(() => {
    const found = this.found();
    return found.status === 'ready' ? found.recipes.map((recipe) => ({ id: recipe.id, label: recipe.title })) : [];
  });

  /** Nothing to choose from, and nothing typed to narrow it: the workspace has no recipe at all. */
  protected readonly noRecipes = computed(() => {
    const found = this.found();
    return found.status === 'ready' && found.recipes.length === 0 && this.query().trim() === '' && !this.chosen();
  });

  constructor() {
    // The library is read when the drawer opens and again, after a pause, for what is typed.
    toObservable(computed(() => (this.open() ? { text: this.query().trim(), retry: this.retries() } : null)))
      .pipe(
        filter((request) => request !== null),
        debounce((request) => (request.text === '' ? of(0) : timer(SEARCH_PAUSE_MS))),
        switchMap((request) => {
          this.found.set({ status: 'loading' });
          return this.recipes.searchRecipes(this.workspaceSlug(), {
            ...DEFAULT_RECIPE_SEARCH_QUERY,
            search: request.text,
          });
        }),
        takeUntilDestroyed(),
      )
      .subscribe((outcome) =>
        this.found.set(
          outcome.status === 'found' ? { status: 'ready', recipes: outcome.page.items } : { status: 'unavailable' },
        ),
      );

    // A drawer closed starts the next opening from a clean slate.
    effect(() => {
      if (this.open()) return;
      untracked(() => {
        this.chosen.set(null);
        this.query.set('');
      });
    });
  }

  protected retry(): void {
    this.retries.update((count) => count + 1);
  }

  protected async pick(option: CpComboboxOption | null): Promise<void> {
    if (option === null || option.id === this.chosen()?.id) return;
    // Another recipe takes the editor's place, so what is unsaved in this one is asked about first.
    if (!((await this.editor()?.confirmDiscardIfDirty()) ?? true)) return;

    // The editor reads its host once, as it is made; the next one is made for this recipe.
    this.editorHost.workspaceSlug = this.workspaceSlug();
    this.editorHost.recipeId = option.id;
    this.editorHost.focus = 'details';
    this.chosen.set({ id: option.id, title: option.label });
  }

  protected async requestClose(): Promise<void> {
    if (!((await this.editor()?.confirmDiscardIfDirty()) ?? true)) return;
    this.closed.emit();
  }
}
