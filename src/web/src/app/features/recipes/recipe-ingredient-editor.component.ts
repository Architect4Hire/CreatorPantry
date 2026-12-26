import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subject, debounceTime, map, switchMap } from 'rxjs';
import {
  CpAnchorNavComponent,
  CpAnchorNavItem,
  CpButtonComponent,
  CpCheckboxComponent,
  CpComboboxComponent,
  CpComboboxOption,
  CpDialogComponent,
  CpEmptyStateComponent,
  CpFieldComponent,
  CpFieldRowComponent,
  CpIconComponent,
  CpNoticeComponent,
  CpRuledListComponent,
  CpSheetComponent,
  CpStatusPillComponent,
  CpStatusPillTone,
} from '@creator-pantry/ui';

import { IngredientScaling, RecipeIngredientGroup } from '../../models/recipe.models';
import {
  IngredientMatchCandidate,
  ParsedIngredientLine,
  UnitMatchCandidate,
} from '../../models/ingredient-parse.models';
import { Ingredient } from '../../models/reference.models';
import {
  INGREDIENT_SEARCH_MIN_LENGTH,
  ReferenceService,
  SearchIngredientsOutcome,
} from '../../services/reference.service';
import {
  IngredientLinesAccepted,
  IngredientPasteReviewComponent,
  PasteTargetGroup,
} from './ingredient-paste-review.component';
import { IngredientUnitPickerComponent } from './ingredient-unit-picker.component';
import { GroupedPlace, handleMoveFor, handleTarget, moveToPlace } from './recipe-editor.model';
import { UnitCatalogueState, recipeUnitName, withRecipeUnitName } from './recipe-unit-options';

/** Where a row's ingredient/unit stand relative to the shared catalogue — a UI-only summary, never sent as-is. */
export type IngredientRowMatchState = 'matched' | 'ambiguous' | 'unmatched' | 'unreviewed';

/**
 * The editor's own working copy of one ingredient line — a `key` stable across reorders for `@for`
 * tracking (the server `id`, when there is one, doubles as it; a brand-new or just-accepted row has
 * none yet).
 *
 * `displayText` is the creator's own words, preserved verbatim (recipes.md) — nothing here ever rewrites a
 * line the creator wrote. A row added by hand is the one case where nobody has written one yet: this editor
 * offers no control for it, so `displayTextIsComposed` marks the row as still assembling its line from the
 * fields it does offer. See `composeDisplayText`.
 *
 * `quantityText` is edited as free text rather than as a numeric/fraction widget: the tokenizer's exact
 * parsed value is shown alongside as a read-only annotation, not replaced by an editor that would have to
 * reproduce its own fraction arithmetic.
 */
export interface EditableIngredientRow {
  readonly key: string;
  id: string | null;
  displayText: string;
  /**
   * Whether `displayText` is still being assembled from this row's other fields rather than being text the
   * creator owns. True only for a row added by hand and not yet given a line of its own; a pasted row, a row
   * loaded from the server, and any row whose `displayText` is patched directly are all false, and their text
   * is never rewritten.
   */
  displayTextIsComposed: boolean;
  ingredientNameText: string;
  quantityText: string;

  /**
   * The upper bound of a recorded range, carried and never edited.
   *
   * There is no control for it: a range is something a recipe already holds ("2–3 cups"), and this editor
   * offers one quantity field. But `IngredientGroups` is a full replace and the server applies a submitted
   * line wholesale, so a row that does not carry this is a row whose next save clears it — a recipe losing its
   * range because the creator renamed the title. Cleared only when the quantity itself is retyped, because
   * "2–3" edited to "5" is not 5–3 (see `patchRow`).
   */
  quantityUpper: number | null;
  detectedQuantityText: string | null;
  unitId: string | null;
  unitLabel: string;
  ingredientId: string | null;
  matchState: IngredientRowMatchState;
  preparationNote: string;
  isOptional: boolean;
  scalingBehavior: IngredientScaling;
  /** Populated only right after a parse-accept that left the match unresolved/ambiguous, for the confirmation picker below. */
  ingredientCandidates: readonly IngredientMatchCandidate[];
  unitCandidates: readonly UnitMatchCandidate[];
}

export interface EditableIngredientGroup {
  readonly key: string;
  id: string | null;
  title: string;
  ingredients: EditableIngredientRow[];
}

/**
 * What the editor holds once the recipe it was given is read again — the answer to an autosave, which is the same
 * list with the server's ids on it.
 *
 * Seeding from that answer as it stands replaces every line the creator added here with one under a new key, and
 * Angular then rebuilds its row: the Ingredient box they were choosing from loses its focus and its list, and a line
 * they had only just added, which a save leaves out for having no words yet, disappears from under the pointer. So a
 * line keeps its key, and the editor's own blank lines stay where they were. A key is this screen's name for a line
 * and is never sent; the id is what the server knows it by.
 *
 * Lines are matched the way the request was made: the ones with words, in order, within each group. A recipe whose
 * lines do not line up that way — a different number of groups, or of written lines — is not guessed at and is
 * taken as the server has it, as a recipe read for the first time is.
 */
export function carryLocalLines(
  before: readonly EditableIngredientGroup[],
  after: readonly EditableIngredientGroup[],
): EditableIngredientGroup[] {
  if (before.length !== after.length) return [...after];

  return after.map((group, groupIndex) => {
    const earlier = before[groupIndex];
    const written = earlier.ingredients.filter((row) => row.displayText.trim().length > 0);
    if (written.length !== group.ingredients.length) return { ...group, key: earlier.key };

    let next = 0;
    return {
      ...group,
      key: earlier.key,
      ingredients: earlier.ingredients.map((row) =>
        row.displayText.trim().length > 0 ? { ...group.ingredients[next++], key: row.key } : row,
      ),
    };
  });
}

/** The id prefix of a group's own anchor — what `CpAnchorNavComponent` jumps to, and what it comes back as. */
const GROUP_ANCHOR_PREFIX = 'ingredient-group-';

/**
 * How long the ingredient search waits for the typing to stop.
 *
 * The ingredient catalogue is far too large to hold client-side, so every keystroke is a potential request.
 * Long enough that an ordinary word costs one request instead of six; short enough that the list still feels
 * like it is answering the typing.
 */
export const INGREDIENT_SEARCH_DEBOUNCE_MS = 250;

/**
 * "Nothing to offer", as one shared value.
 *
 * A fresh `[]` per change detection would be a new `options` identity for every row's popup on every pass,
 * which rebuilds lists nobody touched.
 */
const NO_OPTIONS: readonly CpComboboxOption[] = [];

