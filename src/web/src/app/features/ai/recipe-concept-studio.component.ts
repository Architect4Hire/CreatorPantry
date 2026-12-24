import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { RecipeStudioHost } from './recipe-studio-host';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, defer, expand, switchMap, timer } from 'rxjs';
import {
  CpButtonComponent,
  CpCardComponent,
  CpCardGridComponent,
  CpDrawerComponent,
  CpEmptyStateComponent,
  CpFactComponent,
  CpFactsComponent,
  CpFieldComponent,
  CpFormSectionComponent,
  CpGeneratedComponent,
  CpListShellComponent,
  CpListShellState,
  CpNoticeComponent,
  CpOptionCardComponent,
  CpOptionFact,
  CpPageBodyComponent,
  CpPageHeadComponent,
  CpSkeletonComponent,
  CpTopicCardComponent,
} from '@creator-pantry/ui';

import { injectRouteTitle } from '../../core/route-title';

import { WorkspaceRole } from '../../models/auth.models';
import { AiProposalStatus, isTerminalAiStatus } from '../../models/ai-proposal.models';
import {
  RecipeConcept,
  RequestRecipeConceptsRequest,
  conceptsFromProposal,
  generalConceptWarnings,
} from '../../models/recipe-concept.models';
import { AiQuotaRefusal } from '../../models/ai-quota.models';
import { CreativeContextSource } from '../../models/creative-context.models';
import { RecipeConceptService, WatchConceptsOutcome } from '../../services/recipe-concept.service';
import { DRAFT_REQUEST_TOO_LARGE_CODE, RecipeDraftService } from '../../services/recipe-draft.service';
import { AiUsageService } from '../../services/ai-usage.service';
import { WorkspaceMembershipService } from '../../services/workspace-membership.service';
import { AiAllowanceNoticeComponent } from '../../shared/ai-allowance-notice/ai-allowance-notice.component';
import { CreativeContextService } from '../../services/creative-context.service';
import { DayNotesNoticeComponent } from '../../shared/day-notes/day-notes-notice.component';
import { CONTEXT_ROUTE_PARAM, HANDOFF_ROUTES, HandoffDestination } from '../../shared/use-this-in/handoff-destinations';
import { HandoffSeed, UseThisInComponent } from '../../shared/use-this-in/use-this-in.component';
import { allowanceBlocksNewRequests } from '../../shared/allowance-gate';
import { ShellNavIconComponent } from '../../shared/nav-icon/shell-nav-icon.component';
import { AiOperationStatusComponent, AiStatusConnection, isRetryableAiOutcome } from './ai-operation-status.component';

/** Requesting concepts writes an operation, so it carries the same bar as the recipe-diff proposal panel. */
const REQUEST_ROLES: readonly WorkspaceRole[] = ['Contributor', 'Editor', 'Owner'];

/** Same cadence as `AiProposalPanelComponent`, so the two AI surfaces in the app behave identically. */
const POLL_INTERVAL_MS = 2000;
const DEGRADED_POLL_INTERVAL_MS = 8000;
const MAX_CONSECUTIVE_POLL_FAILURES = 3;
const POLL_CEILING_MS = 5 * 60 * 1000;

/** Mirrors `AiPolicy.BriefFieldMaxLength` / `AiPolicy.BriefListFieldMaxLength`. Client-side hint, not the check. */
const SHORT_FIELD_MAX_LENGTH = 200;
const LIST_FIELD_MAX_LENGTH = 500;

export type ConceptStudioState =
  'idle' | 'loading' | 'submitting' | 'watching' | 'proposed' | 'failed' | 'expired' | 'gone' | 'forbidden';

/** One concept as its option card shows it. */
interface ConceptView {
  readonly concept: RecipeConcept;
  readonly facts: readonly CpOptionFact[];
  /** Whether the card's disclosure has anything behind it. */
  readonly hasDetail: boolean;
  /** The disclosure's summary line, which names the assumptions when there are any. */
  readonly detailLabel: string;
}

type StudioRefusalKind = 'request' | 'unavailable' | 'forbidden';

interface StudioRefusal {
  readonly kind: StudioRefusalKind;
  readonly message: string;
}

/**
 * Where a chosen concept can go besides a recipe draft, in the order offered (AF.2.3).
 *
 * Neither is `primary`: the one obvious next step for a concept is drafting its recipe, which is the studio's
 * own action and needs no creative context. These two start one from the concept and open the destination
 * with its id; until those pages read it (Phase 3) they open as they always have.
 */
