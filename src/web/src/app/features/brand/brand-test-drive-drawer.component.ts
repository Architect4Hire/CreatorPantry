import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { CpDrawerComponent } from '@creator-pantry/ui';

import { ConfirmService } from '../../core/confirm.service';
import { BRAND_TEST_DRIVE_EMBED, BrandTestDriveEmbed } from './brand-test-drive-embed';
import { BrandStyleTestDriveComponent } from './brand-style-test-drive.component';

/**
 * "Test my style" on one version of a guide, opened in a drawer beside a workflow so the creator can see a short piece
 * written with and without their guide without leaving the step they are on.
 *
 * It is the same page as the route's, embedded: the one control that spends anything is still behind its own
 * confirmation, and nothing it shows is saved to recipes, posts or the guide. It links to no other page.
 *
 * It asks to close and never closes. While a pair of samples is being written, closing is confirmed first: the
 * samples would be lost, and the allowance they cost is already spent.
 */
@Component({
  selector: 'cp-brand-test-drive-drawer',
  standalone: true,
  imports: [BrandStyleTestDriveComponent, CpDrawerComponent],
  providers: [
    {
      // Read when the page is created, which is only while the drawer is open, so the ids are the ones it was opened with.
      provide: BRAND_TEST_DRIVE_EMBED,
      useFactory: (): BrandTestDriveEmbed => {
        const host = inject(BrandTestDriveDrawerComponent);
        return { workspaceSlug: host.workspaceSlug(), guideId: host.guideId(), versionNumber: host.versionNumber() };
      },
    },
  ],
  templateUrl: './brand-test-drive-drawer.component.html',
  styleUrl: './brand-test-drive-drawer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandTestDriveDrawerComponent {
  readonly open = input(false);
  readonly workspaceSlug = input.required<string>();
  readonly guideId = input.required<string>();
  /** The version of the guide to try. */
  readonly versionNumber = input.required<number>();
  readonly heading = input('Try your guide');

  /** Escape, the scrim or the close control asked to close. */
  readonly closeRequested = output<void>();

  protected readonly description = computed(
    () =>
      `See what version ${this.versionNumber()} of your guide does to writing, next to the same writing with no guidance at all.`,
  );

  private readonly confirmService = inject(ConfirmService);
  private readonly testDrive = viewChild<BrandStyleTestDriveComponent>('testDrive');

  protected async close(): Promise<void> {
    if (this.testDrive()?.isWorking()) {
      const leave = await this.confirmService.confirm({
        title: 'Close while the samples are being written?',
        message:
          'They are still on their way, and closing now means you will not see them. Starting again uses your allowance again.',
        confirmLabel: 'Close it',
        cancelLabel: 'Keep waiting',
        tone: 'neutral',
      });
      if (!leave) return;
    }

    this.closeRequested.emit();
  }
}
