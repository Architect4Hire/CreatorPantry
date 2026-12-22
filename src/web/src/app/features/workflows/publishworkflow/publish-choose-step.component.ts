import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  CpButtonComponent,
  CpChoiceGroupComponent,
  CpChoiceOption,
  CpFieldComponent,
  CpNoticeComponent,
  CpSkeletonComponent,
} from '@creator-pantry/ui';
import { firstValueFrom } from 'rxjs';

import { CONTENT_BOARD_COLUMN_LABELS, ContentCard, NO_BOARD_FILTERS } from '../../../models/content-board.models';
import { WorkflowResourcePointer, WorkflowRun } from '../../../models/workflow-run.models';
import { ContentBoardService } from '../../../services/content-board.service';
import { WorkflowStepPort } from '../../../shared/workflow-shell/workflow-step-port';
import { cardPointer, runCardId } from './publish-run';

type Read =
  | { readonly status: 'loading' | 'unavailable' }
  | { readonly status: 'ready'; readonly cards: readonly ContentCard[]; readonly nextCursor: string | null };

/** How many cards one read brings. The next page is the same size. */
const PAGE = 25;

/** How close to the bottom of the list, in pixels, the next page is asked for. */
const NEAR_BOTTOM = 64;

/** The most pages a search reads on its own to look past what is loaded, so a long board is not read end to end. */
const MOST_SEARCH_PAGES = 8;

/**
 * "Choose what to publish", the first step of "Plan and publish content" (13A.22).
 *
 * <p><strong>A choice, not a search.</strong> The cards already on the board are offered as a list of answers —
 * one chosen at a time, by keyboard as well as by pointer — and nothing is created here. A run started from a
 * card arrives with that card already chosen.</p>
 *
 * <p><strong>The board can grow, so the list scrolls.</strong> It is read a page at a time and sits in a region of
 * its own height with its own scrollbar; reaching the bottom asks for the next page, and the button there shows a
 * spinner while it is on its way. The button stays for a keyboard or a screen reader, and for a first page too
 * short to scroll.</p>
 *
 * <p><strong>Search narrows by name.</strong> The route has no search of its own, so it narrows the cards read so
 * far; while a name is typed and the board has more, the next pages are read too (a few, not the whole board). The
 * card chosen is kept when the search hides it.</p>
 *
 * <p><strong>Nothing is scheduled by choosing.</strong> The card is pointed at the step, so leaving and coming
 * back keeps it; the time and the booking are the step after next.</p>
 */
