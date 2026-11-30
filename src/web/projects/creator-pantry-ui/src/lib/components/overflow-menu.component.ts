import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';

import { CpIconComponent } from './icon.component';

/** One thing the menu does. `id` is what the consumer acts on; `label` is what is shown. */
export interface CpOverflowMenuItem {
  readonly id: string;
  readonly label: string;
}

let nextMenuId = 0;

/**
 * A few extras for the thing on screen, behind one three-dot button — the notes you may attach to a step, the
 * settings you may adjust for it — so the page itself holds only what it asks of everyone.
 *
 * **What it is for.** An action that is optional and not the page's point: nothing in it is required, and nothing
 * in it is a value being chosen (that is `cp-menu-select`). Each item does something — usually opens a drawer —
 * and the menu closes as it does. A page with one obvious next action never needs it; put that action on the page.
 *
 * **Where it goes.** The corner of a card, in a topic card's `[cpTopicCardMenu]` slot. It is only the button and
 * its list: it draws no heading and it does not decide what the items open.
 *
 * **Accessibility.** The WAI-ARIA menu-button pattern. The button is named by {@link label} ("More for this step")
 * because three dots say nothing; it reports `aria-expanded` and controls the open list. Focus lands on the first
 * item when it opens (the last, on ArrowUp), the arrow keys, Home and End move between items, Escape closes and
 * returns focus to the button, and Tab, a press outside or focus leaving closes it. An item that opens something
 * that returns focus lands on the button, because focus goes back there before the choice is emitted. 40px, the
 * minimum target; the list opens from the button's own edge and never past the viewport's left.
 *
 * Renders nothing when there are no items, so a step that has no extras draws no empty button.
 */
@Component({
  selector: 'cp-overflow-menu',
  standalone: true,
  imports: [CpIconComponent],
  templateUrl: './overflow-menu.component.html',
  styleUrl: './overflow-menu.component.scss',
  host: {
    '(focusout)': 'onFocusOut($event)',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CpOverflowMenuComponent {
  /** What the button does, for a screen reader ("More for this step"). Names the button and the list; not shown. */
  readonly label = input.required<string>();
  readonly items = input.required<readonly CpOverflowMenuItem[]>();

  /** The `id` of the item the creator picked. */
  readonly itemChosen = output<string>();

  protected readonly open = signal(false);
  protected readonly menuId = `cp-overflow-menu-${nextMenuId++}`;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly entries = viewChildren<ElementRef<HTMLButtonElement>>('entry');

  protected toggle(): void {
    if (this.open()) {
      this.open.set(false);
    } else {
      this.openMenu('first');
    }
  }

  protected onTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.openMenu(event.key === 'ArrowDown' ? 'first' : 'last');
    }
  }

  protected onMenuKeydown(event: KeyboardEvent): void {
    const entries = this.entries().map((entry) => entry.nativeElement);
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);

    switch (event.key) {
      case 'ArrowDown':
        entries[(index + 1) % entries.length]?.focus();
        break;
      case 'ArrowUp':
        entries[(index - 1 + entries.length) % entries.length]?.focus();
        break;
      case 'Home':
        entries[0]?.focus();
        break;
      case 'End':
        entries[entries.length - 1]?.focus();
        break;
      case 'Escape':
        this.closeToTrigger();
        break;
      case 'Tab':
        // Focus moves on naturally; the list is just no longer open behind it.
        this.open.set(false);
        return;
      default:
        return;
    }
    event.preventDefault();
  }

  /** Focus leaving the control altogether (a click elsewhere, a screen reader's virtual cursor) closes it. */
  protected onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (this.open() && next && !this.host.nativeElement.contains(next)) {
      this.open.set(false);
    }
  }

  protected onDocumentPointerDown(event: PointerEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  protected choose(item: CpOverflowMenuItem): void {
    // Focus goes back to the button first, so something the item opens that returns focus lands there.
    this.closeToTrigger();
    this.itemChosen.emit(item.id);
  }

  private openMenu(focus: 'first' | 'last'): void {
    this.open.set(true);
    afterNextRender(
      () => {
        const entries = this.entries().map((entry) => entry.nativeElement);
        (focus === 'last' ? entries[entries.length - 1] : entries[0])?.focus();
      },
      { injector: this.injector },
    );
  }

  private closeToTrigger(): void {
    this.open.set(false);
    this.trigger()?.nativeElement.focus();
  }
}
