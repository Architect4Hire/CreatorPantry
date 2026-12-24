import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Navigation, Router, provideRouter } from '@angular/router';

import { ConfirmService } from '../../core/confirm.service';
import { WorkflowResourcePointer, WorkflowRun, decodeWorkflowRun } from '../../models/workflow-run.models';
import { wireRun } from '../../models/workflow-run.testing';
import { WorkflowRunCommandOutcome, WorkflowRunService } from '../../services/workflow-run.service';
import { WorkspaceMembershipService } from '../../services/workspace-membership.service';
import {
  WORKFLOW_AUTOSAVE_EVERY_MS,
  WORKFLOW_AUTOSAVE_GIVE_UP_AFTER,
  WORKFLOW_SHELL_NARROW_QUERY,
  WorkflowShellComponent,
  WorkflowShellDescription,
} from './workflow-shell.component';
import { continueRunState } from './workflow-continue';
import { WorkflowStepLead, WorkflowStepMenu, WorkflowStepNeed, WorkflowStepPort } from './workflow-step-port';
import { WorkflowStepDirective } from './workflow-step.directive';

const SLUG = 'sams-kitchen';

/** What the step's screen reports, set by each spec. */
const screen = {
  unsaved: signal(false),
  saving: signal(false),
  savedAt: signal<string | null>(null),
  saysSaveStatus: false,
  draft: signal<WorkflowResourcePointer | null>(null),
  capabilityKey: signal<string | null>(null),
  results: signal<readonly WorkflowResourcePointer[]>([]),
  ready: signal(true),
  lead: signal<WorkflowStepLead | null>(null),
  menu: signal<WorkflowStepMenu | null>(null),
  needs: signal<WorkflowStepNeed | null>(null),
  flushResult: true,
  flushes: 0,
  /** What the screen does on the shell's own timer, which must never ask the creator anything. */
  autosaveResult: true,
  autosaves: 0,
  offersAutosave: true,
  /** What the screen does while it is asked to keep its work — point the run at a draft, say. */
  onFlush: null as ((port: WorkflowStepPort) => Promise<void>) | null,
};

/** The port the screen registered on, for a spec to use as the screen would. */
let screenPort: WorkflowStepPort | null = null;

