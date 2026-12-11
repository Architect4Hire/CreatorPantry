import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import {
  CpBadgeComponent,
  CpButtonComponent,
  CpFactComponent,
  CpFactsComponent,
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
import { BrandSourceExtraction, BrandSourceExtractionState } from '../../models/brand-source-extraction.models';
import { BrandSourceDocumentService } from '../../services/brand-source-document.service';
import { BrandSourceExtractionService } from '../../services/brand-source-extraction.service';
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
