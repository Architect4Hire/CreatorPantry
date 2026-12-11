import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  forwardRef,
  inject,
  input,
  output,
  effect,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { CpButtonComponent, CpDrawerComponent } from '@creator-pantry/ui';

import { BrandStyleGuideCitation } from '../../models/brand-style-guide.models';
import { ConfirmService } from '../../core/confirm.service';
import { BRAND_EXAMPLES_PICKER, BrandExamplesPicker } from './brand-examples-picker';
import { BrandExamplePreviewComponent } from './brand-example-preview.component';
import { BrandLibraryComponent } from './brand-library.component';

/**
 * The brand library, opened in a drawer beside a workflow so the creator can look through their examples and
 * read one without leaving the step they are on.
 *
 * One task, in two views: the library (search, filters, cards) and one example read in full. Choosing a card shows
 * that example here, and "All your examples" comes back to the list exactly as it was left — the library stays
 * mounted underneath, so a search and the cards loaded so far are not lost. The one thing it does with an example is
 * ask the host to use it (`useRequested`); the host does it and says how it went. Adding an example is the step's own,
 * and replacing, correcting or shelving one is its own page. Nothing opens on top of this drawer.
 *
 * It asks to close and never closes; the step that opened it says when.
 */
@Component({
  selector: 'cp-brand-examples-drawer',
  standalone: true,
  imports: [BrandExamplePreviewComponent, BrandLibraryComponent, CpButtonComponent, CpDrawerComponent],
  providers: [{ provide: BRAND_EXAMPLES_PICKER, useExisting: forwardRef(() => BrandExamplesDrawerComponent) }],
  templateUrl: './brand-examples-drawer.component.html',
  styleUrl: './brand-examples-drawer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandExamplesDrawerComponent implements BrandExamplesPicker {
  readonly open = input(false);
  /** An example to open on, when the drawer was asked for by one of them rather than for the whole library. */
  readonly startOn = input<string | null>(null);
  readonly workspaceSlug = input.required<string>();

  /** What the host can do with an example it is shown: use it in a guide. All of it is the host's to say. */
  readonly canUse = input(false);
  readonly cited = input<ReadonlySet<string>>(new Set());
  readonly using = input(false);
  readonly problem = input('');
  readonly useRequested = output<BrandStyleGuideCitation>();

  /** Escape, the scrim or the close control asked to close. */
  readonly closeRequested = output<void>();

  protected readonly selected = signal<string | null>(null);

  private readonly injector = inject(Injector);
  private readonly confirmService = inject(ConfirmService);
  private readonly preview = viewChild(BrandExamplePreviewComponent);
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  private readonly backButton = viewChild('backButton', { read: ElementRef<HTMLElement> });
  /** The card the creator opened, so coming back puts focus where they left. */
  private opened: string | null = null;

  constructor() {
    effect(() => {
      const id = this.startOn();
      if (this.open() && id !== null) untracked(() => this.choose(id));
    });
  }

  choose(documentId: string): void {
    this.opened = documentId;
    this.selected.set(documentId);
    // The way back is the first thing in the view, so a keyboard reader starts there.
    afterNextRender(() => this.backButton()?.nativeElement.focus(), { injector: this.injector });
  }

  protected back(): void {
    // Nothing waits when nothing is unsaved, so the view changes in the same turn as the press.
    if (this.hasUnsavedText()) {
      void this.confirmLeave().then((leave) => leave && this.goBack());
      return;
    }

    this.goBack();
  }

  private goBack(): void {
    this.selected.set(null);
    const id = this.opened;
    afterNextRender(
      () => {
        const title = id
          ? this.list()?.nativeElement.querySelector<HTMLElement>(`[data-example-id="${CSS.escape(id)}"] .title a`)
          : null;
        title?.focus();
      },
      { injector: this.injector },
    );
  }

  protected close(): void {
    if (this.hasUnsavedText()) {
      void this.confirmLeave().then((leave) => leave && this.closeNow());
      return;
    }

    this.closeNow();
  }

  private closeNow(): void {
    // A drawer that opens afresh does not remember which example was open.
    this.selected.set(null);
    this.opened = null;
    this.closeRequested.emit();
  }

  /** Text the creator typed in and has not saved is theirs: leaving the example, or the drawer, asks first. */
  private hasUnsavedText(): boolean {
    return this.preview()?.hasUnsavedText() === true;
  }

  private confirmLeave(): Promise<boolean> {
    return this.confirmService.confirm({
      title: 'Leave without saving the text?',
      message: 'What you typed has not been saved, and leaving now will lose it.',
      confirmLabel: 'Leave it',
      cancelLabel: 'Keep typing',
      tone: 'neutral',
    });
  }
}