/**
 * The one ingredient search, and which row asked for it.
 *
 * One search rather than one per row, because one box has focus at a time. A row only ever sees results
 * tagged with its own key, so a list fetched for the line above can never be offered as this line's matches.
 */
export type IngredientSearchState =
  | { readonly status: 'idle'; readonly rowKey: null }
  | { readonly status: 'searching'; readonly rowKey: string }
  | { readonly status: 'tooShort'; readonly rowKey: string }
  | { readonly status: 'unavailable'; readonly rowKey: string }
  | {
      readonly status: 'found';
      readonly rowKey: string;
      readonly ingredients: readonly Ingredient[];
      readonly hasMore: boolean;
    };

/** The state one search outcome leaves the row that asked for it in. */
function ingredientSearchState(rowKey: string, outcome: SearchIngredientsOutcome): IngredientSearchState {
  switch (outcome.status) {
    case 'found':
      return { status: 'found', rowKey, ingredients: outcome.ingredients, hasMore: outcome.hasMore };
    case 'tooShort':
      return { status: 'tooShort', rowKey };
    default:
      return { status: 'unavailable', rowKey };
  }
}

/**
 * One catalogue ingredient as a combobox row.
 *
 * The aliases are shown because they are *why* the search matched: "scallion" answering with green onion is
 * otherwise indistinguishable from a bug.
 */
function ingredientOption(ingredient: Ingredient): CpComboboxOption {
  return {
    id: ingredient.id,
    label: ingredient.canonicalName,
    detail: ingredient.aliases.length === 0 ? undefined : `also ${ingredient.aliases.join(', ')}`,
  };
}

/**
 * What to call a group in a list of them: the creator's own heading, or its position when it has none.
 *
 * Shared by the group nav and the paste dialog's destination selector, so the two cannot come to call the same
 * group different things.
 */
function groupLabel(group: EditableIngredientGroup, index: number): string {
  return group.title.trim() || `Group ${index + 1} (untitled)`;
}

/**
 * Whether these groups are sections the creator actually has, rather than the one implicit list an ungrouped
 * recipe is presented as.
 *
 * More than one group counts even when both are untitled: a creator who asked for two lists has sections,
 * whatever they have called them so far.
 */
function hasNamedGroups(groups: readonly EditableIngredientGroup[]): boolean {
  return groups.length > 1 || groups.some((group) => group.title.trim().length > 0);
}