@Component({
  selector: 'cp-publish-choose-step',
  standalone: true,
  imports: [
    RouterLink,
    CpButtonComponent,
    CpChoiceGroupComponent,
    CpFieldComponent,
    CpNoticeComponent,
    CpSkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Always present, and outside the busy lines (APP-003): the one place this step says it is still loading, or how many cards a search found. -->
    <p class="cp-sr-only" role="status">{{ read().status === 'loading' ? 'Reading your board…' : searchSentence() }}</p>
    @switch (read().status) {
      @case ('loading') {
        <!-- The board’s cards arriving, as a few lines. -->
        <div aria-busy="true"><cp-skeleton shape="line" [count]="4" /></div>
      }
      @case ('unavailable') {
        <cp-notice tone="error" role="alert">
          Your board couldn’t be read just now.
          <button cpButton type="button" variant="secondary" size="sm" (click)="load()">Try again</button>
        </cp-notice>
      }
      @case ('ready') {
        @if (cards().length === 0) {
          <cp-notice role="note">
            There is nothing on your board yet. Put the work on a card first — that is what gets a time and goes out.
            <a [routerLink]="['/', workspaceSlug(), 'content-board']">Open your board</a>
          </cp-notice>
        } @else {
          <cp-field label="Search cards by name" forId="publish-choose-search">
            <input
              id="publish-choose-search"
              type="search"
              name="search"
              placeholder="Search cards"
              autocomplete="off"
              [value]="query()"
              (input)="search($event)"
            />
          </cp-field>
          @if (options().length === 0) {
            <cp-notice role="note">
              @if (searching()) {
                No cards match “{{ query().trim() }}”.
              } @else {
                No cards to show.
              }
            </cp-notice>
          } @else {
            <div class="list" role="region" aria-label="Cards to choose from" tabindex="0" (scroll)="scrolled($event)">
              <cp-choice-group
                label="Which card goes out"
                idPrefix="publish-choose"
                [options]="options()"
                [value]="picked()"
                (valueChange)="pick($event)"
              />
              @if (moreFailed()) {
                <cp-notice tone="error" role="alert">The next cards couldn’t be read just now.</cp-notice>
              }
              @if (hasMore()) {
                <div class="more">
                  <button cpButton type="button" variant="secondary" [busy]="loadingMore()" (click)="loadMore()">
                    Load more cards
                  </button>
                </div>
              }
            </div>
          }
          @if (hiddenPick()) {
            <p class="cp-muted">The card you chose is not in this list. It is still the one chosen.</p>
          }
          @if (keepFailed()) {
            <cp-notice tone="warning" role="status">
              This workflow couldn’t be pointed at that card just now. Continue will still name it.
            </cp-notice>
          }
        }
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--cp-space-4);
    }

    p {
      margin: 0;
    }

    /* The cards sit in a region of their own height, so a long board scrolls here rather than pushing the step's
       Back and Continue off the screen. It is the smaller of a comfortable height and most of the window. */
    .list {
      display: grid;
      gap: var(--cp-space-3);
      max-height: min(28rem, 60dvh);
      overflow-y: auto;
      overscroll-behavior: contain;
      padding-inline-end: var(--cp-space-2);
    }

    .more {
      display: flex;
      justify-content: center;
    }
  `,
})
export class PublishChooseStepComponent implements OnInit {
  readonly run = input.required<WorkflowRun>();
  readonly workspaceSlug = input.required<string>();

  private readonly board = inject(ContentBoardService);
  private readonly port = inject(WorkflowStepPort);

  protected readonly read = signal<Read>({ status: 'loading' });
  protected readonly keepFailed = signal(false);
  protected readonly query = signal('');
  protected readonly loadingMore = signal(false);
  protected readonly moreFailed = signal(false);

  /** The card chosen here, or the one the run already holds. */
  private readonly chosen = signal<string | null>(null);

  private gone = false;

  /** Which read is the latest, so an answer for an earlier read never replaces a later one. */
  private generation = 0;

  /** The page on its way, so a scroll and a search asking at once share one read. */
  private inflight: Promise<void> | null = null;

  protected readonly searching = computed(() => this.query().trim() !== '');

  protected readonly hasMore = computed(() => {
    const read = this.read();

    return read.status === 'ready' && read.nextCursor !== null;
  });

  protected readonly picked = computed<readonly string[]>(() => {
    const chosen = this.chosen() ?? runCardId(this.run());

    return chosen === null ? [] : [chosen];
  });

  protected readonly cards = computed<readonly ContentCard[]>(() => {
    const read = this.read();

    return read.status === 'ready' ? read.cards : [];
  });

  /** The cards read so far whose name holds what was typed. */
  private readonly shown = computed<readonly ContentCard[]>(() => {
    const needle = this.query().trim().toLocaleLowerCase();

    return needle === ''
      ? this.cards()
      : this.cards().filter((card) => card.title.toLocaleLowerCase().includes(needle));
  });

  protected readonly options = computed<readonly CpChoiceOption[]>(() =>
    this.shown().map((card) => ({
      value: card.id,
      label: card.title,
      hint: this.where(card),
      example: card.descriptionPreview ?? undefined,
    })),
  );

  /** True while the card chosen is not among those listed: the search is hiding it, or its page is not read yet. */
  protected readonly hiddenPick = computed(() => {
    const chosen = this.picked()[0];

    return chosen !== undefined && !this.shown().some((card) => card.id === chosen);
  });

  /** What a search found, said once and politely to a screen reader. Empty while nothing is typed. */
  protected readonly searchSentence = computed(() => {
    if (!this.searching()) return '';

    const count = this.shown().length;
    const more = this.hasMore() ? ' so far' : '';

    return `${count} ${count === 1 ? 'card matches' : 'cards match'}${more}.`;
  });

  private readonly pointer = computed<WorkflowResourcePointer | null>(() => {
    const chosen = this.picked()[0];

    return chosen === undefined ? null : cardPointer(chosen);
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => (this.gone = true));

    // Choosing writes nothing of its own: the pointer on the run is all this step keeps.
    const unregister = this.port.register({
      unsaved: signal(false).asReadonly(),
      flush: () => Promise.resolve(true),
      draft: this.pointer,
      results: computed(() => {
        const pointer = this.pointer();

        return pointer === null ? [] : [pointer];
      }),
      ready: computed(() => this.pointer() !== null),
    });
    destroyRef.onDestroy(unregister);
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const slug = this.workspaceSlug();
    const generation = ++this.generation;
    this.inflight = null;
    this.read.set({ status: 'loading' });
    this.loadingMore.set(false);
    this.moreFailed.set(false);

    const outcome = await firstValueFrom(this.board.list(slug, NO_BOARD_FILTERS, null, null, PAGE));
    if (this.gone || slug !== this.workspaceSlug() || generation !== this.generation) return;

    this.read.set(
      outcome.status === 'found'
        ? { status: 'ready', cards: outcome.page.items, nextCursor: outcome.page.nextCursor }
        : { status: 'unavailable' },
    );
  }

  /** The next page, added to the end of the list. Asked twice at once, it is read once. */
  protected loadMore(): Promise<void> {
    const read = this.read();
    if (this.inflight !== null) return this.inflight;
    if (read.status !== 'ready' || read.nextCursor === null) return Promise.resolve();

    const slug = this.workspaceSlug();
    const generation = this.generation;
    this.loadingMore.set(true);
    this.moreFailed.set(false);

    const reading = this.readNext(slug, generation, read.nextCursor).finally(() => {
      if (this.inflight === reading) this.inflight = null;
    });
    this.inflight = reading;

    return reading;
  }

  protected search(event: Event): void {
    const target = event.target;
    this.query.set(target instanceof HTMLInputElement ? target.value : '');

    void this.readOnForSearch();
  }

  /** Reaching the bottom of the list asks for the next page. */
  protected scrolled(event: Event): void {
    const list = event.target;
    if (!(list instanceof HTMLElement) || !this.hasMore()) return;

    if (list.scrollHeight - list.scrollTop - list.clientHeight <= NEAR_BOTTOM) void this.loadMore();
  }

  /** Where the card stands and when it is planned for, in a line under its name. */
  protected where(card: ContentCard): string {
    const column = CONTENT_BOARD_COLUMN_LABELS[card.column];

    return card.plannedDate === null ? column : `${column} · planned for ${card.plannedDate}`;
  }

  protected pick(value: readonly string[]): void {
    const cardId = value[value.length - 1] ?? null;
    if (cardId === null || cardId === this.chosen()) return;

    this.chosen.set(cardId);
    this.keepFailed.set(false);

    const card = this.cards().find((candidate) => candidate.id === cardId);
    this.port.announce(card === undefined ? 'Card chosen.' : `Chosen: “${card.title}”. Nothing is scheduled yet.`);

    void this.port.keepDraft(cardPointer(cardId)).then((kept) => {
      if (!this.gone) this.keepFailed.set(!kept);
    });
  }

  private async readNext(slug: string, generation: number, cursor: string): Promise<void> {
    const outcome = await firstValueFrom(this.board.list(slug, NO_BOARD_FILTERS, null, cursor, PAGE));
    if (this.gone || slug !== this.workspaceSlug() || generation !== this.generation) return;

    this.loadingMore.set(false);
    const read = this.read();

    if (outcome.status === 'cursor_expired') {
      // The board moved under the cursor: start the list again rather than guess where it left off.
      void this.load();
    } else if (outcome.status === 'found' && read.status === 'ready') {
      const seen = new Set(read.cards.map((card) => card.id));
      const added = outcome.page.items.filter((card) => !seen.has(card.id));
      this.read.set({ status: 'ready', cards: [...read.cards, ...added], nextCursor: outcome.page.nextCursor });
    } else {
      this.moreFailed.set(true);
    }
  }

  /** While a name is typed and the board has more, reads on — a few pages at most — so a card further down is found. */
  private async readOnForSearch(): Promise<void> {
    for (let page = 0; page < MOST_SEARCH_PAGES; page += 1) {
      if (this.gone || !this.searching() || !this.hasMore() || this.moreFailed()) return;

      await this.loadMore();
    }
  }
}
