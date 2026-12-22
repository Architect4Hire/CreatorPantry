import { ChangeDetectionStrategy, Component, input, output, viewChild } from '@angular/core';
import { CpDrawerComponent } from '@creator-pantry/ui';

import { ThemedDaysComponent } from './themed-days.component';

/**
 * The workspace's themed days, opened beside the piece of work that asked for them (a drawer, not a page change).
 *
 * **The same form, not a copy.** It is {@link ThemedDaysComponent} drawn without its page head, so a save here is the
 * page's save: one Save for the whole week, the same checks, the same conflict and permission outcomes. The
 * workspace is found the way the page finds it, from the route the host is mounted under.
 *
 * **A save closes it.** The creator came to give the work a themed day; once the week is saved there is nothing left
 * to do here, and the host is told both that the week changed and that the drawer is closing.
 *
 * **Closing asks first.** Escape, the scrim and the close control only ask to close; unsaved edits are confirmed
 * before they are thrown away, and the host is told only once the drawer is really closing.
 *
 * **Opened fresh each time**, so each opening reads the week again.
 */
@Component({
  selector: 'cp-themed-days-drawer',
  standalone: true,
  imports: [CpDrawerComponent, ThemedDaysComponent],
  templateUrl: './themed-days-drawer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThemedDaysDrawerComponent {
  readonly open = input(false);

  /** The drawer was closed, with nothing left unsaved or with the creator's say-so to discard it. */
  readonly closed = output<void>();

  /** The week was saved, so what the host read from it is out of date. Followed by {@link closed}. */
  readonly saved = output<void>();

  private readonly form = viewChild(ThemedDaysComponent);

  protected onSaved(): void {
    this.saved.emit();
    this.closed.emit();
  }

  protected async requestClose(): Promise<void> {
    if (await (this.form()?.confirmDiscardIfDirty() ?? Promise.resolve(true))) this.closed.emit();
  }
}