/** Swaps the item named by `key` with its neighbour in `direction`; a no-op at either end of the list. */
function moveByKey<T extends { readonly key: string }>(items: readonly T[], key: string, direction: -1 | 1): T[] {
  const index = items.findIndex((item) => item.key === key);
  const target = index + direction;
  if (index === -1 || target < 0 || target >= items.length) return [...items];

  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function blankRow(): EditableIngredientRow {
  return {
    key: crypto.randomUUID(),
    id: null,
    displayText: '',
    displayTextIsComposed: true,
    ingredientNameText: '',
    quantityText: '',
    quantityUpper: null,
    detectedQuantityText: null,
    unitId: null,
    unitLabel: '',
    ingredientId: null,
    matchState: 'unreviewed',
    preparationNote: '',
    isOptional: false,
    scalingBehavior: 'Proportional',
    ingredientCandidates: [],
    unitCandidates: [],
  };
}

/** True for what a quantity field may hold: nothing yet, or digits with at most one decimal point. */
export function isPlainNumberText(text: string): boolean {
  return /^\d*\.?\d*$/.test(text);
}

/**
 * The line a hand-entered row will be saved as, assembled from the only fields this editor lets a creator
 * type into.
 *
 * A row added with "Add ingredient" has no `displayText` control of its own, so without this its line would
 * stay empty and `RecipeEditorComponent` would drop the row from the request — the whole line lost although
 * every visible field was filled in. It matters more than a fallback, too: `IngredientInput` carries no
 * free-text unit or ingredient name, so for a hand-entered line this text is the only place the creator's own
 * wording of either one survives at all.
 *
 * Assembled from the creator's own words and nothing else — it reads no vocabulary and invents no wording —
 * and only ever for a row that has none of its own (see `displayTextIsComposed`). A row with nothing filled
 * in composes to an empty string, which is what still keeps an abandoned blank row out of a save.
 */
export function composeDisplayText(
  row: Pick<EditableIngredientRow, 'quantityText' | 'unitLabel' | 'ingredientNameText' | 'preparationNote'>,
): string {
  const amount = [row.quantityText, row.unitLabel, row.ingredientNameText]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(' ');
  const preparation = row.preparationNote.trim();

  if (amount.length === 0) return preparation;

  return preparation.length === 0 ? amount : `${amount}, ${preparation}`;
}

/**
 * A pending choice for an ambiguous/unresolved match before the line is accepted. `undefined` means "use
 * whatever the parse resolved" (or leave pending review, if nothing did); `null` is the creator's explicit
 * "leave unmatched"; a candidate is the creator's explicit pick among the alternates.
 */
export interface IngredientRowMatchOverrides {
  readonly ingredient?: IngredientMatchCandidate | null;
  readonly unit?: UnitMatchCandidate | null;
}

/** Builds a proposal row from one parsed line — a value the creator can still edit or discard, never a fact. */
export function rowFromParsedLine(
  line: ParsedIngredientLine,
  overrides: IngredientRowMatchOverrides = {},
): EditableIngredientRow {
  const quantity = line.tokens.quantity;
  const ingredientMatch = line.ingredientMatch;
  const unitMatch = line.unitMatch;

  const ingredientDecided = overrides.ingredient !== undefined;
  const ingredientResolved = ingredientDecided ? overrides.ingredient : (ingredientMatch?.resolved ?? null);
  const unitDecided = overrides.unit !== undefined;
  const unitResolved = unitDecided ? overrides.unit : (unitMatch?.resolved ?? null);

  const ingredientNeedsReview = !ingredientDecided && ingredientMatch !== null && ingredientResolved === null;
  const unitNeedsReview = !unitDecided && unitMatch !== null && unitResolved === null;

  let matchState: IngredientRowMatchState = 'unreviewed';
  if (ingredientMatch !== null || unitMatch !== null) {
    if (ingredientNeedsReview || unitNeedsReview) {
      matchState = 'ambiguous';
    } else if ((ingredientDecided && ingredientResolved === null) || (unitDecided && unitResolved === null)) {
      matchState = 'unmatched';
    } else {
      matchState = 'matched';
    }
  }

  return {
    key: crypto.randomUUID(),
    id: null,
    displayText: line.tokens.originalText,
    // The pasted line is the creator's own text; editing the parsed reading beside it never rewrites it.
    displayTextIsComposed: false,
    ingredientNameText: ingredientResolved?.canonicalName ?? line.tokens.ingredientText?.text ?? '',
    quantityText: quantity?.span.text ?? '',
    // The parser can report a range, but its bounds are exact fractions and this editor does no fraction
    // arithmetic (see `parseQuantity`). A pasted range keeps its wording in `displayText`; only the structured
    // upper bound goes unrecorded, exactly as the lower one is best-effort.
    quantityUpper: null,
    detectedQuantityText: quantity && !quantity.isInvalid ? quantity.span.text : null,
    unitId: unitResolved?.measurementUnitId ?? null,
    unitLabel: unitResolved?.displayName ?? line.tokens.unitCandidate?.text ?? '',
    ingredientId: ingredientResolved?.ingredientId ?? null,
    matchState,
    preparationNote: line.tokens.preparationText.map((span) => span.text).join(', '),
    isOptional: line.tokens.isOptional,
    scalingBehavior: 'Proportional',
    ingredientCandidates: ingredientNeedsReview ? (ingredientMatch?.alternates ?? []) : [],
    unitCandidates: unitNeedsReview ? (unitMatch?.alternates ?? []) : [],
  };
}

/** Applies one edit to a row, then recomposes its line if the row is still composing one. */
function patchRow(
  row: EditableIngredientRow,
  patch: Partial<Omit<EditableIngredientRow, 'key' | 'id'>>,
): EditableIngredientRow {
  const patched = { ...row, ...patch };

  // A retyped quantity is no longer the range the recipe recorded, and there is no control for the upper bound
  // to follow it with: "2–3" edited to "5" must not be submitted as 5–3. Dropped rather than guessed at.
  const ranged = 'quantityText' in patch && !('quantityUpper' in patch) ? { ...patched, quantityUpper: null } : patched;

  if ('displayText' in patch) return { ...ranged, displayTextIsComposed: false };

  return ranged.displayTextIsComposed ? { ...ranged, displayText: composeDisplayText(ranged) } : ranged;
}

/**
 * Converts server-shaped ingredient groups into this editor's working copy. Exported so
 * `RecipeEditorComponent` can build the same working copy directly (in `applyDetail`) rather than
 * waiting on this component's own `effect()` to resync from `initialGroups` — the parent needs its
 * mirror to be correct the instant a save/load applies, not on the next change-detection pass.
 */
export function toEditableGroups(groups: readonly RecipeIngredientGroup[]): EditableIngredientGroup[] {
  return groups.map((group) => ({
    key: group.id,
    id: group.id,
    title: group.title ?? '',
    ingredients: group.ingredients.map((ingredient) => ({
      key: ingredient.id,
      id: ingredient.id,
      displayText: ingredient.displayText,
      // Whether a stored line may be re-derived is the recipe's own record of it, not a guess made here: a
      // line that reads exactly like its own spans may still be one the creator wrote.
      displayTextIsComposed: ingredient.displayTextSource === 'Composed',
      ingredientNameText: ingredient.ingredientNameText ?? '',
      quantityText: ingredient.quantity === null ? '' : String(ingredient.quantity),
      quantityUpper: ingredient.quantityUpper,
      detectedQuantityText: null,
      unitId: ingredient.measurementUnitId,
      unitLabel: ingredient.unitText ?? '',
      ingredientId: ingredient.ingredientId,
      matchState: matchStateFromServer(ingredient.matchStatus),
      preparationNote: ingredient.preparationNote ?? '',
      isOptional: ingredient.isOptional,
      scalingBehavior: ingredient.scalingBehavior,
      ingredientCandidates: [],
      unitCandidates: [],
    })),
  }));
}

/**
 * Whether a line names a unit CreatorPantry did not recognise: words in the unit box and no catalogue unit
 * behind them.
 *
 * Typically a generated draft's "c." or "knob" — the server records the catalogue unit when it recognises the
 * model's word, and leaves it as written when it does not. Such a line keeps the creator's wording (recipes.md),
 * but it will not scale or convert, so the editor says so on the line rather than let a scaled batch find out.
 * A line with no unit words ("3 eggs") names no unit and is not flagged.
 */
export function unitNeedsAttention(row: Pick<EditableIngredientRow, 'unitId' | 'unitLabel'>): boolean {
  return row.unitId === null && row.unitLabel.trim() !== '';
}

function matchStateFromServer(status: string): IngredientRowMatchState {
  switch (status) {
    case 'Matched':
      return 'matched';
    case 'NoMatch':
      return 'unmatched';
    case 'Ambiguous':
      return 'ambiguous';
    default:
      return 'unreviewed';
  }
}

export const SCALING_BEHAVIOR_OPTIONS: readonly { readonly value: IngredientScaling; readonly label: string }[] = [
  { value: 'Proportional', label: 'Scales with recipe' },
  { value: 'Fixed', label: 'Fixed amount (e.g. garnish)' },
  { value: 'ReviewRequired', label: 'Needs review when scaling' },
];

const MATCH_STATE_TONE: Record<IngredientRowMatchState, CpStatusPillTone> = {
  matched: 'success',
  ambiguous: 'warning',
  unmatched: 'warning',
  unreviewed: 'neutral',
};

const MATCH_STATE_LABEL: Record<IngredientRowMatchState, string> = {
  matched: 'Matched',
  ambiguous: 'Ambiguous — review needed',
  unmatched: 'No match — review needed',
  unreviewed: 'Not yet reviewed',
};

/**
 * The structured ingredient editor: groups and ingredient lines a creator can paste-and-parse, add, edit,
 * reorder and remove (ING-001, ING-002, 7.5). Parsed values are a proposal until explicitly confirmed —
 * accepting a parsed line turns it into an editable row here. This component owns editing only; it emits
 * `groupsChanged` on every edit and `RecipeEditorComponent` is what submits the result on Save, the same
 * way it already does for instructions.
 */
@Component({
  selector: 'cp-recipe-ingredient-editor',
  standalone: true,
  imports: [
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    CdkDropListGroup,
    CpFieldRowComponent,
    FormsModule,
    CpAnchorNavComponent,
    CpButtonComponent,
    CpCheckboxComponent,
    CpComboboxComponent,
    CpDialogComponent,
    CpEmptyStateComponent,
    CpFieldComponent,
    CpIconComponent,
    CpNoticeComponent,
    CpRuledListComponent,
    CpSheetComponent,
    CpStatusPillComponent,
    IngredientPasteReviewComponent,
    IngredientUnitPickerComponent,
  ],
  templateUrl: './recipe-ingredient-editor.component.html',
  styleUrl: './recipe-ingredient-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipeIngredientEditorComponent {
  readonly workspaceSlug = input.required<string>();
  readonly initialGroups = input<readonly RecipeIngredientGroup[]>([]);
  readonly groupsChanged = output<readonly EditableIngredientGroup[]>();

  /**
   * The server's sentences for a refused line, keyed by the row's own key.
   *
   * Resolved by the editor that owns the save, because only it knows which rows the request actually sent — a
   * row with no text is filtered out of it, so a submitted position is not a position in this list. Passed in
   * rather than looked up here: nothing in this component decides what is wrong with a line.
   */
  readonly rowErrors = input<ReadonlyMap<string, readonly string[]>>(new Map());

  /** The same for a refused group heading. */
  readonly groupErrors = input<ReadonlyMap<string, readonly string[]>>(new Map());

  readonly groups = signal<EditableIngredientGroup[]>([]);

  /**
   * Whether group headings are shown at all.
   *
   * An ingredient list has no sections until a creator says it does, so this starts false and a new recipe
   * takes lines straight away — the group they go into exists because the wire contract needs one, not because
   * the creator asked for it (recipes.md keeps their list theirs; an invented "Group 1" heading is the app
   * talking over them). Turned on by a recipe that arrives with sections, and by asking for one. Never turned
   * off: hiding a heading someone typed would misrepresent their recipe.
   */
  readonly showGroups = signal(false);

  /**
   * The groups, named and counted for the nav down the side.
   *
   * Every group is always rendered — the nav scrolls, it does not mount — so an edit in a group scrolled out
   * of view is in `groups()` like any other, and dirty-state and the save see it.
   */
  readonly groupNav = computed<readonly CpAnchorNavItem[]>(() =>
    this.groups().map((group, index) => ({
      targetId: GROUP_ANCHOR_PREFIX + group.key,
      label: groupLabel(group, index),
      detail: `${group.ingredients.length} ${group.ingredients.length === 1 ? 'line' : 'lines'}`,
    })),
  );

  /**
   * Shown only for a recipe that has sections to move between. One group is not navigation, and an ungrouped
   * recipe has nothing to navigate at all — it is the one flat list R.10 presents it as.
   */
  readonly showGroupNav = computed(() => this.showGroups() && this.groups().length > 1);

  /**
   * The group last jumped to, which `aria-current` names.
   *
   * Set on activation rather than watched with an `IntersectionObserver`: groups are added, removed and
   * reordered, so an observer would have to be re-registered on every change — a moving part with a
   * stale-observer failure mode, for a marker that is orientation only. The cost is that scrolling by hand
   * leaves this behind until the next jump.
   */
  readonly activeGroupKey = signal<string | null>(null);

  /** The same group as `activeGroupKey`, in the shared nav's terms. */
  readonly activeGroupTargetId = computed(() => {
    const key = this.activeGroupKey();

    return key === null ? null : GROUP_ANCHOR_PREFIX + key;
  });

  readonly pasteDialogOpen = signal(false);

  /** Which group the open paste dialog is sending lines to; `null` means "a new group at the end". */
  readonly pasteTargetGroupKey = signal<string | null>(null);

  /**
   * The paste dialog's group options. The label is built here because this component is what numbers groups —
   * an untitled group is the ordinary state right after "Add ingredient group", so it needs a name a creator
   * can pick out of a list rather than a blank line.
   */
  readonly pasteTargets = computed<readonly PasteTargetGroup[]>(() => {
    const grouped = this.showGroups();

    return this.groups().map((group, index) => ({
      key: group.key,
      // While there are no sections there is nothing to number, so the one destination is named for what it
      // is. "A new group at the end" stays on offer beside it: choosing it is asking for a section, and the
      // headings then appear because the creator asked, not because a paste guessed.
      label: grouped ? groupLabel(group, index) : group.title.trim() || 'The ingredient list',
    }));
  });

  /** Announces a reorder for screen-reader users — the up/down buttons themselves are silent otherwise. */
  readonly moveAnnouncement = signal('');

  protected readonly scalingChoices = SCALING_BEHAVIOR_OPTIONS.map((option) => ({
    id: option.value,
    label: option.label,
  }));

  private readonly referenceService = inject(ReferenceService);

  /** The shared unit catalogue behind every row's unit picker. Read once; see `loadUnits`. */
  readonly unitCatalogue = signal<UnitCatalogueState>({ status: 'loading' });

  /** The one ingredient search in flight, and which row it belongs to. */
  readonly ingredientSearch = signal<IngredientSearchState>({ status: 'idle', rowKey: null });

  /** Terms on their way to the search. Debounced and cancelled by the pipeline in the constructor. */
  private readonly ingredientQuery = new Subject<{ readonly rowKey: string; readonly text: string }>();

  /** The current matches, built once rather than once per row that might be asked to render them. */
  private readonly ingredientOptions = computed<readonly CpComboboxOption[]>(() => {
    const search = this.ingredientSearch();

    return search.status === 'found' ? search.ingredients.map(ingredientOption) : NO_OPTIONS;
  });

  /**
   * What the ingredient search announces, in place of the library's own count.
   *
   * A search asks for the first page only, so a truncated list has to say so: "20 results" reads as "there are
   * 20" when what it means is "there are at least 20, and typing more is how you see the rest".
   */
  protected readonly ingredientResultsLabel = computed<(count: number) => string>(() => {
    const search = this.ingredientSearch();
    const hasMore = search.status === 'found' && search.hasMore;

    return (count) => {
      if (count === 0) return 'No results';
      const results = `${count} result${count === 1 ? '' : 's'}`;

      return hasMore ? `${results}, more available — keep typing to narrow` : results;
    };
  });

  /**
   * The degraded shared-catalogue state, for the editor's existing live region.
   *
   * Announced from a region that is already in the DOM rather than from the visible notice: a live region that
   * appears at the same moment as its text is not reliably read, and the notice carries a Retry button, which
   * has no business being re-announced every time the region changes.
   */
  protected readonly referenceAnnouncement = computed(() =>
    this.unitCatalogue().status === 'unavailable'
      ? 'Unit list unavailable. Units you type are still saved as you wrote them.'
      : '',
  );

  /** How many lines name a unit CreatorPantry does not recognise — the count the list's notice states. */
  protected readonly unrecognisedUnitCount = computed(() =>
    this.groups().reduce((count, group) => count + group.ingredients.filter(unitNeedsAttention).length, 0),
  );

  /** The sentence under a line's Unit field when its unit is not recognised, or '' when it is fine. */
  protected unitWarning(row: EditableIngredientRow): string {
    return unitNeedsAttention(row)
      ? `“${row.unitLabel.trim()}” isn’t a CreatorPantry unit, so this line won’t scale or convert. ` +
          'Pick a unit from the list, or keep your wording.'
      : '';
  }

  /**
   * The line's own word for its unit, said under the field when the box shows a different name for it.
   *
   * A line linked to a catalogue unit shows that unit's name in the box ("pound"), but the line itself still says
   * what it was written with ("2 lb potatoes"), and a save keeps that word. Saying so keeps both visible, so the
   * box never looks as though it rewrote the recipe. Nothing when the two read the same, or the list cannot name it.
   */
  protected unitHint(row: EditableIngredientRow): string {
    const catalogue = this.unitCatalogue();
    const written = row.unitLabel.trim();
    if (row.unitId === null || written === '' || catalogue.status !== 'ready') return '';

    const unit = catalogue.units.find((candidate) => candidate.id === row.unitId);
    if (!unit) return '';

    return recipeUnitName(unit).toLowerCase() === written.toLowerCase() ? '' : `The line says “${written}”.`;
  }

  /**
   * A closed line as the list reads it: the creator's words with a recognised unit said by its CreatorPantry name —
   * "2 lb potatoes" reads "2 pounds potatoes" — the same name the open line's Unit box shows.
   *
   * Only the reading. The line stays exactly as written and a save keeps it (recipes.md); opening the line shows the
   * written words again, with "The line says “lb”." under the Unit field. A line with no linked unit, a unit the list
   * cannot name yet, or a word that already names its unit reads as written — and a unit CreatorPantry does not
   * recognise says so beside the line instead ("Unit not recognised").
   */
  lineReading(row: EditableIngredientRow): string {
    const catalogue = this.unitCatalogue();
    if (row.unitId === null || catalogue.status !== 'ready') return row.displayText;

    const unit = catalogue.units.find((candidate) => candidate.id === row.unitId);
    return unit ? withRecipeUnitName(row.displayText, row.unitLabel, unit, row) : row.displayText;
  }

  private readonly elementRef: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    void this.loadUnits();

    // `debounceTime` is what makes this one request per pause rather than one per keystroke, and `switchMap` is
    // what cancels the request for a term the creator has already typed past — so a slow answer for "flo" can
    // never land on top of the answer for "flour".
    this.ingredientQuery
      .pipe(
        debounceTime(INGREDIENT_SEARCH_DEBOUNCE_MS),
        switchMap(({ rowKey, text }) =>
          this.referenceService.searchIngredients(text).pipe(map((outcome) => ({ rowKey, outcome }))),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ rowKey, outcome }) => this.ingredientSearch.set(ingredientSearchState(rowKey, outcome)));

    // A line the server refused opens, so its sentence and the fields it is about are in view, never folded away
    // behind a line that reads as fine. Opened rather than held open, so the creator can still close it again.
    effect(() => {
      const refused = [...this.rowErrors().keys()];
      untracked(() => refused.forEach((rowKey) => this.openRow(rowKey)));
    });

    effect(() => {
      const seeded = toEditableGroups(this.initialGroups());
      untracked(() => {
        const groups = carryLocalLines(this.groups(), seeded);
        this.keepOpenLinesOpen(this.groups(), groups);
        this.groups.set(groups);
      });
      if (hasNamedGroups(seeded)) this.showGroups.set(true);
    });
  }

  /**
   * Jumps to the group the nav named: marks it current, scrolls it into view, and moves focus to its heading
   * field.
   *
   * `CpAnchorNavComponent` deliberately does neither of the last two, because only this editor knows which of
   * its controls deserves the focus. Focus moves rather than only the viewport: a nav that scrolls and leaves
   * focus behind strands a keyboard user, whose next Tab goes to the next nav item instead of into the group
   * they just asked for. The heading field is the first control in the group and takes the ordinary visible
   * focus ring.
   */
  onGroupNavActivated(item: CpAnchorNavItem): void {
    const groupKey = item.targetId.slice(GROUP_ANCHOR_PREFIX.length);
    this.activeGroupKey.set(groupKey);

    const host = this.elementRef.nativeElement;
    host.querySelector(`#${item.targetId}`)?.scrollIntoView({ block: 'start' });
    host.querySelector<HTMLElement>(`#ingredient-group-title-${groupKey}`)?.focus();
  }

  /**
   * The lines whose fields are showing. A list opens with every line closed to its own words, so a recipe reads as
   * its ingredients rather than as a wall of fields; the creator opens the one to change. Which lines are open is
   * this screen's alone — nothing is saved or sent — and a line that is closed keeps every value it holds.
   */
  private readonly openRows = signal<ReadonlySet<string>>(new Set());

  /**
   * A line is open by its key, and a line the creator added here has only a throwaway one until a save gives it
   * the server's id. Re-seeding from that answer would then fold the very line they were working on. When the
   * answer has the same shape as what was on screen — the same groups with the same number of lines — each line
   * is the one at its position, so an open line's state moves to its new key. When the shape differs (a blank
   * line the save dropped, a restored version), nothing is matched: a line is never guessed at.
   */
  private keepOpenLinesOpen(
    before: readonly EditableIngredientGroup[],
    after: readonly EditableIngredientGroup[],
  ): void {
    const sameShape =
      before.length === after.length &&
      before.every((group, index) => group.ingredients.length === after[index].ingredients.length);
    if (!sameShape) return;

    const carried: string[] = [];
    before.forEach((group, groupIndex) =>
      group.ingredients.forEach((row, rowIndex) => {
        const next = after[groupIndex].ingredients[rowIndex];
        if (next.key !== row.key && this.isRowOpen(row.key)) carried.push(next.key);
      }),
    );
    carried.forEach((key) => this.openRow(key));
    // A line just added keeps being one across the save that gave it its id, or it would stay open for good.
    before.forEach((group, groupIndex) =>
      group.ingredients.forEach((row, rowIndex) => {
        const next = after[groupIndex].ingredients[rowIndex];
        if (next.key !== row.key && this.freshRows.delete(row.key)) this.freshRows.add(next.key);
      }),
    );
  }

  /** Whether this line's fields are showing. */
  isRowOpen(rowKey: string): boolean {
    return this.openRows().has(rowKey);
  }

  /**
   * Lines the creator added by hand and has not yet finished with. A line added with "Add ingredient" opens blank to be
   * typed into, and folds to its finished reading when the creator adds the next one. Nothing else closes it but its own
   * button: where focus goes is no statement about the line, and a stray click must not put a half-checked form away.
   * Not a signal: nothing renders from it. A line the creator opens or closes themselves leaves it, since their choice
   * then wins.
   */
  private readonly freshRows = new Set<string>();

  /** Folds the added lines the creator has finished: those with an ingredient named and nothing refused on them. */
  private foldFinishedRows(): void {
    const finished = this.groups()
      .flatMap((group) => group.ingredients)
      .filter(
        (row) => this.freshRows.has(row.key) && row.ingredientNameText.trim() !== '' && this.rowProblem(row.key) === '',
      );
    if (finished.length === 0) return;

    finished.forEach((row) => this.freshRows.delete(row.key));
    this.openRows.update((open) => {
      const rest = new Set(open);
      finished.forEach((row) => rest.delete(row.key));
      return rest;
    });
  }

  /** Opens a line's fields, or closes them again. Focus stays on the button, which does not move. */
  toggleRow(rowKey: string): void {
    this.freshRows.delete(rowKey);
    this.openRows.update((open) => {
      const next = new Set(open);
      if (!next.delete(rowKey)) next.add(rowKey);
      return next;
    });
  }

  /**
   * What a closed line has to say beyond its words: something the creator still needs to settle on it — a match to
   * review, a unit CreatorPantry does not recognise — which would otherwise be hidden with its fields. '' when it
   * needs nothing; "Not yet reviewed" is not news, so a closed line does not repeat it.
   */
  attentionFor(row: EditableIngredientRow): string {
    if (row.matchState === 'ambiguous' || row.matchState === 'unmatched') return this.labelFor(row.matchState);
    return unitNeedsAttention(row) ? 'Unit not recognised' : '';
  }

  private openRow(rowKey: string): void {
    if (!this.openRows().has(rowKey)) this.openRows.update((open) => new Set(open).add(rowKey));
  }

  /** One line's problems as a sentence, since a line can be wrong in more than one way at once. */
  rowProblem(rowKey: string): string {
    return this.rowErrors().get(rowKey)?.join(' ') ?? '';
  }

  groupProblem(groupKey: string): string {
    return this.groupErrors().get(groupKey)?.join(' ') ?? '';
  }

  toneFor(state: IngredientRowMatchState): CpStatusPillTone {
    return MATCH_STATE_TONE[state];
  }

  labelFor(state: IngredientRowMatchState): string {
    return MATCH_STATE_LABEL[state];
  }

  /**
   * Opens the paste dialog with the first existing group preselected — which is where a paste has always
   * landed, so a creator who ignores the selector sees no change. With no groups yet the target is `null`,
   * and accepting anything creates the one group it needs.
   */
  openPasteDialog(): void {
    this.pasteTargetGroupKey.set(this.groups()[0]?.key ?? null);
    this.pasteDialogOpen.set(true);
  }

  closePasteDialog(): void {
    this.pasteDialogOpen.set(false);
  }

  /**
   * Adds an accepted batch to the group the creator chose in the paste dialog.
   *
   * `targetGroupKey: null` means "a new group at the end", and the key of the group created for it is written
   * straight back into `pasteTargetGroupKey` — the dialog's selector is bound two-way to it. Without that
   * write-back, every later accept in the same dialog would see `null` again and make another empty group.
   *
   * A key naming a group that no longer exists (it was removed while the dialog was open) falls back to the
   * same "make one" path rather than dropping the rows on the floor.
   */
  onLinesAccepted(event: IngredientLinesAccepted): void {
    const requested = event.targetGroupKey;
    const existing = requested === null ? undefined : this.groups().find((group) => group.key === requested);
    const targetGroupKey = existing?.key ?? this.addGroupInternal();

    if (targetGroupKey !== requested) this.pasteTargetGroupKey.set(targetGroupKey);

    this.groups.update((groups) =>
      groups.map((group) =>
        group.key === targetGroupKey ? { ...group, ingredients: [...group.ingredients, ...event.rows] } : group,
      ),
    );
    this.emitChange();
  }

  updateGroupTitle(groupKey: string, title: string): void {
    this.groups.update((groups) => groups.map((group) => (group.key === groupKey ? { ...group, title } : group)));
    this.emitChange();
  }

  /**
   * Applies `patch` to one row, keeping a hand-entered row's line in step with the fields the creator can
   * actually see (`composeDisplayText`). A row whose text the creator owns is never touched, and patching
   * `displayText` itself is what hands ownership over — so a later layout that adds a line control needs no
   * change here.
   */
  updateRow(groupKey: string, rowKey: string, patch: Partial<Omit<EditableIngredientRow, 'key' | 'id'>>): void {
    this.groups.update((groups) =>
      groups.map((group) =>
        group.key === groupKey
          ? { ...group, ingredients: group.ingredients.map((row) => (row.key === rowKey ? patchRow(row, patch) : row)) }
          : group,
      ),
    );
    this.emitChange();
  }

  /**
   * Keeps the quantity field to a plain number — digits and at most one decimal point. Runs before the browser
   * changes the field, so a letter, a sign or a second point never appears; deleting is always allowed, which
   * is also how a line that arrived as '1 1/2' or '½' from pasted text is cleared and retyped.
   */
  onQuantityBeforeInput(event: InputEvent): void {
    const field = event.target as HTMLInputElement;
    if (event.inputType.startsWith('delete') || event.inputType.startsWith('history')) {
      return;
    }
    const inserted = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    const next = field.value.slice(0, start) + inserted + field.value.slice(end);
    if (!isPlainNumberText(next)) {
      event.preventDefault();
    }
  }

  /** Explicit choice, never an automatic one: a null candidate means the creator chose "leave unmatched". */
  confirmIngredientMatch(groupKey: string, rowKey: string, candidate: IngredientMatchCandidate | null): void {
    this.updateRow(groupKey, rowKey, {
      ingredientId: candidate?.ingredientId ?? null,
      ingredientNameText: candidate?.canonicalName ?? this.rowIn(groupKey, rowKey)?.ingredientNameText ?? '',
      matchState: candidate ? this.combinedMatchState(groupKey, rowKey, 'ingredient', true) : 'unmatched',
      ingredientCandidates: [],
    });
  }

  confirmUnitMatch(groupKey: string, rowKey: string, candidate: UnitMatchCandidate | null): void {
    this.updateRow(groupKey, rowKey, {
      unitId: candidate?.measurementUnitId ?? null,
      unitLabel: candidate?.displayName ?? this.rowIn(groupKey, rowKey)?.unitLabel ?? '',
      matchState: candidate ? this.combinedMatchState(groupKey, rowKey, 'unit', true) : 'unmatched',
      unitCandidates: [],
    });
  }

  /** Template-facing wrapper: resolves the picked `<option>` value back to the candidate object it named. */
  protected ingredientPickChoices(row: EditableIngredientRow): readonly CpComboboxOption[] {
    return [
      { id: '', label: '— choose or leave unmatched —' },
      ...row.ingredientCandidates.map((candidate) => ({ id: candidate.ingredientId, label: candidate.canonicalName })),
    ];
  }

  protected unitPickChoices(row: EditableIngredientRow): readonly CpComboboxOption[] {
    return [
      { id: '', label: '— choose or leave unmatched —' },
      ...row.unitCandidates.map((candidate) => ({ id: candidate.measurementUnitId, label: candidate.displayName })),
    ];
  }

  protected setScaling(groupKey: string, rowKey: string, value: string): void {
    this.updateRow(groupKey, rowKey, { scalingBehavior: value as EditableIngredientRow['scalingBehavior'] });
  }

  onIngredientChoiceSelected(groupKey: string, rowKey: string, ingredientId: string): void {
    const candidates = this.rowIn(groupKey, rowKey)?.ingredientCandidates ?? [];
    this.confirmIngredientMatch(
      groupKey,
      rowKey,
      candidates.find((candidate) => candidate.ingredientId === ingredientId) ?? null,
    );
  }

  onUnitChoiceSelected(groupKey: string, rowKey: string, unitId: string): void {
    const candidates = this.rowIn(groupKey, rowKey)?.unitCandidates ?? [];
    this.confirmUnitMatch(
      groupKey,
      rowKey,
      candidates.find((candidate) => candidate.measurementUnitId === unitId) ?? null,
    );
  }

  /**
   * Opts this list into sections, and appends an empty one to fill.
   *
   * Lines already entered stay exactly where they are — in the first group, which now shows the empty heading
   * field it always had — so nothing moves and nothing is lost. The new group is the section the creator is
   * about to write, so focus goes to its heading field.
   */
  addGroup(): void {
    this.showGroups.set(true);
    const groupKey = this.addGroupInternal();
    this.emitChange();
    this.revealAndFocus(`ingredient-group-title-${groupKey}`);
  }

  removeGroup(groupKey: string): void {
    this.groups.update((groups) => groups.filter((group) => group.key !== groupKey));
    this.emitChange();
  }

  moveGroup(groupKey: string, direction: -1 | 1): void {
    const groups = this.groups();
    const index = groups.findIndex((group) => group.key === groupKey);
    this.groups.set(moveByKey(groups, groupKey, direction));
    this.announceMove('ingredient group', index, direction, groups.length);
    this.emitChange();
  }

  /**
   * Adds a blank line. With no `groupKey` — the ungrouped case, and the empty state's own action — it goes
   * into the one list, which is created here if this is the first line of a new recipe. That group is a wire
   * requirement (R.1: lines travel inside an IngredientGroupInput) and stays untitled, so it submits and comes
   * back as the untitled group it is, and the creator is never shown a heading they did not ask for.
   *
   * The new line is scrolled into view and its Quantity field focused: the click was a request to type the next
   * ingredient, and leaving focus on the button would mean finding the line and clicking into it as well.
   */
  addRow(groupKey?: string): void {
    const targetKey = groupKey ?? this.groups()[0]?.key ?? this.addGroupInternal();
    const row = blankRow();

    this.groups.update((groups) =>
      groups.map((group) => (group.key === targetKey ? { ...group, ingredients: [...group.ingredients, row] } : group)),
    );
    // Open, since it has no words yet to show closed, and the click was a request to fill it in. Asking for the next
    // line is what says the last one is done.
    this.foldFinishedRows();
    this.openRow(row.key);
    this.freshRows.add(row.key);
    this.emitChange();
    this.revealAndFocus(`row-quantity-${row.key}`);
  }

  removeRow(groupKey: string, rowKey: string): void {
    this.freshRows.delete(rowKey);
    this.groups.update((groups) =>
      groups.map((group) =>
        group.key === groupKey
          ? { ...group, ingredients: group.ingredients.filter((row) => row.key !== rowKey) }
          : group,
      ),
    );
    this.emitChange();
  }

  /**
   * A line's move handle, from the keyboard: Up and Down move it one place — into the next group at either end of
   * one, when the recipe has groups — and Home and End to the top or the bottom of its own. Focus stays on the
   * handle, which goes with the line. Any other key is the browser's.
   */
  onRowHandleKeydown(event: KeyboardEvent, rowKey: string): void {
    const move = handleMoveFor(event);
    if (move === null) return;
    event.preventDefault();

    const to = handleTarget(this.groups(), (group) => group.ingredients, rowKey, move, this.showGroups());
    if (to === null) {
      this.moveAnnouncement.set(move === 'up' || move === 'first' ? 'Already at the top.' : 'Already at the bottom.');
      return;
    }
    this.moveRowTo(rowKey, to);
    afterNextRender(
      () => this.elementRef.nativeElement.querySelector<HTMLElement>(`[id="ingredient-handle-${rowKey}"]`)?.focus(),
      { injector: this.injector },
    );
  }

  /** A line dropped where it was dragged to: its own group, or another. Each list carries its group's key. */
  onRowDropped(event: CdkDragDrop<string, string, string>): void {
    if (event.previousContainer === event.container && event.previousIndex === event.currentIndex) return;
    this.moveRowTo(event.item.data, { groupKey: event.container.data, index: event.currentIndex });
  }

  /** Moves a line to a place — in its own group or another — and says where it went. */
  moveRowTo(rowKey: string, to: GroupedPlace): void {
    this.groups.update((groups) =>
      moveToPlace(
        groups,
        (group) => group.ingredients,
        (group, ingredients) => ({ ...group, ingredients }),
        rowKey,
        to,
      ),
    );

    const groups = this.groups();
    const groupIndex = groups.findIndex((group) => group.key === to.groupKey);
    const group = groups[groupIndex];
    if (group) {
      const where = this.showGroups() ? ` in ${group.title.trim() || `group ${groupIndex + 1}`}` : '';
      this.moveAnnouncement.set(`Moved ingredient to position ${to.index + 1} of ${group.ingredients.length}${where}.`);
    }
    this.emitChange();
  }

  /**
   * Reads the shared unit catalogue for every row's unit picker, and is the Retry the degraded notice offers.
   *
   * One read for the whole editor: `ReferenceService` holds the catalogue for the session, and reference data
   * is global, so there is nothing per-row or per-workspace to vary. A catalogue that cannot be read never
   * blocks typing — see `IngredientUnitPickerComponent`.
   */
  async loadUnits(): Promise<void> {
    this.unitCatalogue.set({ status: 'loading' });
    const outcome = await this.referenceService.listUnits();
    this.unitCatalogue.set(
      outcome.status === 'found' ? { status: 'ready', units: outcome.units } : { status: 'unavailable' },
    );
  }

  /** Only the row being searched sees matches. Every other row's list is empty, never the row above's answers. */
  protected ingredientOptionsFor(rowKey: string): readonly CpComboboxOption[] {
    const search = this.ingredientSearch();

    return search.status === 'found' && search.rowKey === rowKey ? this.ingredientOptions() : NO_OPTIONS;
  }

  protected ingredientSelectionFor(row: EditableIngredientRow): CpComboboxOption | null {
    if (row.ingredientId === null) return null;

    return this.ingredientOptionsFor(row.key).find((option) => option.id === row.ingredientId) ?? null;
  }

  /**
   * The same distinction the unit picker draws, for a list that is a search rather than a catalogue: "no such
   * ingredient", "still searching" and "the search failed" must not all read as the first one.
   */
  protected ingredientEmptyTextFor(rowKey: string): string {
    const search = this.ingredientSearch();
    const keepTyping = `Type at least ${INGREDIENT_SEARCH_MIN_LENGTH} characters to search ingredients.`;
    if (search.rowKey !== rowKey) return keepTyping;

    switch (search.status) {
      case 'searching':
        return 'Searching…';
      case 'tooShort':
        return keepTyping;
      case 'unavailable':
        return 'Ingredient search is unavailable — what you type is still saved as you wrote it.';
      default:
        return 'No ingredient by that name — it will be saved as you wrote it.';
    }
  }

  /**
   * The creator typed in a unit box.
   *
   * Text that no longer names the matched unit gives up the match, through the same `confirmUnitMatch(null)`
   * that "leave unmatched" has always used — a `measurementUnitId` still pointing at the unit the line used to
   * say is worse than no id at all. If what they typed does name a unit exactly, the combobox says so in the
   * `selectedChange` that follows and `onUnitPicked` puts the id back.
   *
   * Text identical to what the row already holds is not an edit. The combobox re-states its value when the
   * field is left, and acting on that would mark the recipe dirty without anyone having changed anything.
   */
  onUnitTextChanged(groupKey: string, rowKey: string, text: string): void {
    const row = this.rowIn(groupKey, rowKey);
    if (row === null || row.unitLabel === text) return;

    this.updateRow(groupKey, rowKey, { unitLabel: text });
    if (row.unitId !== null) this.confirmUnitMatch(groupKey, rowKey, null);
  }

  /**
   * A unit the picker reports the creator chose.
   *
   * It never reports "none": the combobox recomputes its selection whenever the field is left, so that would
   * say nothing about intent. Giving a match up follows changed text, in `onUnitTextChanged` above.
   *
   * The candidate's `displayName` is the label the creator was shown, which is what becomes their wording for
   * the line — see `IngredientUnitPickerComponent.unitPicked`.
   */
  onUnitPicked(groupKey: string, rowKey: string, candidate: UnitMatchCandidate): void {
    const row = this.rowIn(groupKey, rowKey);
    if (row === null || row.unitId === candidate.measurementUnitId) return;

    this.confirmUnitMatch(groupKey, rowKey, candidate);
  }

  /** The unit rules above, plus the search this text is the term for. */
  onIngredientTextChanged(groupKey: string, rowKey: string, text: string): void {
    const row = this.rowIn(groupKey, rowKey);
    if (row === null || row.ingredientNameText === text) return;

    this.updateRow(groupKey, rowKey, { ingredientNameText: text });
    if (row.ingredientId !== null) this.confirmIngredientMatch(groupKey, rowKey, null);
    this.queryIngredients(rowKey, text);
  }

  onIngredientOptionPicked(groupKey: string, rowKey: string, option: CpComboboxOption | null): void {
    const row = this.rowIn(groupKey, rowKey);
    if (option === null || row === null || row.ingredientId === option.id) return;

    this.confirmIngredientMatch(groupKey, rowKey, {
      ingredientId: option.id,
      canonicalName: option.label,
      kind: 'CanonicalName',
    });
  }

  /**
   * Asks for the ingredients matching `text`, on behalf of the row being typed into.
   *
   * Every term is pushed, including one too short to search: `debounceTime` keeps only the last value of a
   * quiet window, so pushing the short term is itself what abandons the request the longer one would have
   * made. The state is also set here, synchronously, so a popup stops offering matches for a term the creator
   * has already typed past while the debounce is still counting.
   */
  private queryIngredients(rowKey: string, text: string): void {
    const term = text.trim();
    this.ingredientSearch.set(
      term.length < INGREDIENT_SEARCH_MIN_LENGTH ? { status: 'tooShort', rowKey } : { status: 'searching', rowKey },
    );
    this.ingredientQuery.next({ rowKey, text: term });
  }

  /**
   * Once the render that creates it has run, brings the line or group holding this control into view and focuses
   * the control. The whole line rather than only the field, so its status and its Remove are on screen too;
   * `nearest`, so a line already in view does not jump.
   */
  private revealAndFocus(controlId: string): void {
    afterNextRender(
      () => {
        const control = this.elementRef.nativeElement.querySelector<HTMLElement>(`[id="${controlId}"]`);
        control?.closest('li, section')?.scrollIntoView({ block: 'nearest' });
        control?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  private addGroupInternal(): string {
    const key = crypto.randomUUID();
    this.groups.update((groups) => [...groups, { key, id: null, title: '', ingredients: [] }]);
    return key;
  }

  private rowIn(groupKey: string, rowKey: string): EditableIngredientRow | null {
    return (
      this.groups()
        .find((group) => group.key === groupKey)
        ?.ingredients.find((row) => row.key === rowKey) ?? null
    );
  }

  /** Whichever of ingredient/unit is still pending review after this confirmation keeps the row ambiguous. */
  private combinedMatchState(
    groupKey: string,
    rowKey: string,
    justConfirmed: 'ingredient' | 'unit',
    confirmedToMatch: boolean,
  ): IngredientRowMatchState {
    if (!confirmedToMatch) return 'unmatched';
    const row = this.rowIn(groupKey, rowKey);
    const otherStillPending =
      justConfirmed === 'ingredient'
        ? (row?.unitCandidates.length ?? 0) > 0
        : (row?.ingredientCandidates.length ?? 0) > 0;
    return otherStillPending ? 'ambiguous' : 'matched';
  }

  private announceMove(subject: string, fromIndex: number, direction: -1 | 1, total: number): void {
    if (fromIndex < 0) return;
    const toPosition = fromIndex + direction + 1;
    this.moveAnnouncement.set(`Moved ${subject} to position ${toPosition} of ${total}.`);
  }

  private emitChange(): void {
    this.groupsChanged.emit(this.groups());
  }
}
