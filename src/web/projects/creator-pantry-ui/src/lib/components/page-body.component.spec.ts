import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CpPageBodyComponent } from './page-body.component';

@Component({
  standalone: true,
  imports: [CpPageBodyComponent],
  template: `<div style="display: grid; gap: 24px"
    ><cp-page-body><p>One</p><p>Two</p></cp-page-body></div
  >`,
})
class HostComponent {}

describe('CpPageBodyComponent', () => {
  function body(): HTMLElement {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('cp-page-body')!;
  }

  it('shows what it is given, in order', () => {
    expect(Array.from(body().querySelectorAll('p')).map((p) => p.textContent)).toEqual(['One', 'Two']);
  });

  it('keeps the gap of the element it sits in between its own parts', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement);

    const element = (fixture.nativeElement as HTMLElement).querySelector('cp-page-body')!;
    expect(getComputedStyle(element).rowGap).toBe('24px');

    fixture.nativeElement.remove();
  });
});
