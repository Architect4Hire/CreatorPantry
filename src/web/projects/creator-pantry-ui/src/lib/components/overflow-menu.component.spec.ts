import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CpOverflowMenuComponent, CpOverflowMenuItem } from './overflow-menu.component';

@Component({
  imports: [CpOverflowMenuComponent],
  template: `<button type="button" id="outside">Outside</button>
    <cp-overflow-menu label="More for this step" [items]="items()" (itemChosen)="chosen.push($event)" />`,
})
class HostComponent {
  readonly items = signal<readonly CpOverflowMenuItem[]>([
    { id: 'brief', label: 'A brief' },
    { id: 'run', label: 'Adjust for this run' },
  ]);
  readonly chosen: string[] = [];
}

let fixture: ComponentFixture<HostComponent>;
let host: HostComponent;
let el: HTMLElement;

async function settle(): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function mount(setup?: (host: HostComponent) => void): Promise<void> {
  fixture = TestBed.createComponent(HostComponent);
  host = fixture.componentInstance;
  setup?.(host);
  el = fixture.nativeElement;
  // Attached: focus, :has() and display are only real for an element in the document.
  document.body.appendChild(el);
  await settle();
}

const trigger = (): HTMLButtonElement => el.querySelector<HTMLButtonElement>('button.trigger')!;
const menu = (): HTMLElement | null => el.querySelector<HTMLElement>('[role="menu"]');
const entries = (): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));

async function press(target: Element, key: string): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await settle();
}

describe('CpOverflowMenuComponent', () => {
  afterEach(() => el?.remove());

  it('is a button named by its label, closed, that says it opens a menu', async () => {
    await mount();

    expect(trigger().getAttribute('aria-label')).toBe('More for this step');
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(menu()).toBeNull();
    // The dots are a picture: the name is the button's.
    expect(trigger().querySelector('cp-icon')!.getAttribute('aria-hidden')).toBe('true');
    expect(trigger().getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
    expect(trigger().getBoundingClientRect().width).toBeGreaterThanOrEqual(40);
  });

  it('opens a menu of its items, focuses the first, and controls it from the button', async () => {
    await mount();

    trigger().click();
    await settle();

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(menu()!.getAttribute('aria-label')).toBe('More for this step');
    expect(trigger().getAttribute('aria-controls')).toBe(menu()!.id);
    expect(entries().map((entry) => entry.textContent!.trim())).toEqual(['A brief', 'Adjust for this run']);
    expect(document.activeElement).toBe(entries()[0]);
  });

  it('opens from the keyboard, on the first item with ArrowDown and the last with ArrowUp', async () => {
    await mount();

    await press(trigger(), 'ArrowDown');
    expect(document.activeElement).toBe(entries()[0]);

    await press(menu()!, 'Escape');
    await press(trigger(), 'ArrowUp');
    expect(document.activeElement).toBe(entries()[1]);
  });

  it('moves between items with the arrow keys, wrapping, and with Home and End', async () => {
    await mount();
    trigger().click();
    await settle();

    await press(entries()[0], 'ArrowDown');
    expect(document.activeElement).toBe(entries()[1]);
    await press(entries()[1], 'ArrowDown');
    expect(document.activeElement).toBe(entries()[0]);
    await press(entries()[0], 'ArrowUp');
    expect(document.activeElement).toBe(entries()[1]);
    await press(entries()[1], 'Home');
    expect(document.activeElement).toBe(entries()[0]);
    await press(entries()[0], 'End');
    expect(document.activeElement).toBe(entries()[1]);
  });

  it('says which item was picked, closes, and returns focus to the button first', async () => {
    await mount();
    trigger().click();
    await settle();

    entries()[1].click();
    await settle();

    expect(host.chosen).toEqual(['run']);
    expect(menu()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });

  it('closes on Escape with focus back on the button', async () => {
    await mount();
    trigger().click();
    await settle();

    await press(entries()[0], 'Escape');

    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(host.chosen).toEqual([]);
  });

  it('closes on Tab, on a press outside, and when focus leaves', async () => {
    await mount();

    trigger().click();
    await settle();
    await press(entries()[0], 'Tab');
    expect(menu()).toBeNull();

    trigger().click();
    await settle();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(menu()).toBeNull();

    trigger().click();
    await settle();
    const outside = el.querySelector<HTMLButtonElement>('#outside')!;
    outside.focus();
    await settle();
    expect(menu()).toBeNull();
  });

  it('toggles shut when the button is pressed again', async () => {
    await mount();
    trigger().click();
    await settle();

    trigger().click();
    await settle();

    expect(menu()).toBeNull();
  });

  it('draws no button, and takes no room, when there is nothing in it', async () => {
    await mount((each) => each.items.set([]));

    expect(trigger()).toBeNull();
    expect(getComputedStyle(el.querySelector('cp-overflow-menu')!).display).toBe('none');
  });
});
