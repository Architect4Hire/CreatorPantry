import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Everything a page draws under its `cp-page-head`: the part that scrolls while the head stays where it is.
 *
 * On a wide, tall screen it takes the height left to it and scrolls on its own. It can only do that inside a
 * parent of a known height, laid out as a flex column, which is the app shell's part; anywhere else, and on a
 * small or short screen or on paper, it is an ordinary block in a page that scrolls as a whole.
 *
 * It takes the gap of the element it sits in, so a page keeps the spacing it gave its parts. The shell may set
 * `--cp-page-body-bleed` (how far the scroll box reaches past its content on each side, so the scrollbar is at
 * the window's edge and focus rings are not clipped) and `--cp-page-body-measure` (how wide the content is).
 */
@Component({
  selector: 'cp-page-body',
  standalone: true,
  templateUrl: './page-body.component.html',
  styleUrl: './page-body.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CpPageBodyComponent {}
