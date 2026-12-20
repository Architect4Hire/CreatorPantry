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
import { CpDrawerComponent } from '@creator-pantry/ui';

import { BrandGuideEditorHost } from './brand-guide-editor-host';
import { BrandGuideEditorComponent } from './brand-guide-editor.component';

/**
 * A brand voice guide, opened beside the piece of work that is written in it (a drawer, not a page change).
 *
 * **The same form, not a copy.** It is {@link BrandGuideEditorComponent} hosted (`BrandGuideEditorHost`): the same
 * autosaved draft, the same "Save new version" and the same checks as the guide's own page, without its page head,
 * card or links to other pages.
 *
 * **A save does not close it.** Saving writes a *draft* version, and the editor says so in the notice that follows:
 * what the workspace writes with is chosen on the guide's history page, so closing the drawer on a save would hide
 * the one line that stops the creator thinking their posts now use it.
 *
 * **Closing asks first.** Escape, the scrim and the close control only ask to close; changes not yet saved as a
 * version are confirmed before they are put down, and the host is told only once the drawer is really closing.
 *
 * **Opened fresh each time.** The editor reads its guide once, as it is made, so it is mounted only while the
 * drawer is open and each opening reads the guide again.
 */
@Component({
  selector: 'cp-brand-guide-drawer',
  standalone: true,
  imports: [CpDrawerComponent, BrandGuideEditorComponent],
  providers: [BrandGuideEditorHost],
  templateUrl: './brand-guide-drawer.component.html',
  styleUrl: './brand-guide-drawer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandGuideDrawerComponent {
  readonly open = input(false);
  readonly workspaceSlug = input.required<string>();
  readonly guideId = input.required<string>();
  /** The guide's name, when the host has read it. */
  readonly title = input('');

  /** The drawer was closed, with nothing left unsaved or with the creator's say-so to put it down. */
  readonly closed = output<void>();

  private readonly host = inject(BrandGuideEditorHost);
  private readonly editor = viewChild(BrandGuideEditorComponent);

  /** True once the host has told the editor which guide it is about, which has to be before it is made. */
  protected readonly ready = signal(false);

  protected readonly heading = computed(() => this.title() || 'Brand voice guide');

  constructor() {
    effect(() => {
      const open = this.open();
      const slug = this.workspaceSlug();
      const guideId = this.guideId();

      untracked(() => {
        if (open) {
          this.host.workspaceSlug = slug;
          this.host.guideId = guideId;
        }
        this.ready.set(open);
      });
    });
  }

  protected async requestClose(): Promise<void> {
    if (await (this.editor()?.confirmDiscardIfDirty() ?? Promise.resolve(true))) this.closed.emit();
  }
}
