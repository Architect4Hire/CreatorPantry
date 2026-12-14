import { ChangeDetectionStrategy, Component, inject, input, output, viewChild } from '@angular/core';
import { CpButtonComponent, CpDrawerComponent } from '@creator-pantry/ui';

import { THEMED_DAYS_EMBED, ThemedDaysComponent } from './themed-days.component';

/**
 * The themed days, opened beside the page that asks about a day instead of sending the creator away from it.
 *
 * **The same form as the settings page, not a copy.** It hosts `ThemedDaysComponent`, which draws only its form
 * here because the drawer has the heading and the way back. The week is still one form under one Save inside it,
 * so saving works exactly as on the page, and Done only closes.
 *
 * **Closing never throws edits away unasked.** Escape, the scrim, the close control and Done all ask the form
 * whether it holds unsaved edits and confirm before discarding them.
 */
@Component({
  selector: 'cp-themed-days-drawer',
  standalone: true,
  imports: [CpButtonComponent, CpDrawerComponent, ThemedDaysComponent],
  providers: [
    {
      provide: THEMED_DAYS_EMBED,
      useFactory: () => {
        const drawer = inject(ThemedDaysDrawerComponent);

        return {
          get workspaceSlug(): string {
            return drawer.workspaceSlug();
          },
        };
      },
    },
  ],
  template: `
    <cp-drawer
      heading="Themed days"
      description="A standing idea for a day of your week. What you make for that day follows it."
      size="wide"
      [open]="open()"
      (closeRequested)="requestClose()"
    >
      @if (open()) {
        <cp-themed-days />
      }
      <div cpDrawerActions class="cp-actions">
        <button cpButton type="button" variant="primary" (click)="requestClose()">Done</button>
      </div>
    </cp-drawer>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThemedDaysDrawerComponent {
  readonly workspaceSlug = input.required<string>();
  readonly open = input(false);

  /** The creator is done, and has kept or discarded any unsaved edits. The host closes the drawer. */
  readonly closed = output<void>();

  private readonly themedDays = viewChild(ThemedDaysComponent);

  protected async requestClose(): Promise<void> {
    const form = this.themedDays();
    if (form && !(await form.confirmDiscardIfDirty())) return;

    this.closed.emit();
  }
}
