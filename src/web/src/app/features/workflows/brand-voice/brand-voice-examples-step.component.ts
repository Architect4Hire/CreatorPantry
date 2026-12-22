import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import {
  CpButtonComponent,
  CpNoticeComponent,
  CpRuledListComponent,
  CpSkeletonComponent,
  CpStatusPillComponent,
} from '@creator-pantry/ui';

import { BrandSourceDocumentSummary } from '../../../models/brand-source-document.models';
import { BrandStyleGuideCitation, BrandStyleGuideDetail } from '../../../models/brand-style-guide.models';

import { WorkflowRun } from '../../../models/workflow-run.models';
import { BrandStyleGuideService, BrandStyleGuideVersionSaveOutcome } from '../../../services/brand-style-guide.service';
import { BrandSourceDocumentService } from '../../../services/brand-source-document.service';
import { WorkflowStepPort } from '../../../shared/workflow-shell/workflow-step-port';
import { BrandExamplesDrawerComponent } from '../../brand/brand-examples-drawer.component';
import { BrandLibraryUploadComponent } from '../../brand/brand-library-upload.component';
import { DOCUMENT_TYPE_LABELS, PURPOSE_LABELS } from '../../brand/brand-library-labels';
import { loadGuide } from './brand-voice-guide';

/** Why an example was not added to the guide, in the creator's terms. */
const USE_PROBLEM: Partial<Record<BrandStyleGuideVersionSaveOutcome['status'], string>> = {
  unusable_sources: 'That example has no text we can read yet, so it can’t be used for your guide.',
  rebase_needed: 'Your guide changed while you were looking. Nothing was changed — try again.',
  archived: 'Your guide is on the shelf, so it can’t take new examples.',
  limit: 'Your guide has as many versions as it can keep.',
  forbidden: 'You need Editor access in this workspace to change your guide.',
  not_found: 'Your guide couldn’t be found.',
  key_reused: 'That was started with different details. Try again.',
  invalid: 'That example couldn’t be added to your guide.',
  unavailable: 'That couldn’t be done just now, and nothing was changed. Try again.',
};

type Counted =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'ready';
      readonly count: number;
      readonly more: boolean;
      /** What the library holds, newest edit first. */
      readonly items: readonly BrandSourceDocumentSummary[];
    };

/** How many of the newest examples the step shows itself; the rest are one press away. */
const RECENT = 3;

/**
 * "Add writing you're proud of" in "Create my brand voice" (13A.17): how many examples the brand has, and the brand
 * library's own "Add an example", opened here, and the library itself in a drawer, so the creator can look
 * through their examples and read one without leaving the workflow. Optional, and done on the creator's word.
 * An example is kept the moment it is uploaded, and the creator's original is never changed.
 */
