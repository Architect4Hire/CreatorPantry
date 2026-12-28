/**
 * How a spec uses a `cp-combobox`: by its `inputId` and its options' ids, the way a creator uses it — open the
 * list, press a row. Nothing here reaches into the component.
 */

/** Just enough of a `ComponentFixture` to find a box and let the page catch up. */
interface Rendered {
  readonly nativeElement: HTMLElement;
  detectChanges(): void;
}

/** The box, wherever it is: a dialog or drawer moves its content to `<body>`. */
export function combobox(fixture: Rendered, inputId: string): HTMLInputElement {
  const selector = `input[id="${inputId}"][role="combobox"]`;
  const box =
    fixture.nativeElement.querySelector<HTMLInputElement>(selector) ??
    document.querySelector<HTMLInputElement>(selector);
  if (box === null) throw new Error(`No combobox "${inputId}"`);

  return box;
}

/** What the box shows as chosen. */
export function chosenAnswer(fixture: Rendered, inputId: string): string {
  return combobox(fixture, inputId).value;
}

/** The id of the option the box shows as chosen, which is what a form would send. */
export function chosenId(fixture: Rendered, inputId: string): string {
  combobox(fixture, inputId);
  const row = document.getElementById(`${inputId}-listbox`)?.querySelector('[role="option"][aria-selected="true"]');
  if (!row) throw new Error(`Combobox "${inputId}" has nothing chosen`);

  return row.id.slice(`${inputId}-option-`.length);
}

/** Opens the list and returns its rows, leaving it open. */
function openRows(fixture: Rendered, inputId: string): HTMLElement[] {
  const box = combobox(fixture, inputId);
  if (box.disabled) throw new Error(`Combobox "${inputId}" is disabled`);
  if (box.getAttribute('aria-expanded') !== 'true') {
    box.click();
    fixture.detectChanges();
  }
  const list = document.getElementById(`${inputId}-listbox`);
  if (list === null) throw new Error(`No list for combobox "${inputId}"`);

  return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
}

function close(fixture: Rendered, inputId: string): void {
  combobox(fixture, inputId).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  fixture.detectChanges();
}

/** The labels on offer, in order. */
export function optionLabels(fixture: Rendered, inputId: string): string[] {
  const labels = openRows(fixture, inputId).map((row) => row.querySelector('.label')?.textContent?.trim() ?? '');
  close(fixture, inputId);

  return labels;
}

/** The ids on offer, in order. */
export function optionIds(fixture: Rendered, inputId: string): string[] {
  const prefix = `${inputId}-option-`;
  const ids = openRows(fixture, inputId).map((row) => row.id.slice(prefix.length));
  close(fixture, inputId);

  return ids;
}

/** Presses the row with this id. Fails loudly where a creator could not: a missing or disabled option. */
export function chooseOption(fixture: Rendered, inputId: string, optionId: string): void {
  const rows = openRows(fixture, inputId);
  const row = rows.find((each) => each.id === `${inputId}-option-${optionId}`);
  if (row === undefined) throw new Error(`Combobox "${inputId}" offers no "${optionId}"`);
  if (row.getAttribute('aria-disabled') === 'true') throw new Error(`"${optionId}" is disabled in "${inputId}"`);

  row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  fixture.detectChanges();
}