/** A journey's step screen, as one would be: it registers on the port and owns its own work. */
@Component({
  selector: 'cp-test-step-screen',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="test-screen">Screen for {{ title() }}</p>`,
})
class TestStepScreenComponent {
  readonly title = input.required<string>();

  constructor() {
    const port = inject(WorkflowStepPort);
    screenPort = port;
    const unregister = port.register({
      unsaved: screen.unsaved,
      saving: screen.saving,
      savedAt: screen.savedAt,
      saysSaveStatus: screen.saysSaveStatus,
      draft: screen.draft,
      capabilityKey: screen.capabilityKey,
      results: screen.results,
      ready: screen.ready,
      lead: screen.lead,
      menu: screen.menu,
      needs: screen.needs,
      flush: async () => {
        screen.flushes++;
        await screen.onFlush?.(port);
        return screen.flushResult;
      },
      ...(screen.offersAutosave
        ? {
            autosave: async () => {
              screen.autosaves++;
              return screen.autosaveResult;
            },
          }
        : {}),
    });
    inject(DestroyRef).onDestroy(unregister);
  }
}

@Component({
  standalone: true,
  imports: [WorkflowShellComponent, WorkflowStepDirective, TestStepScreenComponent],
  template: `
    <cp-workflow-shell [workspaceSlug]="slug" [runId]="runId()" (described)="described = $event">
      <ng-template cpWorkflowStep="ingredients" let-step>
        <cp-test-step-screen [title]="step.title" />
      </ng-template>
    </cp-workflow-shell>
  `,
})
class HostComponent {
  readonly slug = SLUG;
  readonly runId = signal('run-1');
  described: WorkflowShellDescription | null = null;
}

function run(overrides: Record<string, unknown> = {}): WorkflowRun {
  const decoded = decodeWorkflowRun(wireRun(overrides));
  if (!decoded) throw new Error('A test run did not decode.');
  return decoded;
}

const STEPS = wireRun()['steps'] as Record<string, unknown>[];

/** On the first step with nothing done: arrives straight on the step. */
function fresh(): WorkflowRun {
  return run({
    completedStepCount: 0,
    steps: STEPS.map((step) => ({ ...step, status: 'NotStarted', completedAt: null })),
    nextAction: { ...(wireRun()['nextAction'] as object), stepKey: 'start', title: 'Start your recipe' },
  });
}

/** On the optional third step, which has no screen of its own here. */
function onPhoto(): WorkflowRun {
  return run({
    completedStepCount: 2,
    steps: STEPS.map((step, i) => ({ ...step, status: i < 2 ? 'Completed' : 'NotStarted' })),
    nextAction: {
      stepKey: 'photo',
      title: 'Add a photo',
      help: 'A picture helps.',
      requirement: 'Optional',
      actions: [
        {
          capabilityKey: 'images.new',
          name: 'Make a picture',
          route: 'image-studio',
          available: true,
          youCanDoIt: true,
        },
      ],
      waitingFor: [],
    },
  });
}

function allDone(): WorkflowRun {
  return run({
    completedStepCount: 2,
    skippedStepCount: 1,
    steps: STEPS.map((step, i) => ({ ...step, status: i < 2 ? 'Completed' : 'Skipped' })),
    nextAction: null,
    readyToComplete: true,
  });
}

let fixture: ComponentFixture<HostComponent>;
let service: jasmine.SpyObj<WorkflowRunService>;
let confirm: jasmine.Spy;
let navigate: jasmine.Spy;
let role: 'Owner' | 'Viewer';
let mediaMatches: Record<string, boolean>;

function done(next: WorkflowRun): Promise<WorkflowRunCommandOutcome> {
  return Promise.resolve({ status: 'done', run: next });
}

async function create(first: WorkflowRun | 'not_found' | 'unavailable' = run()): Promise<WorkflowShellComponent> {
  service.get.and.returnValue(
    Promise.resolve(
      first === 'not_found'
        ? { status: 'not_found' }
        : first === 'unavailable'
          ? { status: 'unavailable', offline: false }
          : { status: 'found', run: first },
    ),
  );

  fixture = TestBed.createComponent(HostComponent);
  fixture.autoDetectChanges();
  await settle();
  return shell();
}

function shell(): WorkflowShellComponent {
  return fixture.debugElement.children[0].componentInstance as WorkflowShellComponent;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
}

function el(): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function text(): string {
  return el().textContent?.replace(/\s+/g, ' ') ?? '';
}

function button(label: string): HTMLButtonElement | null {
  return (
    Array.from(el().querySelectorAll<HTMLButtonElement>('button, a')).find(
      (candidate) => candidate.textContent?.trim() === label,
    ) ?? null
  );
}

async function click(label: string): Promise<void> {
  const target = button(label);
  if (!target) throw new Error(`No "${label}" on screen. Showing: ${text()}`);
  target.click();
  await settle();
}

/** What the card's ellipsis menu offers, opening it first; the menu is closed again before anything else is read. */
async function menuLabels(): Promise<string[]> {
  const trigger = el().querySelector<HTMLButtonElement>('cp-topic-card cp-overflow-menu button.trigger');
  if (!trigger) return [];
  trigger.click();
  await settle();
  const labels = Array.from(el().querySelectorAll('cp-overflow-menu [role="menuitem"]')).map((item) =>
    item.textContent!.trim(),
  );
  trigger.click();
  await settle();
  return labels;
}

/** Picks an item from the card's ellipsis menu, as a creator does: open it, then choose. */
async function choose(label: string): Promise<void> {
  const trigger = el().querySelector<HTMLButtonElement>('cp-topic-card cp-overflow-menu button.trigger');
  if (!trigger) throw new Error(`No menu on screen to choose "${label}" from. Showing: ${text()}`);
  trigger.click();
  await settle();
  const item = Array.from(el().querySelectorAll<HTMLButtonElement>('cp-overflow-menu [role="menuitem"]')).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!item) throw new Error(`No "${label}" in the menu. It offers: ${(await menuLabels()).join(', ')}`);
  item.click();
  await settle();
}

function liveRegion(): HTMLElement | null {
  return el().querySelector('[role="status"][aria-live="polite"]');
}

function focusedId(): string | undefined {
  return document.activeElement?.id;
}

describe('WorkflowShellComponent', () => {
  beforeEach(() => {
    screen.unsaved.set(false);
    screen.saving.set(false);
    screen.savedAt.set(null);
    screen.draft.set(null);
    screen.capabilityKey.set(null);
    screen.results.set([]);
    screen.flushResult = true;
    screen.flushes = 0;
    screen.autosaveResult = true;
    screen.autosaves = 0;
    screen.offersAutosave = true;
    screen.onFlush = null;
    screen.ready.set(true);
    screen.lead.set(null);
    screen.saysSaveStatus = false;
    screen.menu.set(null);
    screen.needs.set(null);
    screenPort = null;
    role = 'Owner';
    mediaMatches = {};

    spyOn(window, 'matchMedia').and.callFake(
      (query: string) =>
        ({
          matches: mediaMatches[query] ?? false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );

    service = jasmine.createSpyObj<WorkflowRunService>('WorkflowRunService', [
      'get',
      'completeStep',
      'back',
      'skip',
      'completeRun',
      'saveAndExit',
      'abandon',
      'restart',
      'start',
      'saveDraft',
    ]);
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);

    TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        provideRouter([]),
        { provide: WorkflowRunService, useValue: service },
        { provide: ConfirmService, useValue: { confirm } },
        {
          provide: WorkspaceMembershipService,
          useValue: {
            state: signal({
              status: 'ready',
              memberships: [
                {
                  workspaceId: 'w1',
                  workspaceSlug: SLUG,
                  workspaceName: 'Sam',
                  membershipId: 'm1',
                  get role() {
                    return role;
                  },
                  status: 'Active',
                },
              ],
            }),
            ensureLoaded: () => Promise.resolve(),
          },
        },
      ],
    });

    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
  });

  // ---- Loading and error ----

  it('says it is loading, then shows the run', async () => {
    let answer!: (value: Awaited<ReturnType<WorkflowRunService['get']>>) => void;
    service.get.and.returnValue(new Promise((resolve) => (answer = resolve)));
    fixture = TestBed.createComponent(HostComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();

    // Said once, offscreen; what shows is the flow arriving, not a sentence (AU.7).
    const status = el().querySelector('p.loading-status[role="status"]')!;
    expect(status.classList).toContain('cp-sr-only');
    expect(status.textContent).toBe('Loading your run…');
    const busy = el().querySelector('.layout[aria-busy="true"]')!;
    expect(busy.querySelectorAll('.progress cp-skeleton').length).toBe(2);
    expect(busy.querySelectorAll('cp-card cp-skeleton').length).toBe(1);
    expect(busy.textContent!.trim()).toBe('');

    answer({ status: 'found', run: fresh() });
    await settle();
    expect(text()).toContain('Start your recipe');
    expect(el().querySelector('p.loading-status[role="status"]')!.textContent).toBe('');
    expect(el().querySelector('.layout[aria-busy="true"]')).toBeNull();
    expect(fixture.componentInstance.described).toEqual({
      definitionKey: 'recipe.create',
      goal: 'Create a recipe',
      expectedOutcome: 'A saved recipe you can keep improving.',
    });
  });

  it('offers Try again when the run cannot be loaded, and loads it on asking', async () => {
    await create('unavailable');
    expect(text()).toContain('This run couldn’t be loaded right now.');

    service.get.and.resolveTo({ status: 'found', run: fresh() });
    await click('Try again');

    expect(service.get).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Start your recipe');
  });

  it('says a run that is not found may belong elsewhere, and leads back to Workflows', async () => {
    await create('not_found');

    expect(text()).toContain('We couldn’t find this run.');
    expect(button('Go to Workflows')).not.toBeNull();
  });

  // ---- Resume ----

  it('arrives on a run with progress by saying where it was, without taking focus', async () => {
    const before = document.activeElement;
    await create(run());

    expect(text()).toContain('Pick up where you left off');
    expect(text()).toContain('You were on “Ingredients”.');
    expect(text()).toContain('Last saved');
    expect(document.activeElement).toBe(before);
  });

  it('opens straight on the step when the creator pressed Continue on this run to get here', async () => {
    const router = TestBed.inject(Router);
    const arrivedBy = (state: Record<string, string>) =>
      spyOnProperty(router, 'lastSuccessfulNavigation', 'get').and.returnValue(
        signal({ extras: { state } } as unknown as Navigation),
      );
    arrivedBy(continueRunState('run-1'));

    await create(run());

    expect(text()).not.toContain('Pick up where you left off');
    expect(el().querySelector('.test-screen')?.textContent).toContain('Screen for Ingredients');
  });

  it('still asks when the Continue was pressed on another run', async () => {
    spyOnProperty(TestBed.inject(Router), 'lastSuccessfulNavigation', 'get').and.returnValue(
      signal({ extras: { state: continueRunState('run-2') } } as unknown as Navigation),
    );

    await create(run());

    expect(text()).toContain('Pick up where you left off');
  });

  it('carries on from the resume card into the step, focusing its heading and saying where it is', async () => {
    await create(run());

    await click('Continue');

    expect(text()).toContain('Screen for Ingredients');
    expect(focusedId()).toBe('cp-workflow-step-heading');
    expect(liveRegion()!.textContent).toContain('Step 2 of 3: Ingredients');
  });

  it('arrives on a fresh run straight on its first step, without taking focus', async () => {
    const before = document.activeElement;
    await create(fresh());

    expect(text()).not.toContain('Pick up where you left off');
    expect(text()).toContain('Start your recipe');
    expect(document.activeElement).toBe(before);
  });

  // ---- Moves ----

  async function onIngredients(): Promise<WorkflowShellComponent> {
    const component = await create(run());
    await click('Continue');
    return component;
  }

  it('moves on when the step asks to, exactly as Continue does', async () => {
    await onIngredients();
    screen.results.set([{ kind: 'Recipe', id: 'recipe-1' }]);
    service.completeStep.and.returnValue(done(onPhoto()));

    await screenPort!.continueStep();
    await settle();

    expect(screen.flushes).toBe(1);
    expect(service.completeStep).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'ingredients', [
      { kind: 'Recipe', id: 'recipe-1' },
    ]);
    expect(text()).toContain('Add a photo');
  });

  it("keeps the step's work before Continue, then asks the server and shows the step it moved to", async () => {
    await onIngredients();
    screen.results.set([{ kind: 'Recipe', id: 'recipe-1' }]);
    service.completeStep.and.returnValue(done(onPhoto()));

    await click('Continue');

    expect(screen.flushes).toBe(1);
    expect(service.completeStep).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'ingredients', [
      { kind: 'Recipe', id: 'recipe-1' },
    ]);
    expect(text()).toContain('Add a photo');
    expect(focusedId()).toBe('cp-workflow-step-heading');
    expect(liveRegion()!.textContent).toContain('Step 3 of 3: Add a photo');
  });

  it("does not move when the step's work cannot be kept", async () => {
    await onIngredients();
    screen.flushResult = false;

    await click('Continue');

    expect(service.completeStep).not.toHaveBeenCalled();
    expect(text()).toContain('Your work on this step isn’t saved yet, so the run hasn’t moved.');
  });

  it('says what the screen knows the step still needs, and shows it, without asking the server', async () => {
    await onIngredients();
    const reveal = jasmine.createSpy('reveal');
    screen.needs.set({ message: 'Give your recipe a name, so it can be kept.', reveal });
    service.completeStep.calls.reset();

    await click('Continue');

    expect(screen.flushes).toBeGreaterThan(0);
    expect(service.completeStep).not.toHaveBeenCalled();
    const notice = el().querySelector('.footer cp-notice[tone="warning"]');
    expect(notice?.textContent).toContain('Give your recipe a name, so it can be kept.');
    expect(reveal).toHaveBeenCalledTimes(1);

    // Done what it asked: the notice goes at once, not at the next move.
    screen.needs.set(null);
    await settle();
    expect(el().querySelector('.footer cp-notice[tone="warning"]')).toBeNull();

    // And with nothing left to ask for, Continue goes to the server as before.
    service.completeStep.and.resolveTo({ status: 'step_incomplete', missing: ['Add at least one ingredient.'] });
    await click('Continue');
    expect(service.completeStep).toHaveBeenCalledTimes(1);
  });

  it('says what the step still needs above the buttons when the server finds it not done', async () => {
    await onIngredients();
    service.completeStep.and.resolveTo({ status: 'step_incomplete', missing: ['Add at least one ingredient.'] });

    await click('Continue');

    const notice = el().querySelector('.footer cp-notice[tone="warning"]');
    expect(notice?.textContent).toContain('Add at least one ingredient.');
    const primary = el().querySelector('cp-flow-moves');
    expect(notice!.compareDocumentPosition(primary!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('takes down what the step was missing once the screen says it is ready', async () => {
    await onIngredients();
    screen.ready.set(false);
    await settle();
    service.completeStep.and.resolveTo({ status: 'step_incomplete', missing: ['Switch the guide on first.'] });

    await click('Continue');
    expect(el().querySelector('.footer cp-notice[tone="warning"]')?.textContent).toContain(
      'Switch the guide on first.',
    );

    // The creator does it on the screen itself: the notice is stale the moment the screen is ready.
    screen.ready.set(true);
    await settle();
    expect(el().querySelector('.footer cp-notice[tone="warning"]')).toBeNull();
  });

  it('leaves what the step was missing alone while the screen never says it is ready', async () => {
    await onIngredients();
    service.completeStep.and.resolveTo({ status: 'step_incomplete', missing: ['Add at least one ingredient.'] });

    await click('Continue');
    await settle();

    expect(el().querySelector('.footer cp-notice[tone="warning"]')?.textContent).toContain(
      'Add at least one ingredient.',
    );
  });

  it('keeps the step footer to Back at the start and Continue at the end, with everything else in the menu', async () => {
    await onIngredients();

    const row = el().querySelector('.footer cp-flow-moves')!;
    const labels = Array.from(row.querySelectorAll('button')).map((each) => each.textContent!.trim());
    // No "Save and exit": the step saves itself, and leaving keeps the place.
    expect(labels).toEqual(['Back', 'Continue']);
    expect(row.querySelector('.back')?.getAttribute('variant')).toBe('secondary');
    expect(el().querySelector('.footer')!.textContent).toContain('You can leave and pick up here later.');
    expect(text()).not.toContain('Save and exit');
    // Ending or restarting the run is in the card's ellipsis menu, not beside the steps and not in the footer.
    expect(el().querySelector('button.stop-run')).toBeNull();
    expect(button('Stop this run')).toBeNull();
    expect(button('Start over')).toBeNull();
    // Nothing folded away behind a second click.
    expect(el().querySelector('details.more')).toBeNull();
    expect(await menuLabels()).toEqual(['Start over', 'Stop this run']);
  });

  it('keeps Continue at the end of the row on the first step, where there is no Back', async () => {
    await create(fresh());

    const row = el().querySelector<HTMLElement>('.footer cp-flow-moves')!;
    const continueButton = button('Continue')!;
    expect(button('Back')).toBeNull();
    expect(continueButton.getBoundingClientRect().right).toBeCloseTo(row.getBoundingClientRect().right, 0);
  });

  it('starts over from the card’s menu once the step holds work, asked about first', async () => {
    // Nothing done yet, on the step this host has a screen for.
    await create(
      run({
        completedStepCount: 0,
        steps: STEPS.map((step) => ({ ...step, status: 'NotStarted', completedAt: null })),
      }),
    );
    expect(await menuLabels()).toEqual(['Stop this run']);

    screen.unsaved.set(true);
    await settle();
    expect(await menuLabels()).toEqual(['Start over', 'Stop this run']);

    service.restart.and.resolveTo({ status: 'started', run: run({ id: 'run-2' }) });
    await choose('Start over');
    expect(confirm).toHaveBeenCalledOnceWith(jasmine.objectContaining({ title: 'Start this over?' }));
    expect(navigate).toHaveBeenCalledWith(['/', SLUG, 'workflows', 'runs', 'run-2']);
  });

  it('goes Back, and offers no Back on the first step', async () => {
    await create(fresh());
    expect(button('Back')).toBeNull();

    fixture.destroy();
    await onIngredients();
    service.back.and.returnValue(done(fresh()));
    await click('Back');

    expect(screen.flushes).toBe(1);
    expect(service.back).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'ingredients');
    expect(focusedId()).toBe('cp-workflow-step-heading');
  });

  it('offers Skip only on an optional step, in the card’s menu, and skips it', async () => {
    await onIngredients();
    expect(await menuLabels()).not.toContain('Skip for now');

    service.completeStep.and.returnValue(done(onPhoto()));
    await click('Continue');
    expect(button('Skip for now')).withContext('not a button in the footer').toBeNull();
    service.skip.and.returnValue(done(allDone()));
    await choose('Skip for now');

    expect(service.skip).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'photo');
    expect(text()).toContain('Every step is done');
  });

  it('says what the step is for as a hint under its name, not behind a disclosure', async () => {
    await create(onPhoto());
    await click('Continue');

    const hint = el().querySelector('p.hint')!;
    expect(hint.textContent!.trim()).toBe('A picture helps.');
    expect(el().querySelector('details.help')).toBeNull();
    expect(text()).not.toContain('Need help with this step?');
  });

  describe('the menu in the card’s corner', () => {
    const chosen: string[] = [];
    const extras = (): WorkflowStepMenu => ({
      label: 'More for this step',
      items: [{ id: 'brief', label: 'A brief' }],
      chosen: (id) => chosen.push(id),
    });
    const trigger = (): HTMLButtonElement | null =>
      el().querySelector<HTMLButtonElement>('cp-topic-card cp-overflow-menu button.trigger');

    beforeEach(() => (chosen.length = 0));

    it('holds only the run’s own items while the screen offers no extras', async () => {
      await onIngredients();

      expect(trigger()!.getAttribute('aria-label')).toBe('More for this step');
      expect(await menuLabels()).toEqual(['Start over', 'Stop this run']);
    });

    it('draws the screen’s extras at the card’s top right, level with its heading, and tells it what was chosen', async () => {
      await onIngredients();
      screen.menu.set(extras());
      await settle();

      expect(trigger()!.getAttribute('aria-label')).toBe('More for this step');
      const heading = el().querySelector('#cp-workflow-step-heading')!.getBoundingClientRect();
      expect(trigger()!.getBoundingClientRect().left).toBeGreaterThanOrEqual(heading.right);

      // The step's own extras come first, then the run's.
      expect(await menuLabels()).toEqual(['A brief', 'Start over', 'Stop this run']);
      await choose('A brief');

      expect(chosen).toEqual(['brief']);
    });

    it('takes the extras away, and keeps the run’s items, when the screen stops offering them', async () => {
      await onIngredients();
      screen.menu.set(extras());
      await settle();
      expect(await menuLabels()).toContain('A brief');

      screen.menu.set(null);
      await settle();

      expect(await menuLabels()).toEqual(['Start over', 'Stop this run']);
    });

    it('offers none to a Viewer, who can only read the run', async () => {
      role = 'Viewer';
      screen.menu.set(extras());
      await onIngredients();

      expect(trigger()).toBeNull();
    });
  });

  it('leaves its own save line out when the screen already says when and where its work is kept', async () => {
    // The footer's line is there for every other screen (see the footer spec above); this one says it itself.
    screen.saysSaveStatus = true;
    await onIngredients();

    // Once, by the screen, not twice one above the other; the moves are still there.
    expect(el().querySelector('.save-status')).toBeNull();
    expect(text()).not.toContain('You can leave and pick up here later.');
    expect(button('Continue')).not.toBeNull();
  });

  it('heads the card with the question the screen is asking, and goes back to the step when it stops', async () => {
    await onIngredients();
    const heading = () => el().querySelector('#cp-workflow-step-heading')!.textContent!.trim();
    expect(heading()).toBe('Ingredients');
    expect(el().querySelector('p.hint')!.textContent!.trim()).toBe('List what goes in.');

    screen.lead.set({ heading: 'What goes in first?', hint: 'You can change it later.' });
    await settle();
    expect(heading()).toBe('What goes in first?');
    expect(el().querySelector('p.hint')!.textContent!.trim()).toBe('You can change it later.');
    expect(text()).not.toContain('List what goes in.');
    // The stepper keeps the step's own name: it says where the creator is, not what is being asked.
    expect(el().querySelector('cp-stepper')!.textContent).toContain('Ingredients');

    screen.lead.set({ heading: 'What goes in first?', hint: null });
    await settle();
    expect(el().querySelector('p.hint')).toBeNull();

    // No heading of its own: the step's name stays, and only the line under it goes.
    screen.lead.set({ heading: null, hint: null });
    await settle();
    expect(heading()).toBe('Ingredients');
    expect(el().querySelector('p.hint')).toBeNull();

    screen.lead.set(null);
    await settle();
    expect(heading()).toBe('Ingredients');
    expect(el().querySelector('p.hint')!.textContent!.trim()).toBe('List what goes in.');
  });

  it('adds no sentence about whether a step is needed: an optional one offers Skip for now, and that is all', async () => {
    await create(onPhoto());
    await click('Continue');
    expect(el().querySelector('.legend')).toBeNull();
    expect(text()).not.toContain('Skip it if you don’t need it');
    expect(await menuLabels()).toContain('Skip for now');

    await create(fresh());
    expect(text()).not.toContain('needed to finish');
    expect(await menuLabels()).not.toContain('Skip for now');
  });

  it('shows a step with no screen of its own as links to where it is done', async () => {
    await create(onPhoto());
    await click('Continue');

    const link = button('Make a picture') as unknown as HTMLAnchorElement;
    expect(link?.getAttribute('href')).toBe(`/${SLUG}/image-studio`);
    expect(text()).not.toContain('Screen for');
  });

  it('finishes a run with every step done, and focuses the summary', async () => {
    await create(allDone());
    await click('Continue');
    service.completeRun.and.returnValue(
      done(run({ status: 'Completed', completedAt: '2026-10-15T10:00:00Z', nextAction: null })),
    );

    await click('Finish');

    expect(service.completeRun).toHaveBeenCalledTimes(1);
    expect(text()).toContain('“Create a recipe” is finished.');
    expect(focusedId()).toBe('cp-workflow-summary-heading');
  });

  it('lists the required steps still in the way when finishing is refused', async () => {
    await create(allDone());
    await click('Continue');
    service.completeRun.and.resolveTo({
      status: 'run_incomplete',
      incompleteSteps: [
        {
          stepKey: 'ingredients',
          title: 'Ingredients',
          missing: ['The recipe this step made can’t be found any more.'],
        },
      ],
    });

    await click('Finish');

    expect(text()).toContain('Ingredients: The recipe this step made can’t be found any more.');
  });

  it("tells the run the step's draft and place whenever the creator leaves, as Save and exit did", async () => {
    await onIngredients();
    screen.draft.set({ kind: 'Recipe', id: 'draft-1' });
    screen.capabilityKey.set('recipes.edit');
    service.saveAndExit.and.returnValue(done(run()));

    // Any way out — "Workflows", the sidebar, a link — goes through the route's leave guard.
    await expectAsync(shell().confirmLeaveIfUnsaved()).toBeResolvedTo(true);

    expect(service.saveAndExit).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'ingredients', {
      draft: { kind: 'Recipe', id: 'draft-1' },
      capabilityKey: 'recipes.edit',
    });
  });

  it('still lets the creator leave when the run could not be told where they were', async () => {
    await onIngredients();
    service.saveAndExit.and.resolveTo({ status: 'unavailable', offline: true });

    await expectAsync(shell().confirmLeaveIfUnsaved()).toBeResolvedTo(true);
  });

  // ---- A step's draft, kept on the run ----

  it('points the step at its draft on the run when the screen asks, without moving it', async () => {
    await onIngredients();
    const pointed = run({ concurrencyToken: 'AAAAAAAAB9I=' });
    service.saveDraft.and.returnValue(done(pointed));

    await expectAsync(screenPort!.keepDraft({ kind: 'Recipe', id: 'recipe-9' })).toBeResolvedTo(true);
    await settle();

    expect(service.saveDraft).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'ingredients', {
      kind: 'Recipe',
      id: 'recipe-9',
    });
    expect(shell().run()?.concurrencyToken).toBe('AAAAAAAAB9I=');
    expect(text()).toContain('Screen for Ingredients');
  });

  it('sends a move with the run as it stands after the step kept its work, not as it was before', async () => {
    await onIngredients();
    const pointed = run({ concurrencyToken: 'AAAAAAAAB9I=' });
    service.saveDraft.and.returnValue(done(pointed));
    service.completeStep.and.returnValue(done(onPhoto()));
    // Keeping the work makes a recipe and points the run at it, which moves the run's token on.
    screen.onFlush = async (port) => {
      await port.keepDraft({ kind: 'Recipe', id: 'recipe-9' });
    };

    await click('Continue');

    const sent = service.completeStep.calls.mostRecent().args[1];
    expect(sent.concurrencyToken).toBe('AAAAAAAAB9I=');
    expect(text()).toContain('Add a photo');
  });

  it('reads the run again and points it once more when it changed elsewhere, and says no when it still cannot', async () => {
    await onIngredients();
    const elsewhere = run({ concurrencyToken: 'AAAAAAAAB9J=' });
    service.saveDraft.and.returnValues(Promise.resolve({ status: 'conflict' }), done(elsewhere));
    service.get.and.resolveTo({ status: 'found', run: elsewhere });

    await expectAsync(screenPort!.keepDraft({ kind: 'Recipe', id: 'recipe-9' })).toBeResolvedTo(true);
    expect(service.saveDraft).toHaveBeenCalledTimes(2);
    expect(service.saveDraft.calls.mostRecent().args[1].concurrencyToken).toBe('AAAAAAAAB9J=');

    service.saveDraft.and.resolveTo({ status: 'invalid' });
    await expectAsync(screenPort!.keepDraft({ kind: 'LongFormDraft', id: 'x' })).toBeResolvedTo(false);
  });

  it('steps Continue back while the step says it has nothing to move on with yet', async () => {
    await onIngredients();
    expect(button('Continue')?.classList).toContain('cp-button--primary');

    screen.ready.set(false);
    await settle();

    expect(button('Continue')?.classList).toContain('cp-button--secondary');
  });

  it('puts focus on the step heading when the step’s screen asks, after it swapped what it shows', async () => {
    await onIngredients();
    (document.activeElement as HTMLElement | null)?.blur();

    screenPort!.focusStep();
    await settle();

    expect(focusedId()).toBe('cp-workflow-step-heading');
  });

  // ---- What next ----

  function finished(overrides: Record<string, unknown> = {}): WorkflowRun {
    return run({
      status: 'Completed',
      completedAt: '2026-10-15T10:00:00Z',
      nextAction: null,
      nextSuggestions: [
        {
          kind: 'Workflow',
          key: 'recipe.test-and-approve',
          label: 'Test and approve a recipe',
          why: 'Cook it, note what happened, and approve it when it is right.',
          route: null,
          startFromKind: 'Recipe',
          startFromId: 'recipe-1',
          available: true,
          youCanDoIt: true,
        },
        {
          kind: 'Capability',
          key: 'recipes.lead-picture',
          label: 'Choose the lead picture',
          why: 'Pick the photo people see first.',
          route: 'recipes/recipe-1?area=media',
          startFromKind: null,
          startFromId: null,
          available: true,
          youCanDoIt: true,
        },
      ],
      ...overrides,
    });
  }

  it('says what comes next on a finished run, the first as the one primary action', async () => {
    await create(finished());

    expect(text()).toContain('What next?');
    // A card each, headed by what it is, with why under it — and the first, the recommended one, featured.
    const cards = Array.from(el().querySelectorAll('.next cp-card'));
    expect(cards.map((card) => card.querySelector('h4')?.textContent?.trim())).toEqual([
      'Test and approve a recipe',
      'Choose the lead picture',
    ]);
    expect(cards[0].textContent).toContain('Cook it, note what happened, and approve it when it is right.');
    expect(cards.map((card) => card.classList.contains('cp-card--featured'))).toEqual([true, false]);
    expect(cards.every((card) => card.querySelector('cp-illustration[aria-hidden="true"]') !== null)).toBeTrue();
    const start = el().querySelector<HTMLButtonElement>('button[aria-label="Start: Test and approve a recipe"]')!;
    expect(start.classList).toContain('cp-button--primary');
    expect(button('Open')).not.toBeNull();
    expect(button('Back to Workflows')?.classList).toContain('cp-button--secondary');
    expect(el().querySelectorAll('.cp-button--primary').length).toBe(1);
  });

  it('says a finished run is done in one line, with its steps behind a disclosure', async () => {
    await create(finished({ stepCount: 3, completedStepCount: 3, skippedStepCount: 0 }));

    const steps = el().querySelector<HTMLDetailsElement>('details.finished-steps')!;
    expect(steps.open).toBeFalse();
    expect(steps.querySelector('summary')!.textContent!.trim()).toBe('All 3 steps done');
    expect(steps.querySelector('cp-stepper')).not.toBeNull();

    await create(finished({ stepCount: 3, completedStepCount: 2, skippedStepCount: 1 }));
    expect(el().querySelector('details.finished-steps summary')!.textContent!.trim()).toBe(
      '2 of 3 steps done, 1 skipped',
    );
  });

  it('offers the recipe a finished run made, and goes back to Workflows when there is nothing else', async () => {
    await create(
      finished({
        nextSuggestions: [],
        links: [
          { kind: 'Recipe', resourceId: 'recipe-0', stepKey: null },
          { kind: 'Recipe', resourceId: 'recipe-9', stepKey: 'start' },
        ],
      }),
    );
    const open = button('Open your recipe') as unknown as HTMLAnchorElement;
    expect(open.getAttribute('href')).toBe(`/${SLUG}/recipes/recipe-9`);
    expect(open.classList).toContain('cp-button--primary');
    expect(button('Back to Workflows')?.classList).toContain('cp-button--secondary');

    await create(finished({ nextSuggestions: [], links: [] }));
    expect(button('Open your recipe')).toBeNull();
    expect(button('Back to Workflows')?.classList).toContain('cp-button--primary');
  });

  it('opens a suggested screen at its address, query and all, named by what it opens', async () => {
    await create(finished());

    const open = el().querySelector<HTMLAnchorElement>('a[aria-label="Open: Choose the lead picture"]')!;
    expect(open.getAttribute('href')).toBe(`/${SLUG}/recipes/recipe-1?area=media`);
  });

  it('offers no Start for a journey the reader could not start', async () => {
    const run = finished();
    await create({
      ...run,
      nextSuggestions: run.nextSuggestions.map((suggestion) => ({ ...suggestion, youCanDoIt: false })),
    });

    expect(el().querySelector('.next h4')?.textContent?.trim()).toBe('Test and approve a recipe');
    expect(el().querySelector('button[aria-label^="Start:"]')).toBeNull();
  });

  it('starts the suggested journey from the recipe this run made, and goes to it', async () => {
    await create(finished());
    service.start.and.resolveTo({ status: 'started', run: run({ id: 'run-2' }) });

    el().querySelector<HTMLButtonElement>('button[aria-label="Start: Test and approve a recipe"]')!.click();
    await settle();

    expect(service.start).toHaveBeenCalledOnceWith(SLUG, 'recipe.test-and-approve', jasmine.any(String), {
      kind: 'Recipe',
      id: 'recipe-1',
    });
    expect(navigate).toHaveBeenCalledWith(['/', SLUG, 'workflows', 'runs', 'run-2']);
  });

  it('says why a suggested journey could not start, and offers it again', async () => {
    await create(finished());
    service.start.and.resolveTo({ status: 'unprocessable', message: 'Testing needs the Contributor role.' });

    el().querySelector<HTMLButtonElement>('button[aria-label="Start: Test and approve a recipe"]')!.click();
    await settle();

    expect(text()).toContain('Testing needs the Contributor role.');
    expect(navigate).not.toHaveBeenCalledWith(['/', SLUG, 'workflows', 'runs', 'run-2']);
  });

  it('opens the writer for the blog journey, offering the recipe this run made, and starts no run for it (13A.18)', async () => {
    const blog = {
      kind: 'Workflow',
      key: 'content.blog-and-seo',
      label: 'Write a blog post and SEO package',
      why: 'Turn the recipe into a post.',
      route: null,
      startFromKind: 'Recipe',
      startFromId: 'recipe-1',
      available: true,
      youCanDoIt: true,
    };
    await create(finished({ nextSuggestions: [blog] }));

    const open = el().querySelector<HTMLAnchorElement>(
      'a[aria-label="Open the writer: Write a blog post and SEO package"]',
    )!;
    expect(open.getAttribute('href')).toBe(`/${SLUG}/workflows/long-form?from=recipe&recipe=recipe-1`);
    expect(open.classList).toContain('cp-button--primary');
    expect(el().querySelector('button[aria-label^="Start:"]'))
      .withContext('the writer is a page, not a run')
      .toBeNull();
    expect(service.start).not.toHaveBeenCalled();
  });

  it('never starts a run for the writer’s journey, however it is asked to', async () => {
    const blog = {
      kind: 'Workflow' as const,
      key: 'content.blog-and-seo',
      label: 'Write a blog post and SEO package',
      why: 'Turn the recipe into a post.',
      route: null,
      startFrom: { kind: 'Recipe' as const, id: 'recipe-1' },
      available: true,
      youCanDoIt: true,
    };
    await create(finished());

    await shell().startNext(blog);

    expect(service.start).not.toHaveBeenCalled();
  });

  it('opens the writer with no recipe when the run made none, and offers it to no Viewer', async () => {
    const blog = {
      kind: 'Workflow',
      key: 'content.blog-and-seo',
      label: 'Write a blog post and SEO package',
      why: 'Turn the recipe into a post.',
      route: null,
      startFromKind: null,
      startFromId: null,
      available: true,
      youCanDoIt: true,
    };
    await create(finished({ nextSuggestions: [blog] }));
    expect(el().querySelector('a[aria-label^="Open the writer"]')?.getAttribute('href')).toBe(
      `/${SLUG}/workflows/long-form`,
    );

    role = 'Viewer';
    await create(finished({ nextSuggestions: [blog] }));
    expect(el().querySelector('a[aria-label^="Open the writer"]')).toBeNull();
  });

  it('offers nothing to start to a Viewer on a finished run', async () => {
    role = 'Viewer';
    await create(finished());

    expect(text()).toContain('What next?');
    expect(el().querySelector('button[aria-label^="Start:"]')).toBeNull();
  });

  it('starts over from the stop dialog, asked once there, and retries under the same key', async () => {
    await onIngredients();

    await choose('Stop this run');
    service.restart.and.resolveTo({ status: 'unavailable', offline: false });
    await click('Start over instead');
    // The dialog was the question: no second one before starting over.
    expect(confirm).not.toHaveBeenCalled();
    await click('Retry');

    expect(service.restart).toHaveBeenCalledTimes(2);
    const keys = service.restart.calls.allArgs().map((args) => args[2]);
    expect(keys[0]).toBe(keys[1]);

    service.restart.and.resolveTo({ status: 'started', run: run({ id: 'run-2' }) });
    await click('Retry');
    expect(navigate).toHaveBeenCalledWith(['/', SLUG, 'workflows', 'runs', 'run-2']);
  });

  it('offers Stop but not Start over on a run nothing has happened on yet', async () => {
    await create(fresh());

    expect(text()).toContain('Start your recipe');
    // The run exists from the moment it was started, so it can always be stopped rather than left behind.
    await choose('Stop this run');
    expect(button('Start over instead')).toBeNull();
  });

  it('offers Start over as soon as the step on screen holds work, before any step is done', async () => {
    // Nothing done yet, on the step this host has a screen for.
    await create(
      run({
        completedStepCount: 0,
        steps: STEPS.map((step) => ({ ...step, status: 'NotStarted', completedAt: null })),
      }),
    );
    expect(el().querySelector('.test-screen')).not.toBeNull();
    await choose('Stop this run');
    expect(button('Start over instead')).toBeNull();

    screen.unsaved.set(true);
    await settle();
    expect(button('Start over instead')).not.toBeNull();
  });

  it('stops a run with the reason given, and shows it stopped', async () => {
    await onIngredients();
    service.abandon.and.returnValue(
      done(run({ status: 'Abandoned', abandonedAt: '2026-10-15T10:00:00Z', abandonReason: 'Not this week' })),
    );

    await choose('Stop this run');
    const reason = el().querySelector<HTMLTextAreaElement>('#cp-workflow-stop-reason')!;
    reason.value = '  Not this week ';
    reason.dispatchEvent(new Event('input'));
    await settle();
    const confirmStop = Array.from(el().querySelectorAll<HTMLButtonElement>('cp-dialog button')).find(
      (b) => b.textContent?.trim() === 'Stop this run',
    )!;
    confirmStop.click();
    await settle();

    expect(service.abandon).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'Not this week');
    expect(text()).toContain('This run was stopped');
    expect(text()).toContain('“Not this week”');
    expect(focusedId()).toBe('cp-workflow-summary-heading');
  });

  // ---- Conflict and recovery ----

  it('reads a run changed elsewhere again and says so, without sending the move again', async () => {
    await onIngredients();
    service.completeStep.and.resolveTo({ status: 'conflict' });
    service.get.and.resolveTo({ status: 'found', run: onPhoto() });

    await click('Continue');

    expect(service.completeStep).toHaveBeenCalledTimes(1);
    expect(text()).toContain('This run changed somewhere else, maybe in another tab.');
    expect(text()).toContain('Add a photo');
    expect(focusedId()).toBe('cp-workflow-step-heading');
    // Said once, together: what happened and where the run is now.
    expect(liveRegion()!.textContent).toContain(
      'This run changed somewhere else, maybe in another tab. Step 3 of 3: Add a photo',
    );
  });

  it('offers Retry to read the run again when reading it after a conflict fails', async () => {
    await onIngredients();
    service.completeStep.and.resolveTo({ status: 'conflict' });
    service.get.and.resolveTo({ status: 'unavailable', offline: false });

    await click('Continue');
    expect(text()).toContain('what’s shown may be out of date');

    service.get.and.resolveTo({ status: 'found', run: onPhoto() });
    await click('Retry');

    expect(service.completeStep).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Add a photo');
  });

  it('says what the step still needs once, in the notice, not again in the live region', async () => {
    await onIngredients();
    const before = liveRegion()!.textContent;
    service.completeStep.and.resolveTo({ status: 'step_incomplete', missing: ['Add at least one ingredient.'] });

    await click('Continue');

    expect(el().querySelector('.footer cp-notice[role="alert"]')?.textContent).toContain(
      'Add at least one ingredient.',
    );
    expect(liveRegion()!.textContent).toBe(before);
  });

  it('shows a run finished elsewhere as finished', async () => {
    await onIngredients();
    service.back.and.resolveTo({ status: 'not_in_progress' });
    service.get.and.resolveTo({
      status: 'found',
      run: run({ status: 'Completed', completedAt: '2026-10-15T10:00:00Z', nextAction: null }),
    });

    await click('Back');

    expect(text()).toContain('“Create a recipe” is finished.');
  });

  it('tries a move again once the browser is back online, and offers Retry meanwhile', async () => {
    await onIngredients();
    service.completeStep.and.resolveTo({ status: 'unavailable', offline: true });

    await click('Continue');
    expect(text()).toContain('You’re offline. Nothing is lost');
    expect(button('Retry')).not.toBeNull();

    service.completeStep.and.returnValue(done(onPhoto()));
    window.dispatchEvent(new Event('online'));
    await settle();

    expect(service.completeStep).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Add a photo');

    window.dispatchEvent(new Event('online'));
    await settle();
    expect(service.completeStep).toHaveBeenCalledTimes(2);
  });

  it('never stops or starts over unasked when the browser comes back', async () => {
    await onIngredients();
    service.restart.and.resolveTo({ status: 'unavailable', offline: true });

    await choose('Stop this run');
    await click('Start over instead');
    expect(text()).toContain('retry when you’re back online');

    window.dispatchEvent(new Event('online'));
    await settle();

    expect(service.restart).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says it is offline before any move fails', async () => {
    const onLine = spyOnProperty(navigator, 'onLine').and.returnValue(true);
    await onIngredients();
    expect(text()).not.toContain('Your work here is kept, and moves will wait');

    onLine.and.returnValue(false);
    window.dispatchEvent(new Event('offline'));
    await settle();

    expect(text()).toContain('You’re offline. Your work here is kept, and moves will wait until you’re back online.');
  });

  // ---- Who may ----

  it('shows a Viewer the run and none of the moves', async () => {
    role = 'Viewer';
    await onIngredients();

    expect(text()).toContain('You can see this run, but only the person who started it');
    for (const label of ['Back', 'Continue', 'Stop this run', 'Start over instead']) {
      expect(button(label)).withContext(label).toBeNull();
    }
    expect(el().querySelector('cp-overflow-menu')).withContext('no menu: each item changes the run').toBeNull();
  });

  it("turns read-only when the server refuses a move as not this reader's", async () => {
    await onIngredients();
    service.completeStep.and.resolveTo({ status: 'forbidden' });

    await click('Continue');

    expect(text()).toContain('You can see this run, but only the person who started it');
    expect(button('Continue')).toBeNull();
  });

  // ---- Saving and leaving ----

  it('says when the step was last saved, and when it is saving', async () => {
    await onIngredients();

    screen.savedAt.set('2026-10-15T09:42:00Z');
    await settle();
    expect(el().querySelector('.save-status')!.textContent).toContain('Saved at');

    screen.saving.set(true);
    await settle();
    expect(el().querySelector('.save-status')!.textContent).toContain('Saving…');
  });

  it("lets a leave through when the step's work can be kept, and asks only when it cannot", async () => {
    const component = await onIngredients();

    expect(await component.confirmLeaveIfUnsaved()).toBeTrue();
    expect(confirm).not.toHaveBeenCalled();

    screen.unsaved.set(true);
    expect(await component.confirmLeaveIfUnsaved()).toBeTrue();
    expect(confirm).not.toHaveBeenCalled();

    screen.flushResult = false;
    confirm.and.resolveTo(false);
    expect(await component.confirmLeaveIfUnsaved()).toBeFalse();
    expect(confirm).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ title: 'Leave without saving?', tone: 'danger' }),
    );
  });

  describe('autosave', () => {
    /** The attempt the shell's timer makes, called directly: the timer itself is asserted separately. */
    function attempt(component: WorkflowShellComponent): Promise<void> {
      return (component as unknown as { autosave(): Promise<void> }).autosave();
    }

    it('arms a timer only while there is work and a screen that can keep it without asking', async () => {
      const started = spyOn(window, 'setInterval').and.returnValue(7 as unknown as number);
      const stopped = spyOn(window, 'clearInterval');

      await onIngredients();
      expect(started).not.toHaveBeenCalled();

      screen.unsaved.set(true);
      await settle();
      expect(started).toHaveBeenCalledTimes(1);

      // Kept: nothing left to keep, so nothing left to ask.
      screen.unsaved.set(false);
      await settle();
      expect(stopped).toHaveBeenCalledWith(7 as unknown as number);
    });

    it('leaves a screen that cannot keep its work without asking off the timer entirely', async () => {
      // The recipe draft's review is the case: its only way to keep a rewrite is to ask the creator, and a
      // timer must never be what asks. Such a screen keeps the browser's leave warning as its guard.
      screen.offersAutosave = false;
      const started = spyOn(window, 'setInterval');

      await onIngredients();
      screen.unsaved.set(true);
      await settle();

      expect(started).not.toHaveBeenCalled();
    });

    it('keeps the step’s work, and asks the screen rather than flushing it', async () => {
      const component = await onIngredients();
      screen.unsaved.set(true);
      await settle();

      await attempt(component);

      expect(screen.autosaves).toBe(1);
      // A flush may ask the creator something; autosave never may, so it is a separate question.
      expect(screen.flushes).toBe(0);
    });

    it('does nothing when there is nothing to keep, nor over a move that keeps the work itself', async () => {
      const component = await onIngredients();

      await attempt(component);
      expect(screen.autosaves).toBe(0);

      screen.unsaved.set(true);
      await settle();
      component.busy.set('continue');
      await attempt(component);
      expect(screen.autosaves).toBe(0);

      // And it waits while the screen is already saving, rather than asking twice over.
      component.busy.set(null);
      screen.saving.set(true);
      await attempt(component);
      expect(screen.autosaves).toBe(0);
    });

    it('waits on the timer while a field has focus, since saving makes the screen inert and a field loses its focus', async () => {
      const component = await onIngredients();
      screen.unsaved.set(true);
      await settle();
      const tick = () => (component as unknown as { autosave(onTimer: boolean): Promise<void> }).autosave(true);

      const field = document.createElement('input');
      document.body.appendChild(field);
      try {
        field.focus();
        await tick();
        expect(screen.autosaves).withContext('typing in a field').toBe(0);

        // The same moment, but the page going away or the step being left, which are not the timer's: kept at once.
        await attempt(component);
        expect(screen.autosaves).withContext('not the timer’s tick').toBe(1);

        field.blur();
        await tick();
        expect(screen.autosaves).withContext('once they have left the field').toBe(2);
      } finally {
        field.remove();
      }
    });

    it('asks a screen that cannot keep its work twice, then waits for the next edit', async () => {
      // An invalid form refuses every time: asking it every few seconds is noise, and on a failing network it
      // is a retry storm. The next edit is a new chance.
      const component = await onIngredients();
      screen.autosaveResult = false;
      screen.unsaved.set(true);
      await settle();

      for (let tries = 0; tries < 5; tries++) await attempt(component);
      expect(screen.autosaves).toBe(WORKFLOW_AUTOSAVE_GIVE_UP_AFTER);

      screen.autosaveResult = true;
      screen.unsaved.set(false);
      await settle();
      screen.unsaved.set(true);
      await settle();

      await attempt(component);
      expect(screen.autosaves).toBe(WORKFLOW_AUTOSAVE_GIVE_UP_AFTER + 1);
    });

    it('keeps the step’s work when the page is hidden, which is the last moment anything can be', async () => {
      await onIngredients();
      screen.unsaved.set(true);
      await settle();

      spyOnProperty(document, 'visibilityState').and.returnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(screen.autosaves).toBe(1);
    });
  });

  it('guards the new run after Start over lands on the same page', async () => {
    const component = await onIngredients();
    service.restart.and.resolveTo({ status: 'started', run: run({ id: 'run-2' }) });
    await choose('Stop this run');
    await click('Start over instead');
    expect(navigate).toHaveBeenCalledWith(['/', SLUG, 'workflows', 'runs', 'run-2']);

    // The router keeps this component for the new run: it reads it, and guards it again.
    service.get.and.resolveTo({ status: 'found', run: run({ id: 'run-2' }) });
    fixture.componentInstance.runId.set('run-2');
    await settle();
    expect(fixture.componentInstance.described?.goal).toBe('Create a recipe');
    await click('Continue');
    expect(text()).toContain('Screen for Ingredients');

    screen.unsaved.set(true);
    screen.flushResult = false;
    confirm.and.resolveTo(false);
    expect(await component.confirmLeaveIfUnsaved()).toBeFalse();
  });

  it('clears the page head while another run loads', async () => {
    await create(run());
    expect(fixture.componentInstance.described).not.toBeNull();

    service.get.and.returnValue(new Promise(() => undefined));
    fixture.componentInstance.runId.set('run-2');
    await fixture.whenStable();

    expect(fixture.componentInstance.described).toBeNull();
  });

  // ---- Accessibility, layout and motion ----

  it('keeps focus on a button while its move is under way, saying it is unavailable rather than disabling it', async () => {
    await onIngredients();
    let answer!: (outcome: WorkflowRunCommandOutcome) => void;
    service.completeStep.and.returnValue(new Promise((resolve) => (answer = resolve)));
    const continueButton = button('Continue')!;
    continueButton.focus();

    continueButton.click();
    await fixture.whenStable();

    const checking = button('Checking…')!;
    expect(document.activeElement).toBe(checking);
    expect(checking.disabled).toBeFalse();
    expect(checking.getAttribute('aria-disabled')).toBe('true');

    // A second press while it is under way sends nothing more.
    checking.click();
    answer({ status: 'step_incomplete', missing: ['Add at least one ingredient.'] });
    await settle();
    expect(service.completeStep).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button('Continue'));
  });

  it('keeps one polite live region in the DOM in every state', async () => {
    for (const first of ['unavailable', 'not_found', fresh(), run(), allDone()] as const) {
      await create(first);
      expect(el().querySelectorAll('[aria-live="polite"]').length).withContext(String(first)).toBe(1);
      fixture.destroy();
    }
  });

  it('offers one primary action per step', async () => {
    await onIngredients();

    expect(
      el().querySelectorAll('.footer [variant="primary"], .footer .cp-button--primary').length,
    ).toBeLessThanOrEqual(1);
    const primaries = Array.from(el().querySelectorAll('.footer button')).filter((b) =>
      b.classList.contains('cp-button--primary'),
    );
    expect(primaries.map((b) => b.textContent?.trim())).toEqual(['Continue']);
  });

  // ---- Going to a step from the list ----

  /** The stepper's buttons, by the step they go to. */
  const stepButtons = (): string[] =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('cp-stepper button')).map((b) =>
      b.querySelector('.name')!.textContent!.replace('Go to ', '').trim(),
    );
  const stepButton = (title: string): HTMLButtonElement =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('cp-stepper button')).find((b) =>
      b.textContent?.includes(title),
    )!;

  /** Back on the first step, with the second reopened by that Back: reached, so on offer going forward. */
  function backOnStart(): WorkflowRun {
    return run({
      completedStepCount: 0,
      steps: STEPS.map((step) =>
        step['key'] === 'start'
          ? { ...step, status: 'InProgress', completedAt: null }
          : step['key'] === 'ingredients'
            ? { ...step, status: 'InProgress' }
            : step,
      ),
      nextAction: { ...(wireRun()['nextAction'] as object), stepKey: 'start', title: 'Start your recipe' },
    });
  }

  it('offers every earlier step and every later one already reached, and never the step it is on', async () => {
    await onIngredients();

    const stepper = el().querySelector('cp-stepper')!;
    expect(stepper.closest('nav')?.getAttribute('aria-label')).toBe('Progress');
    // On Ingredients: Start is behind it; Add a photo has never been reached, so the way there is Continue.
    expect(stepButtons()).toEqual(['Start your recipe']);
  });

  it('goes back to an earlier step by the run’s own Back, then shows it and takes focus to it', async () => {
    await onIngredients();
    service.back.and.returnValue(done(backOnStart()));

    stepButton('Start your recipe').click();
    await settle();

    expect(service.back).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'ingredients');
    expect(screen.flushes).withContext('the step on screen is kept first').toBeGreaterThan(0);
    expect(el().querySelector('#cp-workflow-step-heading')?.textContent?.trim()).toBe('Start your recipe');
    expect(document.activeElement?.id).toBe('cp-workflow-step-heading');
    // Ingredients was reopened by that Back, so it is on offer going forward again.
    expect(stepButtons()).toEqual(['Ingredients']);
  });

  it('goes forward to a step already reached by completing the ones on the way, as Continue would', async () => {
    await create(backOnStart());
    await click('Continue');
    service.completeStep.and.returnValue(done(run()));

    stepButton('Ingredients').click();
    await settle();

    expect(service.completeStep).toHaveBeenCalledOnceWith(SLUG, jasmine.anything(), 'start', []);
    expect(el().querySelector('#cp-workflow-step-heading')?.textContent?.trim()).toBe('Ingredients');
  });

  it('stops going forward at a step that still needs something, and says what', async () => {
    await create(backOnStart());
    await click('Continue');
    service.completeStep.and.resolveTo({ status: 'step_incomplete', missing: ['Say which recipe this step made.'] });

    stepButton('Ingredients').click();
    await settle();

    expect(el().querySelector('#cp-workflow-step-heading')?.textContent?.trim()).toBe('Start your recipe');
    expect(el().querySelector('.footer cp-notice[tone="warning"]')?.textContent).toContain(
      'Say which recipe this step made.',
    );
  });

  it('offers no step to go to when the run cannot be changed by this reader', async () => {
    role = 'Viewer';
    await onIngredients();

    expect(shell().readOnly()).toBeTrue();
    expect(el().querySelectorAll('cp-stepper button').length).toBe(0);
  });

  it('folds the steps into a disclosure on a narrow screen', async () => {
    mediaMatches[WORKFLOW_SHELL_NARROW_QUERY] = true;
    await onIngredients();

    const fold = el().querySelector<HTMLDetailsElement>('details.steps-disclosure')!;
    expect(fold).not.toBeNull();
    expect(fold.open).toBeFalse();
    expect(fold.querySelector('summary')!.textContent).toContain('Step 2 of 3: all steps');
    expect(el().querySelector('nav[aria-label="Progress"]')).toBeNull();
  });

  it('adds no motion of its own, so a step change under reduced motion is immediate', async () => {
    mediaMatches['(prefers-reduced-motion: reduce)'] = true;
    await onIngredients();
    service.completeStep.and.returnValue(done(onPhoto()));

    await click('Continue');

    // Focus is already on the new step: nothing waits on an animation to finish.
    expect(focusedId()).toBe('cp-workflow-step-heading');
    for (const node of Array.from(
      el().querySelectorAll<HTMLElement>('.shell, .layout, .progress, .footer, .more-actions'),
    )) {
      const style = getComputedStyle(node);
      expect(style.transitionDuration).withContext(node.className).toBe('0s');
      expect(style.animationName).withContext(node.className).toBe('none');
    }
  });
});