@Component({
  selector: 'cp-brand-voice-examples-step',
  standalone: true,
  imports: [
    BrandExamplesDrawerComponent,
    BrandLibraryUploadComponent,
    CpButtonComponent,
    CpNoticeComponent,
    CpRuledListComponent,
    CpSkeletonComponent,
    CpStatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Always present, and outside the busy lines (APP-003): the one place this step says it is still loading. -->
    <p class="cp-sr-only" role="status">{{ counted().status === 'loading' ? 'Counting your examples…' : '' }}</p>
    @switch (counted().status) {
      @case ('loading') {
        <!-- The count arriving, as a line or two. -->
        <div aria-busy="true"><cp-skeleton shape="line" [count]="2" /></div>
      }
      @case ('unavailable') {
        <cp-notice tone="error" role="alert">
          Your examples couldn’t be read just now.
          <button cpButton type="button" variant="secondary" size="sm" (click)="count()">Try again</button>
        </cp-notice>
      }
      @case ('ready') {
        <p class="plain">
          Your guide learns how you sound from your own writing. Add a few pieces you’re proud of, such as a post, a
          caption or a newsletter, then choose which of them your guide should be based on.
        </p>
        <p class="plain">{{ countText() }} {{ usedText() }}</p>

        <!-- The newest few, so the step says what is in the library and not only how much. -->
        @if (recent().length > 0) {
          <ul cpRuledList aria-label="Your most recent examples">
            @for (item of recent(); track item.id) {
              <li class="example">
                <div class="about">
                  <strong class="name">{{ item.title }}</strong>
                  <span class="cp-muted detail">{{ kindOf(item) }} · {{ item.fileName }}</span>
                </div>
                <div class="state">
                  @if (citedIds().has(item.id)) {
                    <cp-status-pill tone="success">Used in your guide</cp-status-pill>
                  }
                  <button
                    cpButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    [attr.aria-label]="'Read ' + item.title"
                    (click)="openBrowse($event, item.id)"
                    >Read</button
                  >
                </div>
              </li>
            }
          </ul>
        }
        <div class="cp-actions">
          <button #add cpButton type="button" variant="secondary" (click)="uploading.set(true)">Add an example</button>
          <button #browse cpButton type="button" variant="text" (click)="openBrowse($event, null)"
            >See all your examples</button
          >
        </div>
      }
    }

    <cp-brand-library-upload
      [open]="uploading()"
      [workspaceSlug]="workspaceSlug()"
      (closed)="closeUpload()"
      (uploaded)="onUploaded()"
    />

    <!-- The brand library, beside this step: look through the examples and read one without leaving the workflow. -->
    <cp-brand-examples-drawer
      [open]="browsing()"
      [startOn]="startOn()"
      [workspaceSlug]="workspaceSlug()"
      [canUse]="guide() !== null"
      [cited]="citedIds()"
      [using]="using()"
      [problem]="useProblem()"
      (useRequested)="use($event)"
      (closeRequested)="closeBrowse()"
    />
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--cp-space-4);
    }

    .plain {
      margin: 0;
    }

    /* A row says what the example is on the left and what to do with it on the right, and stacks when narrow. */
    .example {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--cp-space-2) var(--cp-space-4);
    }

    .about {
      display: grid;
      min-width: 0;
      font-size: var(--cp-font-size-sm);
    }

    .name,
    .detail {
      overflow-wrap: anywhere;
    }

    .state {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--cp-space-2);
    }
  `,
})
export class BrandVoiceExamplesStepComponent implements OnInit {
  readonly run = input.required<WorkflowRun>();
  readonly workspaceSlug = input.required<string>();

  private readonly documents = inject(BrandSourceDocumentService);
  private readonly port = inject(WorkflowStepPort);
  private readonly guides = inject(BrandStyleGuideService);
  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('add');
  private readonly browseButton = viewChild<ElementRef<HTMLButtonElement>>('browse');

  protected readonly counted = signal<Counted>({ status: 'loading' });
  protected readonly uploading = signal(false);
  protected readonly browsing = signal(false);
  /** The example the drawer opens on, or null to open on the whole library. */
  protected readonly startOn = signal<string | null>(null);
  /** What the creator pressed to open the drawer, which is where focus goes back when it closes. */
  private opener: HTMLElement | null = null;
  /** The run's guide, when it has one and it could be read: what an example is used in. */
  protected readonly guide = signal<BrandStyleGuideDetail | null>(null);
  protected readonly citedIds = computed<ReadonlySet<string>>(
    () => new Set((this.guide()?.workingVersion.sources ?? []).map((source) => source.documentId)),
  );
  protected readonly recent = computed(() => {
    const counted = this.counted();
    return counted.status === 'ready' ? counted.items.slice(0, RECENT) : [];
  });
  protected readonly using = signal(false);
  protected readonly useProblem = signal('');

  constructor() {
    // Each example is kept when it is uploaded; the step holds nothing of its own.
    const unregister = this.port.register({ unsaved: signal(false).asReadonly(), flush: () => Promise.resolve(true) });
    inject(DestroyRef).onDestroy(unregister);
  }

  ngOnInit(): void {
    void this.count();
    void this.readGuide();
  }

  private async readGuide(): Promise<void> {
    const loaded = await loadGuide(this.guides, this.workspaceSlug(), this.run());
    this.guide.set(loaded.status === 'ready' ? loaded.guide : null);
  }

  /**
   * Cites an example in the run's guide, as a new version that changes nothing else — the same save the guide's own
   * editor makes when a creator adds a source. Whether the file can be cited is the server's call; a refusal is
   * said in the creator's terms and nothing is changed.
   */
  protected async use(citation: BrandStyleGuideCitation): Promise<void> {
    const guide = this.guide();
    if (guide === null || this.using()) return;

    this.using.set(true);
    this.useProblem.set('');
    const outcome = await this.guides.saveVersion(
      this.workspaceSlug(),
      guide.id,
      {
        expectedWorkingVersionNumber: guide.workingVersion.versionNumber,
        sourceDocuments: { cite: [citation] },
      },
      crypto.randomUUID(),
    );
    this.using.set(false);

    if (outcome.status === 'saved') {
      await this.readGuide();
      this.port.announce('Example added to your guide.');
      return;
    }
    // A guide somebody else moved on is read again, so the next try quotes the version that is there.
    if (outcome.status === 'rebase_needed') await this.readGuide();
    this.useProblem.set(USE_PROBLEM[outcome.status] ?? USE_PROBLEM['unavailable']!);
  }

  async count(): Promise<void> {
    if (this.counted().status === 'unavailable') this.counted.set({ status: 'loading' });
    const outcome = await this.documents.list(this.workspaceSlug());
    this.counted.set(
      outcome.status === 'ok'
        ? {
            status: 'ready',
            count: outcome.page.items.length,
            more: outcome.page.nextCursor !== null,
            items: outcome.page.items,
          }
        : { status: 'unavailable' },
    );
  }

  protected countText(): string {
    const counted = this.counted();
    if (counted.status !== 'ready') return '';
    if (counted.count === 0) return 'You haven’t added any examples yet.';
    if (counted.more) return `You have more than ${counted.count} examples.`;
    return counted.count === 1 ? 'You have one example.' : `You have ${counted.count} examples.`;
  }

  protected closeUpload(): void {
    this.uploading.set(false);
    // Back to the button that opened it, as a drawer always returns focus.
    this.addButton()?.nativeElement.focus();
  }

  /** What an example is, in the words the library uses for it. */
  protected kindOf(item: BrandSourceDocumentSummary): string {
    // A kind the library has no words for is shown as the server named it, rather than as nothing.
    const kind = DOCUMENT_TYPE_LABELS[item.documentType] ?? item.documentType;
    const purpose = PURPOSE_LABELS[item.purpose] ?? item.purpose;
    return `${kind}, ${purpose.toLowerCase()}`;
  }

  /** How many of them the guide already cites, said only once there is a guide to cite them in. */
  protected usedText(): string {
    const counted = this.counted();
    if (counted.status !== 'ready' || counted.count === 0 || this.guide() === null) return '';
    const used = counted.items.filter((item) => this.citedIds().has(item.id)).length;
    if (used === 0) return 'Your guide doesn’t use any of them yet.';
    return used === 1 ? 'Your guide uses one of them.' : `Your guide uses ${used} of them.`;
  }

  protected openBrowse(event: Event, documentId: string | null): void {
    // A click does not focus a button in every browser, so it is focused here for the drawer to give focus back to.
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.focus();
      this.opener = event.currentTarget;
    }
    this.startOn.set(documentId);
    this.browsing.set(true);
  }

  protected closeBrowse(): void {
    this.browsing.set(false);
    this.useProblem.set('');
    this.startOn.set(null);
    // A drawer returns focus to what held it when it opened, but a click does not always focus a button. A row may
    // have been redrawn meanwhile, so the step's own button is the fallback.
    const back = this.opener?.isConnected ? this.opener : this.browseButton()?.nativeElement;
    back?.focus();
    this.opener = null;
  }

  protected async onUploaded(): Promise<void> {
    await this.count();
    this.port.announce(`Example added. ${this.countText()}`);
  }
}
