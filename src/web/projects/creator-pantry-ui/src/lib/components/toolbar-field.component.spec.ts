import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CpComboboxComponent, CpComboboxOption } from './combobox.component';
import { CpSearchFieldComponent, CpSelectFieldComponent } from './toolbar-field.component';
import { CpToolbarComponent } from './toolbar.component';

@Component({
  imports: [CpToolbarComponent, CpSearchFieldComponent, CpSelectFieldComponent, CpComboboxComponent],
  template: `<div [style.width]="width()">
    <cp-toolbar ariaLabel="Library filters">
      <cp-search-field cpToolbarSearch label="Search the library">
        <input type="search" name="search" [value]="search()" (input)="onInput($event)" />
      </cp-search-field>
      <cp-select-field cpToolbarFilters forId="channel" label="Filter by channel">
        <cp-combobox
          inputId="channel"
          [searchable]="false"
          [options]="channels"
          [disabled]="off()"
          [selectedId]="channel()"
          (selectedIdChange)="onChange($event)"
        />
      </cp-select-field>
      <button cpToolbarActions type="button">Clear filters</button>
    </cp-toolbar>
  </div>`,
})
class HostComponent {
  readonly width = signal('900px');
  readonly search = signal('');
  readonly off = signal(false);
  readonly channel = signal('');
  readonly channels: CpComboboxOption[] = [
    { id: '', label: 'All channels' },
    { id: 'long', label: 'A channel whose name is very long indeed, longer than a narrow toolbar is wide' },
  ];
  readonly typed: string[] = [];
  readonly chosen: string[] = [];

  onInput(event: Event): void {
    this.typed.push((event.target as HTMLInputElement).value);
  }

  onChange(id: string): void {
    this.chosen.push(id);
    this.channel.set(id);
  }
}

let fixture: ComponentFixture<HostComponent>;
let host: HostComponent;
let el: HTMLElement;

function mount(setup?: (host: HostComponent) => void): void {
  fixture = TestBed.createComponent(HostComponent);
  host = fixture.componentInstance;
  setup?.(host);
  el = fixture.nativeElement;
  // Attached, because focus and layout need an element in the document.
  document.body.appendChild(el);
  fixture.detectChanges();
}

const input = (): HTMLInputElement => el.querySelector('input[type="search"]')!;
const combobox = (): HTMLInputElement => el.querySelector('input[role="combobox"]')!;

describe('CpSearchFieldComponent and CpSelectFieldComponent', () => {
  afterEach(() => el?.remove());

  it('name each control by one label', () => {
    mount();
    expect(input().labels?.length).toBe(1);
    expect(input().labels?.[0].querySelector('.label')?.textContent).toBe('Search the library');
    expect(input().id).toBe('');
    expect(combobox().labels?.length).toBe(1);
    expect(combobox().labels?.[0].textContent).toBe('Filter by channel');
    // Beside the control, never around it: a wrapping label hands a click in the open list back to the box.
    expect(combobox().closest('label')).toBeNull();
  });

  it('announce the label without showing it', () => {
    mount();
    const label = el.querySelector('cp-search-field .label')!.getBoundingClientRect();
    expect(label.width).toBeLessThanOrEqual(1);
    expect(label.height).toBeLessThanOrEqual(1);
    // Clipped, not display:none — a hidden label names nothing.
    expect(getComputedStyle(el.querySelector('cp-search-field .label')!).display).not.toBe('none');
  });

  it("leave the control the consumer's own: its value, its events and its disabled state", () => {
    mount((h) => h.search.set('bread'));
    expect(input().value).toBe('bread');

    input().value = 'soda';
    input().dispatchEvent(new Event('input'));
    combobox().click();
    fixture.detectChanges();
    el.querySelectorAll('[role="option"]')[1].dispatchEvent(new MouseEvent('mousedown', { cancelable: true }));
    fixture.detectChanges();
    expect(host.typed).toEqual(['soda']);
    expect(host.chosen).toEqual(['long']);

    host.off.set(true);
    fixture.detectChanges();
    expect(combobox().disabled).toBeTrue();
  });

  it('draw both controls at least 40px tall', () => {
    mount();
    expect(input().getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
    expect(combobox().getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
  });

  it('keep room for the caret', () => {
    mount();
    expect(parseFloat(getComputedStyle(combobox()).paddingInlineEnd)).toBeGreaterThanOrEqual(40);
  });

  it('do not let a long option or the search box hold the toolbar wider than a 320px page', () => {
    mount((h) => {
      h.width.set('320px');
      h.channel.set('long');
    });
    expect(combobox().getBoundingClientRect().width).toBeLessThanOrEqual(320);
    expect(input().getBoundingClientRect().width).toBeLessThanOrEqual(320);
    expect(el.querySelector('cp-toolbar')!.scrollWidth).toBeLessThanOrEqual(320);
  });

  it("stay inside the toolbar's arrow-key navigation, and keep the arrows a text field needs", () => {
    mount();
    const clear = el.querySelector('button')!;
    clear.focus();
    clear.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    // Home from a button goes to the first control, which is the projected native input.
    expect(document.activeElement).toBe(input());

    // ArrowRight inside the search box moves the caret, not the focus.
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    input().dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBeFalse();
    expect(document.activeElement).toBe(input());
  });
});
