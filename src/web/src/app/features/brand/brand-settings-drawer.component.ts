import { ChangeDetectionStrategy, Component, input, output, viewChild } from '@angular/core';
import { CpDrawerComponent } from '@creator-pantry/ui';

import { BrandSettingsComponent } from './brand-settings.component';

/**
 * The brand settings page, opened beside the piece of work that asked for them (a drawer, not a page change).
 *
 * **The same form, not a copy.** It is {@link BrandSettingsComponent} drawn without its page head and card, so a
 * save here is the page's save: one Save, a merge patch of what changed, the same conflict and permission
 * outcomes. The workspace is found the way the page finds it, from the route the host is mounted under.
 *
 * **A save closes it.** The creator came here to change one thing for the piece in front of them; once it is
 * saved there is nothing left to do in the drawer, and the host is told both that the brand changed and that
 * the drawer is closing.
 *
 * **Closing asks first.** Escape, the scrim and the close control only ask to close; unsaved edits are
 * confirmed before they are thrown away, and the host is told only once the drawer is really closing.
 */
@Component({
  selector: 'cp-brand-settings-drawer',
  standalone: true,
  imports: [CpDrawerComponent, BrandSettingsComponent],
  templateUrl: './brand-settings-drawer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandSettingsDrawerComponent {
  readonly open = input(false);

  /** The drawer was closed, with nothing left unsaved or with the creator's say-so to discard it. */
  readonly closed = output<void>();

  /** The brand was saved, so what the host read from it is out of date. Followed by {@link closed}. */
  readonly saved = output<void>();

  private readonly form = viewChild(BrandSettingsComponent);

  protected onSaved(): void {
    this.saved.emit();
    this.closed.emit();
  }

  protected async requestClose(): Promise<void> {
    if (await (this.form()?.confirmDiscardIfDirty() ?? Promise.resolve(true))) this.closed.emit();
  }
}
