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
import { CpButtonComponent, CpDrawerComponent } from '@creator-pantry/ui';

import { RecipeEditorHost } from '../../features/recipes/recipe-editor-host';
import { RecipeEditorComponent } from '../../features/recipes/recipe-editor.component';

/**
 * A recipe, opened beside the piece of work that is about it (a drawer, not a page change).
 *
 * **The same form, not a copy.** It is {@link RecipeEditorComponent} hosted on every section of the recipe
 * (`RecipeEditorHost`, `focus: 'all'`): the same save, the same checks and the same concurrency token as the
 * recipe's own page, with no page head, areas or tools around it. Nothing here edits a recipe a second way.
 *
 * **A save closes it.** The creator came to fix one thing for the piece in front of them; once it is kept there
 * is nothing left to do in the drawer, and the host is told both that the recipe changed and that the drawer is
 * closing. A save that is refused leaves it open, with the form's own notice saying why.
 *
 * **Closing asks first.** Escape, the scrim and the close control only ask to close; unsaved edits are
 * confirmed before they are thrown away, and the host is told only once the drawer is really closing.
 *
 * **Opened fresh each time.** The editor reads its recipe once, as it is made, so it is mounted only while the
 * drawer is open and each opening reads the recipe again.
 */
@Component({
  selector: 'cp-recipe-drawer',
  standalone: true,
  imports: [CpButtonComponent, CpDrawerComponent, RecipeEditorComponent],
  providers: [RecipeEditorHost],
  templateUrl: './recipe-drawer.component.html',
  styleUrl: './recipe-drawer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipeDrawerComponent {
  readonly open = input(false);
  readonly workspaceSlug = input.required<string>();
  readonly recipeId = input.required<string>();
  /** The recipe's name, when the host has read it. */
  readonly title = input('');

  /** The drawer was closed, with nothing left unsaved or with the creator's say-so to discard it. */
  readonly closed = output<void>();

  /** The recipe was changed and kept, so what the host read from it is out of date. Followed by {@link closed}. */
  readonly saved = output<void>();

  private readonly host = inject(RecipeEditorHost);
  private readonly editor = viewChild(RecipeEditorComponent);

  /** True once the host has told the editor which recipe it is about, which has to be before it is made. */
  protected readonly ready = signal(false);

  protected readonly heading = computed(() => this.title() || 'Recipe');
  protected readonly saving = computed(() => this.editor()?.saving() ?? false);

  constructor() {
    effect(() => {
      const open = this.open();
      const slug = this.workspaceSlug();
      const recipeId = this.recipeId();

      untracked(() => {
        if (open) {
          this.host.workspaceSlug = slug;
          this.host.recipeId = recipeId;
          this.host.focus = 'all';
        }
        this.ready.set(open);
      });
    });
  }

  protected async save(): Promise<void> {
    const editor = this.editor();
    if (editor === undefined || this.saving()) return;

    const changed = editor.isDirty();
    if (!(await editor.flush())) return;

    if (changed) this.saved.emit();
    this.closed.emit();
  }

  protected async requestClose(): Promise<void> {
    if (await (this.editor()?.confirmDiscardIfDirty() ?? Promise.resolve(true))) this.closed.emit();
  }
}
