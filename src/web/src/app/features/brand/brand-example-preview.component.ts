import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import {
  CpBadgeComponent,
  CpButtonComponent,
  CpFactComponent,
  CpFactsComponent,
  CpFieldComponent,
  CpNoticeComponent,
  CpSkeletonComponent,
  CpStatusPillComponent,
  CpStatusPillTone,
  CpTopicCardComponent,
} from '@creator-pantry/ui';

import { BrandStyleGuideCitation } from '../../models/brand-style-guide.models';
import {
  BrandSourceDocumentDetail,
  BrandSourceHold,
  BrandSourceUsage,
  BrandSourceVersionRow,
} from '../../models/brand-source-document.models';
import {
  BRAND_SOURCE_CORRECTION_MAX_BYTES,
  BRAND_SOURCE_REASON_MAX,
  BrandSourceExtraction,
  BrandSourceExtractionState,
} from '../../models/brand-source-extraction.models';
import { BrandSourceDocumentService } from '../../services/brand-source-document.service';
import {
  BrandSourceExtractionFailure,
  BrandSourceExtractionService,
} from '../../services/brand-source-extraction.service';
import { DOCUMENT_TYPE_LABELS, EXTRACTION_STATE_LABELS, PURPOSE_LABELS } from './brand-library-labels';

type DocumentState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly document: BrandSourceDocumentDetail };

type Loaded<T> =
  { readonly status: 'loading' } | { readonly status: 'unavailable' } | { readonly status: 'ready'; readonly value: T };

type TextState =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'ready'; readonly extraction: BrandSourceExtraction };

/** Why typing the text in did not happen, in the creator's terms. Exhaustive, so a new failure has to be given words. */
const TYPE_FAILURE: Record<BrandSourceExtractionFailure, string> = {
  conflict:
    'The text changed while you were typing, so nothing was saved. Your words are still here — try saving again.',
  not_retryable: 'That could not be changed.',
  archived: 'This example is on the shelf. Bring it back before changing its text.',
  superseded: 'A newer file has replaced this one, so only the current version’s text can be changed.',
  pending: 'The first read has not finished yet. Wait for it, then type the text in.',
  invalid: 'That text could not be saved. It may be too long, or carry characters that cannot be kept.',
  forbidden: 'You need Editor access in this workspace to change the text.',
  not_found: 'This example could not be found. It may have been removed.',
  key_reused: 'That save was started with different text. Try saving again.',
  unavailable: 'The text could not be saved just now, and nothing was stored. Your words are still here, so try again.',
};

/** What a typed-in text says it is, until the creator says better: the note is theirs to change. */
const DEFAULT_NOTE = 'No text could be read from the file, so I typed it in.';

const TONE: Record<BrandSourceExtractionState, CpStatusPillTone> = {
  NotExtracted: 'neutral',
  Succeeded: 'success',
  Unsupported: 'warning',
  Failed: 'error',
};

/**
 * One example, read and not changed: what it is, and the words read from its current version. The preview a
 * drawer shows beside a workflow while the creator looks through their examples.
 *
 * Replacing a file, correcting its text and putting it on the shelf are the example's own page, and each of them
 * opens a drawer or a confirmation of its own — which nothing may do on top of a drawer — so they are not drawn
 * here. What the page shows to read — its versions, with each one's download, and what points at it — is.
 */
