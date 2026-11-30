/**
 * The words the looks panel and the prompt panel say, for a screen that wants them said another way.
 *
 * The Content Pipeline speaks of *looks*, *shots* and a *prompt*, which is the model's vocabulary and fits a creator
 * working across a whole pipeline. A guided picture workflow is for someone who just wants a picture, and asks them
 * to pick an *idea* and read a *description*. The panels do the same work either way — the same requests, the same
 * picks, the same prompt — so only their sentences differ, and a screen passes the set it wants. Nothing here is
 * logic: a new key is a new sentence, never a new behaviour.
 */
export interface ConceptPanelWording {
  /** The empty state, before anything is asked for. */
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  /** The button that asks, and the same ask where a set came back with nothing to choose from. */
  readonly ask: string;
  /** The button that asks for a different set. */
  readonly askDifferent: string;
  /** Said once when the ask is on its way, for a screen reader. */
  readonly asking: string;
  /** Beside a set that was planned from an earlier brief, recipe or name: ask again from what is there now. */
  readonly replanBrief: string;
  readonly replanRecipe: string;
  readonly replanSubject: string;
  readonly needsSubject: string;
  readonly noChoices: string;
  readonly notEnabled: string;
  /** The question over the choices: the one answer the next step is written for. */
  readonly choiceLabel: string;
}

export interface PromptPanelWording {
  /** Where no choice has been made yet, and after a refusal: what to do first. */
  readonly pickFirst: string;
  readonly pickAgain: string;
  /** The button that has the words written. */
  readonly write: string;
  /** The box, and what it says of itself. */
  readonly fieldLabel: string;
  readonly fieldHint: string;
  /**
   * Said inside the empty box instead of under it, where a screen would rather not repeat a sentence it can put where the
   * creator is looking. Empty for none: a placeholder is gone the moment they type, so only what they do not need
   * again belongs in one.
   */
  readonly fieldPlaceholder: string;
  /** What a written one came from, after "From": the choice made above. */
  readonly pickedFrom: string;
}

/** As the Content Pipeline has always said it. */
export const DEFAULT_CONCEPT_WORDING: ConceptPanelWording = {
  emptyTitle: 'No looks yet',
  emptyDescription:
    'We can plan a few looks for this, using the channel, the scene and the words you gave on the step before.',
  ask: 'Plan some looks',
  askDifferent: 'Plan different looks',
  asking: 'Looking for some looks to choose from.',
  replanBrief: 'Plan looks from the brief as it is now',
  replanRecipe: 'Plan looks around the recipe as it is now',
  replanSubject: 'Plan looks for the new name',
  needsSubject:
    'There is nothing to plan a look around yet. Say what the picture is of — a description, a scene or a style — and we can plan some looks for it.',
  noChoices: 'No shots came back to choose from. Plan some looks again.',
  notEnabled: 'Planning looks is switched off for this installation. Nothing you have filled in is lost.',
  choiceLabel: 'Which shot shall we write a prompt for?',
};

export const DEFAULT_PROMPT_WORDING: PromptPanelWording = {
  pickFirst: 'Pick a look and a shot above, and we can write a prompt for it.',
  pickAgain: 'Pick a look and a shot again, and we can write a prompt for it.',
  write: 'Write the prompt',
  fieldLabel: 'The prompt',
  fieldHint: 'This is the prompt that will be used. Change anything you like — your words win.',
  fieldPlaceholder: '',
  pickedFrom: 'the look you picked',
};

/** For a guided picture workflow: ideas to pick from, and a description of the picture. */
export const PLAIN_CONCEPT_WORDING: ConceptPanelWording = {
  emptyTitle: 'No ideas yet',
  emptyDescription:
    'We can suggest a few ways to shoot this, using your recipe and what you told us on the step before.',
  ask: 'Suggest some ideas',
  askDifferent: 'Suggest different ideas',
  asking: 'Looking for some ideas to choose from.',
  replanBrief: 'Suggest ideas from the brief as it is now',
  replanRecipe: 'Suggest ideas around the recipe as it is now',
  replanSubject: 'Suggest ideas for the new name',
  needsSubject:
    'There is nothing to suggest ideas for yet. Say what the picture is of on the step before, and we can suggest some.',
  noChoices: 'No ideas came back to choose from. Suggest some again.',
  notEnabled: 'Suggesting ideas is switched off for this installation. Nothing you have filled in is lost.',
  choiceLabel: 'Which idea shall we write the description for?',
};

export const PLAIN_PROMPT_WORDING: PromptPanelWording = {
  pickFirst: 'Pick an idea above, and we can write the description of the picture for you.',
  pickAgain: 'Pick an idea again, and we can write the description for it.',
  write: 'Write the description',
  fieldLabel: 'The description',
  fieldHint: '',
  fieldPlaceholder: 'This is what will be used to make the picture. Change anything you like — your words win.',
  pickedFrom: 'the idea you picked',
};
