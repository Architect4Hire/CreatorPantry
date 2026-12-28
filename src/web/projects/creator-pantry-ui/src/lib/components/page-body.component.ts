import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';

/**
 * Everything a page draws under its `cp-page-head`: the part that scrolls while the head stays where it is.
 *
 * On a wide, tall screen it takes the height left to it and scrolls on its own. It can only do that inside a
 * parent of a known height, laid out as a flex column, which is the app shell's part; on a small or short screen
 * or on paper it is an ordinary block in a page that scrolls as a whole.
 *
 * **A page shown inside another has no scroll box of its own.** Set `scrolls` to false there: the element then
 * takes no part in the layout, and what it holds lays out as if it were not there.
 *
 * **It is a block** unless `stacked`, which takes the gap of the element it sits in, for a page that spaces its
 * parts with one.
 *
 * Inside the scroll box `--cp-topbar-height` is nothing, so what sticks or scrolls into view there measures from
 * the box's own top. The shell may set `--cp-page-body-bleed` (how far the box reaches past its content on each
 * side, so the scrollbar is at the window's edge and focus rings are not clipped) and `--cp-page-body-measure`
 * (how wide the content is).
 */
@Component({
  selector: 'cp-page-body',
  standalone: true,
  templateUrl: './page-body.component.html',
  styleUrl: './page-body.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.cp-page-body--scrolls]': 'scrolls()',
    '[class.cp-page-body--stacked]': 'stacked()',
  },
})
export class CpPageBodyComponent {
  /** False for a page shown inside another, which scrolls with its host. */
  readonly scrolls = input(true, { transform: booleanAttribute });
  /** Lays the parts out as a column with the gap of the element this sits in. */
  readonly stacked = input(false, { transform: booleanAttribute });
}
