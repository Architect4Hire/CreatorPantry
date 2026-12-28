import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { RecipeStudioHost } from './recipe-studio-host';
import { ShellNavIconComponent } from '../../shared/nav-icon/shell-nav-icon.component';
import { RecipeSheetComponent } from '../../shared/recipe-sheet/recipe-sheet.component';
import {
  hasOpenQuestion as textHasOpenQuestion,
  ingredientSheetGroups,
  preparationNoteToShow,
  stepSheetGroups,
} from '../../shared/recipe-sheet/recipe-sheet.model';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, defer, distinctUntilChanged, expand, from, of, switchMap, timer } from 'rxjs';
import {
  CpAnchorNavComponent,
  CpAnchorNavItem,
  CpBackLinkComponent,
  CpBadgeComponent,
  CpButtonComponent,
  CpCardComponent,
  CpEmptyStateComponent,
  CpFactComponent,
  CpFactsComponent,
  CpFieldComponent,
  CpIconComponent,
  CpGeneratedLabelComponent,
  CpNoticeComponent,
  CpPageBodyComponent,
  CpPageHeadComponent,
  CpSkeletonComponent,
  CpStatusPillComponent,
} from '@creator-pantry/ui';

import { injectRouteTitle } from '../../core/route-title';

import { ConfirmService } from '../../core/confirm.service';
import {
  AiProposalStatus,
  AiProposalWarning,
  AiWarningKind,
  isTerminalAiStatus,
} from '../../models/ai-proposal.models';
import {
  RecipeDraft,
  RecipeDraftEquipment,
  RecipeDraftGroup,
  RecipeDraftIngredient,
  RecipeDraftStep,
  countItems,
  draftFromProposal,
  ingredientLineStatesAmount,
  missingRequiredFieldsOf,
} from '../../models/recipe-draft.models';
import { RecipeDraftRewrite, RecipeDraftService, WatchRecipeDraftOutcome } from '../../services/recipe-draft.service';
import { IngredientParseService } from '../../services/ingredient-parse.service';
import { AiOperationStatusComponent, AiStatusConnection, isRetryableAiOutcome } from './ai-operation-status.component';

/** Same cadence as the other two AI surfaces, so all three behave identically. */
const POLL_INTERVAL_MS = 2000;
const DEGRADED_POLL_INTERVAL_MS = 8000;
const MAX_CONSECUTIVE_POLL_FAILURES = 3;
const POLL_CEILING_MS = 5 * 60 * 1000;

export type FirstDraftReviewState =
  | 'idle'
  | 'loading'
  | 'watching'
  | 'proposed'
  | 'failed'
  | 'expired'
  | 'gone'
  | 'forbidden'
  | 'discarded'
  /** Already turned into a recipe. Nothing left to decide here. */
  | 'accepted'
  /** Already turned down, on the server's record. */
  | 'rejected';

/**
 * A value the creator rewrote before anything was accepted, or the withdrawal of one.
 *
 * **Nothing here accepts the model's suggestion, and nothing here creates a recipe.** An edit is the
 * creator's own words, held client-side, for the acceptance step to carry into a new recipe. A `null` value
 * withdraws a wording emitted earlier, so a host that kept it must drop it.
 */
export interface RecipeDraftFieldEdit {
  /** The `Add` row's change id for a line, step or item; a bare field name for a recipe-level field. */
  readonly changeId: string;
  /** Which field of that row, or the recipe-level field name. */
  readonly field: string;
  readonly value: string | null;
}

/** What the template addresses a recipe-level field by, in place of a change id. */
const RECIPE_LEVEL = 'recipe';

/** A recipe-level field's name as the page labels it, for saying which one could not be carried. */
const RECIPE_FIELD_LABELS: Readonly<Record<string, string>> = {
  title: 'Title',
  description: 'Description',
  notes: 'Notes',
  yieldText: 'Yield',
  yieldQuantity: 'Yield quantity',
  yieldUnitText: 'Yield unit',
  servingCount: 'Servings',
  servingSize: 'Serving size',
  prepTimeMinutes: 'Prep time',
  cookTimeMinutes: 'Cook time',
  restTimeMinutes: 'Rest time',
  totalTimeMinutes: 'Total time',
};

/** One editable box on screen. The key is what an edit is stored and emitted under. */
interface EditTarget {
  readonly key: string;
  readonly changeId: string;
  readonly field: string;
  readonly label: string;
  readonly original: string;
}

/**
 * Review one AIREC-002 structured first draft: read it, rewrite parts of it, or discard it.
 *
 * **Nothing is created until the creator says so, twice.** Reading and rewriting change nothing anywhere. A
 * recipe exists only after "Create recipe from this draft" is pressed and then confirmed (AF.2.2) — one call,
 * which either creates the recipe and records the decision or writes nothing at all. The draft stays labelled
 * as generated and stays editable right up to that point. In a host's preview ({@link RecipeStudioHost.compactDraft})
 * it is said once, by "Use this draft": the preview edits only the title, and the recipe is edited in the steps
 * that follow it.
 *
 * **Discarding is still client-side, and the page says so rather than implying otherwise.** It clears the
 * draft from this page and leaves it to expire; the wording never claims a rejection was recorded, because
 * none is.
 *
 * **This is a different shape of problem from `cp-ai-proposal-panel`, for the reason the Concept Studio gives.**
 * That panel reviews a field-level diff against an existing recipe, per change, against a disposition
 * endpoint. A first draft has no recipe to diff against, no disposition to record, and arrives as a hundred
 * `Add`/`Set` rows whose group membership is positional — rendered as a flat change list it is unreadable. So
 * this page reconstructs the draft with `draftFromProposal` and renders it as the recipe it is proposing to
 * be. It reuses `cp-ai-operation-status` and the same poll/backoff shape, so the three AI surfaces read as
 * one system.
 */