export const CONCEPT_HANDOFF_DESTINATIONS: readonly HandoffDestination[] = [
  {
    key: 'image-studio',
    label: 'Make a picture',
    detail: 'Opens Image Studio to plan a photo for this idea.',
    route: HANDOFF_ROUTES.imageStudio,
  },
  {
    key: 'content-pipeline',
    label: 'Start a content run',
    detail: 'Opens the Content Pipeline to build posts around it.',
    route: HANDOFF_ROUTES.contentPipeline,
  },
  {
    key: 'social-studio',
    label: 'Write posts',
    detail: 'Opens Social Studio to write posts about this idea.',
    route: HANDOFF_ROUTES.socialStudio,
  },
];

const COULD_NOT_REACH_SERVER = "Couldn't reach the server. Try again in a moment.";

/**
 * The AI Recipe Studio (`:workspaceSlug/ai-recipe-studio`): a structured brief for AIREC-001, and a place to
 * look at and choose among the concepts it returns.
 *
 * **Choosing a concept does not create a recipe.** There is no route here that writes one — see
 * `RecipeConceptService`, which has no disposition method to call. Selection is client-side state, surfaced so
 * a later step can pick it up; nothing about it is sent anywhere.
 *
 * **This is a different shape of problem from `cp-ai-proposal-panel`.** That panel reviews a diff against an
 * existing recipe — per-change accept/reject/edit, against a disposition endpoint. A concept-generation answer
 * has no recipe to diff against and no disposition to record, so this page renders its own result cards from
 * `conceptsFromProposal` instead of hosting that panel. It does reuse `cp-ai-operation-status` — purely
 * presentational — and the same poll/backoff/role-gating shape the panel already established, so the two AI
 * surfaces in the app read as one system.
 */