@Component({
  selector: 'cp-brand-example-preview',
  standalone: true,
  imports: [
    DatePipe,
    CpBadgeComponent,
    CpButtonComponent,
    CpFactComponent,
    CpFactsComponent,
    CpFieldComponent,
    CpNoticeComponent,
    CpSkeletonComponent,
    CpStatusPillComponent,
    CpTopicCardComponent,
  ],
  templateUrl: './brand-example-preview.component.html',
  styleUrl: './brand-example-preview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandExamplePreviewComponent implements OnInit {
  readonly workspaceSlug = input.required<string>();
  readonly documentId = input.required<string>();

  /** Whether there is a guide to use an example in. Without one the button gives way to a sentence that says so. */
  readonly canUse = input(false);
  /** The examples the guide already cites. */
  readonly cited = input<ReadonlySet<string>>(new Set());
  /** Whether the guide is being changed right now. */
  readonly using = input(false);
  /** Why the last attempt did not happen, in the creator's terms. Empty when there is nothing to say. */
  readonly problem = input('');
  /** The creator asked for this example, at the version shown, to be used in the guide. The host does it. */
  readonly useRequested = output<BrandStyleGuideCitation>();

  private readonly documents = inject(BrandSourceDocumentService);
  private readonly extractions = inject(BrandSourceExtractionService);

  protected readonly state = signal<DocumentState>({ status: 'loading' });
  protected readonly text = signal<TextState>({ status: 'loading' });

  protected readonly versions = signal<Loaded<readonly BrandSourceVersionRow[]>>({ status: 'loading' });
  protected readonly usage = signal<Loaded<BrandSourceUsage>>({ status: 'loading' });

  protected readonly versionRows = computed(() => {
    const read = this.versions();
    return read.status === 'ready' ? read.value : [];
  });
  protected readonly usageHolds = computed(() => {
    const read = this.usage();
    return read.status === 'ready' ? read.value.holds : [];
  });

  protected readonly typeLabels = DOCUMENT_TYPE_LABELS;
  protected readonly purposeLabels = PURPOSE_LABELS;
  protected readonly extractionLabels = EXTRACTION_STATE_LABELS;

  protected readonly document = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.document : null;
  });

  // ---- Typing the text in ----

  /** Whether the creator is typing the text in right now. */
  protected readonly typing = signal(false);
  protected readonly draft = signal('');
  protected readonly note = signal(DEFAULT_NOTE);
  protected readonly saving = signal(false);
  protected readonly typeFailure = signal('');
  private readonly submitted = signal(false);
  /** Held across retries of one logical save, so a dropped response cannot write a second artifact. */
  private typeKey: string | null = null;

  protected readonly noteMax = BRAND_SOURCE_REASON_MAX;

  /**
   * Whether the creator can type the text in: this is how a picture or a scan, which has none to read, becomes
   * something the guide can use. Only for text that is not already read from the file — correcting a read text is
   * the example's own page — and only once a first read has settled, since a correction names the artifact it
   * replaces. The server decides too and refuses what it cannot do.
   */
  protected readonly canType = computed(() => {
    const doc = this.document();
    const read = this.text();
    if (!doc || read.status !== 'ready' || doc.status === 'Archived') return false;

    return doc.extraction.state !== 'Succeeded' && read.extraction.id !== null && !read.extraction.isReading;
  });

  protected readonly draftError = computed(() => {
    if (!this.submitted()) return '';
    if (this.draft().trim().length === 0) return 'Type the text this file should have.';

    return new TextEncoder().encode(this.draft()).length > BRAND_SOURCE_CORRECTION_MAX_BYTES
      ? 'That text is longer than the four megabytes the library keeps.'
      : '';
  });

  protected readonly noteError = computed(() => {
    if (!this.submitted()) return '';
    const text = this.note().trim();
    if (text.length === 0) return 'Say briefly where this text came from, so a later reader knows.';

    return text.length > this.noteMax ? `Keep this to ${this.noteMax} characters or fewer.` : '';
  });

  /** Words typed and not saved, which closing or going back would lose: the host asks before it does. */
  hasUnsavedText(): boolean {
    return this.typing() && this.draft().trim().length > 0;
  }

  protected startTyping(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    this.draft.set('');
    this.note.set(DEFAULT_NOTE);
    this.submitted.set(false);
    this.typeFailure.set('');
    this.typeKey = null;
    this.typing.set(true);
  }

  protected stopTyping(): void {
    this.typing.set(false);
    this.typeFailure.set('');
  }

  protected onDraft(event: Event): void {
    this.draft.set(event.target instanceof HTMLTextAreaElement ? event.target.value : '');
    this.typeKey = null;
  }

  protected onNote(event: Event): void {
    this.note.set(event.target instanceof HTMLInputElement ? event.target.value : '');
    this.typeKey = null;
  }

  protected async saveText(): Promise<void> {
    this.submitted.set(true);

    const read = this.text();
    if (read.status !== 'ready' || read.extraction.id === null || this.saving()) return;
    if (this.draftError() || this.noteError()) return;

    this.saving.set(true);
    this.typeFailure.set('');
    const key = this.typeKey ?? crypto.randomUUID();
    this.typeKey = key;

    const outcome = await this.extractions.correct(
      this.workspaceSlug(),
      this.documentId(),
      read.extraction.versionNumber,
      { expectedExtractionId: read.extraction.id, text: this.draft(), reason: this.note().trim() },
      key,
    );

    this.saving.set(false);

    if (outcome.status === 'ok') {
      // The example is now one the guide can use, so everything on this view is read again rather than patched.
      this.typing.set(false);
      this.typeKey = null;
      await this.load();
      return;
    }

    this.typeFailure.set(TYPE_FAILURE[outcome.reason]);
    if (outcome.reason === 'conflict') {
      this.typeKey = null;
      void this.reloadText();
    }
  }

  private async reloadText(): Promise<void> {
    const doc = this.document();
    if (!doc) return;
    const read = await this.extractions.get(this.workspaceSlug(), this.documentId(), doc.versionNumber);
    if (read.status === 'ok') this.text.set({ status: 'ready', extraction: read.extraction });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected tone(state: BrandSourceExtractionState): CpStatusPillTone {
    return TONE[state];
  }

  protected fileSize(bytes: number): string {
    if (bytes < 1000) return `${bytes} B`;
    if (bytes < 1000 * 1000) return `${Math.round(bytes / 1000)} KB`;

    return `${(bytes / (1000 * 1000)).toFixed(1)} MB`;
  }

  /** The API's own download route for one version; null while the gateway address is not known. */
  protected downloadUrl(versionNumber: number): string | null {
    return this.documents.versionDownloadUrl(this.workspaceSlug(), this.documentId(), versionNumber);
  }

  /** How a hold reads: which guide, at which of its versions, citing which of ours. */
  protected holdLabel(hold: BrandSourceHold): string {
    return `${hold.holderName ?? 'A style guide'} (v${hold.holderVersionNumber}) cites version ${hold.sourceVersionNumber}`;
  }

  protected use(doc: BrandSourceDocumentDetail): void {
    this.useRequested.emit({ documentId: doc.id, versionNumber: doc.versionNumber });
  }

  protected retry(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    this.state.set({ status: 'loading' });
    this.text.set({ status: 'loading' });
    this.versions.set({ status: 'loading' });
    this.usage.set({ status: 'loading' });

    const outcome = await this.documents.get(this.workspaceSlug(), this.documentId());
    if (outcome.status !== 'ok') {
      // Unknown, another workspace's and removed are one answer, as on the example's own page.
      this.state.set({ status: outcome.status === 'not_found' ? 'missing' : 'error' } as DocumentState);
      return;
    }

    this.state.set({ status: 'ready', document: outcome.document });

    // Their own panels: a history or a usage that will not load costs that card, not the example.
    void this.loadVersions();
    void this.loadUsage();

    const read = await this.extractions.get(this.workspaceSlug(), this.documentId(), outcome.document.versionNumber);
    this.text.set(read.status === 'ok' ? { status: 'ready', extraction: read.extraction } : { status: 'unavailable' });
  }

  private async loadVersions(): Promise<void> {
    const outcome = await this.documents.listVersions(this.workspaceSlug(), this.documentId(), null);
    this.versions.set(
      outcome.status === 'ok' ? { status: 'ready', value: outcome.page.items } : { status: 'unavailable' },
    );
  }

  private async loadUsage(): Promise<void> {
    const outcome = await this.documents.usage(this.workspaceSlug(), this.documentId());
    this.usage.set(outcome.status === 'ok' ? { status: 'ready', value: outcome.usage } : { status: 'unavailable' });
  }
}