@Component({
  selector: 'cp-recipe-first-draft-review',
  standalone: true,
  imports: [
    CpPageBodyComponent,
    CpPageHeadComponent,
    FormsModule,
    NgTemplateOutlet,
    AiOperationStatusComponent,
    CpAnchorNavComponent,
    CpBadgeComponent,
    CpButtonComponent,
    CpCardComponent,
    CpEmptyStateComponent,
    CpFactComponent,
    CpFactsComponent,
    CpFieldComponent,
    CpIconComponent,
    CpGeneratedLabelComponent,
    CpNoticeComponent,
    CpSkeletonComponent,
    CpStatusPillComponent,
    RecipeSheetComponent,
    RouterLink,
    CpBackLinkComponent,
    ShellNavIconComponent,
  ],
  templateUrl: './recipe-first-draft-review.component.html',
  styleUrl: './recipe-first-draft-review.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipeFirstDraftReviewComponent {
  /** The page's name, from its own route: what `cp-page-head` prints as the one `h1`. */
  protected readonly pageTitle = injectRouteTitle();

  /** The one sentence the whole page rests on, under its title. */
  protected readonly lede =
    'A suggestion to read and change before anything is kept. No recipe has been created, and nothing on this page is saved until you create one from it.';
  private readonly drafts = inject(RecipeDraftService);
  private readonly ingredientTools = inject(IngredientParseService);
  private readonly confirmService = inject(ConfirmService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly elementRef: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  /** Shared by concurrent leave attempts, so a second one joins the open dialog rather than stacking one. */
  private pendingLeaveConfirm: Promise<boolean> | null = null;

  /** The guided step this review sits in, when it is not on its own page; null there. See {@link RecipeStudioHost}. */
  protected readonly host = inject(RecipeStudioHost, { optional: true });

  readonly workspaceSlug = this.host?.workspaceSlug || this.resolveWorkspaceSlug();

  /**
   * The draft as a preview with one decision, for a host whose next steps edit what it becomes (see
   * {@link RecipeStudioHost.compactDraft}). Read once, like the host's other fields.
   */
  protected readonly compact = this.host?.compactDraft ?? false;

  /** The creator rewrote a value. Their edit, never an acceptance — see {@link RecipeDraftFieldEdit}. */
  readonly fieldEdited = output<RecipeDraftFieldEdit>();

  /** The creator discarded the draft. Nothing was sent anywhere; the host may clear its own state. */
  readonly discarded = output<void>();

  /** A recipe now exists for this draft. Emitted just before the editor opens on it. */
  readonly accepted = output<{ readonly recipeId: string; readonly replayed: boolean }>();

  private readonly requestIdSignal = signal<string | null>(null);
  readonly requestId = this.requestIdSignal.asReadonly();

  private readonly operationSignal = signal<AiProposalStatus | null>(null);
  readonly operation = this.operationSignal.asReadonly();

  /**
   * What made the draft, for the "Drafted by AI" line: the model and the service it ran on, never the prompt.
   * Left out in a guided step, as the studio leaves it out there; "How this was made" still says it in full. The
   * studio's own flow hosts this page too, and names the model, because it is the studio's page.
   */
  protected readonly provenance = computed(() => {
    const proposal = this.operation()?.proposal;
    return proposal && (!this.host || this.host.showMaker) ? `${proposal.modelName} (${proposal.providerName})` : '';
  });

  private readonly watchProblem = signal<'not_found' | 'forbidden' | null>(null);
  private readonly consecutiveFailures = signal(0);
  private readonly pollStopped = signal(false);
  private readonly watching = signal(true);
  private readonly resumeToken = signal(0);

  /** Client-side only. See the class remarks: there is no route to tell the server about this. */
  private readonly wasDiscarded = signal(false);

  /** The creator's own wording, keyed by {@link EditTarget.key}. Never sent anywhere by this component. */
  private readonly editsSignal = signal<ReadonlyMap<string, string>>(new Map());
  readonly edits = this.editsSignal.asReadonly();

  readonly editingKey = signal<string | null>(null);
  readonly editDraft = signal('');
  readonly editError = signal('');

  /** Half-written text for a row whose editor is not open, keyed like {@link edits}. */
  private readonly inProgressSignal = signal<ReadonlyMap<string, string>>(new Map());

  /**
   * Whether the creator has anything here they would be sorry to lose.
   *
   * All three kinds count: a wording they committed, one they half-wrote and moved away from, and whatever is
   * in the box right now. The navigation guard reads this, and a guard that only noticed committed edits
   * would let the most easily lost of the three go without a word.
   */
  readonly hasUnsavedWork = computed(
    () => this.editsSignal().size > 0 || this.inProgressSignal().size > 0 || this.editDraft().length > 0,
  );

  constructor() {
    this.restoreFromUrl();

    // Ask once per distinct set of unit words — a poll that returns the same draft asks nothing new. An answer
    // for an earlier set is dropped by switchMap, so a slow reply can never flag the wrong draft's lines.
    toObservable(this.draftUnitWords)
      .pipe(
        distinctUntilChanged((before, after) => before.join('\n') === after.join('\n')),
        switchMap((words) =>
          words.length === 0 ? of(null) : from(this.ingredientTools.matchUnitWords(this.workspaceSlug, words)),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((outcome) =>
        this.unrecognisedUnitWords.set(
          new Set(
            outcome?.status === 'matched'
              ? outcome.words.filter((word) => word.measurementUnitId === null).map((word) => word.word.trim())
              : [],
          ),
        ),
      );

    // A creator's rewrites live only in this component — there is nothing to save them to — so leaving the
    // page loses them. `?request=` resumes the draft itself, which makes the loss worse rather than better:
    // they come back to the same draft and find their own words gone. frontend.md asks for unsaved creator
    // edits to survive navigation warnings; the router half is the route's CanDeactivateFn, and this is the
    // half the router never sees.
    const beforeUnloadHandler = (event: BeforeUnloadEvent) => {
      if (!this.hasUnsavedWork()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnloadHandler);
    this.destroyRef.onDestroy(() => window.removeEventListener('beforeunload', beforeUnloadHandler));

    // One loop per (request, resume) pair — the key deliberately excludes status, or every transition would
    // tear the loop down and re-ask. Mirrors the Concept Studio and the proposal panel.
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
  }

  // -------------------------------------------------------------------------
  // Watching
  // -------------------------------------------------------------------------

  private readonly pollKey = computed<{ readonly requestId: string; readonly resume: number } | null>(() => {
    const requestId = this.requestIdSignal();
    if (requestId === null || !this.watching() || this.wasDiscarded()) return null;
    return { requestId, resume: this.resumeToken() };
  });

  private pollLoop(requestId: string): Observable<WatchRecipeDraftOutcome> {
    const deadline = Date.now() + POLL_CEILING_MS;
    let failures = 0;

    const ask = (): Observable<WatchRecipeDraftOutcome> => this.drafts.watchStatus(this.workspaceSlug, requestId);

    const again = (outcome: WatchRecipeDraftOutcome): Observable<WatchRecipeDraftOutcome> => {
      if (outcome.status === 'not_found' || outcome.status === 'forbidden') return EMPTY;
      if (outcome.status === 'found' && !RecipeFirstDraftReviewComponent.needsWatching(outcome.operation)) {
        return EMPTY;
      }

      failures = outcome.status === 'unavailable' ? failures + 1 : 0;
      if (failures >= MAX_CONSECUTIVE_POLL_FAILURES) return EMPTY;
      if (Date.now() >= deadline) return EMPTY;

      return timer(failures === 0 ? POLL_INTERVAL_MS : DEGRADED_POLL_INTERVAL_MS).pipe(switchMap(ask));
    };

    return defer(ask).pipe(
      expand(again),
      (source) =>
        new Observable<WatchRecipeDraftOutcome>((subscriber) =>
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

  /** Nothing moves server-side once a draft is `Proposed` — there is no disposition route to move it further. */
  private static needsWatching(operation: AiProposalStatus): boolean {
    return !isTerminalAiStatus(operation.status) && operation.status !== 'Proposed';
  }

  private applyWatchOutcome(outcome: WatchRecipeDraftOutcome): void {
    if (outcome.status === 'found') {
      this.consecutiveFailures.set(0);
      this.watchProblem.set(null);
      this.operationSignal.set(outcome.operation);
      return;
    }

    if (outcome.status === 'unavailable') {
      // The last known state stays on screen. One failed poll must not blank a draft a creator is reading.
      this.consecutiveFailures.update((count) => count + 1);
      return;
    }

    this.watchProblem.set(outcome.status);
  }

  // -------------------------------------------------------------------------
  // Derived view
  // -------------------------------------------------------------------------

  readonly connection = computed<AiStatusConnection>(() => (this.consecutiveFailures() > 0 ? 'degraded' : 'live'));

  readonly state = computed<FirstDraftReviewState>(() => {
    if (this.wasDiscarded()) return 'discarded';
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
      // Decided already. The draft is still readable, and there is nothing left to accept: showing the
      // action again would offer to build a second recipe from a draft that has one.
      case 'Accepted':
      case 'PartiallyAccepted':
        return 'accepted';
      case 'Rejected':
        return 'rejected';
    }
  });

  readonly draft = computed<RecipeDraft>(() => draftFromProposal(this.operation()?.proposal ?? null));

  /**
   * What a recipe cannot be created without and this draft has not supplied.
   *
   * Shown while reviewing rather than discovered at acceptance. AIREC-002's RESTRICTION is that an unresolved
   * value stays explicit, and a creator meeting a missing title as a failure at the end has been told too late.
   */
  readonly missingRequired = computed(() => missingRequiredFieldsOf(this.draft()));

  readonly unresolvedQuestions = computed<readonly AiProposalWarning[]>(() => this.draft().unresolvedQuestions);
  readonly warnings = computed<readonly AiProposalWarning[]>(() => this.draft().warnings);

  readonly hasSafetyCaution = computed(() => this.warnings().some((warning) => warning.kind === 'SafetyCaution'));

  /**
   * Ingredient lines that do not say how much, as they read right now.
   *
   * A draft whose lines arrive as "plain flour, sifted" is a shopping list: nothing downstream can scale it,
   * convert it or be cooked from it. The prompt requires an amount on every line (recipe.first-draft 1.3.0)
   * and a prompt is not a guarantee, so the gap is named here as well, while the line is still one keystroke
   * from being fixed.
   *
   * Read through {@link valueOf} rather than off the draft, so a creator who types the amount in has answered
   * the flag and it goes. A flag that outlived its own fix would be noise, and noise is what gets ignored.
   */
  readonly linesWithoutAmount = computed<readonly string[]>(() =>
    this.draft()
      .ingredientGroups.flatMap((group) => group.items)
      .map((line) => this.valueOf(`${line.changeId}:displayText`, line.displayText) ?? '')
      .filter((text) => text.trim().length > 0 && !ingredientLineStatesAmount(text)),
  );

  /** Whether a line or step still carries the model's question where its value belongs, as it reads right now. */
  hasOpenQuestion(text: string | null | undefined): boolean {
    return textHasOpenQuestion(text);
  }

  /**
   * How many ingredient lines and steps still carry a question, as they read now.
   *
   * Read through {@link valueOf}, so the count goes down as the creator types the answers in, and a mark that
   * outlived its own fix is never left behind.
   */
  readonly openInLines = computed(() => {
    const draft = this.draft();

    return {
      lines: draft.ingredientGroups
        .flatMap((group) => group.items)
        .filter((line) => this.hasOpenQuestion(this.valueOf(`${line.changeId}:displayText`, line.displayText))).length,
      steps: draft.instructionGroups
        .flatMap((group) => group.items)
        .filter((step) => this.hasOpenQuestion(this.valueOf(`${step.changeId}:text`, step.text))).length,
    };
  });

  /**
   * The draft's distinct unit words, trimmed and sorted — the words accepting it will match to CreatorPantry units.
   *
   * The unit field's own word, not the line's display text: a creator can reword the line here, but acceptance
   * records the unit from this field, so this is the word that becomes a recognised unit or an unrecognised one.
   */
  private readonly draftUnitWords = computed<readonly string[]>(() =>
    [
      ...new Set(
        this.draft()
          .ingredientGroups.flatMap((group) => group.items)
          .map((line) => line.unitText?.trim() ?? '')
          .filter((word) => word.length > 0),
      ),
    ].sort(),
  );

  /**
   * The unit words the server said it would record with no unit. Empty until it answers, and empty when it cannot
   * — a warning that could not be worked out is left out rather than guessed at.
   */
  private readonly unrecognisedUnitWords = signal<ReadonlySet<string>>(new Set());

  /**
   * Lines whose unit CreatorPantry does not recognise, with the word and the line as it reads now.
   *
   * Advice, not a bar: the draft can be accepted, and the line keeps its word. But it will not scale or convert
   * until the creator picks a unit in the recipe's ingredients, and saying so here — before acceptance — is how
   * they know which lines to look at there. The same check acceptance makes, asked of the server, so this list is
   * exactly the lines the recipe will flag.
   */
  readonly linesWithUnrecognisedUnit = computed<readonly { readonly unit: string; readonly text: string }[]>(() => {
    const unknown = this.unrecognisedUnitWords();
    if (unknown.size === 0) return [];

    return this.draft()
      .ingredientGroups.flatMap((group) => group.items)
      .filter((line) => unknown.has(line.unitText?.trim() ?? ''))
      .map((line) => ({
        unit: line.unitText!.trim(),
        text: this.valueOf(`${line.changeId}:displayText`, line.displayText) ?? line.displayText,
      }));
  });

  /** Whether one draft line's unit is one CreatorPantry does not recognise, for the mark beside it. */
  unitIsUnrecognised(unitText: string | null): boolean {
    return this.unrecognisedUnitWords().has(unitText?.trim() ?? '');
  }

  readonly ingredientCount = computed(() => countItems(this.draft().ingredientGroups));
  readonly stepCount = computed(() => countItems(this.draft().instructionGroups));

  /** The draft's size in one line, under its title in the preview: "10 ingredients · 10 steps · 6 pieces of equipment". */
  readonly sizeLine = computed(() => {
    const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
    const parts = [
      plural(this.ingredientCount(), 'ingredient', 'ingredients'),
      plural(this.stepCount(), 'step', 'steps'),
    ];
    const equipment = this.draft().equipment.length;
    if (equipment > 0) parts.push(plural(equipment, 'piece of equipment', 'pieces of equipment'));
    return parts.join(' · ');
  });

  /**
   * What the draft says about how much it makes and how long it takes, only where it says anything — the preview's
   * facts. Each value as proposed; the total is the model's own, never added up here (recipes.md).
   */
  readonly sizeAndTime = computed<readonly { readonly label: string; readonly value: string }[]>(() => {
    const { yield: made, timing } = this.draft();
    const minutes = (value: string | null) => (value === null ? null : `${value} min`);
    const batch =
      made.yieldText ?? ([made.yieldQuantity, made.yieldUnitText].filter((part) => part !== null).join(' ') || null);
    const facts: [string, string | null][] = [
      ['Yield', batch],
      ['Serves', made.servingCount],
      ['Prep', minutes(timing.prepTimeMinutes)],
      ['Cook', minutes(timing.cookTimeMinutes)],
      ['Rest', minutes(timing.restTimeMinutes)],
      ['Total', minutes(timing.totalTimeMinutes)],
    ];
    return facts
      .filter((fact): fact is [string, string] => fact[1] !== null && fact[1].trim().length > 0)
      .map(([label, value]) => ({ label, value }));
  });

  /** Whether the draft proposed nothing about yield, servings or time — said in the preview as one sentence. */
  readonly noSizeOrTime = computed(() => this.sizeAndTime().length === 0);

  /** The equipment as one line: "Loaf pan, parchment paper (optional), whisk". */
  readonly equipmentLine = computed(() =>
    this.draft()
      .equipment.map((item) => {
        const text = this.valueOf(`${item.changeId}:displayText`, item.displayText) ?? item.displayText;
        return item.isOptional ? `${text} (optional)` : text;
      })
      .join(', '),
  );

  /** A line's preparation note when the line does not already say it (the full review's own line editor). */
  preparationNoteShown(line: RecipeDraftIngredient): string | null {
    return preparationNoteToShow(line.preparationNote, this.valueOf(`${line.changeId}:displayText`, line.displayText));
  }

  /** The draft's ingredients and method as the shared recipe sheet reads them, in the creator's own wording where they have reworded a line. */
  readonly previewIngredients = computed(() =>
    ingredientSheetGroups(this.draft(), {
      read: (key, proposed) => this.valueOf(key, proposed),
      unitWarning: (line) =>
        this.unitIsUnrecognised(line.unitText) ? `Unit “${line.unitText?.trim()}” not recognised` : null,
    }),
  );
  readonly previewSteps = computed(() =>
    stepSheetGroups(this.draft(), { read: (key, proposed) => this.valueOf(key, proposed) }),
  );

  /** In-page destinations over one long document. Not tabs — everything is present, this only moves you. */
  readonly sections = computed<readonly CpAnchorNavItem[]>(() => {
    const draft = this.draft();
    const items: CpAnchorNavItem[] = [];

    const unresolved = this.unresolvedQuestions().length;
    if (unresolved > 0) {
      items.push({
        targetId: 'cp-draft-unresolved',
        label: 'Unresolved questions',
        detail: `${unresolved} to answer`,
      });
    }
    if (this.warnings().length > 0) {
      items.push({ targetId: 'cp-draft-warnings', label: 'Worth checking', detail: `${this.warnings().length}` });
    }

    items.push({ targetId: 'cp-draft-overview', label: 'Overview' });
    items.push({ targetId: 'cp-draft-yield', label: 'Yield and timing' });
    items.push({
      targetId: 'cp-draft-ingredients',
      label: 'Ingredients',
      detail: `${this.ingredientCount()} ${this.ingredientCount() === 1 ? 'line' : 'lines'}`,
    });
    items.push({
      targetId: 'cp-draft-method',
      label: 'Method',
      detail: `${this.stepCount()} ${this.stepCount() === 1 ? 'step' : 'steps'}`,
    });
    if (draft.equipment.length > 0) {
      items.push({ targetId: 'cp-draft-equipment', label: 'Equipment', detail: `${draft.equipment.length}` });
    }
    if (draft.unrecognisedFields.length > 0) {
      items.push({
        targetId: 'cp-draft-extra',
        label: 'Also suggested',
        detail: `${draft.unrecognisedFields.length}`,
      });
    }
    items.push({ targetId: 'cp-draft-provenance', label: 'How this was made' });

    return items;
  });

  readonly activeSection = signal<string | null>(null);

  readonly canAskAgain = computed(() => {
    const operation = this.operationSignal();
    return operation !== null && isRetryableAiOutcome(operation.status, operation.failureCategory);
  });

  /** Whether the page has stopped asking on its own and is waiting to be told to look again. */
  readonly canCheckAgain = computed(() => {
    if (this.requestIdSignal() === null || this.wasDiscarded()) return false;
    if (!this.watching()) return true;

    const operation = this.operationSignal();
    return this.pollStopped() && (operation === null || RecipeFirstDraftReviewComponent.needsWatching(operation));
  });

  readonly isWatching = computed(() => this.watching() && !this.pollStopped() && !this.wasDiscarded());

  // -------------------------------------------------------------------------
  // Reading a value
  // -------------------------------------------------------------------------

  /**
   * What to show for a field: the creator's own wording if they wrote one, otherwise the model's.
   *
   * An absent value is never blanked into an empty cell — the template renders {@link NOT_SUPPLIED} for it,
   * so "the model did not propose a rest time" and "the rest time is zero" cannot look the same.
   */
  valueOf(key: string, proposed: string | null): string | null {
    return this.editsSignal().get(key) ?? proposed;
  }

  isEdited(key: string): boolean {
    return this.editsSignal().has(key);
  }

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------

  /**
   * Opens the editor for one field.
   *
   * Half-written text is kept when the creator moves to another row and restored when they come back. Only
   * one editor is open at a time, so without this, clicking "Edit" on a second line would silently throw away
   * whatever was typed into the first — the same loss the navigation guard exists to prevent, one screen
   * further in.
   */
  startEdit(target: EditTarget): void {
    this.stashCurrentDraft();

    this.editError.set('');
    this.editDraft.set(this.inProgressSignal().get(target.key) ?? this.valueOf(target.key, target.original) ?? '');
    this.editingKey.set(target.key);
    this.focusEditor();
  }

  /** Closes the editor and keeps the half-written text, so reopening the row resumes it. */
  cancelEdit(): void {
    this.stashCurrentDraft();
    this.closeEditor();
  }

  /** Remembers what is in the open box, unless it is only the value that was already there. */
  private stashCurrentDraft(): void {
    const key = this.editingKey();
    if (key === null) return;

    const typed = this.editDraft();
    if (typed.length > 0) this.inProgressSignal.update((drafts) => new Map(drafts).set(key, typed));
  }

  private forgetInProgress(key: string): void {
    this.inProgressSignal.update((drafts) => {
      const next = new Map(drafts);
      next.delete(key);
      return next;
    });
  }

  private closeEditor(): void {
    const key = this.editingKey();
    this.editingKey.set(null);
    this.editDraft.set('');
    this.editError.set('');
    if (key !== null) this.restoreFocusTo(key);
  }

  /**
   * Records the creator's wording for one field.
   *
   * Emitted, not applied to anything: this page writes nothing, and the edit travels to whatever eventually
   * creates a recipe. A box emptied to whitespace is a refusal rather than a deletion — there is no way to
   * propose "this field should be blank" that is distinguishable from a slip, so it says so and keeps both
   * the model's value and any earlier edit.
   */
  applyEdit(target: EditTarget): void {
    const value = this.editDraft().trim();

    if (value.length === 0) {
      this.editError.set('Write your version, or cancel to keep what was suggested.');
      return;
    }

    this.editsSignal.update((edits) => new Map(edits).set(target.key, value));
    this.forgetInProgress(target.key);
    this.fieldEdited.emit({ changeId: target.changeId, field: target.field, value });
    this.closeEditor();
  }

  /** Withdraws an edit, putting the model's own wording back. Emits `null` so a host drops its copy. */
  revertEdit(target: EditTarget): void {
    this.editsSignal.update((edits) => {
      const next = new Map(edits);
      next.delete(target.key);
      return next;
    });
    this.forgetInProgress(target.key);
    this.fieldEdited.emit({ changeId: target.changeId, field: target.field, value: null });
    this.closeEditor();
  }

  /**
   * Puts focus in the box that just replaced the button the creator pressed.
   *
   * Opening the editor destroys that button, so without this the keyboard user is dropped back to
   * `&lt;body&gt;` — on a page of a hundred rows, that means returning to the top of the document.
   */
  private focusEditor(): void {
    afterNextRender(
      () => this.elementRef.nativeElement.querySelector<HTMLTextAreaElement>('.draft-editor textarea')?.focus(),
      { injector: this.injector },
    );
  }

  /** And the reverse on close: back to the row's own Edit button, not to the top of the page. */
  private restoreFocusTo(key: string): void {
    afterNextRender(
      () => this.elementRef.nativeElement.querySelector<HTMLElement>(`[data-edit-for="${CSS.escape(key)}"]`)?.focus(),
      { injector: this.injector },
    );
  }

  /** Builds the identity an edit is stored under. Recipe-level fields have no row, so the field name is it. */
  editTarget(changeId: string, field: string, label: string, original: string | null): EditTarget {
    return { key: `${changeId}:${field}`, changeId, field, label, original: original ?? '' };
  }

  // -------------------------------------------------------------------------
  // Discarding
  // -------------------------------------------------------------------------

  /**
   * Clears the draft from this page.
   *
   * Client-side, and the confirmation says so: there is no route to record a rejection for a workspace-level
   * request, so the draft is simply left to expire. Claiming otherwise would be the one thing a review
   * surface must not do, which is report work it did not do.
   */
  async discard(): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Discard this draft?',
      message:
        'It will be cleared from this page and left to expire on its own. Nothing is sent anywhere, and no ' +
        'recipe was created. Your own edits to it are lost.',
      confirmLabel: 'Discard draft',
      cancelLabel: 'Keep reviewing',
      tone: 'danger',
    });

    if (!confirmed) return;

    this.wasDiscarded.set(true);
    this.editingKey.set(null);
    this.editDraft.set('');
    this.editError.set('');
    this.editsSignal.set(new Map());
    this.inProgressSignal.set(new Map());
    this.discarded.emit();
    this.host?.draftDiscarded();
  }

  // -------------------------------------------------------------------------
  // Accepting the draft into a recipe
  // -------------------------------------------------------------------------

  private readonly acceptingSignal = signal(false);

  /** The acceptance is on its way. */
  readonly accepting = this.acceptingSignal.asReadonly();

  private readonly acceptProblemSignal = signal<string | null>(null);

  /** Why the last attempt to create the recipe did not, in words. */
  readonly acceptProblem = this.acceptProblemSignal.asReadonly();

  /**
   * The creator's rewrites as the acceptance route takes them, and any it cannot take.
   *
   * A line, step or item is addressed by its own `Add` row. A recipe-level field is addressed on screen as
   * `recipe:<field>` and has to be matched to the `Set` row that proposed it — and when the draft proposed
   * none, there is no row for the creator's wording to replace, so it cannot be carried.
   */
  private readonly rewritePlan = computed<{
    readonly rewrites: readonly RecipeDraftRewrite[];
    readonly uncarried: readonly string[];
  }>(() => {
    const changes = this.operation()?.proposal?.changes ?? [];
    const rewrites: RecipeDraftRewrite[] = [];
    const uncarried: string[] = [];

    for (const [key, value] of this.editsSignal()) {
      const separator = key.indexOf(':');
      const changeId = key.slice(0, separator);
      const field = key.slice(separator + 1);

      if (changeId !== RECIPE_LEVEL) {
        rewrites.push({ changeId, field, value });
        continue;
      }

      const row = changes.find(
        (change) => change.changeKind === 'Set' && change.targetKind === 'Recipe' && change.fieldName === field,
      );

      if (row) rewrites.push({ changeId: row.changeId, field, value });
      else uncarried.push(RECIPE_FIELD_LABELS[field] ?? field);
    }

    return { rewrites, uncarried };
  });

  /**
   * Why the recipe cannot be created yet, or null when it can be asked for.
   *
   * Each of these is something the server would refuse, said here first and in terms the creator can act on
   * — and the first one is something it would not refuse but should not be sent: text still in an open box
   * would be left behind.
   */
  readonly acceptBlocker = computed<string | null>(() => {
    if (this.editingKey() !== null || this.inProgressSignal().size > 0) {
      return 'Finish or cancel the edit you have open first, so it is not left behind.';
    }

    const { uncarried } = this.rewritePlan();

    if (uncarried.length > 0) {
      const fields = uncarried.join(', ').toLowerCase();

      return (
        `This draft did not include ${fields}, so what you wrote there cannot be carried into a recipe. ` +
        'Remove that edit, or discard this draft and ask for another.'
      );
    }

    const title = this.valueOf(`${RECIPE_LEVEL}:title`, this.draft().title);

    if (title === null || title.trim().length === 0) {
      return 'A recipe needs a title, and this draft has none. Discard it and ask for another.';
    }

    return null;
  });

  readonly canAccept = computed(
    () => this.state() === 'proposed' && !this.accepting() && this.acceptBlocker() === null,
  );

  /**
   * Turns the reviewed draft, with the creator's rewrites, into a new recipe — after asking.
   *
   * The whole draft is accepted: every part is named, because that is how the request states what was
   * reviewed. Retrying is safe without anything minted here: the server recognises a draft that has already
   * been accepted and answers with the recipe it became, never a second one.
   */
  async accept(): Promise<void> {
    const requestId = this.requestIdSignal();
    const proposal = this.operation()?.proposal ?? null;

    // `aria-disabled` keeps the button focusable, so a second press arrives here and is refused here.
    if (requestId === null || proposal === null || !this.canAccept()) return;

    // Held from before the question is asked, so a second press while the dialog is open cannot ask twice —
    // and separately from `accepting`, so the button does not claim to be creating anything while the
    // creator is still deciding.
    if (this.acceptAsked) return;
    this.acceptAsked = true;

    try {
      await this.confirmAndAccept(
        requestId,
        proposal.changes.map((change) => change.changeId),
      );
    } finally {
      this.acceptAsked = false;
      this.acceptingSignal.set(false);
    }
  }

  /** True from the moment the question is asked until its answer has been acted on. */
  private acceptAsked = false;

  private async confirmAndAccept(requestId: string, acceptedChangeIds: readonly string[]): Promise<void> {
    const { rewrites } = this.rewritePlan();

    this.acceptProblemSignal.set(null);

    // The preview asks nothing more: "Use this draft" says what it does, the only rewrite it allows is the title in
    // view beside the button, and the recipe it makes is edited in the steps that follow. The full review keeps the
    // question (AF.2.2), because there it is the last word on rewrites made anywhere in a long page above it.
    const confirmed =
      this.compact ||
      (await this.confirmService.confirm({
        title: 'Create a recipe from this draft?',
        message:
          'A new recipe will be added to your library from this draft' +
          (rewrites.length > 0
            ? `, with your ${rewrites.length === 1 ? 'rewrite' : `${rewrites.length} rewrites`} in place of the suggestions.`
            : ', as it is shown here.') +
          (this.hasSafetyCaution()
            ? ' It carries a safety caution above — check that part before you publish anything from it.'
            : '') +
          ' You can keep editing it afterwards.',
        confirmLabel: 'Create recipe',
        cancelLabel: 'Keep reviewing',

        // Not the danger tone: this creates something and loses nothing.
        tone: 'neutral',
      }));

    if (!confirmed) return;

    this.acceptingSignal.set(true);

    const outcome = await this.drafts.acceptDraft(this.workspaceSlug, requestId, { acceptedChangeIds, rewrites });

    this.acceptingSignal.set(false);

    switch (outcome.status) {
      case 'accepted':
        // Only now. The rewrites are in the recipe, so there is nothing left here to lose and the leave
        // guard must not ask about them on the way to the editor.
        this.editsSignal.set(new Map());
        this.inProgressSignal.set(new Map());
        this.editDraft.set('');
        this.accepted.emit({ recipeId: outcome.recipeId, replayed: outcome.replayed });
        if (this.host) {
          this.host.accepted(outcome.recipeId);
          return;
        }
        await this.router.navigate(['/', this.workspaceSlug, 'recipes', outcome.recipeId]);
        return;

      case 'refused':
        this.acceptProblemSignal.set(outcome.message);
        return;

      case 'already_decided':
        this.acceptProblemSignal.set(
          'This draft has already been decided, so no recipe was created from it just now. Checking where it stands…',
        );

        // Its real status decides what this page offers next, so it is read again rather than guessed.
        this.checkAgain();
        return;

      case 'not_found':
        this.watchProblem.set('not_found');
        return;

      case 'forbidden':
        this.acceptProblemSignal.set('Your role in this workspace does not permit creating recipes.');
        return;

      case 'unavailable':
        this.acceptProblemSignal.set(
          "Couldn't reach the server, so we don't know whether the recipe was created. Try again — if it was, " +
            'you will be taken to that recipe rather than getting a second one.',
        );
        return;
    }
  }

  /**
   * Used by the route's <c>CanDeactivateFn</c>: resolves immediately when there is nothing to lose, and
   * otherwise asks the creator.
   *
   * A browser close or refresh is not covered here and cannot be — see the `beforeunload` listener in the
   * constructor. Discarding on purpose has already cleared the edits by the time this is asked, so leaving
   * afterwards is silent, which is right: they were asked once already.
   */
  confirmDiscardIfDirty(): Promise<boolean> {
    if (!this.hasUnsavedWork()) return Promise.resolve(true);

    this.pendingLeaveConfirm ??= this.confirmService
      .confirm({
        title: 'Leave your edits behind?',
        message:
          "Your rewrites to this draft haven't been kept anywhere — they are only saved when you create the " +
          'recipe. If you leave now, they are lost. The draft itself will still be here.',
        confirmLabel: 'Leave',
        cancelLabel: 'Keep reviewing',
        tone: 'danger',
      })
      .finally(() => {
        this.pendingLeaveConfirm = null;
      });

    return this.pendingLeaveConfirm;
  }

  // -------------------------------------------------------------------------
  // Checking again, stopping
  // -------------------------------------------------------------------------

  checkAgain(): void {
    this.consecutiveFailures.set(0);
    this.watching.set(true);
    this.resumeToken.update((token) => token + 1);
  }

  onSectionActivated(item: CpAnchorNavItem): void {
    this.goToSection(item.targetId);
  }

  /** Takes the creator to one part of the draft: the nav's destinations, and the links in the questions' note. */
  goToSection(targetId: string): void {
    this.activeSection.set(targetId);

    // The nav neither scrolls nor moves focus, by design — it emits and the consumer decides. The heading is
    // what should receive focus, so a keyboard or screen-reader user lands on the section's name rather than
    // somewhere in the middle of it.
    //
    // Scoped to this host rather than `document`: these ids are not instance-namespaced, so a second mounted
    // instance would otherwise steal the target.
    //
    // The scroll is smooth unless the creator asked for reduced motion. No stylesheet makes it so: global.scss
    // only switches `scroll-behavior` off under `prefers-reduced-motion`, it never turns it on, so leaving
    // `behavior` out is an instant jump over a long draft — which is what read as choppy. Focus is moved with
    // `preventScroll`, because focusing without it would cut the smooth scroll short.
    const heading = this.elementRef.nativeElement.querySelector<HTMLElement>(`#${CSS.escape(targetId)}`);
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    heading?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    heading?.focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------
  // Template helpers
  // -------------------------------------------------------------------------

  readonly notSupplied = NOT_SUPPLIED;

  /**
   * What a flag is called to a creator.
   *
   * The same vocabulary the proposal panel uses, so an assumption reads the same wherever a creator meets
   * one. None of these is a safety verdict: an unflagged draft has not been found safe, it has simply not
   * been flagged (ai.md), which the template says in words beside the list.
   */
  warningLabel(kind: AiWarningKind): string {
    return WARNING_LABELS[kind];
  }

  ingredientLabel(line: RecipeDraftIngredient): string {
    return line.displayText.length > 0 ? line.displayText : 'this ingredient line';
  }

  stepLabel(step: RecipeDraftStep, index: number): string {
    return `Step ${index + 1}`;
  }

  equipmentLabel(item: RecipeDraftEquipment): string {
    return item.displayText.length > 0 ? item.displayText : 'this equipment';
  }

  groupHeading<TItem>(group: RecipeDraftGroup<TItem>, index: number, total: number): string | null {
    // An untitled group among several still needs telling apart; a lone untitled group is the ordinary
    // ungrouped case and gets no heading at all (recipes.md: grouping is opt-in).
    if (group.title !== null) return group.title;
    return total > 1 ? `Group ${index + 1}` : null;
  }

  // -------------------------------------------------------------------------
  // URL resume
  // -------------------------------------------------------------------------

  private restoreFromUrl(): void {
    const requestId = this.host ? this.host.draftRequestId : this.route.snapshot.queryParamMap.get('request');
    if (requestId !== null && requestId.length > 0) this.requestIdSignal.set(requestId);
  }

  /** Written with `replaceUrl`, so polling is resumable after a refresh without cluttering browser history. */
  private writeUrl(): void {
    // Hosted, there is no address of its own to keep: leaving the draft is the host's to act on.
    if (this.host) {
      if (this.requestIdSignal() === null) this.host.draftClosed();
      return;
    }

    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: { request: this.requestIdSignal() },
    });
  }

  /** Starts this page over on a different request. Used by a host and by the discarded state's own action. */
  watchRequest(requestId: string | null): void {
    this.requestIdSignal.set(requestId);
    this.operationSignal.set(null);
    this.watchProblem.set(null);
    this.wasDiscarded.set(false);
    this.editsSignal.set(new Map());
    this.inProgressSignal.set(new Map());
    this.editingKey.set(null);
    this.editDraft.set('');
    this.editError.set('');
    this.consecutiveFailures.set(0);
    this.watching.set(true);
    this.pollStopped.set(false);
    this.writeUrl();
  }

  private resolveWorkspaceSlug(): string {
    for (let node: ActivatedRoute | null = this.route; node; node = node.parent) {
      const slug = node.snapshot.paramMap.get('workspaceSlug');
      if (slug) return slug;
    }

    throw new Error('RecipeFirstDraftReviewComponent route is missing a workspaceSlug segment.');
  }
}

/** What an unsupplied value reads as. Never a blank: absent and empty must not look the same. */
const NOT_SUPPLIED = 'Not suggested';

/** Mirrors `AiProposalPanelComponent`'s own labels, so one vocabulary covers every AI surface. */
const WARNING_LABELS: Readonly<Record<AiWarningKind, string>> = {
  Unspecified: 'Note',
  Assumption: 'Assumed',
  CulinaryCaution: 'Worth your judgement',
  NonScalableLanguage: "Doesn't scale or convert",
  UnverifiedClaim: 'Not verified',
  SafetyCaution: 'Check this yourself',
  UnresolvedQuestion: 'Needs your answer',
  // Not a caution: it says what the model was doing, not that the result needs checking.
  Rationale: 'Why this changed',
  // AIREC-005: a declared goal that could not be met, in full or in part.
  Limitation: 'Could not be done',
};
