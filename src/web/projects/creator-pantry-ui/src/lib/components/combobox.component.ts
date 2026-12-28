import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

/** One row of a {@link CpComboboxComponent}'s list. */
export interface CpComboboxOption {
  /** Stable and unique within the list; becomes the option element's id, which `aria-activedescendant` names. */
  readonly id: string;
  /** What is shown, and what local filtering matches. */
  readonly label: string;
  /** An optional second line — "g · mass", "12 recipes". Shown, never matched. */
  readonly detail?: string;
  /** Skipped by every movement key and refused on selection. */
  readonly disabled?: boolean;
}

/** "3 results" / "No results", the text announced when the list changes. Replaceable, so an app can localise it. */
export function cpComboboxResultsLabel(count: number): string {
  return count === 0 ? 'No results' : `${count} result${count === 1 ? '' : 's'}`;
}

/** How long the list may be before it scrolls, and the least it is squeezed to in a very short window. */
const LIST_MAX = 256;
const LIST_MIN = 120;
/** The space between the box and its list, and the list's clearance from the window's edge. */
const LIST_GAP = 4;
const EDGE = 8;
/** A pause longer than this starts a new type-ahead search. */
const TYPE_AHEAD_PAUSE = 500;

/**
 * The one dropdown: a box that shows the current answer and opens a list of the others.
 *
 * With {@link searchable} (the default) the box is a type-ahead that filters the list, for a long one — units,
 * ingredients, time zones. With `[searchable]="false"` it is a plain dropdown for a short list: nothing is
 * typed into it, a phone opens no keyboard, a click or Space or Enter opens it, and typing a letter jumps to the
 * next answer that starts with it, as a native select does. Both draw and behave the same otherwise. It exists in
 * place of a native `<select>`, whose open list the operating system paints and no stylesheet can theme.
 *
 * Bind {@link selectedId} for a choice the consumer owns: the box shows the option that id names, choosing one
 * emits `selectedIdChange`, and the box shows the new answer only when it is passed back, so a refused change
 * leaves the old one showing. Bind {@link value} and {@link selected} where the typed text itself matters.
 *
 * The list is a manual popover, so no card, drawer, dialog or scrolling region can clip it. It opens below the
 * box, or above it where there is no room below.
 *
 * It owns no data. Options come in, a selection goes out, and nothing here fetches, debounces or knows what a
 * list is of — a consumer that filters server-side passes its own already-filtered list with
 * `[filterLocally]="false"` and this stops filtering it again.
 *
 * It renders **no label**: put it inside a `CpFieldComponent`, or a `CpSelectFieldComponent` in a toolbar, and
 * give that wrapper's `forId` as {@link inputId}. The wrapper owns the label, hint and error, and its `input`
 * styling reaches the input in here — which is also why a combobox outside one renders an unstyled input, and is
 * not a supported arrangement.
 *
 * Both "must pick from the list" and "free text allowed" are the same component, because they differ only in
 * what happens to text that matches nothing (see {@link mode}), and splitting them would make a consumer choose
 * a component before knowing which rule their field has.
 *
 * Focus stays on the input throughout — the active option is named by `aria-activedescendant` rather than
 * focused, which is what lets a screen-reader user hear the option while still typing into the box.
 *
 * A caret marks it as a picker and clicking the box opens the list, so it does not read as a plain text field
 * before anything has been typed. Focus alone does not open it — see {@link onClick}. Opening it highlights the
 * answer already chosen.
 */
