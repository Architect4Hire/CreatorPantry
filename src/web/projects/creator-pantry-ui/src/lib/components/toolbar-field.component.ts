import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * What the two toolbar fields share: a label that is announced and not shown, and the control at the 40px every
 * other control in a toolbar has. How it is drawn — edge, fill, focus — is `native-control.scss`, the same sheet
 * `cp-field` uses, so a filter in a toolbar looks like the field in a form.
 *
 * The label is hidden here rather than with the global `.cp-sr-only`, so the component does not depend on a
 * stylesheet its consumer may not have loaded.
 */

const SHARED_STYLES = `
  :host {
    display: block;
    min-width: 0;
  }
  .label {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  /* The field holds one control and nothing else, so a descendant selector costs nothing here. Longhand padding,
     so a combobox's caret room is never undone by load order. */
  :host ::ng-deep input {
    /* 40px, the minimum target. */
    min-height: 2.5rem;
    padding-block: 0;
    padding-inline-start: var(--cp-space-3);
    font: inherit;
  }
`;

/**
 * A search box for a toolbar: the consumer's own `<input type="search">`, named by a label that is announced
 * but not shown, since the placeholder and the toolbar's place on the page already say what it searches.
 *
 * The label wraps the projected input, so the two are associated without an id. The input is projected, so its value, its `(input)` handler and its debounce stay in the feature — this
 * fetches nothing and knows nothing about what is being searched. Put `cpToolbarSearch` on the element to
 * place it in `cp-toolbar`, whose arrow-key handling still finds the native input inside.
 */
@Component({
  selector: 'cp-search-field',
  standalone: true,
  template: `<label
    ><span class="label">{{ label() }}</span
    ><ng-content
  /></label>`,
  styleUrl: './native-control.scss',
  styles: [
    SHARED_STYLES,
    `
      /* Wide enough to read a placeholder in; no wider than the toolbar at 320px. */
      :host ::ng-deep input {
        min-width: min(14rem, 100%);
        max-width: 100%;
        padding-inline-end: var(--cp-space-3);
      }
      /* In a toolbar's search slot, long enough for a whole title. Elsewhere it takes what its page gives it. */
      :host([cpToolbarSearch]) {
        width: min(32rem, 100%);
      }
      :host([cpToolbarSearch]) ::ng-deep input {
        width: 100%;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CpSearchFieldComponent {
  /** What this field searches, for a screen reader. Not shown. */
  readonly label = input.required<string>();
}

/**
 * A filter or a sort for a toolbar: a `cp-combobox` named by a label that is announced but not shown, since its
 * first option ("All channels", "Newest first") already reads as what it is.
 *
 * The combobox is projected, so its options and its answer stay in the feature. Give {@link forId} the same value
 * as the combobox's `inputId`. The label stands beside the control rather than around it: a wrapping label would
 * hand every click in the open list back to the box. Put `cpToolbarFilters` or `cpToolbarActions` on the element
 * to place it in `cp-toolbar`.
 */
@Component({
  selector: 'cp-select-field',
  standalone: true,
  template: `<label class="label" [for]="forId()">{{ label() }}</label
    ><ng-content />`,
  styleUrl: './native-control.scss',
  styles: [
    SHARED_STYLES,
    `
      /* A long answer must not hold the control wider than the toolbar. */
      :host {
        max-width: 100%;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CpSelectFieldComponent {
  /** What this field filters or sorts by, for a screen reader. Not shown. */
  readonly label = input.required<string>();
  /** The projected combobox's `inputId`, so the label names it. */
  readonly forId = input.required<string>();
}