@Component({
  selector: 'cp-recipe-concept-studio',
  standalone: true,
  imports: [
    CpCardGridComponent,
    CpPageBodyComponent,
    CpPageHeadComponent,
    FormsModule,
    AiAllowanceNoticeComponent,
    AiOperationStatusComponent,
    CpButtonComponent,
    CpCardComponent,
    CpDrawerComponent,
    CpEmptyStateComponent,
    CpFactComponent,
    CpFactsComponent,
    CpFieldComponent,
    CpFormSectionComponent,
    CpGeneratedComponent,
    CpListShellComponent,
    CpNoticeComponent,
    CpOptionCardComponent,
    CpSkeletonComponent,
    DayNotesNoticeComponent,
    NgTemplateOutlet,
    ShellNavIconComponent,
    UseThisInComponent,
    CpTopicCardComponent,
  ],
  templateUrl: './recipe-concept-studio.component.html',
  styleUrl: './recipe-concept-studio.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipeConceptStudioComponent {
  /** The page's name, from its own route: what `cp-page-head` prints as the one `h1`. */
  protected readonly pageTitle = injectRouteTitle();
  private readonly concepts = inject(RecipeConceptService);
  private readonly drafts = inject(RecipeDraftService);
  private readonly memberships = inject(WorkspaceMembershipService);
  private readonly usage = inject(AiUsageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  /** The guided step this studio sits in, when it is not on its own page; null there. See {@link RecipeStudioHost}. */
  protected readonly host = inject(RecipeStudioHost, { optional: true });
  private readonly injector = inject(Injector);

  /**
   * Whether what came back opens in a drawer beside the brief, read once from the host. See
   * {@link RecipeStudioHost.conceptsInDrawer}: the workflow's ideas stage, and nowhere else.
   */
  protected readonly conceptsInDrawer = this.host?.conceptsInDrawer ?? false;

  /** Whether that drawer is showing. Opened by an accepted request or by the creator; it holds nothing unsaved. */
  protected readonly conceptsOpen = signal(false);

  readonly workspaceSlug = this.host?.workspaceSlug || this.resolveWorkspaceSlug();

  // ---- The piece of work these ideas are for, when the studio was opened for one (AF.7.4) ----

  private readonly creativeContexts = inject(CreativeContextService);

  /** The work named in the address (`ai-recipe-studio/context/:contextId`), or null for ideas that are for none. */
  private readonly routeContextId = this.host
    ? this.host.contextId
    : this.route.snapshot.paramMap.get(CONTEXT_ROUTE_PARAM);

  /**
   * What is known about that work: nothing asked for, still being read, read, or not this workspace's to read.
   * Only a work that was actually read is ever named on a request.
   */
  protected readonly work = signal<
    | { readonly status: 'none' }
    | { readonly status: 'loading' }
    | { readonly status: 'found'; readonly id: string; readonly title: string | null; readonly themeKey: string | null }
    | { readonly status: 'missing' }
  >(this.routeContextId === null ? { status: 'none' } : { status: 'loading' });

  /**
   * Whether the next ask follows the day's standing notes. A choice about one run, so it lives here for this
   * visit only and starts on again every time.
   */
  protected readonly applyDayNotes = signal(true);

  protected readonly workTitle = computed(() => {
    const work = this.work();
    return work.status === 'found' ? work.title?.trim() || 'untitled work' : '';
  });

  protected readonly workThemeKey = computed(() => {
    const work = this.work();
    return work.status === 'found' ? work.themeKey : null;
  });

  readonly shortFieldMaxLength = SHORT_FIELD_MAX_LENGTH;
  readonly listFieldMaxLength = LIST_FIELD_MAX_LENGTH;

  // ---- Brief fields ----

  /**
   * What the creator calls the dish, when they already know. Empty for none.
   *
   * The subject the rest of the brief describes: given one, every concept that comes back is a different take
   * on that dish rather than a different dish. The prompt says so, and says that a name tells it nothing about
   * cuisine or method.
   */
  readonly dishName = signal('');
  readonly audience = signal('');
  readonly course = signal('');
  readonly cuisine = signal('');
  readonly dietaryGoals = signal('');
  readonly availableIngredients = signal('');
  readonly exclusions = signal('');
  readonly equipment = signal('');
  readonly skill = signal('');
  readonly season = signal('');
  readonly timeBudget = signal('');
  readonly creatorStyle = signal('');

  // ---- Request/watch state ----

  private readonly requestIdSignal = signal<string | null>(null);
  readonly requestId = this.requestIdSignal.asReadonly();

  private readonly operationSignal = signal<AiProposalStatus | null>(null);
  readonly operation = this.operationSignal.asReadonly();

  private readonly watchProblem = signal<'not_found' | 'forbidden' | null>(null);
  private readonly consecutiveFailures = signal(0);
  private readonly pollStopped = signal(false);

  /** Whether this page is asking after the request. Nothing offers to stop it: there is no cancel route. */
  private readonly watching = signal(true);

  /** Bumped to start a fresh poll loop over the same request. */
  private readonly resumeToken = signal(0);

  private readonly submitting = signal(false);

  private readonly fieldErrorsSignal = signal<Readonly<Record<string, readonly string[]>>>({});
  private readonly refusalSignal = signal<StudioRefusal | null>(null);
  readonly refusal = this.refusalSignal.asReadonly();

  private readonly selectedConceptSignal = signal<RecipeConcept | null>(null);
  readonly selectedConcept = this.selectedConceptSignal.asReadonly();

  /** Reused only across a retried transport failure of the same attempt; replaced for a fresh submit. */
  private pendingRequestKey: string | null = null;

  constructor() {
    this.restoreFromUrl();

    if (this.routeContextId !== null) {
      this.creativeContexts
        .get(this.workspaceSlug, this.routeContextId)
        .pipe(takeUntilDestroyed())
        .subscribe((outcome) =>
          this.work.set(
            outcome.status === 'found'
              ? {
                  status: 'found',
                  id: outcome.context.id,
                  title: outcome.context.workingTitle,
                  themeKey: outcome.context.weeklyThemeKey,
                }
              : // Unknown, a neighbour's, or unreadable just now: ideas can still be asked for, and are asked
                // for without it rather than naming work the server would refuse.
                { status: 'missing' },
          ),
        );
    }

    // One loop per (request, resume) pair — the key deliberately excludes status, or every transition would
    // tear the loop down and re-ask. Mirrors AiProposalPanelComponent's own constructor wiring.
    toObservable(this.pollKey)
      .pipe(
        switchMap((key) => {
          if (key === null) return EMPTY;
          this.pollStopped.set(false);
          return this.pollLoop(key.requestId);
        }),
        takeUntilDestroyed(),
      )
      .subscribe({ next: (outcome) => this.applyWatchOutcome(outcome) });

    void this.memberships.ensureLoaded();
  }

  private readonly pollKey = computed<{ readonly requestId: string; readonly resume: number } | null>(() => {
    const requestId = this.requestIdSignal();
    if (requestId === null || !this.watching()) return null;
    return { requestId, resume: this.resumeToken() };
  });

  /** Asks, then keeps asking until there is nothing left to learn. See `AiProposalPanelComponent.pollLoop`. */
  private pollLoop(requestId: string): Observable<WatchConceptsOutcome> {
    const deadline = Date.now() + POLL_CEILING_MS;
    let failures = 0;

    const ask = (): Observable<WatchConceptsOutcome> => this.concepts.watchStatus(this.workspaceSlug, requestId);

    const again = (outcome: WatchConceptsOutcome): Observable<WatchConceptsOutcome> => {
      if (outcome.status === 'not_found' || outcome.status === 'forbidden') return EMPTY;
      if (outcome.status === 'found' && !RecipeConceptStudioComponent.needsWatching(outcome.operation)) return EMPTY;

      failures = outcome.status === 'unavailable' ? failures + 1 : 0;
      if (failures >= MAX_CONSECUTIVE_POLL_FAILURES) return EMPTY;
      if (Date.now() >= deadline) return EMPTY;

      return timer(failures === 0 ? POLL_INTERVAL_MS : DEGRADED_POLL_INTERVAL_MS).pipe(switchMap(ask));
    };

    return defer(ask).pipe(
      expand(again),
      (source) =>
        new Observable<WatchConceptsOutcome>((subscriber) =>
          source.subscribe({
            next: (value) => subscriber.next(value),
            error: (error: unknown) => subscriber.error(error),
            complete: () => {
              this.pollStopped.set(true);
              subscriber.complete();
            },
          }),
        ),
    );
  }

  /** Nothing moves server-side once concepts are `Proposed` — there is no disposition route to move it further. */
  private static needsWatching(operation: AiProposalStatus): boolean {
    return !isTerminalAiStatus(operation.status) && operation.status !== 'Proposed';
  }

  private applyWatchOutcome(outcome: WatchConceptsOutcome): void {
    if (outcome.status === 'found') {
      this.consecutiveFailures.set(0);
      this.watchProblem.set(null);
      this.operationSignal.set(outcome.operation);
      return;
    }

    if (outcome.status === 'unavailable') {
      // The last known state stays on screen. One failed poll must not blank concepts a creator is reading.
      this.consecutiveFailures.update((count) => count + 1);
      return;
    }

    this.watchProblem.set(outcome.status);
  }

  // -------------------------------------------------------------------------
  // Derived view
  // -------------------------------------------------------------------------

  readonly connection = computed<AiStatusConnection>(() => (this.consecutiveFailures() > 0 ? 'degraded' : 'live'));

  readonly state = computed<ConceptStudioState>(() => {
    if (this.submitting()) return 'submitting';
    if (this.requestIdSignal() === null) return 'idle';

    const problem = this.watchProblem();
    if (problem === 'not_found') return 'gone';
    if (problem === 'forbidden') return 'forbidden';

    const operation = this.operationSignal();
    if (operation === null) return 'loading';

    switch (operation.status) {
      case 'Requested':
      case 'Running':
        return 'watching';
      case 'Proposed':
        return operation.proposal === null ? 'watching' : 'proposed';
      case 'Failed':
        return 'failed';
      case 'Expired':
        return 'expired';
      // Never reached: nothing decides a concept request, so these never arrive here.
      case 'Accepted':
      case 'PartiallyAccepted':
      case 'Rejected':
        return 'proposed';
    }
  });

  readonly rolesKnown = computed(() => this.memberships.state().status === 'ready');

  readonly canRequest = computed(() => {
    const state = this.memberships.state();
    if (state.status !== 'ready') return false;

    const role = state.memberships.find((membership) => membership.workspaceSlug === this.workspaceSlug)?.role;
    return role !== undefined && REQUEST_ROLES.includes(role);
  });

  /** The account's allowance, so a spent one is said before it is hit rather than only after. */
  readonly allowance = this.usage.allowance;

  /** The server's refusal, once there has been one. Worded by the allowance notice. */
  private readonly quotaRefusalSignal = signal<AiQuotaRefusal | null>(null);
  readonly quotaRefusal = this.quotaRefusalSignal.asReadonly();

  /** Everything `canRequest` asks, plus an allowance that is known to be spent. */
  readonly canSubmit = computed(
    () =>
      !this.submitting() &&
      this.canRequest() &&
      !allowanceBlocksNewRequests(this.allowance()) &&
      // Not while the work this page was opened for is still being read: asking now would send the brief
      // without its themed day while the page says the day is on its way.
      this.work().status !== 'loading',
  );

  /** Where a chosen concept can be taken besides a recipe draft. See {@link CONCEPT_HANDOFF_DESTINATIONS}. */
  readonly handoffDestinations = CONCEPT_HANDOFF_DESTINATIONS;

  /**
   * The chosen concept as a creative context would name it: the request it came from and the concept inside
   * it. Null until both are known. Ids only — the context points at the concept and copies none of its words.
   */
  readonly handoffSource = computed<CreativeContextSource | null>(() => {
    const concept = this.selectedConceptSignal();
    const conceptRequestId = this.requestIdSignal();

    return concept === null || conceptRequestId === null
      ? null
      : { kind: 'RecipeConcept', conceptRequestId, conceptId: concept.targetId };
  });

  /**
   * What the new piece of work starts knowing, so a hand-off does not ask the creator what they just said.
   *
   * Only the working title, and only because the destination has a field for it: the Image Studio and the
   * Content Pipeline both open on "what it is called", and arriving at an empty one — having named the dish a
   * moment earlier — is the seam a creator feels. Everything else about the concept travels as the context's
   * source reference rather than as a copy, which is the rule a context keeps (content.md).
   *
   * **The creator's own name for the dish wins over the concept's title**, which is the model's wording for
   * one variation of it. Where they named nothing, the chosen concept's title is the only thing that says what
   * the work is about, and a title they can edit beats an empty box. Either way it is a starting value in a
   * field that is theirs to reword, never a claim about what they wrote.
   */
  readonly handoffSeed = computed<HandoffSeed | null>(() => {
    const typed = this.dishName().trim();
    const chosen = this.selectedConceptSignal();
    const workingTitle = typed !== '' ? typed : (chosen?.title.trim() ?? '');

    return workingTitle === '' ? null : { workingTitle };
  });

  private readonly draftingSignal = signal(false);

  /** A draft of the chosen concept is being asked for. */
  readonly drafting = this.draftingSignal.asReadonly();

  private readonly draftProblemSignal = signal<string | null>(null);

  /** Why the last draft request for the chosen concept did not go through, in words. */
  readonly draftProblem = this.draftProblemSignal.asReadonly();

  private readonly draftQuotaRefusalSignal = signal<AiQuotaRefusal | null>(null);

  /** The server's allowance refusal of a draft request. Kept apart from the brief's, so each is said by its own action. */
  readonly draftQuotaRefusal = this.draftQuotaRefusalSignal.asReadonly();

  /** The key for the draft attempt in hand, and the concept it names. */
  private draftAttempt: { readonly conceptId: string; readonly key: string } | null = null;

  /** A role that may ask, an allowance not known to be spent, and no request already on its way. */
  readonly canDraft = computed(
    () => !this.drafting() && this.canRequest() && !allowanceBlocksNewRequests(this.allowance()),
  );

  readonly conceptCards = computed<readonly RecipeConcept[]>(() =>
    conceptsFromProposal(this.operation()?.proposal ?? null),
  );

  /**
   * Each concept as its option card reads it: time budget and skill fit as the tags it is compared by, and
   * whether anything is left for the disclosure. Dietary notes are not a tag: they are sentences, and they carry
   * their caveat, so the card shows them as a list beside it, always open.
   */
  readonly conceptViews = computed<readonly ConceptView[]>(() =>
    this.conceptCards().map((concept) => {
      const facts: CpOptionFact[] = [];
      if (concept.timeBudgetNote) facts.push({ label: 'Time budget', value: concept.timeBudgetNote });
      if (concept.skillLevelFit) facts.push({ label: 'Skill fit', value: concept.skillLevelFit });
      const hasDetail =
        !!concept.distinctnessRationale || concept.suggestedIngredients.length > 0 || concept.assumptions.length > 0;
      // Said on the closed disclosure when assumptions are behind it, so a premise the concept rests on is
      // never somewhere a creator has no reason to look.
      const detailLabel =
        concept.assumptions.length > 0 ? 'More about this concept, and what it assumes' : 'More about this concept';
      return { concept, facts, hasDetail, detailLabel };
    }),
  );

  /**
   * What made the concepts, for the "Drafted by AI" line: the model and the service it ran on, never the prompt.
   * Left out in a guided step, as the picture runs leave theirs out (13A.19): the concepts are still marked as
   * generated, and what made them stays recorded on the server.
   */
  readonly provenance = computed(() => {
    const proposal = this.operation()?.proposal;
    return proposal && (!this.host || this.host.showMaker) ? `${proposal.modelName} (${proposal.providerName})` : '';
  });

  /** Whether the brief shows: everywhere but the concepts step of the studio's own flow. */
  protected readonly showsBrief = computed(() => (this.host?.part() ?? 'both') !== 'concepts');
  /** Whether what came back shows: everywhere but the brief step of the studio's own flow. */
  protected readonly showsConcepts = computed(() => (this.host?.part() ?? 'both') !== 'brief');

  /** The one sentence said while a skeleton stands in for what is coming; empty otherwise. */
  readonly loadingSentence = computed(() => {
    if (this.state() === 'submitting') return 'Asking for concepts…';
    if (this.state() === 'loading') return 'Looking for your request…';
    if (this.work().status === 'loading') return 'Reading the work these ideas are for…';
    return '';
  });

  readonly generalWarnings = computed(() => generalConceptWarnings(this.operation()?.proposal ?? null));

  /**
   * The concepts frame's state, so loading, error, empty and ready are the shell's rather than four hand-rolled
   * branches (frontend.md). `failed` and `expired` are errors here even though `cp-ai-operation-status` above
   * already names them: the frame is a data surface in its own right, and a shell left on "loading" for a
   * request that has stopped would be saying something untrue about it.
   */
  readonly conceptsListState = computed<CpListShellState>(() => {
    switch (this.state()) {
      case 'failed':
      case 'expired':
        return 'error';
      case 'proposed':
        return this.conceptCards().length === 0 ? 'empty' : 'ready';
      default:
        return 'loading';
    }
  });

  /** Short and factual; the status component above carries the detail and the failure category. */
  readonly conceptsErrorMessage = computed(() =>
    this.state() === 'expired'
      ? 'This request expired before any concepts came back. Nothing was changed.'
      : "This request didn't finish, so there are no concepts to read. Nothing was changed.",
  );

  readonly canAskAgain = computed(() => {
    const operation = this.operationSignal();
    return operation !== null && isRetryableAiOutcome(operation.status, operation.failureCategory);
  });

  /** Whether a request's status and what it brought back are on screen: there is an operation, and it is readable. */
  protected readonly showsResults = computed(() => {
    const state = this.state();
    return (
      this.operation() !== null &&
      state !== 'idle' &&
      state !== 'loading' &&
      state !== 'submitting' &&
      state !== 'gone' &&
      state !== 'forbidden'
    );
  });

  /**
   * Whether "Try a new brief" is offered: once there is something to start again from — concepts to set aside, none
   * at all, or a request that ended or went. Not while one is on its way: that would let go of an answer already
   * paid for.
   */
  protected readonly offersNewBrief = computed(() => {
    const state = this.state();
    return (
      state === 'proposed' || state === 'gone' || ((state === 'failed' || state === 'expired') && this.canAskAgain())
    );
  });

  /**
   * The one line the page keeps about the concepts while their drawer is closed: where the request is, said in
   * words, beside the way back into the drawer. Null where there is nothing to say — no request yet, or one still
   * being sent, which the brief's own button already says. Looking a kept request up has no sentence: it draws the
   * shape of the line instead (AU.7).
   */
  protected readonly conceptsSummary = computed<{
    readonly text: string;
    readonly tone: 'neutral' | 'success' | 'warning';
  } | null>(() => {
    switch (this.state()) {
      case 'loading':
        return { text: '', tone: 'neutral' };
      case 'watching':
        return { text: 'Your concepts are on their way.', tone: 'neutral' };
      case 'proposed': {
        const count = this.conceptCards().length;
        if (count === 0) return { text: 'No concepts came back for this brief.', tone: 'warning' };
        return {
          text: count === 1 ? '1 concept is ready to compare.' : `${count} concepts are ready to compare.`,
          tone: 'success',
        };
      }
      case 'failed':
      case 'expired':
        return { text: this.conceptsErrorMessage(), tone: 'warning' };
      case 'gone':
        return { text: 'This request is no longer here. Nothing was changed.', tone: 'warning' };
      case 'forbidden':
        return { text: "This request can't be read with your role in this workspace.", tone: 'warning' };
      default:
        return null;
    }
  });

  /** Whether the panel has stopped asking on its own and is waiting to be told to look again. */
  readonly canCheckAgain = computed(() => {
    if (this.requestIdSignal() === null) return false;
    if (!this.watching()) return true;

    const operation = this.operationSignal();
    return this.pollStopped() && (operation === null || RecipeConceptStudioComponent.needsWatching(operation));
  });

  readonly isWatching = computed(() => this.watching() && !this.pollStopped());

  // -------------------------------------------------------------------------
  // Submitting a brief
  // -------------------------------------------------------------------------

  private currentBrief(): RequestRecipeConceptsRequest {
    return {
      dishName: this.dishName(),
      audience: this.audience(),
      course: this.course(),
      cuisine: this.cuisine(),
      dietaryGoals: this.dietaryGoals(),
      availableIngredients: this.availableIngredients(),
      exclusions: this.exclusions(),
      equipment: this.equipment(),
      skill: this.skill(),
      season: this.season(),
      timeBudget: this.timeBudget(),
      creatorStyle: this.creatorStyle(),
      ...this.themedDay(),
    };
  }

  /**
   * What the request says about the work's themed day: nothing at all when the studio was opened for no work
   * or the work could not be read, the work alone when its notes are followed, and the switch only when the
   * creator turned them off.
   */
  private themedDay(): { readonly creativeContextId?: string; readonly applyDayNotes?: boolean } {
    const work = this.work();
    if (work.status !== 'found') return {};

    return this.applyDayNotes() ? { creativeContextId: work.id } : { creativeContextId: work.id, applyDayNotes: false };
  }

  async submit(): Promise<void> {
    if (!this.canSubmit()) return;

    this.submitting.set(true);
    this.fieldErrorsSignal.set({});
    this.refusalSignal.set(null);
    this.quotaRefusalSignal.set(null);

    // One key per attempt, reused only if this same attempt has to be re-sent after a transport failure.
    this.pendingRequestKey ??= crypto.randomUUID();

    const outcome = await this.concepts.requestConcepts(
      this.workspaceSlug,
      this.currentBrief(),
      this.pendingRequestKey,
    );

    this.submitting.set(false);

    switch (outcome.status) {
      case 'accepted':
        this.pendingRequestKey = null;
        this.resetForNewRequest();
        this.operationSignal.set(outcome.operation);
        this.requestIdSignal.set(outcome.operation.aiProposalRequestId);
        this.writeUrl();

        // The creator asked for them, so the concepts open now, saying they are on their way, and land there.
        // Only here: a refusal of any kind is about the brief, and stays beside it.
        if (this.conceptsInDrawer) this.conceptsOpen.set(true);

        // The run has been paid for, so the balance on screen is already out of date.
        void this.usage.refresh();
        return;

      // The account cannot pay for this. Handed to the allowance notice, which is the one place that words a
      // spent allowance and a switched-off account differently. Nothing the creator typed is touched: the
      // brief is still on screen, ready to be sent again when the allowance comes back.
      case 'quota_exhausted':
      case 'account_suspended':
      case 'trial_ended':
        this.pendingRequestKey = null;
        this.quotaRefusalSignal.set(outcome);
        void this.usage.refresh();
        return;

      case 'validation_failed':
        this.pendingRequestKey = null;
        this.fieldErrorsSignal.set(outcome.fieldErrors);
        return;

      case 'task_not_enabled':
        this.pendingRequestKey = null;
        this.refusalSignal.set({
          kind: 'request',
          message: 'Recipe concept generation is switched off for now, so this can’t be asked for.',
        });
        return;

      case 'idempotency_key_conflict':
        this.pendingRequestKey = null;
        this.refusalSignal.set({ kind: 'request', message: 'That attempt clashed with another. Try once more.' });
        return;

      case 'forbidden':
        this.pendingRequestKey = null;
        this.refusalSignal.set({
          kind: 'forbidden',
          message: 'Your role in this workspace does not permit asking for recipe concepts.',
        });
        return;

      case 'unavailable':
        // The key is kept: this attempt may have reached the server even though the answer did not come back,
        // and re-sending the same key is what stops a second answer being bought for it.
        this.refusalSignal.set({ kind: 'unavailable', message: COULD_NOT_REACH_SERVER });
        return;
    }
  }

  fieldError(field: string): string {
    return this.fieldErrorsSignal()[field]?.[0] ?? '';
  }

  /** Clears the form's result state so a new brief can be submitted; the typed field values are left as-is. */
  startNewBrief(): void {
    // From the drawer, the brief is behind it: close it and put the creator in the brief's first field.
    if (this.conceptsOpen()) {
      this.conceptsOpen.set(false);
      this.focusAfterRender('concept-dish-name');
    }

    this.requestIdSignal.set(null);
    this.operationSignal.set(null);
    this.watchProblem.set(null);
    this.refusalSignal.set(null);
    this.selectedConceptSignal.set(null);
    this.forgetDraftAttempt();
    this.consecutiveFailures.set(0);
    this.watching.set(true);
    this.pollStopped.set(false);
    this.writeUrl();
  }

  private resetForNewRequest(): void {
    this.watchProblem.set(null);
    this.selectedConceptSignal.set(null);
    this.forgetDraftAttempt();
    this.consecutiveFailures.set(0);
    this.watching.set(true);
    this.pollStopped.set(false);
  }

  // -------------------------------------------------------------------------
  // Checking again, stopping
  // -------------------------------------------------------------------------

  /** Starts a fresh poll loop over the same request. */
  checkAgain(): void {
    this.consecutiveFailures.set(0);
    this.watching.set(true);
    this.resumeToken.update((token) => token + 1);
  }

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------

  /** Sets which concept the creator is looking at going forward. Never creates a recipe. */
  choose(concept: RecipeConcept): void {
    // A different concept is a different request: what the last one was refused for is no longer about what
    // is chosen, and its key must not be spent on this one.
    if (!this.isSelected(concept)) this.forgetDraftAttempt();

    this.selectedConceptSignal.set(concept);

    // Choosing finishes what the drawer is for. Drafting is the next task and happens on the page, so the drawer
    // closes and focus goes to the chosen concept's card — after the drawer has given it back to its opener.
    if (this.conceptsOpen()) {
      this.conceptsOpen.set(false);
      this.focusAfterRender('studio-selection-heading');
    }
  }

  // -------------------------------------------------------------------------
  // The concepts drawer
  // -------------------------------------------------------------------------

  /**
   * Opens the concepts beside the brief. The pressed control is focused first, because a click does not focus a
   * button in every browser and the drawer gives focus back to whatever held it when it opened.
   */
  openConcepts(event?: Event): void {
    (event?.currentTarget as HTMLElement | null | undefined)?.focus();
    this.conceptsOpen.set(true);
  }

  /** Escape, the scrim or the close control. Nothing in the drawer is unsaved, so it closes at once. */
  closeConcepts(): void {
    this.conceptsOpen.set(false);
  }

  private focusAfterRender(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }

  // -------------------------------------------------------------------------
  // Drafting the chosen concept
  // -------------------------------------------------------------------------

  /**
   * Asks for a first draft of the chosen concept and, once it is queued, opens the page that reviews it.
   *
   * Nothing here creates a recipe: a draft is a proposal the creator reviews and accepts on the next page.
   * And nothing here touches the brief or the concepts — on any refusal the creator is exactly where they
   * were, with what they typed still typed and what they chose still chosen.
   */
  async draftChosen(): Promise<void> {
    const concept = this.selectedConceptSignal();
    const conceptRequestId = this.requestIdSignal();

    // `aria-disabled` keeps the button focusable, so a second press arrives here and is refused here.
    if (concept === null || conceptRequestId === null || !this.canDraft()) return;

    this.draftingSignal.set(true);
    this.draftProblemSignal.set(null);
    this.draftQuotaRefusalSignal.set(null);

    // One key per concept, kept only while this concept's attempt is unanswered.
    if (this.draftAttempt?.conceptId !== concept.targetId) {
      this.draftAttempt = { conceptId: concept.targetId, key: crypto.randomUUID() };
    }

    const outcome = await this.drafts.requestDraft(
      this.workspaceSlug,
      { sourceConceptRequestId: conceptRequestId, sourceConceptId: concept.targetId, brief: this.currentBrief() },
      this.draftAttempt.key,
    );

    this.draftingSignal.set(false);

    switch (outcome.status) {
      case 'accepted':
        this.draftAttempt = null;

        // The run has been paid for, so the balance on screen is already out of date.
        void this.usage.refresh();
        if (this.host) {
          this.host.draftRequested(outcome.operation.aiProposalRequestId);
          return;
        }
        await this.router.navigate(['/', this.workspaceSlug, 'ai-recipe-studio', 'draft'], {
          queryParams: { request: outcome.operation.aiProposalRequestId },
        });
        return;

      // Handed to the allowance notice, the one place that words a spent allowance and a switched-off account
      // differently.
      case 'quota_exhausted':
      case 'account_suspended':
      case 'trial_ended':
        this.draftAttempt = null;
        this.draftQuotaRefusalSignal.set(outcome);
        void this.usage.refresh();
        return;

      case 'refused':
        this.draftAttempt = null;
        this.draftProblemSignal.set(
          outcome.code === DRAFT_REQUEST_TOO_LARGE_CODE
            ? 'Your brief and this concept are too long to draft from together. Shorten the brief above and try again.'
            : 'That concept can no longer be drafted from. Ask for concepts again and choose one of those.',
        );
        return;

      case 'validation_failed':
        this.draftAttempt = null;
        this.fieldErrorsSignal.set(outcome.fieldErrors);
        this.draftProblemSignal.set('Something in the brief above needs changing before this can be drafted.');
        return;

      case 'task_not_enabled':
        this.draftAttempt = null;
        this.draftProblemSignal.set('Recipe drafting is switched off for now, so this can’t be asked for.');
        return;

      case 'idempotency_key_conflict':
        this.draftAttempt = null;
        this.draftProblemSignal.set('That attempt clashed with another. Try once more.');
        return;

      case 'forbidden':
        this.draftAttempt = null;
        this.draftProblemSignal.set('Your role in this workspace does not permit asking for a recipe draft.');
        return;

      case 'unavailable':
        // The key is kept: this attempt may have reached the server even though the answer did not come back,
        // and re-sending the same key is what stops a second draft being bought for it.
        this.draftProblemSignal.set(COULD_NOT_REACH_SERVER);
        return;
    }
  }

  private forgetDraftAttempt(): void {
    this.draftAttempt = null;
    this.draftProblemSignal.set(null);
    this.draftQuotaRefusalSignal.set(null);
  }

  isSelected(concept: RecipeConcept): boolean {
    return this.selectedConceptSignal()?.targetId === concept.targetId;
  }

  // -------------------------------------------------------------------------
  // URL resume
  // -------------------------------------------------------------------------

  private restoreFromUrl(): void {
    const requestId = this.host ? this.host.conceptRequestId : this.route.snapshot.queryParamMap.get('request');
    if (requestId !== null && requestId.length > 0) this.requestIdSignal.set(requestId);
  }

  /** Written with `replaceUrl`, so polling is resumable after a refresh without cluttering browser history. */
  private writeUrl(): void {
    // Hosted, the place is kept by the host — on the run, not in an address the step does not own.
    if (this.host) {
      const requestId = this.requestIdSignal();
      if (requestId !== null) this.host.conceptsRequested(requestId);
      else this.host.briefRestarted();
      return;
    }

    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: { request: this.requestIdSignal() },
    });
  }

  private resolveWorkspaceSlug(): string {
    for (let node: ActivatedRoute | null = this.route; node; node = node.parent) {
      const slug = node.snapshot.paramMap.get('workspaceSlug');
      if (slug) return slug;
    }

    throw new Error('RecipeConceptStudioComponent route is missing a workspaceSlug segment.');
  }
}
