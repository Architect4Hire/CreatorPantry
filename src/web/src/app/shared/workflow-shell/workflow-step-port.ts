import { Injectable, Signal, computed, signal } from '@angular/core';
import { CpOverflowMenuItem } from '@creator-pantry/ui';

import { WorkflowNextAction, WorkflowResourcePointer, WorkflowRun } from '../../models/workflow-run.models';

/** How the shell keeps a step's draft pointer on the run: the shell's, because the run and its token are. */
export type WorkflowDraftKeeper = (draft: WorkflowResourcePointer) => Promise<boolean>;

/** What heads the step's card while its screen asks one question: the question, and a line under it. */
export interface WorkflowStepLead {
  /** The question, in place of the step's name; null keeps the step's name, changing only the line under it. */
  readonly heading: string | null;
  /** The line under the heading, in place of the step's help; null shows none, for a screen saying it itself. */
  readonly hint: string | null;
}

/**
 * The extras a step offers beside its main work — a brief to attach, settings to adjust — as the menu in the corner
 * of its card. The shell draws the menu and the screen owns what each item opens. The shell adds the run's own items
 * after the screen's (Skip for now, Start over, Stop this run), so the one menu holds everything that is not Back or
 * Continue; a step with no extras offers only those.
 */
export interface WorkflowStepMenu {
  /** Names the menu's button ("More for this step"); never shown. */
  readonly label: string;
  readonly items: readonly CpOverflowMenuItem[];
  /** The screen acts on the item: usually opens a drawer of its own. */
  chosen(id: string): void;
}

/** What a step still needs before Continue can finish it, in the creator's words, and how to show them where. */
export interface WorkflowStepNeed {
  readonly message: string;
  /** Takes the creator to what is missing — focuses it, and marks it where it can be marked. */
  readonly reveal?: () => void;
}

/**
 * What a step's screen tells the shell about the work it holds. The screen owns that work — its form, its
 * validation, its own autosave into its own module's record — and the shell only asks the questions it needs to
 * move the run safely.
 */
export interface WorkflowStepRegistration {
  /** True while the screen holds edits it has not yet kept. Arms the browser's leave warning. */
  readonly unsaved: Signal<boolean>;
  /** True while the screen is keeping its edits. */
  readonly saving?: Signal<boolean>;
  /** When the screen last kept its edits (ISO 8601), for "Saved at…". Falls back to the run's own time. */
  readonly savedAt?: Signal<string | null>;
  /**
   * True when the screen already says, in its own body, when and where its work is kept — so the shell leaves its
   * footer line out rather than say "Saved at…" twice, one above the other. A screen that says nothing of the kind
   * leaves this out and the shell's line is the one.
   */
  readonly saysSaveStatus?: boolean;
  /**
   * Keeps whatever the screen holds, now, and says whether it is kept. The shell calls it before every move —
   * Back, Continue, Skip, Save and exit, Start over, leaving — and moves only on true. A screen with nothing
   * pending resolves true at once.
   */
  flush(): Promise<boolean>;
  /**
   * Keeps whatever the screen holds, now, **without asking the creator anything**. The shell calls it on a
   * timer while {@link unsaved} is true, and once more when the page is hidden, so a creator who closes the
   * tab or is interrupted loses at most the last few seconds rather than everything since their last move.
   *
   * <p>It must never prompt, never move the run, and be safe to repeat — which is why it is separate from
   * {@link flush}: a flush is allowed to ask a question, because a creator is standing there having asked to
   * move. A screen that cannot keep its work without asking leaves this out, and the browser's leave warning
   * stays its only guard.</p>
   */
  autosave?(): Promise<boolean>;
  /** The record the step's unfinished work is kept in, for Save and exit to point the run at. */
  readonly draft?: Signal<WorkflowResourcePointer | null>;
  /** Which of the step's actions the creator is in, so "Continue" later goes back there. */
  readonly capabilityKey?: Signal<string | null>;
  /** Records the step made, named when Continue asks the server to complete it. */
  readonly results?: Signal<readonly WorkflowResourcePointer[]>;
  /**
   * False while the step plainly has nothing to move on with — no way chosen, nothing made yet — so its own screen's
   * action is the one primary action and Continue steps back. Leaving it out means ready. Never proof of anything:
   * the server still decides whether the step is done.
   */
  readonly ready?: Signal<boolean>;
  /**
   * The question the screen is asking, to head the step's card in place of the step's name and help while it
   * asks — so a step that opens on one question says it once, rather than under a heading and a hint that say
   * the same. Null, or left out, keeps the step's name and help; the stepper always shows the step's name.
   */
  readonly lead?: Signal<WorkflowStepLead | null>;
  /**
   * Optional extras for the step, shown as a menu in the corner of its card. Null, or left out, draws none. Hidden
   * from someone who can only read the run, as every other way of changing it is.
   */
  readonly menu?: Signal<WorkflowStepMenu | null>;
  /**
   * What the step still plainly needs before it can be finished, read after the screen's work is kept. While it is
   * set, Continue says it — and reveals it — instead of asking the server, whose answer would name the missing
   * record rather than the thing to do. Null, or left out, means nothing the screen knows of.
   */
  readonly needs?: Signal<WorkflowStepNeed | null>;
}

