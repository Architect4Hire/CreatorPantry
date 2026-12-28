import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  WritableSignal,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  CpButtonComponent,
  CpCardComponent,
  CpCardGridComponent,
  CpEmptyStateComponent,
  CpNoticeComponent,
  CpPageBodyComponent,
  CpPageHeadComponent,
  CpSearchFieldComponent,
  CpSkeletonComponent,
  CpStatusPillComponent,
  CpTopicCardComponent,
} from '@creator-pantry/ui';
import { combineLatest, map } from 'rxjs';

import { ConfirmService } from '../../core/confirm.service';
import {
  CONTENT_PIPELINE_STEPS,
  CONTENT_PIPELINE_STEP_COUNT,
  ContentPipelineDraft,
  FIRST_CONTENT_PIPELINE_STEP,
  contentPipelineStepIndex,
  isContentPipelineDraftEmpty,
} from '../../models/content-pipeline.models';
import { LongFormDraftStatus, LongFormDraftSummary, LongFormKind } from '../../models/long-form-draft.models';
import {
  LONG_FORM_PIPELINE_STEPS,
  LongFormPipelineStepSlug,
  longFormPipelineStepIndex,
} from '../../models/long-form-pipeline.models';
import {
  WorkflowDefinitionSummary,
  WorkflowRunSummary,
  WorkflowRunSummaryPage,
  WorkspaceRoleName,
  attentionReasonText,
} from '../../models/workflow-hub.models';
import { ContentPipelineDraftOwner, ContentPipelineDraftService } from '../../services/content-pipeline-draft.service';
import { LongFormDraftService } from '../../services/long-form-draft.service';
import { WorkflowHubService } from '../../services/workflow-hub.service';
import { WorkflowRunService } from '../../services/workflow-run.service';
import { WorkspaceMembershipService } from '../../services/workspace-membership.service';
import { LIST_BATCH_SIZE, matchesWords, searchWords } from '../../shared/list-filter/list-filter';
import { ListFilterComponent } from '../../shared/list-filter/list-filter.component';
import { HANDOFF_ROUTES } from '../../shared/use-this-in/handoff-destinations';
import { LONG_FORM_DEFINITION_KEY, longFormLink } from '../../shared/workflow-shell/workflow-journeys';
import { continueRunState } from '../../shared/workflow-shell/workflow-continue';

/**
 * How many rows "Needs attention" and "Recent outcomes" show before "Show more", and how many runs the hub asks the
 * server for at a time. "Continue where you left off" grows by `LIST_BATCH_SIZE` instead, with "Load more" in its filter.
 */
export const WORKFLOWS_HUB_ROWS = 5;

/** How many runs "Pick up where you left off" shows before "See all": the last few, not a list to work through. */
export const WORKFLOWS_HUB_STRIP_ROWS = 3;

/** How far back the long-form read looks: the workspace's most recently changed pieces. */
const LONG_FORM_LOOKBACK = 20;

// The catalogue's blog-and-newsletter workflow opens the long-form writer as built (LF.6.3); one constant, shared
// with a finished run's "What next?", so the two always send a creator to the same page.
export { LONG_FORM_DEFINITION_KEY } from '../../shared/workflow-shell/workflow-journeys';

const LONG_FORM_KINDS: Readonly<Record<LongFormKind, string>> = {
  BlogArticle: 'Blog article',
  NewsletterIssue: 'Newsletter issue',
};

/** Where in the workspace each prerequisite's page is, said as the link that goes there. */
const NEED_LINKS: Readonly<Record<string, string>> = {
  brand: 'Open brand settings',
  recipes: 'Open your recipes',
  dam: 'Open your pictures',
  'content-board': 'Open your board',
};

/** The headings the goals are filed under, so like work sits together rather than where the catalogue left it. */
export type GoalGroupId = 'recipes' | 'pictures' | 'posts' | 'planning' | 'brand' | 'other';

/** The groups, in the order the page shows them. */
const GOAL_GROUPS: readonly { readonly id: GoalGroupId; readonly heading: string }[] = [
  { id: 'recipes', heading: 'Recipes' },
  { id: 'pictures', heading: 'Pictures' },
  { id: 'posts', heading: 'Writing and posts' },
  { id: 'planning', heading: 'Planning' },
  { id: 'brand', heading: 'Your brand' },
  { id: 'other', heading: 'More you can do' },
];

/**
 * Where each goal sits on the hub, by card id: a catalogue workflow's key, or a local journey's id. The hub's own
 * presentation, not the catalogue's — a shipped definition is frozen, and moving a card is no new version of it.
 * A key not listed here (a workflow the server added since) goes under "More you can do", in the server's order.
 */
const GOAL_PLACES: Readonly<Record<string, { readonly group: GoalGroupId; readonly rank: number }>> = {
  'recipe.create': { group: 'recipes', rank: 10 },
  'quick-recipe': { group: 'recipes', rank: 20 },
  'recipe.improve': { group: 'recipes', rank: 30 },
  'recipe.test-and-approve': { group: 'recipes', rank: 40 },
  'images.create': { group: 'pictures', rank: 10 },
  'images.recipe': { group: 'pictures', rank: 15 },
  'assets.organize': { group: 'pictures', rank: 20 },
  'content-pipeline': { group: 'posts', rank: 10 },
  [LONG_FORM_DEFINITION_KEY]: { group: 'posts', rank: 20 },
  'social.create': { group: 'posts', rank: 30 },
  'publishing.plan-and-publish': { group: 'planning', rank: 10 },
  'planning.day-and-week': { group: 'planning', rank: 20 },
  'brand.voice': { group: 'brand', rank: 10 },
};

export interface GoalGroup {
  readonly id: GoalGroupId;
  readonly heading: string;
  readonly cards: readonly GoalCard[];
}

