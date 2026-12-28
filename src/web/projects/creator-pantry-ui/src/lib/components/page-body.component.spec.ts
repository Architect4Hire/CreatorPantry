import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CpPageBodyComponent } from './page-body.component';

@Component({
  standalone: true,
  imports: [CpPageBodyComponent],
  template: `<div style="display: grid; gap: 24px">
    <cp-page-body [stacked]="stacked()" [scrolls]="scrolls()"><p>One</p><p>Two</p></cp-page-body>
  </div>`,
})
class HostComponent {
  readonly stacked = signal(false);
  readonly scrolls = signal(true);
}

describe('CpPageBodyComponent', () => {
  let fixture: ComponentFixture<HostComponent>;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement);
  });

  afterEach(() => fixture.nativeElement.remove());

  const body = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('cp-page-body')!;

  it('shows what it is given, in order, as a block', () => {
    expect(Array.from(body().querySelectorAll('p')).map((p) => p.textContent)).toEqual(['One', 'Two']);
    expect(getComputedStyle(body()).display).toBe('block');
  });

  it('keeps the gap of the element it sits in between its own parts when stacked', () => {
    fixture.componentInstance.stacked.set(true);
    fixture.detectChanges();

    expect(getComputedStyle(body()).rowGap).toBe('24px');
  });

  it('takes no part in the layout of a page shown inside another, stacked or not', () => {
    fixture.componentInstance.stacked.set(true);
    fixture.componentInstance.scrolls.set(false);
    fixture.detectChanges();

    expect(getComputedStyle(body()).display).toBe('contents');
  });
});