/** What a step's template is handed: the run as it stands, the step it is for, and the workspace. */
export interface WorkflowStepContext {
  readonly $implicit: WorkflowNextAction;
  readonly run: WorkflowRun;
  readonly workspaceSlug: string;
}

/**
 * The one channel between the shell and the step on screen. The shell provides one per run and hands it to the
 * step's template; the step's screen injects it, calls {@link register} once, and calls {@link announce} for
 * anything worth saying aloud. A step never moves the run itself.
 */
@Injectable()
export class WorkflowStepPort {
  private readonly current = signal<WorkflowStepRegistration | null>(null);
  private readonly said = signal<{ readonly text: string; readonly at: number } | null>(null);
  private keeper: WorkflowDraftKeeper | null = null;
  private focuser: (() => void) | null = null;
  private continuer: (() => Promise<void>) | null = null;

  /** The registered screen, or null while the step has none (a step shown by the shell's own fallback). */
  readonly registration = this.current.asReadonly();

  /** The last thing a screen asked to have said, for the shell's live region. */
  readonly announcement = this.said.asReadonly();

  readonly unsaved = computed(() => this.current()?.unsaved() ?? false);

  /** Whether the step on screen can keep its work without asking anything, so the shell can do it on a timer. */
  readonly canAutosave = computed(() => this.current()?.autosave !== undefined);

  /** Registers the step's screen. Returns the way to unregister, for the screen's own `DestroyRef`. */
  register(registration: WorkflowStepRegistration): () => void {
    this.current.set(registration);
    return () => {
      if (this.current() === registration) this.current.set(null);
    };
  }

  announce(text: string): void {
    this.said.set({ text, at: Date.now() });
  }

  /** For the shell alone: how {@link keepDraft} reaches the run. */
  connect(keeper: WorkflowDraftKeeper, focusStep?: () => void, continueStep?: () => Promise<void>): void {
    this.keeper = keeper;
    this.focuser = focusStep ?? null;
    this.continuer = continueStep ?? null;
  }

  /**
   * Moves the run on from this step exactly as the step's Continue does — the work kept, what the step still needs
   * checked, then the step completed — for a screen whose own primary action is also the step's last one, so the
   * creator is not asked to press Continue after it. Resolves once the move is settled, whichever way it went.
   */
  continueStep(): Promise<void> {
    return this.continuer?.() ?? Promise.resolve();
  }

  /**
   * Puts focus on the step's heading after the screen has swapped what it shows, so focus is never left on a control
   * that has gone. Say what changed with {@link announce} as well.
   */
  focusStep(): void {
    this.focuser?.();
  }

  /**
   * Points the step at the record its unfinished work is kept in, on the run itself and at once — not only at Save
   * and exit — so a reload or another device picks the step up from that record (13A.7). The screen calls it when
   * the record first exists or changes. Resolves whether the run now holds it; safe to repeat.
   */
  keepDraft(draft: WorkflowResourcePointer): Promise<boolean> {
    return this.keeper?.(draft) ?? Promise.resolve(false);
  }

  /** Keeps the screen's work. True when there is no screen, or nothing to keep. */
  flush(): Promise<boolean> {
    return this.current()?.flush() ?? Promise.resolve(true);
  }

  /**
   * Keeps the screen's work on the shell's own timer, asking the creator nothing. True when it is kept, when
   * there was nothing to keep, and when the screen offers no autosave at all — only a screen that tried and
   * could not answers false.
   */
  autosave(): Promise<boolean> {
    const screen = this.current();

    return screen?.autosave?.() ?? Promise.resolve(true);
  }
}