/** A read the hub makes, as it stands: not answered yet, answered, or not answerable right now. */
type Read<T> =
  { readonly state: 'loading' } | { readonly state: 'read'; readonly value: T } | { readonly state: 'unavailable' };

type Phase = 'loading' | 'unavailable' | 'not_found' | 'ready';

/** The three lists of runs the hub reads, each its own page of the server's. */
export type HubRunView = 'mine' | 'attention' | 'completed';

/** The lists that grow by "Show more". The one that does not, "mine", is paged by its filter's footer. */
type ShownView = Exclude<HubRunView, 'mine'>;

/** A part of the page that can be read again on its own. */
export type HubSection = 'continue' | 'attention' | 'outcomes' | 'definitions';

export interface HubRow {
  readonly id: string;
  /** What the work is for, in the workflow's own words. */
  readonly goal: string;
  /** The creator's own name for it, when it is not just the goal again. */
  readonly title: string | null;
  readonly detail: string;
  readonly lines: readonly string[];
  readonly when: string;
  readonly at: number;
  readonly link: readonly string[];
  readonly action: string;
  readonly actionLabel: string;
  /** A workflow run's id, so its row can stop it here. Absent on work kept elsewhere (long-form, this device). */
  readonly runId?: string;
  /** The Stop control's accessible name, naming which run it stops. */
  readonly stopLabel?: string;
  /** Navigation state for the link: a run opened from here opens on its step, not on "Pick up where you left off". */
  readonly state?: Record<string, string>;
}

interface GoalLink {
  readonly label: string;
  readonly ariaLabel: string;
  readonly link: readonly string[];
  readonly queryParams?: Readonly<Record<string, string>>;
  readonly primary: boolean;
}

interface GoalNeed {
  readonly message: string;
  readonly link: readonly string[] | null;
  readonly linkText: string;
}

export interface GoalCard {
  readonly id: string;
  readonly goal: string;
  readonly description: string;
  readonly outcome: string;
  /**
   * Anything true of this journey that a creator should know *before* they start it rather than discover
   * part-way through. Left out where there is nothing to say, which is almost every card.
   */
  readonly caveat?: string;
  /** A catalogue workflow is started as a run; a journey with a page of its own is opened. */
  readonly start:
    { readonly kind: 'run'; readonly key: string } | { readonly kind: 'links'; readonly links: readonly GoalLink[] };
  readonly canStart: boolean;
  readonly roleNote: string | null;
  readonly needs: readonly GoalNeed[];
}

/** The step a long-form piece is at, for telling a creator where they left it. */
function longFormStepFor(status: LongFormDraftStatus): LongFormPipelineStepSlug {
  switch (status) {
    case 'Draft':
      return 'outline';
    case 'Outlined':
    case 'Writing':
      return 'write';
    default:
      return 'review';
  }
}

function time(iso: string): number {
  const at = new Date(iso).getTime();
  return Number.isNaN(at) ? 0 : at;
}

function whenText(iso: string, style: 'day' | 'dayTime' = 'dayTime'): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat(
    undefined,
    style === 'day' ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' },
  ).format(at);
}

/**
 * What to call one guided run where several are listed together (AU.6.3, as the dashboard's `runName`, AU.4.1). A
 * run nobody named is titled after its goal, so three runs of one workflow were three links all called "Continue
 * “Create a recipe”". Where the title is only the goal, the step the run is on is what tells it from its siblings;
 * the run summary names no record it is about, so nothing is made up beyond that.
 */
function runName(run: WorkflowRunSummary): string {
  if (run.title.trim() !== run.goal.trim()) return `“${run.title}”`;

  const step = (run.nextStepTitle ?? run.currentStepTitle)?.trim() ?? '';
  return step === '' ? run.goal : `${run.goal} — ${step}`;
}

/** A run link's accessible name: what it does, which run, and when — so two runs on one step are still two links. */
function runLinkLabel(
  action: string,
  run: WorkflowRunSummary,
  when: string,
  whenWord: 'last saved' | 'finished',
): string {
  return when === '' ? `${action} ${runName(run)}` : `${action} ${runName(run)}, ${whenWord} ${when}`;
}

