import { Component, forwardRef, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { ThemedDaysDrawerComponent } from './themed-days-drawer.component';
import { ThemedDaysComponent } from './themed-days.component';

let discardAnswer = true;
let discardAsked = 0;

/** The themed days, as far as the drawer reads them: the real form is tested on its own. */
@Component({
  selector: 'cp-themed-days',
  template: '<p>themed days</p>',
  providers: [{ provide: ThemedDaysComponent, useExisting: forwardRef(() => StubThemedDays) }],
})
class StubThemedDays {
  readonly embedded = input(false);
  readonly saved = output<void>();

  confirmDiscardIfDirty(): Promise<boolean> {
    discardAsked += 1;

    return Promise.resolve(discardAnswer);
  }
}

@Component({
  imports: [ThemedDaysDrawerComponent],
  template: `<cp-themed-days-drawer [open]="open()" (saved)="events.push('saved')" (closed)="events.push('closed')" />`,
})
class HostComponent {
  readonly open = signal(false);
  readonly events: string[] = [];
}

describe('ThemedDaysDrawerComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const form = (): StubThemedDays | undefined =>
    fixture.debugElement.query(By.directive(StubThemedDays))?.componentInstance;

  async function settle(): Promise<void> {
    for (let turn = 0; turn < 6; turn += 1) {
      fixture.detectChanges();
      await Promise.resolve();
    }
    fixture.detectChanges();
  }

  async function open(): Promise<void> {
    host.open.set(true);
    await settle();
  }

  beforeEach(async () => {
    discardAnswer = true;
    discardAsked = 0;

    TestBed.overrideComponent(ThemedDaysDrawerComponent, {
      remove: { imports: [ThemedDaysComponent] },
      add: { imports: [StubThemedDays] },
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await settle();
  });

  afterEach(() => fixture.destroy());

  it('mounts nothing while closed, and the form, embedded, when open', async () => {
    expect(form()).toBeUndefined();

    await open();

    expect(form()).toBeDefined();
    expect(form()!.embedded()).toBeTrue();
    expect(document.body.textContent).toContain('Themed days');
  });

  it('reads the week again at each opening, with a fresh form', async () => {
    await open();
    const first = form();
    host.open.set(false);
    await settle();
    expect(form()).toBeUndefined();

    await open();

    expect(form()).not.toBe(first);
  });

  it('closes on a save, telling the host the week changed and then that it is closing', async () => {
    await open();

    form()!.saved.emit();
    await settle();

    expect(host.events).toEqual(['saved', 'closed']);
  });

  it('asks before closing, and closes only when the creator says so', async () => {
    await open();

    discardAnswer = false;
    document.querySelector<HTMLElement>('button.close')?.click();
    await settle();
    expect(discardAsked).toBe(1);
    expect(host.events).toEqual([]);

    discardAnswer = true;
    document.querySelector<HTMLElement>('button.close')?.click();
    await settle();
    expect(discardAsked).toBe(2);
    expect(host.events).toEqual(['closed']);
  });
});