@Component({
  selector: 'cp-combobox',
  standalone: true,
  template: `<input
      #box
      type="text"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      [id]="inputId()"
      [class.select-only]="!searchable()"
      [attr.placeholder]="placeholder() || null"
      [attr.inputmode]="searchable() ? null : 'none'"
      [attr.size]="size()"
      [value]="text()"
      [disabled]="disabled()"
      [attr.aria-expanded]="isOpen()"
      [attr.aria-controls]="listboxId()"
      [attr.aria-autocomplete]="searchable() ? 'list' : null"
      [attr.aria-activedescendant]="activeOptionElementId()"
      (click)="onClick()"
      (focus)="onFocus()"
      (beforeinput)="onBeforeInput($event)"
      (input)="onInput($event)"
      (keydown)="onKeydown($event)"
      (blur)="onBlur()"
    />

    <!-- Decoration, not a control: aria-hidden, and no pointer events of its own, so a pointer aimed at it
         lands on the input underneath and opens the list exactly as a click anywhere else in the box does. It
         is here because without it the control is indistinguishable from a plain text field; see onClick. -->
    <span class="caret" aria-hidden="true" [class.open]="isOpen()" [class.disabled]="disabled()"></span>

    <!-- Always in the DOM so the popup can be controlled by id even while closed, which keeps aria-controls
         pointing at something real rather than at an element that comes and goes. -->
    <ul
      #popup
      class="popup"
      role="listbox"
      popover="manual"
      [id]="listboxId()"
      [hidden]="!isOpen()"
      (mousedown)="$event.preventDefault()"
    >
      @for (option of filtered(); track option.id) {
        <li
          class="option"
          role="option"
          [id]="optionElementId(option)"
          [class.active]="option.id === activeId()"
          [attr.aria-selected]="option.id === current()?.id"
          [attr.aria-disabled]="option.disabled || null"
          (mousedown)="onOptionMousedown($event, option)"
        >
          <span class="row">
            <span class="label">{{ option.label }}</span>
            @if (option.id === current()?.id) {
              <span class="chosen" aria-hidden="true">✓</span>
            }
          </span>
          @if (option.detail) {
            <span class="detail">{{ option.detail }}</span>
          }
        </li>
      }
      @if (filtered().length === 0) {
        <li class="empty" role="presentation">
          <ng-content select="[cpComboboxEmpty]">No matches</ng-content>
        </li>
      }
    </ul>

    <!-- How many rows the typing left, for someone who cannot see the list shrink. A dropdown that is not typed
         into never has that to say, so it adds no live region to the page. -->
    @if (searchable()) {
      <span class="sr-only" role="status" aria-live="polite">{{ announcement() }}</span>
    }`,
  styles: [
    `
      :host {
        display: block;
        position: relative;
      }
      /* Specific enough to beat the padding cp-field reaches in with, which the caret would otherwise sit on. The
         room is a select's (native-control.scss), so the two read as one kind of box. */
      :host input[role='combobox'] {
        box-sizing: border-box;
        width: 100%;
        padding-inline-end: 2.5rem;
        text-overflow: ellipsis;
      }
      /* A dropdown that is not typed into reads as one: a pointer, and no caret or selection in its text. */
      :host input.select-only:not(:disabled) {
        caret-color: transparent;
        cursor: pointer;
        user-select: none;
      }
      :host input.select-only::selection {
        background: transparent;
      }
      /* Drawn as a select draws its caret — two gradient triangles in the muted ink, the same size and the same
         distance from the edge — so a picker with typing and a picker without it look alike. Never a pointer
         target of its own. */
      .caret {
        --cp-combobox-caret: var(--cp-text-muted);
        position: absolute;
        inset-inline-end: 0.8rem;
        inset-block-start: calc((100% - 0.35rem) * 0.52);
        width: 0.7rem;
        height: 0.35rem;
        background-image:
          linear-gradient(45deg, transparent 50%, var(--cp-combobox-caret) 50%),
          linear-gradient(135deg, var(--cp-combobox-caret) 50%, transparent 50%);
        background-position:
          0 0,
          0.35rem 0;
        background-size: 0.35rem 0.35rem;
        background-repeat: no-repeat;
        pointer-events: none;
        transition: transform 0.15s ease;
      }
      /* Turning over says "open" by shape as well as by the list appearing. Reduced motion is handled globally. */
      .caret.open {
        transform: rotate(180deg);
      }
      .caret.disabled {
        --cp-combobox-caret: var(--cp-text-faint);
      }
      /* In the top layer, so placed against the window from the box's own position (see place()). The first
         lines undo what the browser gives every popover. */
      .popup {
        position: fixed;
        inset: auto;
        box-sizing: border-box;
        height: auto;
        overflow-y: auto;
        margin: 0;
        color: var(--cp-text);
        text-align: start;
        padding: var(--cp-space-1) 0;
        list-style: none;
        border: 1px solid var(--cp-border);
        border-radius: var(--cp-radius-md);
        background: var(--cp-surface);
        box-shadow: var(--cp-shadow-lg);
      }
      .option {
        display: flex;
        flex-direction: column;
        justify-content: center;
        min-height: 2.5rem;
        padding: var(--cp-space-1) var(--cp-space-2);
        color: var(--cp-text);
        font-size: var(--cp-font-size-sm);
        cursor: pointer;
        overflow-wrap: anywhere;
      }
      /* Edge to edge: the list has no side padding, so the fill meets its border. */
      .option.active {
        background: var(--cp-surface-subtle);
      }
      .option[aria-disabled='true'] {
        color: var(--cp-text-faint);
        cursor: not-allowed;
      }
      .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--cp-space-2);
      }
      .chosen {
        color: var(--cp-primary-text);
      }
      .detail {
        color: var(--cp-text-muted);
        font-size: var(--cp-font-size-xs);
      }
      .empty {
        padding: var(--cp-space-2);
        color: var(--cp-text-muted);
        font-size: var(--cp-font-size-sm);
      }
      .sr-only {
        position: absolute;
        /* Held at the start: left where it falls, after a full-width box, it widens the page by its own pixel. */
        inset: 0 auto auto 0;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CpComboboxComponent {
  readonly options = input.required<readonly CpComboboxOption[]>();

  /** The same id the wrapping `CpFieldComponent` was given as `forId`, so its label labels this input. */
  readonly inputId = input.required<string>();

  /** The text in the box. In `restricted` mode this is a filter; in `free-text` mode it is also the answer. */
  readonly value = model('');

  /** The chosen option. Two-way, so a consumer can preselect one. */
  readonly selected = model<CpComboboxOption | null>(null);

  /**
   * The id of the chosen option, owned by the consumer: `[(selectedId)]`, or the input and `selectedIdChange`.
   * Bound at all (`null` included), it is the only source of the answer, and {@link value}, {@link selected} and
   * {@link mode} are not used.
   */
  readonly selectedId = input<string | null | undefined>(undefined);
  /** The id the creator picked. Not emitted for the option already chosen. */
  readonly selectedIdChange = output<string>();

  /** False for a short list: a plain dropdown, with nothing typed into it and no filtering. */
  readonly searchable = input(true);

  /**
   * `restricted`: text that matches nothing reverts on blur, and `selected` only ever holds a real option.
   * `free-text`: the text stands, and `selected` is the exactly-matching option or null.
   */
  readonly mode = input<'restricted' | 'free-text'>('restricted');

  /** False when the given list is already filtered — by a server, typically — so this does not filter it twice. */
  readonly filterLocally = input(true);

  readonly disabled = input(false);
  readonly placeholder = input('');

  /** The announced text. Replaceable so an app can localise without this library holding strings. */
  readonly resultsLabel = input<(count: number) => string>(cpComboboxResultsLabel);

  private readonly elementRef: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly open = signal(false);
  private readonly active = signal<string | null>(null);

  protected readonly isOpen = computed(() => this.open() && !this.disabled());
  protected readonly activeId = this.active.asReadonly();
  protected readonly listboxId = computed(() => `${this.inputId()}-listbox`);

  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  private readonly popup = viewChild.required<ElementRef<HTMLElement>>('popup');

  private readonly controlled = computed(() => this.selectedId() !== undefined);
  /** What has been typed over a consumer-owned answer; null while the box simply shows that answer. */
  private readonly draft = signal<string | null>(null);

  /** The option the box stands for, whichever way the consumer binds it. */
  protected readonly current = computed(() =>
    this.controlled() ? (this.options().find((option) => option.id === this.selectedId()) ?? null) : this.selected(),
  );

  protected readonly text = computed(() =>
    this.controlled() ? (this.draft() ?? this.current()?.label ?? '') : this.value(),
  );

  /** A dropdown is as wide as its longest answer where nothing else sets its width. */
  protected readonly size = computed(() =>
    this.searchable()
      ? null
      : Math.min(Math.max(this.placeholder().length, 4, ...this.options().map((option) => option.label.length)), 60),
  );

  private typed = '';
  private typedAt = 0;

  protected readonly filtered = computed(() => {
    const all = this.options();
    const query = this.text().trim().toLowerCase();
    // Text that came from a selection is not a filter. Without this, a creator who chose Cups and reopens the
    // list sees only Cups, and has to clear the box before they can change their mind — which is exactly the
    // kind of dead end a keyboard-only user cannot see the way out of.
    const isSelectionText = this.current()?.label.trim().toLowerCase() === query;

    if (!this.searchable() || !this.filterLocally() || query.length === 0 || isSelectionText) return all;

    return all.filter((option) => option.label.toLowerCase().includes(query));
  });

  protected readonly activeOptionElementId = computed(() => {
    const activeId = this.active();
    if (!this.isOpen() || activeId === null) return null;
    const option = this.filtered().find((candidate) => candidate.id === activeId);

    return option ? this.optionElementId(option) : null;
  });

  /** Silent while closed, and for a list that is not filtered: a count nobody asked for is noise. */
  protected readonly announcement = computed(() =>
    this.isOpen() && this.searchable() ? this.resultsLabel()(this.filtered().length) : '',
  );

  constructor() {
    // The popover is shown once the list has rendered, so it can be measured, and follows the box while it is
    // open: a scroll anywhere, a resize, or a phone's keyboard moving the visible part of the page.
    afterRenderEffect((onCleanup) => {
      const popup = this.popup().nativeElement;
      const open = this.isOpen();
      this.filtered();

      if (!open || !popup.isConnected) {
        if (popup.matches(':popover-open')) popup.hidePopover();
        return;
      }

      if (!popup.matches(':popover-open')) popup.showPopover();
      this.place();
      untracked(() => this.reveal(this.active()));

      const follow = (event: Event) => {
        if (event.target !== popup) this.place();
      };
      const view = window.visualViewport;
      document.addEventListener('scroll', follow, true);
      window.addEventListener('resize', follow);
      view?.addEventListener('resize', follow);
      view?.addEventListener('scroll', follow);
      onCleanup(() => {
        document.removeEventListener('scroll', follow, true);
        window.removeEventListener('resize', follow);
        view?.removeEventListener('resize', follow);
        view?.removeEventListener('scroll', follow);
      });
    });
  }

  /** Moves the keyboard to the box, without opening the list. */
  focus(): void {
    this.box().nativeElement.focus();
  }

  protected optionElementId(option: CpComboboxOption): string {
    return `${this.inputId()}-option-${option.id}`;
  }

  /**
   * Opens the list when the box is clicked.
   *
   * Without it this control is indistinguishable from a plain text field: nothing happens until something is
   * typed, so a creator who clicks it and waits sees an ordinary input and no picker. A type-ahead opens rather
   * than toggles — someone clicking into the box to put the caret somewhere has not asked to lose the list they
   * are reading; Escape and leaving the field are what close it. A dropdown that is not typed into has no caret
   * to place, so a second click closes it, as a select's does.
   *
   * Deliberately not bound to focus. Tabbing through a form would pop open every list on the way past and
   * announce a result count nobody asked for, which is the noise {@link announcement} already declines to make
   * while closed. ArrowDown is the keyboard's way in, and always was.
   */
  protected onClick(): void {
    if (this.disabled()) return;

    if (this.isOpen()) {
      if (!this.searchable()) this.close();
      return;
    }

    this.openAt(this.startingId());
    this.selectText();
  }

  protected onFocus(): void {
    this.selectText();
  }

  /** Nothing is typed, pasted or dropped into a dropdown that is not searchable. */
  protected onBeforeInput(event: Event): void {
    if (!this.searchable()) event.preventDefault();
  }

  protected onInput(event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    if (this.controlled()) this.draft.set(text);
    else this.value.set(text);

    this.open.set(true);
    this.active.set(this.selectable()[0]?.id ?? null);

    // Free text answers with itself, so the selection follows the typing: an exact match is a known thing, and
    // anything else is something new the consumer reads off `value` instead.
    if (!this.controlled() && this.mode() === 'free-text') this.selected.set(this.exactMatch());
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.disabled()) return;
    if (!this.searchable() && this.onTypeAhead(event)) return;

    const options = this.selectable();

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.isOpen() ? this.move(1) : this.openAt(this.startingId());
        return;
      case 'ArrowUp':
        event.preventDefault();
        this.isOpen() ? this.move(-1) : this.openAt(this.startingId('last'));
        return;
      case 'Home':
        if (!this.isOpen()) return;
        event.preventDefault();
        this.activate(options[0]?.id ?? null);
        return;
      case 'End':
        if (!this.isOpen()) return;
        event.preventDefault();
        this.activate(options[options.length - 1]?.id ?? null);
        return;
      case ' ':
      case 'Enter': {
        // In a type-ahead a space is a character, and a closed box leaves Enter to the form.
        if (event.key === ' ' && this.searchable()) return;
        if (!this.isOpen()) {
          if (this.searchable()) return;
          event.preventDefault();
          this.openAt(this.startingId());
          return;
        }
        const option = options.find((candidate) => candidate.id === this.active());
        // No active option leaves the text exactly as typed; Enter is not a commit-anything key.
        if (!option) return;
        event.preventDefault();
        this.choose(option);
        return;
      }
      case 'Escape':
        if (!this.isOpen()) return;
        // Closes and leaves the text alone: a creator who typed three words has not asked to lose them.
        event.preventDefault();
        this.close();
        return;
      case 'Tab':
        // Never prevented — focus must move. The blur that follows is what commits.
        this.close();
        return;
      default:
        return;
    }
  }

  /**
   * `mousedown`, not `click`, and prevented: the default would blur the input before the click landed, and the
   * blur handler would have reverted or committed the text under the pointer.
   */
  protected onOptionMousedown(event: MouseEvent, option: CpComboboxOption): void {
    event.preventDefault();
    if (option.disabled) return;
    this.choose(option);
  }

  protected onBlur(): void {
    this.close();

    if (this.controlled()) {
      this.draft.set(null);
      return;
    }

    if (this.mode() === 'free-text') {
      this.selected.set(this.exactMatch());
      return;
    }

    // Restricted: the box may only ever read as the option it stands for, or as nothing.
    const selected = this.selected();
    if (selected === null) {
      if (this.value() !== '') this.value.set('');
      return;
    }
    if (this.value() !== selected.label) this.value.set(selected.label);
  }

  private choose(option: CpComboboxOption): void {
    this.close();

    if (this.controlled()) {
      this.draft.set(null);
      if (option.id !== this.selectedId()) this.selectedIdChange.emit(option.id);
      return;
    }

    this.selected.set(option);
    this.value.set(option.label);
  }

  /**
   * A letter typed on a dropdown goes to the next answer starting with what has been typed, opening the list to
   * show it. The same letter again moves on to the next one. True when the key was used.
   */
  private onTypeAhead(event: KeyboardEvent): boolean {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return false;

    const fresh = event.timeStamp - this.typedAt > TYPE_AHEAD_PAUSE;
    // A space opens or chooses unless it is the middle of a word being typed.
    if (event.key === ' ' && (fresh || this.typed === '')) return false;

    event.preventDefault();
    this.typed = (fresh ? '' : this.typed) + event.key.toLowerCase();
    this.typedAt = event.timeStamp;

    const options = this.selectable();
    const repeated = [...this.typed].every((letter) => letter === this.typed[0]);
    const query = repeated ? this.typed[0] : this.typed;
    const from = options.findIndex((option) => option.id === (this.isOpen() ? this.active() : this.current()?.id));
    // A single letter looks past where it is; a longer word may still match where it is.
    const first = from + (repeated ? 1 : 0);
    const match = options
      .map((_, index) => options[(Math.max(first, 0) + index) % options.length])
      .find((option) => option.label.toLowerCase().startsWith(query));

    if (!this.isOpen()) this.openAt(match?.id ?? this.startingId());
    else if (match) this.activate(match.id);

    return true;
  }

  /** The row an opening list lands on: the answer already chosen, else the first (or, going up, the last). */
  private startingId(otherwise: 'first' | 'last' = 'first'): string | null {
    const options = this.selectable();
    const chosen = options.find((option) => option.id === this.current()?.id);

    return (chosen ?? (otherwise === 'first' ? options[0] : options[options.length - 1]))?.id ?? null;
  }

  /** So that typing replaces a chosen answer rather than adding to it. A creator's own free text is left alone. */
  private selectText(): void {
    const restricted = this.controlled() || this.mode() === 'restricted';
    if (this.searchable() && restricted && this.current() !== null) this.box().nativeElement.select();
  }

  private openAt(id: string | null): void {
    this.open.set(true);
    this.active.set(id);
  }

  private close(): void {
    this.open.set(false);
    this.active.set(null);
  }

  private move(direction: 1 | -1): void {
    const options = this.selectable();
    if (options.length === 0) return;

    const index = options.findIndex((option) => option.id === this.active());
    // Stops at either end rather than wrapping: a list that jumps from last back to first makes a keyboard user
    // count rather than read.
    const next =
      index === -1
        ? direction === 1
          ? 0
          : options.length - 1
        : Math.min(Math.max(index + direction, 0), options.length - 1);
    this.activate(options[next].id);
  }

  private activate(id: string | null): void {
    this.active.set(id);
    this.reveal(id);
  }

  /** Scrolls the list to a row. */
  private reveal(id: string | null): void {
    const option = this.filtered().find((candidate) => candidate.id === id);
    if (!option) return;

    // The rows are already rendered — only attributes changed — so this needs no render pass to find one.
    this.elementRef.nativeElement
      .querySelector(`[id="${this.optionElementId(option)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }

  /** Puts the list under the box, as wide as it, or above it where there is more room there. */
  private place(): void {
    const box = this.box().nativeElement.getBoundingClientRect();
    const popup = this.popup().nativeElement;
    const view = window.visualViewport;
    const top = view?.offsetTop ?? 0;
    const bottom = view ? view.offsetTop + view.height : document.documentElement.clientHeight;
    const below = bottom - box.bottom - LIST_GAP - EDGE;
    const above = box.top - top - LIST_GAP - EDGE;
    const up = below < Math.min(popup.scrollHeight, LIST_MAX) && above > below;

    popup.style.left = `${box.left}px`;
    popup.style.width = `${box.width}px`;
    popup.style.maxHeight = `${Math.min(Math.max(up ? above : below, LIST_MIN), LIST_MAX)}px`;
    popup.style.top = up ? 'auto' : `${box.bottom + LIST_GAP}px`;
    popup.style.bottom = up ? `${document.documentElement.clientHeight - box.top + LIST_GAP}px` : 'auto';
  }

  /** The options a key or a pointer may actually land on. */
  private selectable(): readonly CpComboboxOption[] {
    return this.filtered().filter((option) => !option.disabled);
  }

  /** Case-insensitive and trimmed: someone who types "thai" has named Thai. */
  private exactMatch(): CpComboboxOption | null {
    const typed = this.value().trim().toLowerCase();
    if (typed.length === 0) return null;

    return this.options().find((option) => !option.disabled && option.label.trim().toLowerCase() === typed) ?? null;
  }
}
