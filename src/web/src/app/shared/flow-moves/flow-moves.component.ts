import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The one row of buttons at the foot of a flow's step: Back at the start, the way on at the end, and nothing else.
 * Every flow draws it — a workflow run, Brand setup, the Content Pipeline, Long-form, the Recipe Studio — so the
 * same move is in the same place wherever the creator is.
 *
 * The buttons stay the shell's own (their busy words, `aria-disabled`, variant), projected here so the row decides
 * only where they sit: `[cpFlowBack]` at the start, everything else at the end. A first step has no Back, and the
 * way on stays at the end of the row rather than sliding to the start. What is not a move through the steps — Skip
 * for now, Save and exit, Start over — is not here: it goes in the overflow menu in the step card's corner.
 */
@Component({
  selector: 'cp-flow-moves',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './flow-moves.component.html',
  styleUrl: './flow-moves.component.scss',
})
export class FlowMovesComponent {}
