import { ChangeDetectionStrategy, Component, inject, input, output, viewChild } from '@angular/core';
import { CpDrawerComponent } from '@creator-pantry/ui';

import { ConfirmService } from '../../core/confirm.service';
import { BRAND_GUIDE_EMBED, BrandGuideEmbed } from './brand-guide-embed';
import { BrandGuideEditorComponent } from './brand-guide-editor.component';

/**
 * One brand style guide's editor, opened in a drawer beside a workflow so the creator can read their guide and change
 * any word of it without leaving the step they are on.
 *
 * It is the same editor as the guide's own page, embedded: the words are theirs, autosave keeps a draft, and
 * `Save new version` writes a further immutable version. Nothing here approves or activates, and the version history
 * stays on the guide's own page — nothing opens on top of this drawer but the confirmation below.
 *
 * It asks to close and never closes; when the form holds changes that are not yet a version, closing is confirmed
 * first. The step that opened it says when it is closed.
 */
@Component({
  selector: 'cp-brand-guide-drawer',
  standalone: true,
  imports: [BrandGuideEditorComponent, CpDrawerComponent],
  providers: [
    {
      // The editor finds this and so knows it is in a drawer. Read when the editor is created, which is only
      // while the drawer is open, so the ids are the ones it was opened with.
      provide: BRAND_GUIDE_EMBED,
      useFactory: (): BrandGuideEmbed => {
        const host = inject(BrandGuideDrawerComponent);
        return { workspaceSlug: host.workspaceSlug(), guideId: host.guideId() };
      },
    },
  ],
  templateUrl: './brand-guide-drawer.component.html',
  styleUrl: './brand-guide-drawer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandGuideDrawerComponent {
  readonly open = input(false);
  readonly workspaceSlug = input.required<string>();
  readonly guideId = input.required<string>();
  readonly heading = input('Your voice guide');
  readonly description = input('Change any word that doesn’t sound like you. Every version you save is kept.');

  /** Escape, the scrim or the close control asked to close. */
  readonly closeRequested = output<void>();

  private readonly confirmService = inject(ConfirmService);
  private readonly editor = viewChild<BrandGuideEditorComponent>('editor');

  protected async close(): Promise<void> {
    // Words that are not yet a version are the creator's: they are asked before the drawer goes.
    if (this.editor()?.hasUnsavedChanges()) {
      const leave = await this.confirmService.confirm({
        title: 'Close without saving a new version?',
        message:
          'Your changes are not part of the guide until you save a new version. They are kept as a draft where autosave could keep them, and you can pick them up again from here.',
        confirmLabel: 'Close it',
        cancelLabel: 'Keep editing',
        tone: 'neutral',
      });
      if (!leave) return;
    }

    this.closeRequested.emit();
  }
}