/** Who may start something that needs `role`, in words. */
function roleNote(role: WorkspaceRoleName): string {
  switch (role) {
    case 'Owner':
      return 'Only an Owner of this workspace can start this.';
    case 'Editor':
      return 'Only an Editor or Owner of this workspace can start this.';
    default:
      return 'Only a Contributor, Editor or Owner of this workspace can start this. You have view-only access here.';
  }
}

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The Workflow Hub (13A.13): what the creator was doing, what needs a look, what they can set out to do, and what
 * they finished. A detail page about the workspace's work, in the dashboard's pattern — topic cards that each stand or
 * fail on their own, and a grid of goals.
 *
 * <p><strong>Continue where you left off</strong> is the creator's own work in progress, wherever it is kept: their
 * guided runs (the server's), the workspace's long-form pieces (the server's), and the Content Pipeline run this
 * device keeps, by workspace and membership. Newest first, whichever it is.</p>
 *
 * <p><strong>What do you want to accomplish?</strong> is the workspace's workflows as the server offers them —
 * started as a run in the shared shell, except "Write a blog post or newsletter", which opens the long-form writer as
 * built (LF.6.3) — and the two journeys with pages of their own. A workflow not built yet is not shown. One that this
 * reader cannot start says who can, or what it needs first and where to sort it out: a card never offers a Start that
 * a start would refuse.</p>
 *
 * <p>Each section reads its own data and says so when it cannot; only not knowing the creator's memberships stops the
 * page. An unknown workspace and one this creator is not in answer alike.</p>
 */
@Component({
  selector: 'cp-workflows-hub',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    CpButtonComponent,
    CpCardComponent,
    CpCardGridComponent,
    CpEmptyStateComponent,
    CpNoticeComponent,
    CpPageBodyComponent,
    CpPageHeadComponent,
    CpSearchFieldComponent,
    CpSkeletonComponent,
    CpStatusPillComponent,
    CpTopicCardComponent,
    ListFilterComponent,
  ],
  templateUrl: './workflows-hub.component.html',
  styleUrl: './workflows-hub.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkflowsHubComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly memberships = inject(WorkspaceMembershipService);
  private readonly hub = inject(WorkflowHubService);
  private readonly runs = inject(WorkflowRunService);
  private readonly confirmer = inject(ConfirmService);
  private readonly drafts = inject(ContentPipelineDraftService);
  private readonly longFormDrafts = inject(LongFormDraftService);
  private readonly injector = inject(Injector);

  private readonly continueCard = viewChild<CpTopicCardComponent>('continueCard');
  private readonly attentionCard = viewChild<CpTopicCardComponent>('attentionCard');
  private readonly outcomesCard = viewChild<CpTopicCardComponent>('outcomesCard');
  private readonly goalsHeading = viewChild<ElementRef<HTMLElement>>('goalsHeading');

  readonly workspaceSlug = signal('');

  protected readonly definitions = signal<Read<readonly WorkflowDefinitionSummary[]>>({ state: 'loading' });
  protected readonly mine = signal<Read<WorkflowRunSummaryPage>>({ state: 'loading' });
  protected readonly attention = signal<Read<WorkflowRunSummaryPage>>({ state: 'loading' });
  protected readonly finished = signal<Read<WorkflowRunSummaryPage>>({ state: 'loading' });
  protected readonly longForm = signal<Read<readonly LongFormDraftSummary[]>>({ state: 'loading' });

  /** The Content Pipeline run this device keeps for this owner, and the context it is on. */
  private readonly kept = signal<{ readonly draft: ContentPipelineDraft; readonly contextId: string | null } | null>(
    null,
  );
  protected readonly discarded = signal(false);

  protected readonly query = signal('');
  /** What the creator typed to narrow "Continue where you left off", which has its own search. */
  protected readonly continueQuery = signal('');
  /** How many of the rows of "Continue where you left off" are on show; "Load more" adds ten. */
  protected readonly continueShown = signal(LIST_BATCH_SIZE);
  /** How many rows each of the other lists shows; "Show more" adds five. */
  protected readonly shown: Readonly<Record<ShownView, WritableSignal<number>>> = {
    attention: signal(WORKFLOWS_HUB_ROWS),
    completed: signal(WORKFLOWS_HUB_ROWS),
  };
  /** "See all" is open: the whole of the work in progress, searchable and paged, in place of the last few. */
  protected readonly continueAllOpen = signal(false);
  /** "Review" is open: the runs that need a look, listed in their own card. */
  protected readonly attentionOpen = signal(false);
  protected readonly loadingMore = signal<HubRunView | null>(null);
  /** The list whose next page could not be read, said beside its Show more. */
  protected readonly moreProblem = signal<HubRunView | null>(null);
  /** Sections being read again: their notice stays, saying so, until the answer comes. */
  protected readonly retrying = signal<ReadonlySet<HubSection>>(new Set());
  protected readonly starting = signal<string | null>(null);
  protected readonly startProblems = signal<Readonly<Record<string, string>>>({});
  /** The run being stopped from its row, and why the last stop did not go through. */
  protected readonly stoppingRun = signal<string | null>(null);
  protected readonly stopProblem = signal<string | null>(null);
  /** Said once, offscreen, after a row's run is stopped: the row is gone, so nothing on screen says it. */
  protected readonly stoppedWords = signal('');

  /** The owner whose reads are in hand, so the same one is not asked for twice and a late answer is not believed. */
  private readKey: string | null = null;
  private readonly startKeys = new Map<string, string>();

  private readonly membership = computed(() => {
    const state = this.memberships.state();
    if (state.status !== 'ready') return null;
    return state.memberships.find((entry) => entry.workspaceSlug === this.workspaceSlug()) ?? null;
  });

  readonly phase = computed<Phase>(() => {
    const state = this.memberships.state();
    if (state.status === 'loading') return 'loading';
    if (state.status === 'error') return 'unavailable';
    return this.membership() === null ? 'not_found' : 'ready';
  });

  readonly viewOnly = computed(() => this.membership()?.role === 'Viewer');

  // ---- Continue where you left off ----

  readonly continueRows = computed<readonly HubRow[]>(() => {
    const rows: HubRow[] = [];
    const slug = this.workspaceSlug();

    const mine = this.mine();
    if (mine.state === 'read') {
      for (const run of mine.value.items) {
        const done = run.completedStepCount + run.skippedStepCount;
        const when = whenText(run.updatedAt);
        rows.push({
          id: `run:${run.id}`,
          goal: run.goal,
          title: run.title !== run.goal ? run.title : null,
          detail: run.nextStepTitle
            ? `Next: ${run.nextStepTitle} · ${done} of ${run.stepCount} steps done`
            : 'Every step is done. Finish when you’re ready.',
          lines: [],
          when,
          at: time(run.updatedAt),
          link: ['/', slug, 'workflows', 'runs', run.id],
          state: continueRunState(run.id),
          action: 'Continue',
          actionLabel: runLinkLabel('Continue', run, when, 'last saved'),
          runId: run.id,
          stopLabel: runLinkLabel('Stop', run, when, 'last saved'),
        });
      }
    }

    const longForm = this.longForm();
    if (longForm.state === 'read') {
      for (const piece of longForm.value.filter((p) => p.status !== 'Accepted' && p.status !== 'NeedsReview')) {
        const kind = LONG_FORM_KINDS[piece.kind];
        const step = LONG_FORM_PIPELINE_STEPS[longFormPipelineStepIndex(longFormStepFor(piece.status))]!.label;
        rows.push({
          id: `long-form:${piece.id}`,
          goal: 'Write a blog post or newsletter',
          title: kind,
          detail: `On ${step}`,
          lines: [],
          when: whenText(piece.updatedAt),
          at: time(piece.updatedAt),
          link: this.longFormPieceLink(piece),
          action: 'Continue',
          actionLabel: `Continue the ${kind.toLowerCase()} on ${step}`,
        });
      }
    }

    const kept = this.kept();
    if (kept) {
      const index = Math.max(0, contentPipelineStepIndex(kept.draft.furthestStep));
      const step = CONTENT_PIPELINE_STEPS[index];
      rows.push({
        id: 'content-pipeline',
        goal: 'Make a picture and posts from one idea',
        title: null,
        detail: `${step.label} · step ${index + 1} of ${CONTENT_PIPELINE_STEP_COUNT} · kept on this device`,
        lines: [],
        when: kept.draft.savedAt ? whenText(kept.draft.savedAt) : '',
        at: kept.draft.savedAt ? time(kept.draft.savedAt) : 0,
        link: this.pipelineLink(step.slug),
        action: 'Continue',
        actionLabel: 'Continue making a picture and posts',
      });
    }

    return rows.sort((a, b) => b.at - a.at);
  });

  /** The newest few runs, which is all the strip shows until the creator asks for the rest. */
  readonly continueStrip = computed(() => this.continueRows().slice(0, WORKFLOWS_HUB_STRIP_ROWS));

  /** There is more in progress than the strip shows, here or on the server, so "See all" has something to open. */
  readonly continueMore = computed(
    () => this.continueRows().length > WORKFLOWS_HUB_STRIP_ROWS || this.continueHasMore(),
  );

  /** The whole list is on show: asked for, and still more than the strip would hold. */
  readonly continueExpanded = computed(() => this.continueAllOpen() && this.continueMore());

  /** What "See all" says: how many there are, or that there are more than are read yet. */
  readonly continueAllLabel = computed(() => {
    const count = this.continueRows().length;
    return this.continueHasMore() ? 'See all in progress' : `See all ${count} in progress`;
  });

  private readonly continueWords = computed(() => searchWords(this.continueQuery()));

  /** A search is on, so what is paged is what matches rather than everything in hand. */
  readonly continueFiltering = computed(() => this.continueWords().length > 0);

  /**
   * The rows in hand that hold every word searched for — all of them while nothing is typed. Searched on what a row
   * says: its work, name, step and date.
   */
  readonly continueMatches = computed(() => {
    const words = this.continueWords();
    return this.continueRows().filter((row) =>
      matchesWords(`${row.goal} ${row.title ?? ''} ${row.detail} ${row.when}`, words),
    );
  });

  /** The matches on show: the first batch of them, and ten more for each "Load more". */
  readonly continueVisible = computed(() => this.continueMatches().slice(0, this.continueShown()));

  /** The server has runs the hub has not read yet, which "Load more" reads when the rows in hand run out. */
  readonly continueHasMore = computed(() => {
    const page = this.mine();
    return page.state === 'read' && page.value.nextCursor !== null;
  });

  /** Offered whenever there is work to search, so the creator never has to wonder where it went at one row or ten. */
  readonly continueSearchable = computed(() => this.continueRows().length > 0);

  /** The one announcement of what the search found, including nothing. */
  readonly continueMatchText = computed(() => {
    if (!this.continueFiltering()) return '';
    const found = this.continueMatches().length;
    const said = found === 0 ? 'Nothing matches that.' : `${found} of ${this.continueRows().length} match.`;
    // The runs are read a page at a time, so a search cannot see what has not been read yet. Said, not hidden.
    const page = this.mine();
    const unread = page.state === 'read' && page.value.nextCursor !== null;
    return unread ? `${said} Only the work loaded so far is searched.` : said;
  });

  /** Some of the creator's work in progress could not be read. */
  readonly continueDegraded = computed(
    () => this.mine().state === 'unavailable' || this.longForm().state === 'unavailable',
  );

  // ---- Needs attention ----

  readonly attentionRows = computed<readonly HubRow[]>(() => {
    const rows: HubRow[] = [];
    const slug = this.workspaceSlug();
    const me = this.membership()?.membershipId ?? null;

    const attention = this.attention();
    if (attention.state === 'read') {
      for (const run of attention.value.items) {
        const theirs =
          run.owner.membershipId !== me
            ? `Started by ${run.owner.displayName ?? 'someone who has left the workspace'}.`
            : null;
        const when = whenText(run.updatedAt);
        rows.push({
          id: `run:${run.id}`,
          goal: run.goal,
          title: run.title !== run.goal ? run.title : null,
          detail: theirs ?? '',
          lines: run.attentionReasons.map(attentionReasonText),
          when,
          at: time(run.updatedAt),
          link: ['/', slug, 'workflows', 'runs', run.id],
          state: continueRunState(run.id),
          action: 'Open',
          actionLabel: runLinkLabel('Open', run, when, 'last saved'),
        });
      }
    }

    const longForm = this.longForm();
    if (longForm.state === 'read') {
      for (const piece of longForm.value.filter((p) => p.status === 'NeedsReview')) {
        const kind = LONG_FORM_KINDS[piece.kind];
        rows.push({
          id: `long-form:${piece.id}`,
          goal: 'Write a blog post or newsletter',
          title: kind,
          detail: '',
          lines: ['Something it was written from has changed since you accepted it. It needs your review.'],
          when: whenText(piece.updatedAt),
          at: time(piece.updatedAt),
          link: this.longFormPieceLink(piece),
          action: 'Open',
          actionLabel: `Open the ${kind.toLowerCase()} that needs your review`,
        });
      }
    }

    return rows;
  });

  /** What the notice says in place of the card: how many runs need a look, and that there may be more unread. */
  readonly attentionSentence = computed(() => {
    const count = this.attentionRows().length;
    const page = this.attention();
    const unread = page.state === 'read' && page.value.nextCursor !== null;
    if (unread) return `More than ${count} ${count === 1 ? 'run needs' : 'runs need'} a look.`;
    return count === 1 ? '1 run needs a look.' : `${count} runs need a look.`;
  });

  readonly attentionVisible = computed(() => this.attentionRows().slice(0, this.shown.attention()));

  readonly attentionHasMore = computed(() => this.hasMore('attention', this.attentionRows().length));

  readonly attentionDegraded = computed(
    () => this.attention().state === 'unavailable' || this.longForm().state === 'unavailable',
  );

  // ---- Recent outcomes ----

  readonly outcomeRows = computed<readonly HubRow[]>(() => {
    const read = this.finished();
    if (read.state !== 'read') return [];
    const slug = this.workspaceSlug();
    return read.value.items.map((run) => {
      const when = whenText(run.completedAt ?? run.updatedAt, 'day');
      return {
        id: `run:${run.id}`,
        goal: run.goal,
        title: run.title !== run.goal ? run.title : null,
        detail: '',
        lines: [],
        when,
        at: time(run.completedAt ?? run.updatedAt),
        link: ['/', slug, 'workflows', 'runs', run.id],
        action: 'See what you made',
        actionLabel: runLinkLabel('See what you made with', run, when, 'finished'),
      };
    });
  });

  readonly outcomesVisible = computed(() => this.outcomeRows().slice(0, this.shown.completed()));

  readonly outcomesHasMore = computed(() => this.hasMore('completed', this.outcomeRows().length));

  // ---- What do you want to accomplish? ----

  readonly goalCards = computed<readonly GoalCard[]>(() => {
    const slug = this.workspaceSlug();
    const viewOnly = this.viewOnly();
    const cards: GoalCard[] = [];

    const read = this.definitions();
    if (read.state === 'read') {
      for (const definition of read.value.filter((d) => d.available)) {
        const needs = definition.waitingFor.map((need) => ({
          message: need.message,
          link: need.route === null ? null : ['/', slug, ...need.route.split('/')],
          linkText: (need.route && NEED_LINKS[need.route]) || 'Open',
        }));
        const base = {
          id: definition.key,
          goal: definition.goal,
          description: definition.description,
          outcome: definition.expectedOutcome,
          canStart: definition.canStart,
          roleNote: definition.neededRole ? roleNote(definition.neededRole) : null,
          needs,
        };

        cards.push(
          definition.key === LONG_FORM_DEFINITION_KEY
            ? {
                ...base,
                // One primary action, like every other card. The two it had — "from a recipe" and "from a
                // brief" — opened the same page and differed only in which field took focus, so they asked the
                // creator to decide something before the journey had told them anything, for no difference in
                // what happened next. A piece starts from one recipe; the brief field is still on that first
                // step for a piece that has no recipe behind it.
                start: {
                  kind: 'links',
                  links: [
                    {
                      label: 'Start',
                      ariaLabel: 'Start a blog post or newsletter',
                      link: this.longFormLink(),
                      queryParams: { from: 'recipe' },
                      primary: true,
                    },
                  ],
                },
              }
            : { ...base, start: { kind: 'run', key: definition.key } },
        );
      }
    }

    // The two journeys with pages of their own, and no catalogue entry: shown however the catalogue read went.
    const local = { canStart: !viewOnly, roleNote: viewOnly ? roleNote('Contributor') : null, needs: [] };
    cards.push(
      {
        id: 'content-pipeline',
        goal: 'Make a picture and posts from one idea',
        description: 'From an idea to a picture and the posts that go out with it, one step at a time.',
        outcome: 'A picture and a post for each of your channels, ready for your board.',
        // Said before Start, not only on the card that offers to continue: the idea, the channel, the day and
        // the picture are kept in the workspace, but wording typed and not yet sent is this device's alone, and
        // a creator who moves to another one would find it gone without having been told.
        caveat:
          'The run itself is kept in your workspace. Wording you have typed but not yet sent stays on this device.',
        start: {
          kind: 'links',
          links: [
            {
              label: 'Start',
              ariaLabel: 'Start making a picture and posts',
              link: this.pipelineLink(FIRST_CONTENT_PIPELINE_STEP),
              primary: true,
            },
          ],
        },
        ...local,
      },
      {
        id: 'quick-recipe',
        goal: 'Draft a recipe from a dish name',
        description: 'Name a dish, and get a draft recipe and a lead picture for it, saved together.',
        outcome: 'A draft recipe with its picture in your library, ready to work on.',
        start: {
          kind: 'links',
          links: [
            {
              label: 'Start',
              ariaLabel: 'Start drafting a recipe from a dish name',
              link: ['/', slug, 'workflows', 'quick-recipe'],
              primary: true,
            },
          ],
        },
        ...local,
      },
    );

    return cards;
  });

  readonly shownGoals = computed(() => {
    const words = searchWords(this.query());
    if (words.length === 0) return this.goalCards();
    return this.goalCards().filter((card) => {
      const text = `${card.goal} ${card.description} ${card.outcome}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  });

  /**
   * The goals on show, filed under their headings and ranked within each. Each group is its own list, so a
   * group is never split across the foot of one column and the head of the next. A group with nothing in it — none
   * of its workflows offered, or none matching the search — is not shown.
   */
  readonly goalGroups = computed<readonly GoalGroup[]>(() => {
    const shown = this.shownGoals();
    const rank = (card: GoalCard) => GOAL_PLACES[card.id]?.rank ?? Number.MAX_SAFE_INTEGER;
    return GOAL_GROUPS.map((group) => ({
      ...group,
      // A stable sort, so cards with no rank keep the server's order.
      cards: shown
        .filter((card) => (GOAL_PLACES[card.id]?.group ?? 'other') === group.id)
        .sort((a, b) => rank(a) - rank(b)),
    })).filter((group) => group.cards.length > 0);
  });

  readonly matchText = computed(() => {
    if (this.query().trim() === '') return '';
    const shown = this.shownGoals().length;
    return shown === 0 ? 'Nothing matches that.' : `${shown} of ${this.goalCards().length} shown.`;
  });

  // ---- First use ----

  /** Everything is read, and there is nothing in progress, needing a look, or finished: a creator new to this. */
  readonly firstUse = computed(() => {
    const reads = [this.mine(), this.attention(), this.finished()];
    const longForm = this.longForm();
    if (reads.some((read) => read.state !== 'read')) return false;
    if (!this.viewOnly() && longForm.state !== 'read') return false;
    return this.continueRows().length === 0 && this.attentionRows().length === 0 && this.outcomeRows().length === 0;
  });

  /** Still finding out what the creator has in progress. */
  readonly checking = computed(() =>
    [this.mine(), this.attention(), this.finished()].some((read) => read.state === 'loading'),
  );

  /** Whether the work-in-progress cards have anything to show yet: what the skeleton in their place waits for. */
  readonly workInProgressShown = computed(
    () =>
      !this.firstUse() &&
      (this.continueRows().length > 0 ||
        this.continueDegraded() ||
        this.attentionRows().length > 0 ||
        this.attentionDegraded()),
  );

  /**
   * The one thing said while part of the page is still on its way (AU.6.3). What shows is the shape of what is
   * coming, so a screen reader hears this once instead, from a region that is always there.
   */
  readonly loadingWords = computed(() => {
    if (this.phase() === 'loading') return 'Loading your workflows…';
    if (this.phase() !== 'ready') return '';

    // Each part still on its way, under the same conditions that draw its skeleton.
    const parts = [
      this.checking() && !this.workInProgressShown() ? 'Checking what you have in progress…' : '',
      this.definitions().state === 'loading' ? 'Loading what you can do…' : '',
    ];
    return parts.filter((part) => part !== '').join(' ');
  });

  /** Skeleton places, by count, for the shapes drawn while the page loads. */
  protected readonly goalPlaces = [0, 1, 2] as const;

  constructor() {
    void this.memberships.ensureLoaded();

    combineLatest(this.ancestors().map((node) => node.paramMap))
      .pipe(
        map((maps) => maps.map((params) => params.get('workspaceSlug')).find((value) => !!value) ?? null),
        takeUntilDestroyed(),
      )
      .subscribe((slug) => {
        if (slug === null) throw new Error('WorkflowsHubComponent route is missing a workspaceSlug segment.');
        if (slug === this.workspaceSlug()) return;

        // Nothing of the previous workspace may still be showing while the next one is read.
        this.workspaceSlug.set(slug);
        this.reset();
      });

    // Read once the memberships say who is asking — which is also what reads again for another workspace, or for
    // someone else signed in on this browser.
    effect(() => {
      const membership = this.membership();
      if (membership === null) return;
      const key = `${membership.workspaceId}.${membership.membershipId}`;
      if (key === this.readKey) return;

      this.readKey = key;
      this.readAll(this.workspaceSlug(), key, membership.role === 'Viewer', {
        workspaceId: membership.workspaceId,
        membershipId: membership.membershipId,
      });
    });
  }

  protected retryMemberships(): void {
    void this.memberships.load();
  }

  /**
   * Reads one section again. Its notice stays — saying it is trying again — until the answer comes, so the button
   * pressed is never pulled out from under the keyboard; then focus goes to the section's heading.
   */
  protected async retrySection(section: HubSection): Promise<void> {
    if (this.retrying().has(section)) return;
    this.retrying.update((set) => new Set([...set, section]));

    const slug = this.workspaceSlug();
    const key = this.readKey;
    const longFormToo = this.longForm().state === 'unavailable' && !this.viewOnly();
    const reads: Promise<void>[] = [];
    switch (section) {
      case 'definitions':
        reads.push(this.readDefinitions(slug, key, { keep: true }));
        break;
      case 'continue':
        if (this.mine().state === 'unavailable') reads.push(this.readRuns(slug, key, 'mine', { keep: true }));
        if (longFormToo) reads.push(this.readLongForm(slug, key, { keep: true }));
        break;
      case 'attention':
        if (this.attention().state === 'unavailable') reads.push(this.readRuns(slug, key, 'attention', { keep: true }));
        if (longFormToo) reads.push(this.readLongForm(slug, key, { keep: true }));
        break;
      case 'outcomes':
        if (this.finished().state === 'unavailable') reads.push(this.readRuns(slug, key, 'completed', { keep: true }));
        break;
    }

    await Promise.all(reads);
    this.retrying.update((set) => new Set([...set].filter((item) => item !== section)));
    if (key === this.readKey) this.focusSection(section);
  }

  /** Shows five more rows of a list, reading its next page of runs when the rows in hand run out. */
  protected async showMore(view: ShownView): Promise<void> {
    if (this.loadingMore() !== null) return;
    this.shown[view].update((shown) => shown + WORKFLOWS_HUB_ROWS);
    await this.fetchMore(view);
  }

  /** Reads the next page of the creator's runs, for the filter's footer. The new rows add pages; none is shown yet. */
  protected async loadMoreContinue(): Promise<void> {
    if (this.loadingMore() !== null) return;
    await this.fetchMore('mine');
  }

  /** Tries the next page of a list again, after it could not be read. */
  protected retryMore(view: HubRunView): Promise<void> {
    return this.loadingMore() !== null ? Promise.resolve() : this.fetchMore(view);
  }

  private async fetchMore(view: HubRunView): Promise<void> {
    const into = this.pageOf(view);
    const page = into();
    const rows =
      view === 'mine' ? this.continueRows() : view === 'attention' ? this.attentionRows() : this.outcomeRows();
    // A list that grows by "Show more" reads only when the rows in hand run out; the paged one reads on asking.
    if (page.state !== 'read' || page.value.nextCursor === null) return;
    if (view !== 'mine' && rows.length >= this.shown[view]()) return;

    const slug = this.workspaceSlug();
    const key = this.readKey;
    this.loadingMore.set(view);
    this.moreProblem.set(null);
    const outcome = await this.hub.runs(slug, { view, limit: WORKFLOWS_HUB_ROWS * 2, cursor: page.value.nextCursor });
    this.loadingMore.set(null);
    if (key !== this.readKey) return;

    if (outcome.status !== 'found') {
      this.moreProblem.set(view);
      return;
    }

    into.set({
      state: 'read',
      value: { items: [...page.value.items, ...outcome.page.items], nextCursor: outcome.page.nextCursor },
    });
  }

  private hasMore(view: ShownView, rows: number): boolean {
    const page = this.pageOf(view)();
    return rows > this.shown[view]() || (page.state === 'read' && page.value.nextCursor !== null);
  }

  private pageOf(view: HubRunView): WritableSignal<Read<WorkflowRunSummaryPage>> {
    return view === 'mine' ? this.mine : view === 'attention' ? this.attention : this.finished;
  }

  private focusSection(section: HubSection): void {
    afterNextRender(
      () => {
        const card =
          section === 'continue'
            ? this.continueCard()
            : section === 'attention'
              ? this.attentionCard()
              : section === 'outcomes'
                ? this.outcomesCard()
                : undefined;
        if (card) card.focusHeading();
        else this.goalsHeading()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  protected setQuery(value: string): void {
    this.query.set(value);
  }

  protected onSearchInput(event: Event): void {
    const target = event.target;
    this.query.set(target instanceof HTMLInputElement ? target.value : '');
  }

  /**
   * Stops a run from its row, after the same question the run's own page asks. It is kept, with everything it
   * made, and leaves "Continue where you left off". The list carries no version of the run, so it is read first
   * and stopped as read; a run that changed in between is refused and said, never stopped blind.
   */
  protected async stopRun(row: HubRow): Promise<void> {
    const runId = row.runId;
    if (!runId || this.stoppingRun() !== null) return;

    const agreed = await this.confirmer.confirm({
      title: 'Stop this run?',
      message:
        'It’s kept as it is, with everything it made. You won’t be able to carry on with it, but you can start the journey again.',
      confirmLabel: 'Stop this run',
      cancelLabel: 'Keep it',
      tone: 'danger',
    });
    if (!agreed) return;

    const slug = this.workspaceSlug();
    this.stopProblem.set(null);
    this.stoppedWords.set('');
    this.stoppingRun.set(runId);
    try {
      const read = await this.runs.get(slug, runId);
      const outcome = read.status === 'found' ? await this.runs.abandon(slug, read.run, null) : read;
      if (slug !== this.workspaceSlug()) return;

      switch (outcome.status) {
        case 'done':
        case 'not_found':
        case 'not_in_progress':
          this.dropRun(runId);
          this.stoppedWords.set(
            outcome.status === 'done' ? `Stopped “${row.goal}”.` : `“${row.goal}” had already finished or stopped.`,
          );
          this.focusSection('continue');
          return;
        case 'forbidden':
          this.stopProblem.set('Only the person who started it, the person it’s for, or an Editor can stop this run.');
          return;
        case 'conflict':
          this.stopProblem.set('That run changed just now, so it wasn’t stopped. Try again.');
          return;
        default:
          this.stopProblem.set(
            outcome.status === 'unavailable' && outcome.offline
              ? 'You’re offline, so the run wasn’t stopped. Try again when you’re back online.'
              : 'The run couldn’t be stopped right now. Nothing changed. Try again.',
          );
      }
    } finally {
      this.stoppingRun.set(null);
    }
  }

  /** Takes a stopped run out of the lists that show runs still under way. */
  private dropRun(runId: string): void {
    for (const page of [this.mine, this.attention]) {
      page.update((read) =>
        read.state === 'read'
          ? { state: 'read', value: { ...read.value, items: read.value.items.filter((run) => run.id !== runId) } }
          : read,
      );
    }
  }

  /** Starts a catalogue workflow as a run, and opens it in the guided shell. */
  protected async start(card: GoalCard): Promise<void> {
    if (card.start.kind !== 'run' || this.starting() !== null || !card.canStart) return;

    const definitionKey = card.start.key;
    const slug = this.workspaceSlug();
    // One key per attempt, kept across a retry of it, so a lost answer never starts two runs.
    const idempotencyKey = this.startKeys.get(card.id) ?? newKey();
    this.startKeys.set(card.id, idempotencyKey);
    this.starting.set(card.id);
    this.problemFor(card.id, null);

    const outcome = await this.runs.start(slug, definitionKey, idempotencyKey);
    this.starting.set(null);

    switch (outcome.status) {
      case 'started':
        this.startKeys.delete(card.id);
        await this.router.navigate(['/', slug, 'workflows', 'runs', outcome.run.id]);
        return;
      case 'forbidden':
        this.startKeys.delete(card.id);
        this.problemFor(card.id, 'Your access in this workspace doesn’t let you start this.');
        // Read the cards again, in place, so this one names who can.
        void this.readDefinitions(slug, this.readKey, { keep: true });
        return;
      case 'unprocessable':
        this.startKeys.delete(card.id);
        this.problemFor(card.id, outcome.message);
        // What it needs may have changed: read the cards again, in place, so each says what is true now.
        void this.readDefinitions(slug, this.readKey, { keep: true });
        return;
      case 'unavailable':
        this.problemFor(
          card.id,
          outcome.offline
            ? 'You’re offline. Nothing was started — try again when you’re back online.'
            : 'This couldn’t be started just now. Nothing was started — try again.',
        );
        return;
      default:
        this.startKeys.delete(card.id);
        this.problemFor(card.id, 'This couldn’t be started just now. Try again.');
    }
  }

  // ---- Reads ----

  private reset(): void {
    this.readKey = null;
    this.definitions.set({ state: 'loading' });
    this.mine.set({ state: 'loading' });
    this.attention.set({ state: 'loading' });
    this.finished.set({ state: 'loading' });
    this.longForm.set({ state: 'loading' });
    this.kept.set(null);
    this.discarded.set(false);
    this.query.set('');
    this.continueQuery.set('');
    this.continueShown.set(LIST_BATCH_SIZE);
    this.continueAllOpen.set(false);
    this.attentionOpen.set(false);
    for (const view of ['attention', 'completed'] as const) this.shown[view].set(WORKFLOWS_HUB_ROWS);
    this.loadingMore.set(null);
    this.moreProblem.set(null);
    this.retrying.set(new Set());
    this.startProblems.set({});
    this.startKeys.clear();
  }

  private readAll(slug: string, key: string, viewOnly: boolean, owner: ContentPipelineDraftOwner): void {
    void this.readDefinitions(slug, key);
    void this.readRuns(slug, key, 'mine');
    void this.readRuns(slug, key, 'attention');
    void this.readRuns(slug, key, 'completed');

    if (viewOnly) {
      // A Viewer makes nothing, so has nothing of their own in progress here.
      this.longForm.set({ state: 'read', value: [] });
      this.kept.set(null);
      return;
    }

    void this.readLongForm(slug, key);
    this.readKept(owner);
  }

  /** `keep` leaves what is shown in place until the answer comes, for a read again rather than a first read. */
  private async readDefinitions(
    slug: string,
    key: string | null,
    options: { readonly keep?: boolean } = {},
  ): Promise<void> {
    if (!options.keep) this.definitions.set({ state: 'loading' });
    const outcome = await this.hub.definitions(slug);
    if (key !== this.readKey) return;
    this.definitions.set(
      outcome.status === 'found' ? { state: 'read', value: outcome.definitions } : { state: 'unavailable' },
    );
  }

  private async readRuns(
    slug: string,
    key: string | null,
    view: HubRunView,
    options: { readonly keep?: boolean } = {},
  ): Promise<void> {
    const into = this.pageOf(view);
    if (!options.keep) into.set({ state: 'loading' });
    const outcome = await this.hub.runs(slug, { view, limit: WORKFLOWS_HUB_ROWS * 2 });
    if (key !== this.readKey) return;
    into.set(outcome.status === 'found' ? { state: 'read', value: outcome.page } : { state: 'unavailable' });
  }

  private async readLongForm(
    slug: string,
    key: string | null,
    options: { readonly keep?: boolean } = {},
  ): Promise<void> {
    if (!options.keep) this.longForm.set({ state: 'loading' });
    const outcome = await this.longFormDrafts.list(slug, { limit: LONG_FORM_LOOKBACK });
    if (key !== this.readKey) return;
    this.longForm.set(
      outcome.status === 'found'
        ? { state: 'read', value: outcome.page.items }
        : // A list this member may not read is a list with nothing in it for them, not a fault to report.
          outcome.status === 'forbidden'
          ? { state: 'read', value: [] }
          : { state: 'unavailable' },
    );
  }

  /**
   * The Content Pipeline run this device keeps for this owner: a whole draft not yet on a context first — the
   * pipeline files it when opened — otherwise the run it last had open on a context. Reading a draft that cannot be
   * read throws it away, which is the draft service's behaviour; this page is where the creator is told.
   */
  private readKept(owner: ContentPipelineDraftOwner): void {
    const read = this.drafts.read(owner);
    const unfiled = read.draft !== null && !isContentPipelineDraftEmpty(read.draft) ? read.draft : null;
    const last = unfiled !== null ? null : this.drafts.lastContextId(owner);
    const kept = last === null ? null : this.drafts.readKept(owner, last);

    this.kept.set(
      unfiled !== null
        ? { draft: unfiled, contextId: null }
        : kept?.kept
          ? { draft: kept.kept.draft, contextId: last }
          : null,
    );
    this.discarded.set(read.discarded || (kept?.discarded ?? false));
  }

  // ---- Links ----

  private longFormLink(): readonly string[] {
    return longFormLink(this.workspaceSlug());
  }

  /** The piece, and no step: the pipeline opens it where it stands on the server now. */
  private longFormPieceLink(piece: LongFormDraftSummary): readonly string[] {
    return [...this.longFormLink(), 'context', piece.creativeContextId, 'draft', piece.id];
  }

  private pipelineLink(step: string): readonly string[] {
    const contextId = this.kept()?.contextId ?? null;
    const base = ['/', this.workspaceSlug()];
    return contextId === null
      ? [...base, 'workflows', 'content-pipeline', step]
      : [...base, ...HANDOFF_ROUTES.contentPipeline(contextId), step];
  }

  private problemFor(cardId: string, message: string | null): void {
    this.startProblems.update((problems) => {
      const next = { ...problems };
      if (message === null) delete next[cardId];
      else next[cardId] = message;
      return next;
    });
  }

  private ancestors(): readonly ActivatedRoute[] {
    const nodes: ActivatedRoute[] = [];
    for (let node: ActivatedRoute | null = this.route; node !== null; node = node.parent) nodes.push(node);
    return nodes;
  }
}
