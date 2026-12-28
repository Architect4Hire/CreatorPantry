import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef, Component, DestroyRef, Provider, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { RecipeEditorComponent } from './recipe-editor.component';
import { RecipeToolsDrawerComponent } from './recipe-tools-drawer.component';
import { recipeEditorCanDeactivateGuard } from './recipe-editor.guard';
import { EditableIngredientGroup, EditableIngredientRow } from './recipe-ingredient-editor.component';
import { ConfirmService } from '../../core/confirm.service';
import { RuntimeConfigService } from '../../core/runtime-config.service';
import { WorkspaceRole } from '../../models/auth.models';
import {
  CreatedRecipe,
  IngredientGroupInput,
  InstructionGroupInput,
  RecipeDetail,
  RecipeIngredient,
} from '../../models/recipe.models';
import { RecipeService } from '../../services/recipe.service';
import { DamAssetContentOutcome, DamAssetDetailOutcome, DamAssetService } from '../../services/dam-asset.service';
import { assetDetail, mediaLink } from './recipe-media.testing';
import { Observable, of } from 'rxjs';
import { MyMembershipsState, WorkspaceMembershipService } from '../../services/workspace-membership.service';

/**
 * A minimal, otherwise-blank editable ingredient row — the working copy's own defaults, not the server's.
 *
 * `displayTextIsComposed: false` rather than `blankRow()`'s `true`, because a test that hands a row a
 * `displayText` is describing a line whose text is already owned (pasted, or loaded from a recipe). Building
 * a row here at all skips the child editor, and with it the composition that gives a hand-entered line its
 * text — so a test that means to cover hand entry drives the real inputs instead. See "a line typed into the
 * row's own fields" below, and the child editor's own spec.
 */
function editableRow(overrides: Partial<EditableIngredientRow> = {}): EditableIngredientRow {
  return {
    key: 'row-' + Math.random().toString(36).slice(2),
    id: null,
    displayText: '',
    displayTextIsComposed: false,
    ingredientNameText: '',
    quantityText: '',
    quantityUpper: null,
    detectedQuantityText: null,
    unitId: null,
    unitLabel: '',
    ingredientId: null,
    matchState: 'unreviewed',
    preparationNote: '',
    isOptional: false,
    scalingBehavior: 'Proportional',
    ingredientCandidates: [],
    unitCandidates: [],
    ...overrides,
  };
}

function editableGroup(overrides: Partial<EditableIngredientGroup> = {}): EditableIngredientGroup {
  return { key: 'group-' + Math.random().toString(36).slice(2), id: null, title: '', ingredients: [], ...overrides };
}

const RECIPE_DETAIL: RecipeDetail = {
  id: 'r1',
  title: 'Chili',
  description: null,
  headnote: null,
  notes: null,
  storageNotes: null,
  attributionText: null,
  sourceUrl: null,
  cuisineId: null,
  courseId: null,
  primaryTechniqueId: null,
  prepTimeMinutes: null,
  cookTimeMinutes: null,
  restTimeMinutes: null,
  totalTimeMinutes: null,
  yieldText: null,
  yieldQuantity: null,
  yieldUnitId: null,
  servingCount: null,
  servingSize: null,
  status: 'Draft',
  duplicatedFrom: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  concurrencyToken: 'AAAAAAAAB9E=',
  currentVersion: null,
  ingredientGroups: [],
  instructionGroups: [],
  equipment: [],
  assetLinks: [],
  tags: [],
};

/** The copy a duplicate produces: a recipe of its own, always a Draft, at version 1. */
const COPY: CreatedRecipe = {
  recipeId: 'r2',
  title: 'Skillet Cornbread — sourdough',
  status: 'Draft',
  versionId: 'v1',
  versionNumber: 1,
  createdAt: '2026-03-12T14:02:00Z',
};

/** A stub sibling route used to prove a real router-driven navigation away from the editor is (or isn't) blocked. */
@Component({ selector: 'stub-elsewhere', standalone: true, template: 'elsewhere' })
class ElsewhereStubComponent {}

// Every spy defaults to a well-formed 'unavailable' outcome — never bare `undefined` — so a test that
// doesn't care about a particular call (e.g. the constructor's fire-and-forget loadDetail() in a test
// that's really exercising something else) can't crash on `outcome.status` from an unconfigured spy.
function recipeServiceSpy() {
  return {
    getRecipeDetail: jasmine.createSpy('getRecipeDetail').and.resolveTo({ status: 'unavailable' }),
    createRecipe: jasmine.createSpy('createRecipe').and.resolveTo({ status: 'unavailable' }),
    updateRecipe: jasmine.createSpy('updateRecipe').and.resolveTo({ status: 'unavailable' }),
    // The history panel is mounted by its tab, and a test that opens it must not crash on a spy that has no
    // method for what the panel reads. The panel's own behaviour is covered by its own spec.
    getVersionHistory: jasmine.createSpy('getVersionHistory').and.resolveTo({ status: 'unavailable' }),
    compareVersions: jasmine.createSpy('compareVersions').and.resolveTo({ status: 'unavailable' }),
    restoreVersion: jasmine.createSpy('restoreVersion').and.resolveTo({ status: 'unavailable' }),
    duplicateRecipe: jasmine.createSpy('duplicateRecipe').and.resolveTo({ status: 'unavailable' }),
    setArchived: jasmine.createSpy('setArchived').and.resolveTo({ status: 'unavailable' }),
  };
}

/**
 * The role behind the archive action, and behind the history panel's own row commands.
 *
 * A test states the role outright; `null` stands for "not loaded yet", where no permission-bearing control
 * may be offered.
 */
function membershipServiceStub(role: WorkspaceRole | null) {
  const state = signal<MyMembershipsState>(
    role === null
      ? { status: 'loading' }
      : {
          status: 'ready',
          memberships: [
            {
              workspaceId: 'w1',
              workspaceSlug: 'cozy-fall',
              workspaceName: 'Cozy Fall',
              membershipId: 'm1',
              role,
              status: 'Active',
            },
          ],
        },
  );

  return { state, ensureLoaded: () => Promise.resolve() };
}

/**
 * A stand-in for the SweetAlert2-backed {@link ConfirmService}. It stays pending until `answer()` is called,
 * so a test can observe that a confirmation was asked for before deciding it — the same thing the old
 * `leaveConfirmOpen()` signal made observable, without rendering a real modal into the document.
 */
function confirmServiceStub() {
  let pending: ((leave: boolean) => void) | null = null;

  const confirm = jasmine
    .createSpy('confirm')
    .and.callFake(() => new Promise<boolean>((resolve) => (pending = resolve)));

  return {
    confirm,
    /** Whether a confirmation is open and waiting for an answer. */
    get isOpen(): boolean {
      return pending !== null;
    },
    answer(leave: boolean): void {
      const resolve = pending;
      pending = null;
      resolve?.(leave);
    },
  };
}

/** The stub the current harness provided, so any test can answer a confirmation without threading it through. */
let confirmService: ReturnType<typeof confirmServiceStub>;

async function createHarness(
  path: string,
  recipeService: ReturnType<typeof recipeServiceSpy>,
  confirm: ReturnType<typeof confirmServiceStub> = confirmServiceStub(),
  role: WorkspaceRole | null = 'Editor',
  gatewayUrl: string | null = null,
  extraProviders: Provider[] = [],
) {
  confirmService = confirm;

  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    providers: [
      // The editor reads the shared unit catalogue for its yield-unit picker, so `ReferenceService` has an
      // `HttpClient` to inject. With no gateway resolved (the default below) that read cannot be addressed at
      // all, so the picker reports itself unavailable and makes no request — which is what every test that is
      // not about it wants.
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ConfirmService, useValue: confirm },
      provideRouter([
        {
          path: ':workspaceSlug',
          children: [
            {
              path: 'recipes',
              children: [
                { path: 'new', component: RecipeEditorComponent, canDeactivate: [recipeEditorCanDeactivateGuard] },
                { path: ':recipeId/share', component: ElsewhereStubComponent },
                {
                  path: ':recipeId',
                  component: RecipeEditorComponent,
                  canDeactivate: [recipeEditorCanDeactivateGuard],
                },
              ],
            },
            { path: 'elsewhere', component: ElsewhereStubComponent },
          ],
        },
      ]),
      { provide: RecipeService, useValue: recipeService },
      { provide: WorkspaceMembershipService, useValue: membershipServiceStub(role) },
      ...extraProviders,
    ],
  }).compileComponents();

  // A test that cares about the yield-unit picker resolves the gateway here and answers the catalogue read
  // itself; see `settleUnits`.
  if (gatewayUrl !== null) {
    const http = TestBed.inject(HttpTestingController);
    const loading = TestBed.inject(RuntimeConfigService).load();
    http.expectOne('/runtime-config.json').flush({ gatewayUrl });
    await loading;
  }

  const harness = await RouterTestingHarness.create();
  const component = await harness.navigateByUrl(path, RecipeEditorComponent);
  harness.detectChanges();
  return { harness, component };
}

/** The Tools control in the page head. */
function toolsControl(root: HTMLElement): HTMLButtonElement {
  return root.querySelector('cp-page-head #recipe-tools-control') as HTMLButtonElement;
}

/**
 * The tools drawer's panel, or null while it is shut. Found through the fixture rather than the document: an
 * open drawer moves itself to `<body>`, but it is still this fixture's in Angular's tree.
 */
function toolsDrawer(harness: RouterTestingHarness): HTMLElement | null {
  return (
    (harness.fixture.debugElement.query(By.css('[role="dialog"]'))?.nativeElement as HTMLElement | undefined) ?? null
  );
}

/** The drawer's component, which owns what is open in it: the editor only opens it and hands it outcomes. */
function toolsDrawerOf(harness: RouterTestingHarness): RecipeToolsDrawerComponent {
  return harness.fixture.debugElement.query(By.directive(RecipeToolsDrawerComponent))
    .componentInstance as RecipeToolsDrawerComponent;
}

/** Opens the drawer and chooses a tool from its list, as a creator does. */
function openTool(harness: RouterTestingHarness, label: string): HTMLElement {
  if (toolsDrawer(harness) === null) {
    toolsControl(harness.routeNativeElement!).click();
    harness.detectChanges();
  }

  const drawer = toolsDrawer(harness)!;
  const choice = Array.from(drawer.querySelectorAll<HTMLButtonElement>('.tool-choice')).find(
    (button) => button.querySelector('.tool-choice-name')?.textContent?.trim() === label,
  );
  if (!choice) throw new Error(`no tool called "${label}" in the list`);
  choice.click();
  harness.detectChanges();

  return drawer;
}

/** Every tab of a saved recipe, in tablist order. */
const ALL_TAB_LABELS = ['General', 'Ingredients', 'Instructions', 'Media', 'Test kitchen'];

function tabButton(root: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="tab"]')).find(
    (btn) => btn.textContent?.trim() === label,
  );
}

/**
 * Selects one of the three form tabs.
 *
 * Needed by every case that reaches for a control inside Ingredients or Instructions: `CpTabPanelComponent`
 * renders its content only once its tab has been selected, so those controls are absent from the DOM until
 * this runs. That is the whole substance of the split, and the reason `revealFirstFieldError()` selects a tab
 * before it goes looking for a field.
 */
function selectEditTab(harness: RouterTestingHarness, label: 'General' | 'Ingredients' | 'Instructions'): void {
  // By data-tab-id rather than by label text, so a rename of a tab's wording does not break every spec that opens one.
  const id = label.toLowerCase();
  const button = harness.routeNativeElement!.querySelector<HTMLButtonElement>(
    `button[role="tab"][data-tab-id="${id}"]`,
  );
  expect(button).withContext(`the ${label} form tab`).toBeTruthy();
  button!.click();
  harness.detectChanges();
  // The method opens with its steps closed to their words, as the ingredient list does; the cases below reach for
  // the fields, so they open the steps a creator would.
  if (label === 'Instructions') openInstructionSteps(harness);
}

/** Opens every step and phase heading of the method by its Edit button, as a creator would: it opens with them closed. */
function openInstructionSteps(harness: RouterTestingHarness): void {
  harness
    .routeNativeElement!.querySelectorAll<HTMLButtonElement>(
      'button[aria-label^="Edit step"][aria-expanded="false"], button[aria-label^="Edit group"][aria-expanded="false"]',
    )
    .forEach((button) => button.click());
  harness.detectChanges();
}

/** Opens every ingredient line by its Edit button, as a creator would: the list opens with its lines closed. */
function openIngredientLines(harness: RouterTestingHarness): void {
  harness
    .routeNativeElement!.querySelectorAll<HTMLButtonElement>(
      'button[aria-label^="Edit ingredient"][aria-expanded="false"]',
    )
    .forEach((button) => button.click());
  harness.detectChanges();
}

/** The recipe's one tablist, found by its own name. */
function formTablist(root: HTMLElement): HTMLElement {
  const tablist = root.querySelector<HTMLElement>('cp-tabs[arialabel="Recipe sections"] [role="tablist"]');
  expect(tablist).withContext('the recipe tablist').toBeTruthy();
  return tablist!;
}

/** Asks for the measured-batch fields, as a creator does, and lets them render. */
function revealMeasuredBatch(harness: RouterTestingHarness): void {
  const button = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.includes('Add a measured batch'),
  );
  expect(button).withContext('the button that offers the measured batch').toBeTruthy();
  button!.click();
  harness.detectChanges();
}

/** Polls with real macrotask delays rather than a guessed number of microtask ticks, for state that
 *  a real router navigation (several internal async hops deep) sets asynchronously. */
async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil: condition was never met');
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('RecipeEditorComponent', () => {
  describe('create mode', () => {
    it('is ready immediately with a blank form and no detail fetch', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.isCreateMode).toBeTrue();
      expect(component.loadState()).toEqual({ status: 'ready' });
      expect(recipeService.getRecipeDetail).not.toHaveBeenCalled();
      expect(harness.routeNativeElement?.querySelector('#recipe-title')).toBeTruthy();
    });

    it('has one h1, the page head’s, which says New recipe in create mode whatever is typed', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;
      const heading = (): string => root.querySelector('cp-page-head h1')?.textContent?.trim() ?? '';

      expect(root.querySelectorAll('h1').length).toBe(1);
      expect(heading()).toBe('New recipe');

      const title = root.querySelector('#recipe-title') as HTMLInputElement;
      title.value = 'Weeknight Chili';
      title.dispatchEvent(new Event('input'));
      harness.detectChanges();

      // Create mode keeps saying what the page is for; the title field is where the name is read.
      expect(heading()).toBe('New recipe');
      expect(root.querySelectorAll('h1').length).toBe(1);
    });

    it('keeps the way back and a single h1 when the recipe cannot be found', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'not_found' });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await harness.fixture.whenStable();
      harness.detectChanges();
      const root = harness.routeNativeElement!;

      expect(root.textContent).toContain('Recipe not found');
      expect(root.querySelectorAll('h1').length).toBe(1);
      expect(root.querySelector('cp-page-head a[cpBackLink]')?.getAttribute('href')).toBe('/cozy-fall/recipes');
    });

    /** The way back to the list is a link, so the route guard confirms an unsaved change as it does elsewhere. */
    it('links back to the recipe list of the workspace in the route', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);

      const back = harness.routeNativeElement?.querySelector('cp-page-head a[cpBackLink]') as HTMLAnchorElement;

      expect(back.textContent).toContain('Recipes');
      expect(back.getAttribute('href')).toBe('/cozy-fall/recipes');
    });

    it('disables Save until a title is entered', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.canSave()).toBeFalse();
      component.form.title.set('Weeknight Chili');
      expect(component.canSave()).toBeTrue();
    });

    it('offers one flat row of tabs for a saved recipe, the form first and the saved-recipe tabs after it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      // One tablist, not a row of areas with a second row of form tabs inside the first.
      expect(root.querySelectorAll('[role="tablist"]').length).toBe(1);

      const tabs = Array.from(formTablist(root).querySelectorAll('button[role="tab"]'));
      // Tools and History open beside the recipe, and Ready to share is a page: controls in the page head, not tabs.
      expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
        'General',
        'Ingredients',
        'Instructions',
        'Media',
        'Test kitchen',
      ]);
      expect(tabs.some((tab) => (tab as HTMLButtonElement).disabled)).toBeFalse();
    });

    it('offers only the form tabs while a recipe is being created, because it has no other area to open', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;

      // One tablist with the three form tabs: five greyed-out ones beside them would be chrome.
      expect(root.querySelectorAll('[role="tablist"]').length).toBe(1);

      const form = Array.from(formTablist(root).querySelectorAll('button[role="tab"]'));
      expect(form.map((tab) => tab.textContent?.trim())).toEqual(['General', 'Ingredients', 'Instructions']);
      // None of the three is ever disabled: they hold the form being filled in, not something needing a
      // saved recipe first.
      expect(form.some((tab) => (tab as HTMLButtonElement).disabled)).toBeFalse();
    });

    it('locks Tools while a recipe is being created, and says in words which areas open after the first save', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;

      // Locked by exactly what keeps the areas away: there is no saved recipe for a tool to read. aria-disabled
      // rather than disabled, so a keyboard user can still reach it and hear why — the same sentence that
      // names the areas, which still names Tools.
      const tools = toolsControl(root);
      expect(tools.getAttribute('aria-disabled')).toBe('true');
      expect(tools.disabled).toBeFalse();
      const reason = root.querySelector(`#${tools.getAttribute('aria-describedby')}`);
      expect(reason?.textContent).toContain(
        'Tools, Media, History, Test kitchen and Ready to share open once you save this recipe.',
      );

      tools.click();
      harness.detectChanges();
      expect(toolsDrawer(harness)).toBeNull();

      // The areas are not drawn at all, rather than drawn disabled.
      for (const label of ['Media', 'Test kitchen']) {
        expect(tabButton(root, label)).withContext(label).toBeUndefined();
      }
      // History is a drawer, so it has no tab to be missing: its control is simply not offered yet.
      expect(root.querySelector('#recipe-history-control')).toBeNull();
      expect(
        Array.from(root.querySelectorAll('a')).some((link) => link.textContent?.includes('Ready to share')),
      ).toBeFalse();
      expect(root.querySelector('cp-page-head cp-status-pill')).toBeNull();
    });

    it('creates the recipe with the workspace slug from the route and navigates into edit mode on success', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      await component.save();

      expect(recipeService.createRecipe).toHaveBeenCalledTimes(1);
      const [workspaceSlug, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(workspaceSlug).toBe('cozy-fall');
      expect(request.title).toBe('Weeknight Chili');

      const router = TestBed.inject(Router);
      expect(router.url).toBe('/cozy-fall/recipes/new-id');
    });

    it('shows a validation banner and does not navigate when create fails validation', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({ status: 'validation_failed', fieldErrors: {} });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('x');
      await component.save();
      harness.detectChanges();

      const alert = harness.routeNativeElement?.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('need attention');
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/new');
    });
  });

  describe('edit mode', () => {
    it('fetches the recipe detail for the workspace slug and recipe id from the route', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(recipeService.getRecipeDetail).toHaveBeenCalledWith('cozy-fall', 'r1');
      expect(component.loadState()).toEqual({ status: 'ready' });
      expect(component.form.title()).toBe('Chili');
    });

    /** Both go to the kitchen view, which shows the saved recipe; Print arrives there asking for the dialog. */
    it('links to the kitchen view, and to it again for a print', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const links = Array.from(
        harness.routeNativeElement!.querySelectorAll<HTMLAnchorElement>('cp-page-head .actions a'),
      );
      const hrefOf = (text: string) => links.find((link) => link.textContent?.trim() === text)?.getAttribute('href');

      expect(hrefOf('Kitchen view')).toBe('/cozy-fall/recipes/r1/kitchen');
      expect(hrefOf('Print')).toBe('/cozy-fall/recipes/r1/kitchen?print=1');
    });

    it('offers neither for a recipe that has not been saved yet', async () => {
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeServiceSpy());

      expect(harness.routeNativeElement!.querySelector('cp-page-head .actions a')).toBeNull();
    });

    it('shows a not-found state distinctly from a generic failure', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'not_found' });
      const { harness } = await createHarness('/cozy-fall/recipes/missing', recipeService);

      expect(harness.routeNativeElement?.textContent).toContain('Recipe not found');
    });

    it('shows a retryable error state on an unavailable load', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'unavailable' });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const retryButton = harness.routeNativeElement?.querySelector('button') as HTMLButtonElement;
      expect(retryButton.textContent).toContain('Try again');

      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      retryButton.click();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(harness.routeNativeElement?.querySelector('#recipe-title')).toBeTruthy();
    });

    it('unlocks Tools, History and Ready to share and enables the Media and Test kitchen tabs once the recipe exists', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(toolsControl(harness.routeNativeElement!).getAttribute('aria-disabled')).toBeNull();
      expect(toolsControl(harness.routeNativeElement!).getAttribute('aria-describedby')).toBeNull();
      expect(tabButton(harness.routeNativeElement!, 'Media')?.disabled).toBeFalse();
      expect(harness.routeNativeElement!.querySelector('#recipe-history-control')).toBeTruthy();
      expect(tabButton(harness.routeNativeElement!, 'Test kitchen')?.disabled).toBeFalse();
      const share = Array.from(harness.routeNativeElement!.querySelectorAll('cp-page-head a')).find((link) =>
        link.textContent?.includes('Ready to share'),
      );
      expect(share?.getAttribute('href')).toBe('/cozy-fall/recipes/r1/share');
    });

    it('says where the recipe stands in the page head, as the server last said', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: { ...RECIPE_DETAIL, status: 'ReadyForReview' },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(component.recipeStatus()).toBe('ReadyForReview');
      expect(harness.routeNativeElement!.querySelector('cp-page-head cp-status-pill')?.textContent).toContain(
        'Ready for review',
      );
    });

    it('opens on the tab the address names, so a link can land where the fix is', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });

      const tests = await createHarness('/cozy-fall/recipes/r1?area=tests', recipeService);
      expect(tests.component.selectedTabId()).toBe('tests');

      const media = await createHarness('/cozy-fall/recipes/r1?area=media', recipeService);
      expect(media.component.selectedTabId()).toBe('media');
    });

    // The server's workflow suggestions and a creator's bookmarks still say these.
    it('sends a link to the readiness checks or the downloads on to Ready to share', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });

      for (const area of ['readiness', 'publish']) {
        // The harness expects the editor to be what it lands on, and the editor is what leaves — which is the point.
        await createHarness(`/cozy-fall/recipes/r1?area=${area}`, recipeService).catch(() => undefined);

        expect(TestBed.inject(Router).url).withContext(area).toBe('/cozy-fall/recipes/r1/share');
      }
    });

    it('opens the history drawer for a link that names the history', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });

      const { harness, component } = await createHarness('/cozy-fall/recipes/r1?area=history', recipeService);
      harness.detectChanges();

      expect(component.historyOpen()).toBeTrue();
      expect(toolsDrawer(harness)?.querySelector('cp-recipe-history')).not.toBeNull();
    });

    it('opens on General when the address names no area, an unknown one, or one this recipe cannot show yet', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });

      expect((await createHarness('/cozy-fall/recipes/r1', recipeService)).component.selectedTabId()).toBe('general');
      expect((await createHarness('/cozy-fall/recipes/r1?area=nowhere', recipeService)).component.selectedTabId()).toBe(
        'general',
      );
      // What links said for the form before its tabs were flattened.
      expect((await createHarness('/cozy-fall/recipes/r1?area=edit', recipeService)).component.selectedTabId()).toBe(
        'general',
      );

      // A recipe being created has nothing saved to be ready, so a link that names it goes nowhere.
      const created = await createHarness('/cozy-fall/recipes/new?area=readiness', recipeService);
      expect(created.component.selectedTabId()).toBe('general');
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/new?area=readiness');
    });

    it('shows the test kitchen on its own tab, on the saved version', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.selectedTabId.set('tests');
      harness.detectChanges();

      expect(harness.routeNativeElement!.querySelector('cp-recipe-test-kitchen')).not.toBeNull();
    });

    /**
     * The opposite call to Readiness, and deliberately so: reading what earlier cooks found does not depend
     * on what is unsaved. Recording is the part that does, and the kitchen refuses that itself rather than
     * the whole tab being withheld.
     */
    it('still shows the test kitchen while the form has unsaved edits', async () => {
      const recipeService = recipeServiceSpy();
      // A saved version, so that "no version to test" is not the reason recording is unavailable — this test
      // is about the unsaved edits being the reason.
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          currentVersion: {
            id: 'v1',
            versionNumber: 1,
            source: 'CreatorEdit',
            readiness: 'Draft',
            reason: null,
            createdAt: '2026-03-01T00:00:00Z',
          },
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('Edited but not saved');
      component.selectedTabId.set('tests');
      harness.detectChanges();

      const root = harness.routeNativeElement!;
      expect(root.querySelector('cp-recipe-test-kitchen')).not.toBeNull();
      expect(root.textContent).toContain('a test is recorded against the saved version');
    });

    it('still hides an unselected area entirely, not merely marks its tab unselected', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      // #panel-general by id, not the nearest panel to the title: the title now sits inside the General form
      // panel, which is nested in the area panel this case is about.
      const editPanel = harness.routeNativeElement!.querySelector('#panel-general') as HTMLElement;
      expect(editPanel.hasAttribute('hidden')).toBeFalse();
      expect(getComputedStyle(editPanel).display).not.toBe('none');

      tabButton(harness.routeNativeElement!, 'Ingredients')!.click();
      harness.detectChanges();

      // A CSS rule that gives cp-tab-panel an unconditional `display` would defeat the component's
      // `[hidden]` attribute and show every area stacked at once — assert the actual rendered display,
      // not just the attribute, so that regression can't slip back in silently.
      expect(editPanel.hasAttribute('hidden')).toBeTrue();
      expect(getComputedStyle(editPanel).display).toBe('none');
    });

    it('sends every editable field as submitted, plus the loaded concurrency token, on save', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...RECIPE_DETAIL, title: 'New Chili', concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      await component.save();
      harness.detectChanges();

      const [workspaceSlug, recipeId, request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(workspaceSlug).toBe('cozy-fall');
      expect(recipeId).toBe('r1');
      expect(request.expectedConcurrencyToken).toBe('AAAAAAAAB9E=');
      expect(request.title).toEqual({ submitted: true, value: 'New Chili' });

      // Across every live region on the surface, not the first one: the restore notice keeps an empty
      // `role="status"` region in the DOM at all times so that its own text can be announced when it lands.
      const announced = Array.from(harness.routeNativeElement?.querySelectorAll('[role="status"]') ?? [])
        .map((region) => region.textContent)
        .join(' ');
      expect(announced).toContain('Saved');
    });

    it('cannot be typed into while a save is on its way, so nothing typed in that gap is lost', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      let answer!: (outcome: unknown) => void;
      recipeService.updateRecipe.and.returnValue(new Promise((resolve) => (answer = resolve)) as never);
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const card = () => harness.routeNativeElement!.querySelector<HTMLElement>('.editor-card')!;
      expect(card().hasAttribute('inert')).withContext('before a save').toBeFalse();

      component.form.title.set('New Chili');
      const saving = component.save();
      harness.detectChanges();
      expect(card().hasAttribute('inert')).withContext('while the request is in flight').toBeTrue();

      answer({ status: 'updated', recipe: { ...RECIPE_DETAIL, title: 'New Chili', concurrencyToken: 'AAAAAAAAB9I=' } });
      await saving;
      harness.detectChanges();
      expect(card().hasAttribute('inert')).withContext('once the answer is in').toBeFalse();
    });

    it('is editable again after a refused save', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'conflict' });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      await component.save();
      harness.detectChanges();

      expect(harness.routeNativeElement!.querySelector('.editor-card')!.hasAttribute('inert')).toBeFalse();
    });

    it('shows a conflict banner with a reload action instead of silently overwriting', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'conflict' });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      await component.save();
      harness.detectChanges();

      const alert = harness.routeNativeElement?.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('changed elsewhere');

      const latest = { ...RECIPE_DETAIL, title: 'Server Chili', concurrencyToken: 'AAAAAAAAB9Z=' };
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: latest });

      // Reloading discards the local title edit, so it goes through the same discard confirmation
      // as any other way of losing unsaved work — the click doesn't reload synchronously.
      const reloadButton = Array.from(harness.routeNativeElement!.querySelectorAll('button')).find((btn) =>
        btn.textContent?.includes('Reload latest'),
      ) as HTMLButtonElement;
      reloadButton.click();
      harness.detectChanges();
      expect(confirmService.isOpen).toBeTrue();

      confirmService.answer(true);
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(component.form.title()).toBe('Server Chili');
      expect(component.saveState()).toEqual({ status: 'idle' });
    });

    it('discards every unsaved field on a confirmed conflict-reload, not only the one already asserted elsewhere', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'conflict' });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      component.form.notes.set('My private notes');
      component.form.addInstructionGroup();
      await component.save();

      const latest = { ...RECIPE_DETAIL, title: 'Server Chili', notes: null, concurrencyToken: 'AAAAAAAAB9Z=' };
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: latest });

      const reloadPromise = component.reloadAfterConflict();
      confirmService.answer(true);
      await reloadPromise;

      expect(component.form.title()).toBe('Server Chili');
      expect(component.form.notes()).toBe('');
      expect(component.form.instructionGroups()).toEqual([]);
    });
  });

  describe('why some areas are not available yet', () => {
    it('says in words why the greyed-out areas are greyed out, in create mode', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);

      const note = harness.routeNativeElement!.querySelector('.area-lock-note') as HTMLElement;
      expect(note).withContext('a disabled control with no stated reason is the defect').toBeTruthy();
      expect(note.textContent).toContain('open once you save this recipe');
    });

    it('names every area that is actually disabled, and no area that is not', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const note = harness.routeNativeElement!.querySelector('.area-lock-note') as HTMLElement;

      // Derived from the tab definitions, not written out: an area disabled before the first save is named
      // here whether or not anyone remembered to update a sentence.
      const disabled = component.allTabs.filter((area) => area.disabled).map((area) => area.label);
      expect(disabled.length).toBeGreaterThan(0);
      for (const label of disabled) {
        expect(note.textContent).withContext(label).toContain(label);
      }

      for (const label of component.allTabs.filter((area) => !area.disabled).map((area) => area.label)) {
        expect(note.textContent).withContext(label).not.toContain(label);
      }
    });

    it('puts the reason above the tabs, where the saved-recipe tabs would have been', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;

      // Before the tablist, so a screen reader meets why the other tabs are missing before it meets the tabs.
      const note = root.querySelector('.area-lock-note')!;
      const tablist = formTablist(root);
      expect(note.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('exposes the reason to assistive technology, with only the glyph hidden', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const note = harness.routeNativeElement!.querySelector('.area-lock-note') as HTMLElement;

      expect(note.getAttribute('aria-hidden')).toBeNull();
      expect(note.classList.contains('cp-sr-only')).toBeFalse();
      expect(getComputedStyle(note).display).not.toBe('none');

      // Decoration beside the words, never the carrier of them.
      const icon = note.querySelector('.area-lock-icon')!;
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(note.textContent).toContain('open once you save this recipe');
    });

    it('drops the note once the recipe exists and the areas are open', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(harness.routeNativeElement!.querySelector('.area-lock-note')).toBeNull();
    });

    it('explains the rule without changing it — the areas stay unavailable until the first save', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);

      // The note is a label on the existing behaviour, not a way around it.
      expect(tabButton(harness.routeNativeElement!, 'Media')).toBeUndefined();
      expect(toolsControl(harness.routeNativeElement!).getAttribute('aria-disabled')).toBe('true');
    });
  });

  describe('the measured batch is offered, not presented', () => {
    const batchFields = ['#recipe-yield-quantity', '#recipe-yield-unit', '#recipe-serving-size'];

    it('shows the wording and the serving count, and offers the three measured fields behind one button', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;

      expect(root.querySelector('#recipe-yield-text')).toBeTruthy();
      expect(root.querySelector('#recipe-serving-count')).toBeTruthy();
      for (const selector of batchFields) expect(root.querySelector(selector)).withContext(selector).toBeNull();

      revealMeasuredBatch(harness);
      for (const selector of batchFields) expect(root.querySelector(selector)).withContext(selector).toBeTruthy();
      // Offered once: the button is replaced by what it asked for.
      expect(root.textContent).not.toContain('Add a measured batch');
    });

    it('writes nothing by being opened, so the form is not dirty for having been looked at', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      revealMeasuredBatch(harness);

      expect(component.isDirty()).toBeFalse();
    });

    it('is open already for a recipe that records any of the three', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: { ...RECIPE_DETAIL, yieldQuantity: 12 },
      });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      for (const selector of batchFields) expect(root.querySelector(selector)).withContext(selector).toBeTruthy();
      expect(root.textContent).not.toContain('Add a measured batch');
    });

    it('stays open once it has been, even when the last value is cleared', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;

      revealMeasuredBatch(harness);
      component.form.yieldQuantity.set(4);
      harness.detectChanges();
      component.form.yieldQuantity.set(null);
      harness.detectChanges();

      expect(root.querySelector('#recipe-yield-quantity')).toBeTruthy();
    });

    it('keeps the remove button level with the inputs when a field in the row shows a long message', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;
      // The showcase test target loads no token sheet, so give the row the tokens it measures with.
      root.style.setProperty('--cp-space-2', '0.5rem');
      root.style.setProperty('--cp-space-3', '0.75rem');
      root.style.setProperty('--cp-space-4', '1rem');
      root.style.setProperty('--cp-font-size-sm', '0.875rem');
      revealMeasuredBatch(harness);

      const removeButton = () =>
        root.querySelector<HTMLButtonElement>('button[aria-label="Remove measured batch"]')!.getBoundingClientRect();
      const input = () => root.querySelector('#recipe-yield-quantity')!.getBoundingClientRect();
      const centreOf = (box: DOMRect) => box.top + box.height / 2;
      expect(Math.abs(centreOf(removeButton()) - centreOf(input())))
        .withContext('with no message')
        .toBeLessThan(2);

      // A message under one field makes the row taller; the bin stays on the line of the boxes, not the row's foot.
      component.form.fieldErrors.set({
        yieldQuantity: ['Give the yield a number as well as a unit, so that it can be saved and read back later.'],
      });
      harness.detectChanges();
      expect(Math.abs(centreOf(removeButton()) - centreOf(input())))
        .withContext('with a message')
        .toBeLessThan(2);
    });

    describe('taking it away again', () => {
      const removeButton = (root: HTMLElement) =>
        root.querySelector<HTMLButtonElement>('button[aria-label="Remove measured batch"]') ?? undefined;

      it('offers a way out once the fields are showing, and closes them without asking when they hold nothing', async () => {
        const recipeService = recipeServiceSpy();
        const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;

        expect(removeButton(root)).withContext('nothing to remove before it is opened').toBeUndefined();
        revealMeasuredBatch(harness);
        expect(removeButton(root)).withContext('the way out').toBeTruthy();
        // On the right of the fields it removes, in the same row, not beneath them.
        const first = root.querySelector('#recipe-yield-quantity')!.getBoundingClientRect();
        expect(removeButton(root)!.getBoundingClientRect().left).toBeGreaterThan(first.right);

        removeButton(root)!.click();
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(confirmService.confirm).not.toHaveBeenCalled();
        expect(root.querySelector('#recipe-yield-quantity')).withContext('the fields are gone').toBeNull();
        expect(root.textContent).toContain('Add a measured batch');
        expect(component.isDirty()).toBeFalse();
      });

      it('asks first when there is something in them, and keeps everything if the answer is no', async () => {
        const recipeService = recipeServiceSpy();
        const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        revealMeasuredBatch(harness);
        component.form.yieldQuantity.set(4);
        harness.detectChanges();

        removeButton(root)!.click();
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(false);
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(component.form.yieldQuantity()).toBe(4);
        expect(root.querySelector('#recipe-yield-quantity')).toBeTruthy();
      });

      it('clears the batch, unit and serving size when the answer is yes, and a save sends them as removed', async () => {
        const recipeService = recipeServiceSpy();
        const loaded: RecipeDetail = {
          ...RECIPE_DETAIL,
          yieldQuantity: 4,
          yieldUnitId: 'u-servings',
          servingSize: 1,
          servingCount: 6,
          yieldText: 'Serves six',
        };
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: loaded });
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: {
            ...loaded,
            yieldQuantity: null,
            yieldUnitId: null,
            servingSize: null,
            concurrencyToken: 'AAAAAAAAB9I=',
          },
        });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        const root = harness.routeNativeElement!;
        expect(root.querySelector('#recipe-yield-quantity')).withContext('open for a recipe that has one').toBeTruthy();

        removeButton(root)!.click();
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(true);
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(component.form.yieldQuantity()).toBeNull();
        expect(component.form.yieldUnitId()).toBeNull();
        expect(component.form.servingSize()).toBeNull();
        expect(root.querySelector('#recipe-yield-quantity')).toBeNull();
        // What is not part of it stays: the creator's own wording and the serving count.
        expect(component.form.yieldText()).toBe('Serves six');
        expect(component.form.servingCount()).toBe(6);
        expect(component.isDirty()).withContext('removing a saved batch is an edit').toBeTrue();

        await component.save();
        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        expect(request.yieldQuantity).toEqual({ submitted: true, value: null });
        expect(request.yieldUnitId).toEqual({ submitted: true, value: null });
        expect(request.servingSize).toEqual({ submitted: true, value: null });
      });
    });

    it('opens for a refusal the server names on one of the three, so the message has a field beside it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { servingSize: ['A serving cannot be larger than the batch.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;
      expect(root.querySelector('#recipe-serving-size')).toBeNull();

      component.form.title.set('Weeknight Chili');
      await component.save();
      harness.detectChanges();

      expect(root.querySelector('#recipe-serving-size')).toBeTruthy();
      expect(
        root.querySelector('#recipe-serving-size')!.closest('cp-field')?.querySelector('.error')?.textContent?.trim(),
      ).toBe('A serving cannot be larger than the batch.');
    });
  });

  describe('layout and information architecture', () => {
    it('splits the form into three tabs, General first, with the other two panels still unmounted', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      expect(component.selectedTabId()).toBe('general');

      // General holds what Details, Notes and Timing & yield held on the old single surface — including the
      // last of them, reachable with no tab click.
      for (const id of ['section-details', 'section-notes', 'section-timing']) {
        expect(root.querySelector('#' + id))
          .withContext(id)
          .toBeTruthy();
      }
      const yieldInput = root.querySelector('#recipe-serving-count') as HTMLElement;
      expect(yieldInput).toBeTruthy();
      expect(yieldInput.closest('cp-tab-panel')!.hasAttribute('hidden')).toBeFalse();

      // The other two are not merely hidden, they have not rendered — which is what makes the split real and
      // what revealFirstFieldError() has to account for.
      expect(root.querySelector('#section-ingredients')).toBeNull();
      expect(root.querySelector('#section-instructions')).toBeNull();

      selectEditTab(harness, 'Instructions');
      expect(root.querySelector('#section-instructions')).toBeTruthy();
      // General stays mounted behind it, so an edit made there is not discarded by looking elsewhere.
      expect(root.querySelector('#recipe-serving-count')).toBeTruthy();
      expect(root.querySelector('#recipe-serving-count')!.closest('cp-tab-panel')!.hasAttribute('hidden')).toBeTrue();
    });

    it('keeps the General sections in one column at every width, in the order they are written, with their fields filling it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;
      const ids = ['section-details', 'section-notes', 'section-timing', 'section-yield'];
      const box = (id: string) => root.querySelector('#' + id)!.getBoundingClientRect();
      const trackCount = (selector: string) => {
        const value = getComputedStyle(root.querySelector(selector)!).gridTemplateColumns;
        return value === 'none' || value === '' ? 0 : value.split(/\s+/).length;
      };

      for (const width of ['96rem', '72rem', '40rem']) {
        root.style.width = width;
        harness.detectChanges();

        expect(trackCount('.tab-sections')).withContext(`columns at ${width}`).toBe(1);
        for (let index = 1; index < ids.length; index += 1) {
          expect(box(ids[index]).top)
            .withContext(`${ids[index]} at ${width}`)
            .toBeGreaterThanOrEqual(box(ids[index - 1]).bottom - 1);
        }

        // A text field takes the whole of its section, not a measure's worth of it.
        for (const selector of ['#recipe-title', '#recipe-description']) {
          const field = root.querySelector(selector)!.closest('cp-field')!.getBoundingClientRect();
          const section = root.querySelector(selector)!.closest('section[id^="section-"]')!.getBoundingClientRect();
          expect(Math.abs(field.width - section.width))
            .withContext(`${selector} at ${width}`)
            .toBeLessThan(1.5);
        }
      }

      const domOrder = Array.from(root.querySelectorAll('.tab-sections section[id^="section-"]')).map(
        (section) => section.id,
      );
      expect(domOrder).toEqual(ids);
    });

    describe('the General tab nav', () => {
      // The phone nav's links: the four-link row. The wide nav's two are `wideLinksOf`.
      const navLinksOf = (root: HTMLElement) =>
        Array.from(root.querySelectorAll<HTMLAnchorElement>('cp-anchor-nav.general-nav a'));
      const wideLinksOf = (root: HTMLElement) =>
        Array.from(root.querySelectorAll<HTMLAnchorElement>('cp-anchor-nav.general-nav-wide a'));

      it('names the four sections, each of which exists under the same id and heading', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;

        const links = navLinksOf(root);
        expect(links.map((link) => link.textContent?.trim())).toEqual(['Details', 'Notes', 'Timing', 'Yield']);

        // The nav writes the ids and labels out, so this is what stops it drifting from the sections it names.
        for (const link of links) {
          const section = root.querySelector(link.getAttribute('href')!);
          expect(section).withContext(link.textContent!).toBeTruthy();
          expect(section!.querySelector('h2')?.textContent?.trim()).toBe(link.textContent?.trim());
        }
      });

      it('jumps to a section on activation: marks it current and puts focus on the section, writing nothing', async () => {
        const recipeService = recipeServiceSpy();
        const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;

        const timing = navLinksOf(root).find((link) => link.textContent?.trim() === 'Timing')!;
        timing.click();
        harness.detectChanges();

        expect(document.activeElement?.id).toBe('section-timing');
        expect(
          navLinksOf(root)
            .filter((link) => link.getAttribute('aria-current') === 'true')
            .map((link) => link.textContent?.trim()),
        ).toEqual(['Timing']);
        // A jump is not an edit.
        expect(component.isDirty()).toBeFalse();
        // And it did not become a navigation: an in-page link must never reach the router or its guard.
        expect(harness.routeNativeElement!.ownerDocument.location.hash).toBe('');
      });

      it('asks for a smooth scroll to the section', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        const scroll = spyOn(Element.prototype, 'scrollIntoView');

        navLinksOf(root)
          .find((link) => link.textContent?.trim() === 'Yield')!
          .click();
        harness.detectChanges();

        // The request, not the animation: a browser window in the background does not run a smooth scroll's
        // frames, so a test that waited for it to arrive would be a test of the window.
        expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      });

      it('jumps without animation, and does arrive, for someone who has asked for reduced motion', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        root.style.width = '40rem';
        harness.detectChanges();
        window.scrollTo(0, 0);
        const yieldSection = root.querySelector<HTMLElement>('#section-yield')!;
        // Karma's window is tall enough to show the whole tab, so push the section well below the fold.
        yieldSection.style.marginTop = `${window.innerHeight * 2}px`;
        spyOn(window, 'matchMedia').and.returnValue({ matches: true } as MediaQueryList);
        const scroll = spyOn(Element.prototype, 'scrollIntoView').and.callThrough();

        expect(yieldSection.getBoundingClientRect().top)
          .withContext('before the jump')
          .toBeGreaterThan(window.innerHeight);
        navLinksOf(root)
          .find((link) => link.textContent?.trim() === 'Yield')!
          .click();
        harness.detectChanges();

        expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
        // Instant, so it has arrived by the time the click returns.
        expect(yieldSection.getBoundingClientRect().top).withContext('after the jump').toBeLessThan(window.innerHeight);
      });

      it('follows the creator down the page: the section under the top of the screen is the current one', async () => {
        // An IntersectionObserver reports on the browser's rendering frames, and a window that is minimised or
        // fully covered does not draw any. That is the window, not the editor, so say so instead of failing.
        if (document.visibilityState !== 'visible') {
          pending('the test browser window is not visible, so no rendering frames run to report intersections');
          return;
        }

        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        // One column: side by side the sections share a height and there is no "one under the top" to follow.
        root.style.width = '40rem';
        harness.detectChanges();
        window.scrollTo(0, 0);
        const current = () =>
          navLinksOf(root)
            .filter((link) => link.getAttribute('aria-current') === 'true')
            .map((link) => link.textContent?.trim());
        // Karma's window is tall enough to show the whole tab, so space the sections a screen apart: the spy
        // is only meaningful when there is somewhere to scroll.
        for (const id of ['section-notes', 'section-timing', 'section-yield']) {
          root.querySelector<HTMLElement>('#' + id)!.style.marginTop = `${window.innerHeight}px`;
        }
        const until = async (name: string) => {
          const started = Date.now();
          for (;;) {
            harness.detectChanges();
            if (current().length === 1 && current()[0] === name) return;
            if (Date.now() - started > 4000) throw new Error(`the nav never marked ${name}; it marks ${current()}`);
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        };

        // Scrolled by the page, not by the nav: nothing here has been clicked. Instant, so it does not depend on
        // a background window drawing frames.
        root.querySelector('#section-timing')!.scrollIntoView({ block: 'start', behavior: 'instant' });
        await until('Timing');

        root.querySelector('#section-details')!.scrollIntoView({ block: 'start', behavior: 'instant' });
        await until('Details');
      });

      it('keeps the highlight on the section asked for while the page scrolls past the ones between', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        // One column: side by side the sections share a height and there is no "one under the top" to follow.
        root.style.width = '40rem';
        harness.detectChanges();
        window.scrollTo(0, 0);
        for (const id of ['section-notes', 'section-timing', 'section-yield']) {
          root.querySelector<HTMLElement>('#' + id)!.style.marginTop = `${window.innerHeight}px`;
        }
        // Let the reset above finish before the jump. A page an earlier spec left scrolled sends its scroll and
        // scrollend a frame or two later; arriving after the click, they read as the end of the jump's own scroll,
        // and the highlight would start following the page while the jump is still on its way.
        harness.detectChanges();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await new Promise((resolve) => setTimeout(resolve, 100));
        const current = () =>
          navLinksOf(root)
            .filter((link) => link.getAttribute('aria-current') === 'true')
            .map((link) => link.textContent?.trim());
        const seen = new Set<string>();

        navLinksOf(root)
          .find((link) => link.textContent?.trim() === 'Yield')!
          .click();
        const started = Date.now();
        while (Date.now() - started < 1200) {
          harness.detectChanges();
          for (const name of current()) seen.add(name!);
          await new Promise((resolve) => setTimeout(resolve, 16));
        }

        // Details and Timing and Notes were all scrolled past; none of them was ever the current one.
        expect(Array.from(seen)).toEqual(['Yield']);
      });

      it('is a row of four links on a phone and a gutter of two from 40rem up, one shown at a time', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        const phone = () => root.querySelector<HTMLElement>('cp-anchor-nav.general-nav')!;
        const wide = () => root.querySelector<HTMLElement>('cp-anchor-nav.general-nav-wide')!;
        const details = () => root.querySelector('#section-details')!.getBoundingClientRect();

        for (const width of ['22rem', '39rem']) {
          root.style.width = width;
          harness.detectChanges();
          expect(getComputedStyle(phone()).display).withContext(`row shown at ${width}`).not.toBe('none');
          expect(getComputedStyle(wide()).display).withContext(`gutter hidden at ${width}`).toBe('none');
          // Above the sections, not beside them.
          expect(details().top).toBeGreaterThanOrEqual(phone().getBoundingClientRect().bottom - 1);
          for (const link of navLinksOf(root)) {
            expect(link.getBoundingClientRect().height)
              .withContext(`${link.textContent} at ${width}`)
              .toBeGreaterThanOrEqual(40);
          }
        }

        for (const width of ['40rem', '64rem', '96rem']) {
          root.style.width = width;
          harness.detectChanges();
          expect(getComputedStyle(phone()).display).withContext(`row hidden at ${width}`).toBe('none');
          expect(getComputedStyle(wide()).display).withContext(`gutter shown at ${width}`).not.toBe('none');
          expect(getComputedStyle(wide()).position).toBe('sticky');
          expect(getComputedStyle(wide().querySelector('ul')!).flexDirection).toBe('column');
          // Beside, not above: the first section starts to the right of the gutter.
          expect(details().left)
            .withContext(`beside at ${width}`)
            .toBeGreaterThan(wide().getBoundingClientRect().right - 1);
        }
      });

      it('has two items in the gutter: Details, and the three short sections together', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;

        expect(wideLinksOf(root).map((link) => link.querySelector('.label')?.textContent?.trim())).toEqual([
          'Details',
          'Notes, timing & yield',
        ]);
        // Each goes to a section that exists: the second to the first of its three.
        expect(wideLinksOf(root).map((link) => link.getAttribute('href'))).toEqual([
          '#section-details',
          '#section-notes',
        ]);

        wideLinksOf(root)[1].click();
        harness.detectChanges();
        expect(document.activeElement?.id).toBe('section-notes');
        expect(wideLinksOf(root).map((link) => link.getAttribute('aria-current'))).toEqual([null, 'true']);
      });

      it('marks the second gutter item while any of the three short sections is the current one', async () => {
        const recipeService = recipeServiceSpy();
        const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
        const root = harness.routeNativeElement!;
        const current = () => wideLinksOf(root).map((link) => link.getAttribute('aria-current') === 'true');

        expect(current()).toEqual([false, false]);
        for (const [section, expected] of [
          ['Details', [true, false]],
          ['Timing', [false, true]],
          ['Yield', [false, true]],
          ['Notes', [false, true]],
        ] as const) {
          navLinksOf(root)
            .find((link) => link.textContent?.trim() === section)!
            .click();
          harness.detectChanges();
          expect(current())
            .withContext(section)
            .toEqual([...expected]);
        }
      });
    });

    it('keeps every row of short fields inside its column, and gives equal quantities one width', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;
      // The showcase test target loads no token sheet, so give the editor the tokens the rows measure with.
      root.style.setProperty('--cp-space-4', '1rem');
      root.style.setProperty('--cp-space-8', '2rem');
      root.style.width = '96rem';
      harness.detectChanges();
      revealMeasuredBatch(harness);

      const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
      const fieldOf = (selector: string) => root.querySelector(selector)!.closest('cp-field')!.getBoundingClientRect();
      const sectionRight = (selector: string) =>
        root.querySelector(selector)!.closest('section[id^="section-"]')!.getBoundingClientRect().right;

      // The right edge is the section's own. Nothing in Timing or Yield goes past it — Total time used to.
      for (const selector of [
        '#recipe-prep-time',
        '#recipe-rest-time',
        '#recipe-total-time',
        '#recipe-serving-count',
        '#recipe-yield-quantity',
        '#recipe-serving-size',
        '#recipe-yield-text',
      ]) {
        expect(Math.round(fieldOf(selector).right))
          .withContext(selector)
          .toBeLessThanOrEqual(Math.round(sectionRight(selector)) + 1);
      }

      // The same quarter of the row, wherever the row has four columns, and on the same left edge where they stack.
      const prep = box('#recipe-prep-time');
      // Timing is the width of the form and the measured-batch row is held to the measure, so each is compared with its own.
      for (const selector of ['#recipe-cook-time', '#recipe-rest-time']) {
        expect(Math.abs(box(selector).width - prep.width))
          .withContext(selector)
          .toBeLessThan(1.5);
      }
      expect(Math.abs(box('#recipe-serving-size').width - box('#recipe-yield-quantity').width)).toBeLessThan(1.5);
      // Four equal columns across the whole section, Total time the last of them.
      expect(Math.abs(fieldOf('#recipe-total-time').right - sectionRight('#recipe-total-time'))).toBeLessThan(1.5);
      // The yield wording and Serves share one row on Timing's own four columns: the wording starts on Prep's left
      // edge and spans three of them, Serves is the fourth, under Total time, and is as wide as a Timing box.
      expect(Math.abs(box('#recipe-yield-text').left - prep.left)).toBeLessThan(1.5);
      expect(Math.abs(box('#recipe-serving-count').left - fieldOf('#recipe-total-time').left)).toBeLessThan(1.5);
      expect(Math.abs(box('#recipe-serving-count').width - prep.width)).toBeLessThan(1.5);
      expect(Math.abs(box('#recipe-yield-text').top - box('#recipe-serving-count').top)).toBeLessThan(1.5);
      expect(Math.abs(fieldOf('#recipe-yield-text').right - fieldOf('#recipe-rest-time').right)).toBeLessThan(1.5);
      expect(Math.abs(box('#recipe-yield-quantity').left - prep.left)).toBeLessThan(1.5);
    });

    it('gives a lone quantity the whole width of the form on a narrow screen, as wide as the fields around it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = harness.routeNativeElement!;
      root.style.setProperty('--cp-measure-field', '40rem');
      root.style.setProperty('--cp-space-4', '1rem');
      root.style.width = '22rem';
      harness.detectChanges();

      const fieldWidth = (selector: string) =>
        root.querySelector(selector)!.closest('cp-field')!.getBoundingClientRect().width;
      expect(Math.abs(fieldWidth('#recipe-serving-count') - fieldWidth('#recipe-yield-text'))).toBeLessThan(1);
    });

    it('spans the form tablist across the full width of the card it sits in', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      // A width wide enough for the measurement to mean something: at Karma's default the editor is already
      // narrow, so a cap on the tabs would go unnoticed against a panel that is just as narrow.
      root.style.width = '80rem';
      harness.detectChanges();

      const tablist = formTablist(root);
      const host = tablist.closest('cp-tabs') as HTMLElement;
      const panel = root.querySelector('#panel-general') as HTMLElement;

      // Full width of its own host, and the host full width of the area panel: nothing indents the tabs into
      // a column the way the rail's gutter once did.
      expect(panel.clientWidth).withContext('the edit panel at 80rem').toBeGreaterThan(600);
      expect(tablist.getBoundingClientRect().width).toBeCloseTo(host.getBoundingClientRect().width, 0);
      expect(host.getBoundingClientRect().width).toBeCloseTo(panel.clientWidth, 0);
    });

    it('keeps a tab switch inside the form: no navigation, and an unsaved edit survives it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('An unsaved edit');
      harness.detectChanges();
      expect(component.isDirty()).toBeTrue();

      selectEditTab(harness, 'Ingredients');

      // A tablist of buttons, not the in-page anchors this replaced: nothing reaches the router, so the
      // unsaved-changes guard is never asked and the edit is still there.
      expect(component.selectedTabId()).toBe('ingredients');
      expect(confirmService.isOpen).toBeFalse();
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/r1');
      expect(component.isDirty()).toBeTrue();
      expect(component.form.title()).toBe('An unsaved edit');
    });

    it('stays within its own width at a narrow size, tabs included', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      // A phone, or a desktop at 200% zoom — both shrink the editor's CSS-px inline size, which is why this
      // host is a container rather than answering to a viewport media query.
      root.style.width = '24rem';
      harness.detectChanges();

      // Nothing reaches past the editor's own right edge (WCAG 2.2 SC 1.4.10, Reflow). Named rather than
      // counted, so a regression says what broke.
      const limit = root.getBoundingClientRect().right + 1;
      const overflowing = Array.from(root.querySelectorAll('*'))
        .filter((element) => element.getBoundingClientRect().right > limit)
        .map((element) => element.tagName.toLowerCase() + (element.id ? '#' + element.id : ''));
      expect(overflowing).withContext('overflowing the editor at 24rem').toEqual([]);

      // The tabs wrapped rather than scrolled, and each still meets the 40px target at that width.
      const tabs = Array.from(formTablist(root).querySelectorAll<HTMLButtonElement>('button[role="tab"]'));
      expect(tabs.length).toBe(5);
      for (const tab of tabs) {
        expect(tab.getBoundingClientRect().height).withContext(tab.textContent?.trim()).toBeGreaterThanOrEqual(40);
      }

      // Still operable: the roving tabindex and arrow keys are the library's, exercised here through the
      // narrow layout to prove nothing here broke them.
      tabs[0].focus();
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      harness.detectChanges();
      expect(document.activeElement).toBe(tabs[1]);
    });

    it('keeps each tool unmounted until it is chosen, and History lazy behind its own area', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;
      const mounted = (selector: string): boolean => harness.fixture.debugElement.query(By.css(selector)) !== null;

      // Nothing that fetches on mount has mounted just because the editor loaded.
      expect(mounted('cp-recipe-scaling-preview')).toBeFalse();
      expect(root.querySelector('cp-recipe-history')).toBeNull();

      // Opening Tools shows the list and starts nothing: no tool is mounted until one is chosen.
      toolsControl(root).click();
      harness.detectChanges();
      expect(mounted('cp-recipe-scaling-preview')).toBeFalse();

      openTool(harness, 'Scale');
      expect(mounted('cp-recipe-scaling-preview')).toBeTrue();
      expect(mounted('cp-recipe-unit-conversion')).toBeFalse();
      expect(mounted('cp-recipe-yield-reconciliation')).toBeFalse();
      expect(root.querySelector('cp-recipe-history')).toBeNull();
    });

    it('opens Tools as a wide drawer over the recipe, listing the ten tools in order', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      toolsControl(root).click();
      harness.detectChanges();

      const drawer = toolsDrawer(harness)!;
      expect(drawer.parentElement).toBe(document.body);
      expect(drawer.classList).toContain('wide');
      expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('Tools');
      // The recipe stays in view behind it and cannot be acted on.
      expect(root.closest('[inert]')).toBeTruthy();

      const names = Array.from(drawer.querySelectorAll('.tool-choice-name')).map((name) => name.textContent?.trim());
      expect(names).toEqual([
        'Scale',
        'Convert',
        'Yield & display',
        'Dietary & allergens',
        'Nutrition',
        'Safety checks',
        'Revise with AI',
        'Adapt with AI',
        'Substitute an ingredient',
        'Review with AI',
      ]);
      // Each says what it is for, in words under its name.
      for (const choice of Array.from(drawer.querySelectorAll('.tool-choice'))) {
        expect(choice.querySelector('.tool-choice-note')?.textContent?.trim()).not.toBe('');
      }
    });

    it('shows the chosen tool under its own name, with a way back to the list that takes focus', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const drawer = openTool(harness, 'Convert');
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('Convert');
      expect(drawer.querySelector('.tool-list')).toBeNull();
      expect(drawer.querySelector('cp-recipe-unit-conversion')).toBeTruthy();
      expect(drawer.querySelector('cp-recipe-temperature-conversion')).toBeTruthy();

      // The button that was pressed went with the list, and the page behind is inert: focus has somewhere to be.
      const back = drawer.querySelector('#recipe-tools-all') as HTMLButtonElement;
      expect(document.activeElement).toBe(back);

      back.click();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('Tools');
      expect(document.activeElement?.id).toBe('recipe-tool-choice-converting');
    });

    it('opens the dietary and allergen review on the saved version, reading nothing of the unsaved form', async () => {
      const recipeService = recipeServiceSpy();
      // A saved version, because that is what records are read against: this panel refuses to ask without one.
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          currentVersion: {
            id: 'v3',
            versionNumber: 3,
            source: 'CreatorEdit',
            readiness: 'Draft',
            reason: null,
            createdAt: '2026-03-01T00:00:00Z',
          },
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('Edited but not saved');
      harness.detectChanges();

      const drawer = openTool(harness, 'Dietary & allergens');

      expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('Dietary & allergens');
      const panel = harness.fixture.debugElement.query(By.css('cp-recipe-dietary-allergen'));
      expect(panel).toBeTruthy();
      // The version the records are read against is the saved one, never a number this panel guessed, and
      // the unsaved edit beside it is carried in so the panel can say it is not included.
      expect(panel.componentInstance.sourceVersionNumber()).toBe(3);
      expect(panel.componentInstance.recipeId()).toBe('r1');
      expect(panel.componentInstance.editorIsDirty()).toBeTrue();
    });

    it('opens the nutrition estimate on the saved version, with the saved lines it needs to map', async () => {
      const recipeService = recipeServiceSpy();
      // A saved version and saved lines: a mapping is addressed by platform ingredient, and an estimate line
      // carries only a line id, so the panel joins the two through the recipe as saved.
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          currentVersion: {
            id: 'v3',
            versionNumber: 3,
            source: 'CreatorEdit',
            readiness: 'Draft',
            reason: null,
            createdAt: '2026-03-01T00:00:00Z',
          },
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const drawer = openTool(harness, 'Nutrition');

      expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('Nutrition');
      const panel = harness.fixture.debugElement.query(By.css('cp-recipe-nutrition'));
      expect(panel).toBeTruthy();
      expect(panel.componentInstance.sourceVersionNumber()).toBe(3);
      expect(panel.componentInstance.savedIngredientGroups()).toBe(component.form.ingredientGroups());
    });

    it('keeps an opened tool alive while the drawer is shut, and reopens on it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      openTool(harness, 'Scale');
      const scalingElement = harness.fixture.debugElement.query(By.css('cp-recipe-scaling-preview'));
      const scaling = scalingElement.componentInstance;
      let destroyed = false;
      scalingElement.injector.get(DestroyRef).onDestroy(() => (destroyed = true));

      // Escape, with nothing to confirm: closing accepts nothing, discards nothing and abandons nothing.
      toolsDrawer(harness)!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(toolsDrawerOf(harness).toolsOpen()).toBeFalse();
      expect(confirmService.confirm).not.toHaveBeenCalled();
      expect(root.closest('[inert]')).toBeNull();
      // Not destroyed by the close: a tool that is torn down would stop watching a request it had sent.
      expect(destroyed).toBeFalse();

      toolsControl(root).click();
      harness.detectChanges();

      expect(toolsDrawer(harness)!.querySelector('h2')?.textContent?.trim()).toBe('Scale');
      // The very same instance, not a fresh one: whatever it was showing or waiting on is still there.
      expect(harness.fixture.debugElement.query(By.css('cp-recipe-scaling-preview')).componentInstance).toBe(scaling);
      expect(destroyed).toBeFalse();
    });

    it('gives focus back to the Tools control when the drawer closes', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      toolsControl(root).click();
      harness.detectChanges();
      (toolsDrawer(harness)!.querySelector('button[aria-label="Close tools"]') as HTMLButtonElement).click();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(document.activeElement).toBe(toolsControl(root));
    });

    it('reaches the AI revision request from Tools once the recipe has a current version', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          currentVersion: {
            id: 'v1',
            versionNumber: 1,
            source: 'CreatorEdit',
            readiness: 'Draft',
            reason: null,
            createdAt: '2026-03-01T00:00:00Z',
          },
        },
      });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const mounted = (): boolean => harness.fixture.debugElement.query(By.css('cp-recipe-revision-request')) !== null;

      toolsControl(harness.routeNativeElement!).click();
      harness.detectChanges();
      expect(mounted()).toBeFalse();

      const drawer = openTool(harness, 'Revise with AI');

      expect(mounted()).toBeTrue();
      expect(drawer.querySelector('cp-recipe-revision-request')).toBeTruthy();
    });

    it('says in the page head that Tools has an AI request to come back to, until the creator answers it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          currentVersion: {
            id: 'v1',
            versionNumber: 1,
            source: 'CreatorEdit',
            readiness: 'Draft',
            reason: null,
            createdAt: '2026-03-01T00:00:00Z',
          },
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;
      const indicator = (): string => root.querySelector('cp-page-head .tools-indicator')?.textContent ?? '';

      openTool(harness, 'Revise with AI');
      expect(indicator()).toBe('');

      // The tool's own record of the request it sent, set the way a successful ask sets it.
      const tool = harness.fixture.debugElement.query(By.css('cp-recipe-revision-request')).componentInstance as {
        requestIdSignal: { set(value: string | null): void };
      };
      tool.requestIdSignal.set('request-1');
      harness.detectChanges();

      expect(component.openToolRequests()).toBe(1);
      expect(indicator()).toContain('Tools has an AI request to come back to');

      // Shut the drawer: the request is still open, and the head still says so.
      toolsDrawerOf(harness).closeTools();
      harness.detectChanges();
      expect(indicator()).toContain('Tools has an AI request to come back to');

      // A second proposal tool with a request of its own: both are counted, and the first stays mounted.
      component.openTools();
      harness.detectChanges();
      toolsDrawerOf(harness).chooseTool('ai-adaptation');
      harness.detectChanges();
      const adaptation = harness.fixture.debugElement.query(By.css('cp-recipe-adaptation-request'))
        .componentInstance as {
        requestIdSignal: { set(value: string | null): void };
      };
      adaptation.requestIdSignal.set('request-2');
      harness.detectChanges();
      expect(indicator()).toContain('Tools has 2 AI requests to come back to');

      // Answered — accepted or declined — and it is no longer open.
      toolsDrawerOf(harness).onToolDecided('ai-revision');
      toolsDrawerOf(harness).onToolDecided('ai-adaptation');
      harness.detectChanges();
      expect(component.openToolRequests()).toBe(0);
      expect(indicator()).toBe('');

      // Asked again from the same tool: a new request, so there is something to come back to once more.
      tool.requestIdSignal.set('request-3');
      harness.detectChanges();
      expect(indicator()).toContain('Tools has an AI request to come back to');

      // Withdrawn by "ask for another" before it was answered: nothing is pending.
      tool.requestIdSignal.set(null);
      harness.detectChanges();
      expect(indicator()).toBe('');
    });

    it('never says an advisory tool has left something to answer', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          currentVersion: {
            id: 'v1',
            versionNumber: 1,
            source: 'CreatorEdit',
            readiness: 'Draft',
            reason: null,
            createdAt: '2026-03-01T00:00:00Z',
          },
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      openTool(harness, 'Review with AI');
      const review = harness.fixture.debugElement.query(By.css('cp-recipe-review-request')).componentInstance as {
        requestIdSignal: { set(value: string | null): void };
      };
      review.requestIdSignal.set('review-1');
      harness.detectChanges();

      // A review returns something to read and nothing to decide, so it never counts as pending.
      expect(component.openToolRequests()).toBe(0);
      expect(harness.routeNativeElement!.querySelector('cp-page-head .tools-indicator')).toBeNull();
    });

    it('keeps a first tool mounted and hidden behind a second, and finds it as it was', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const drawer = openTool(harness, 'Scale');
      const scaling = harness.fixture.debugElement.query(By.css('cp-recipe-scaling-preview')).componentInstance;

      toolsDrawerOf(harness).chooseTool('converting');
      harness.detectChanges();

      // Both are in the drawer; only the chosen one is showing.
      const wrappers = Array.from(drawer.querySelectorAll<HTMLElement>('.tool'));
      expect(wrappers.length).toBe(2);
      const showing = wrappers.filter((wrapper) => !wrapper.hidden);
      expect(showing.length).toBe(1);
      expect(showing[0].querySelector('cp-recipe-unit-conversion')).toBeTruthy();
      expect(getComputedStyle(wrappers.find((wrapper) => wrapper.hidden)!).display).toBe('none');

      toolsDrawerOf(harness).chooseTool('scaling');
      harness.detectChanges();

      expect(harness.fixture.debugElement.query(By.css('cp-recipe-scaling-preview')).componentInstance).toBe(scaling);
      expect(drawer.querySelectorAll('.tool:not([hidden])').length).toBe(1);
    });

    it('takes the drawer and the inert page with it when the creator leaves the editor', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const drawer = openTool(harness, 'Scale');
      expect(drawer.isConnected).toBeTrue();

      await TestBed.inject(Router).navigateByUrl('/cozy-fall/recipes');
      harness.detectChanges();
      await harness.fixture.whenStable();

      // Asked of the document itself: the drawer lives in <body>, outside anything the router replaced.
      expect(drawer.isConnected).toBeFalse();
      expect(document.body.querySelector(':scope > .scrim')).toBeNull();
      expect(document.body.querySelector(':scope > [inert]')).toBeNull();
    });
  });

  describe('field-level validation errors', () => {
    it('shows the server message adjacent to its field and marks the control aria-invalid on create', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { title: ['Title is too long.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('x'.repeat(300));
      await component.save();
      harness.detectChanges();
      // `cp-field` marks the control invalid after the render, not in the template.
      await harness.fixture.whenStable();

      expect(component.form.fieldError('title')).toBe('Title is too long.');
      const titleInput = harness.routeNativeElement!.querySelector('#recipe-title') as HTMLInputElement;
      expect(titleInput.getAttribute('aria-invalid')).toBe('true');
      expect(titleInput.closest('cp-field')?.textContent).toContain('Title is too long.');
    });

    it('marks only the field the server named, leaving the rest without an error', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { sourceUrl: ['Not a valid URL.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      await component.save();
      harness.detectChanges();

      expect(component.form.fieldError('title')).toBe('');
      const titleInput = harness.routeNativeElement!.querySelector('#recipe-title') as HTMLInputElement;
      expect(titleInput.getAttribute('aria-invalid')).toBeNull();
    });

    it('clears stale field errors once a later save attempt no longer fails validation', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { title: ['Title is too long.'] },
      });
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('x'.repeat(300));
      await component.save();
      expect(component.form.fieldError('title')).toBe('Title is too long.');

      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      component.form.title.set('Weeknight Chili');
      await component.save();

      expect(component.form.fieldError('title')).toBe('');
    });

    it('brings an errored field that is out of view back into view and focuses it, from another area entirely', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { yieldQuantity: ['Yield quantity must be greater than zero.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const scrollSpy = spyOn(Element.prototype, 'scrollIntoView');

      // Save lives in the header, so it can be pressed from a tab that is not the form at all.
      component.selectedTabId.set('media');
      component.form.yieldQuantity.set(0);
      harness.detectChanges();

      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      // The area comes back to the form, the tab holding the field is selected, the control itself is
      // scrolled to and takes focus — which is what puts the existing visible focus ring on it. The generic
      // banner alone would have left the creator hunting.
      expect(component.selectedTabId()).toBe('general');
      expect(scrollSpy.calls.all().some((call) => (call.object as Element).id === 'recipe-yield-quantity')).toBeTrue();
      expect(document.activeElement).toBe(harness.routeNativeElement!.querySelector('#recipe-yield-quantity'));

      // The message and aria-invalid are still adjacent to the field, as before.
      const input = harness.routeNativeElement!.querySelector('#recipe-yield-quantity')!;
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.closest('cp-field')?.textContent).toContain('Yield quantity must be greater than zero.');
    });

    it('selects the tab holding an errored field, then scrolls to and focuses it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { yieldQuantity: ['Yield quantity must be greater than zero.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const scrollSpy = spyOn(Element.prototype, 'scrollIntoView');

      // The creator is on Instructions; the field at fault is in General, whose panel is mounted but hidden —
      // and a control inside a hidden panel cannot take focus, which is why the tab has to be selected first.
      selectEditTab(harness, 'Instructions');
      component.form.yieldQuantity.set(0);
      harness.detectChanges();
      const target = harness.routeNativeElement!.querySelector<HTMLElement>('#recipe-yield-quantity')!;
      expect(target.closest('cp-tab-panel')!.hasAttribute('hidden')).withContext('hidden before the save').toBeTrue();

      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(component.selectedTabId()).toBe('general');
      expect(target.closest('cp-tab-panel')!.hasAttribute('hidden'))
        .withContext('still hidden after the save')
        .toBeFalse();
      expect(scrollSpy.calls.all().some((call) => (call.object as Element).id === 'recipe-yield-quantity')).toBeTrue();
      expect(document.activeElement).toBe(target);

      // The message and aria-invalid are adjacent to the field, as on the single surface before it.
      expect(target.getAttribute('aria-invalid')).toBe('true');
      expect(target.closest('cp-field')?.textContent).toContain('Yield quantity must be greater than zero.');
    });

    it('reveals the first errored field in page order when the server names several', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { yieldText: ['Too long.'], headnote: ['Too long.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      // Headnote is in Details, above Timing's yield field, so it is the one a creator reading down the
      // page reaches first — not whichever key the server happened to serialise first.
      expect(document.activeElement).toBe(harness.routeNativeElement!.querySelector('#recipe-headnote'));
    });

    it('draws no summary by default: the field, its tab and Save already say what is wrong', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { headnote: ['Too long.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      spyOn(Element.prototype, 'scrollIntoView');

      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(harness.routeNativeElement!.querySelector('cp-validation-summary')).toBeNull();
      expect(component.form.fieldError('headnote')).toBe('Too long.');
    });

    it('lists every error in a summary and takes the creator to the one they pick, when it is turned on', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { headnote: ['Too long.'], 'instructions[0].steps[0].text': ['Too short.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      spyOn(Element.prototype, 'scrollIntoView');
      component.showValidationSummary.set(true);

      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      const summary = harness.routeNativeElement!.querySelector('cp-validation-summary')!;
      expect(summary.querySelectorAll('li').length).toBe(2);
      const lines = Array.from(summary.querySelectorAll('button')).map((button) => [
        button.querySelector('.where')!.textContent,
        button.querySelector('.message')!.textContent,
      ]);
      expect(lines).toEqual([
        ['Headnote', 'Too long.'],
        ['Instructions', 'Too short.'],
      ]);
      // The save banner is the live region; the summary does not announce the same refusal a second time.
      expect(summary.querySelector('[role="status"]')).toBeNull();
      expect(component.selectedTabId()).toBe('general');

      summary.querySelectorAll('button')[1].click();
      harness.detectChanges();
      await harness.fixture.whenStable();

      expect(component.selectedTabId()).toBe('instructions');
    });

    it('names a blank title once the creator leaves the field, and not before', async () => {
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeServiceSpy());
      const title = harness.routeNativeElement!.querySelector<HTMLInputElement>('#recipe-title')!;
      const field = title.closest('cp-field')!;

      expect(field.textContent).not.toContain('Give the recipe a name');
      expect(harness.routeNativeElement!.querySelector('cp-validation-summary')).toBeNull();

      title.dispatchEvent(new Event('blur'));
      harness.detectChanges();
      await harness.fixture.whenStable();

      expect(field.textContent).toContain('Give the recipe a name, so it can be kept.');
      expect(title.getAttribute('aria-invalid')).toBe('true');
      expect(component.canSave()).toBeFalse();
      // The field, its tab and Save say it; the page does not move for a summary.
      expect(harness.routeNativeElement!.querySelector('cp-validation-summary')).toBeNull();
    });

    it('leaves the banner to speak for an error on a field that has no control of its own', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'validation_failed',
        // cuisineId is a real key the server can emit and this form has no control for — so it is genuinely
        // unlocatable, where an indexed ingredient or instruction key now resolves to its own tab.
        fieldErrors: { cuisineId: ['That is not a valid cuisine reference.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const scrollSpy = spyOn(Element.prototype, 'scrollIntoView');
      const activeBefore = document.activeElement;

      component.selectedTabId.set('media');
      harness.detectChanges();

      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      // Nothing was guessed at: no scroll, no stolen focus, no area switch — and the generic banner is
      // still there saying so. Focusing some arbitrary other control would have been worse than silence.
      expect(scrollSpy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(activeBefore);
      expect(component.selectedTabId()).toBe('media');
      expect(harness.routeNativeElement?.textContent).toContain('Some fields need attention.');
    });

    it('reveals the errored field on a failed create too, not only on an update', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { sourceUrl: ['Not a valid URL.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      component.form.sourceUrl.set('not-a-url');
      await component.save();
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(document.activeElement).toBe(harness.routeNativeElement!.querySelector('#recipe-source-url'));
    });

    /**
     * A refusal about a whole list — the ingredients or the method.
     *
     * The server validates each list as one rule with `CascadeMode.Stop`, so what comes back is a single
     * sentence under the flat key `ingredientGroups` or `instructions`, with no index. There is no one control
     * to blame, and before this the creator got only "Some fields need attention" with no tab and no sentence,
     * on the two surfaces that hold the most input.
     */
    describe('a refusal about a whole list', () => {
      const QUANTITY_PROBLEM = 'A quantity must be greater than zero.';
      const STEP_PROBLEM = 'An instruction step can be at most 2000 characters.';

      async function refusedWith(fieldErrors: Record<string, string[]>) {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
        recipeService.updateRecipe.and.resolveTo({ status: 'validation_failed', fieldErrors });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

        await component.save();
        harness.detectChanges();
        await harness.fixture.whenStable();
        harness.detectChanges();

        return { harness, component };
      }

      function tabLabels(harness: RouterTestingHarness): string[] {
        return Array.from(formTablist(harness.routeNativeElement!).querySelectorAll('button[role="tab"]')).map(
          (tab) => tab.textContent?.trim() ?? '',
        );
      }

      it('takes the creator to the Ingredients tab and says what the server said', async () => {
        const { harness, component } = await refusedWith({ ingredientGroups: [QUANTITY_PROBLEM] });

        expect(component.selectedTabId()).toBe('ingredients');

        const section = harness.routeNativeElement!.querySelector<HTMLElement>('#section-ingredients')!;
        expect(section.closest('cp-tab-panel')!.hasAttribute('hidden')).withContext('the panel is showing').toBeFalse();

        // The server's own sentence, under the heading of the list it is about. cp-form-section mints the id,
        // so the wiring is what is asserted here rather than a spelling.
        const problem = section.querySelector('.problem');
        expect(problem?.textContent).toContain(QUANTITY_PROBLEM);
        expect(problem?.getAttribute('role')).toBe('alert');

        // Focused, and described by the problem — so arriving there reads the heading and then the reason.
        expect(document.activeElement).toBe(section);
        expect(section.getAttribute('aria-describedby')).toBe(problem!.id);
      });

      it('does the same for the method', async () => {
        const { harness, component } = await refusedWith({ instructions: [STEP_PROBLEM] });

        expect(component.selectedTabId()).toBe('instructions');

        const section = harness.routeNativeElement!.querySelector<HTMLElement>('#section-instructions')!;
        expect(section.querySelector('.problem')?.textContent).toContain(STEP_PROBLEM);
        expect(document.activeElement).toBe(section);
      });

      // The banner stops saying "check your recipe details" when the problem is an ingredient line.
      it('points the banner at the tabs once it has somewhere to point', async () => {
        const { harness } = await refusedWith({ ingredientGroups: [QUANTITY_PROBLEM] });

        const banner = harness.routeNativeElement!.querySelector('cp-notice.cp-notice--error');
        expect(banner?.textContent).toContain('Some fields need attention.');
        expect(banner?.textContent).toContain('The first one is showing.');
      });

      /**
       * And keeps its old wording when it has nowhere to point. A key this form cannot locate leaves the banner
       * as the whole message, which is the honest-silence behaviour `revealFirstFieldError` documents — telling
       * the creator to look at the tabs would be sending them to look at nothing.
       */
      it('keeps the generic wording for a key it cannot locate, and opens nowhere', async () => {
        const { harness, component } = await refusedWith({ cuisineId: ['That is not a valid cuisine reference.'] });

        const banner = harness.routeNativeElement!.querySelector('cp-notice.cp-notice--error');
        expect(banner?.textContent).toContain('Check your recipe details and try again.');
        expect(tabLabels(harness)).toEqual(ALL_TAB_LABELS);
        expect(component.selectedTabId()).withContext('nowhere to reveal').toBe('general');
        expect(harness.routeNativeElement!.querySelector('#section-ingredients .problem')).toBeNull();
      });

      it('clears the sentence once the next save succeeds', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
        recipeService.updateRecipe.and.resolveTo({
          status: 'validation_failed',
          fieldErrors: { ingredientGroups: [QUANTITY_PROBLEM] },
        });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

        await component.save();
        harness.detectChanges();
        expect(harness.routeNativeElement!.querySelector('#section-ingredients .problem')).toBeTruthy();

        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...RECIPE_DETAIL, concurrencyToken: 'AAAAAAAAB9I=' },
        });
        component.form.title.set('Weeknight Chili');
        await component.save();
        harness.detectChanges();

        expect(harness.routeNativeElement!.querySelector('#section-ingredients .problem')).toBeNull();
        expect(tabLabels(harness)).toEqual(ALL_TAB_LABELS);
      });
    });

    /**
     * A refusal the server reported at a position — the line or step it is actually about.
     *
     * The client resolves a position and never decides what is wrong: every rule stays on the server. The one
     * piece of arithmetic here is which row a position names, and that is not the working copy's order, because
     * a row with no text is filtered out of the request.
     */
    describe('a refusal about one line', () => {
      const THREE_LINES: RecipeDetail = {
        ...RECIPE_DETAIL,
        ingredientGroups: [
          {
            id: 'g1',
            title: null,
            sortOrder: 0,
            ingredients: [0, 1, 2].map((index) => ({
              id: `ing${index}`,
              sortOrder: index,
              displayText: `line ${index}`,
              displayTextSource: 'Creator' as const,
              ingredientNameText: null,
              unitText: null,
              quantity: 1,
              quantityUpper: null,
              measurementUnitId: null,
              ingredientId: null,
              matchStatus: 'NotAttempted',
              preparationNote: null,
              isOptional: false,
              scalingBehavior: 'Proportional' as const,
            })),
          },
        ],
        instructionGroups: [
          {
            id: 'ig1',
            // Titled, so the group heading field renders at all — an untitled lone group has no heading to show.
            title: 'Batter',
            sortOrder: 0,
            steps: [0, 1].map((index) => ({
              id: `s${index}`,
              sortOrder: index,
              text: `step ${index}`,
              techniqueId: null,
              durationMinutes: null,
              temperatureValue: null,
              temperatureUnitId: null,
              note: null,
            })),
          },
        ],
      };

      async function refused(fieldErrors: Record<string, string[]>, recipe: RecipeDetail = THREE_LINES) {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe });
        recipeService.updateRecipe.and.resolveTo({ status: 'validation_failed', fieldErrors });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

        await component.save();
        harness.detectChanges();
        await harness.fixture.whenStable();
        harness.detectChanges();

        return { harness, component };
      }

      function rowProblems(harness: RouterTestingHarness): string[] {
        return Array.from(harness.routeNativeElement!.querySelectorAll('.row-problem')).map(
          (node) => node.textContent?.trim() ?? '',
        );
      }

      it('marks the line the server named, and no other', async () => {
        const { harness } = await refused({
          'ingredientGroups[0].ingredients[1].quantity': ['A quantity must be greater than zero.'],
        });
        selectEditTab(harness, 'Ingredients');

        expect(rowProblems(harness)).toEqual(['A quantity must be greater than zero.']);

        // On the second row specifically — the one at the position the server sent.
        const marked = harness.routeNativeElement!.querySelector('.row:has(.row-problem)');
        expect(marked?.textContent).toContain('line 1');
        expect(marked?.textContent).not.toContain('line 0');
      });

      it('says everything wrong with one line at once, rather than one refusal at a time', async () => {
        const { harness } = await refused({
          'ingredientGroups[0].ingredients[0].quantity': ['A quantity must be greater than zero.'],
          'ingredientGroups[0].ingredients[0].displayText': ['An ingredient line cannot be blank.'],
        });
        selectEditTab(harness, 'Ingredients');

        const [problem] = rowProblems(harness);
        expect(problem).toContain('A quantity must be greater than zero.');
        expect(problem).toContain('An ingredient line cannot be blank.');
        expect(rowProblems(harness).length).withContext('one row, one message').toBe(1);
      });

      /**
       * The mapping that is easy to get wrong: a row with no text never reaches the request, so the server's
       * position 1 is the *second row it was sent*, which here is the third row on screen.
       */
      it('counts positions as the request sent them, not as the editor holds them', async () => {
        const blanked: RecipeDetail = {
          ...THREE_LINES,
          ingredientGroups: [
            {
              ...THREE_LINES.ingredientGroups[0],
              ingredients: [
                { ...THREE_LINES.ingredientGroups[0].ingredients[0], displayText: '' },
                ...THREE_LINES.ingredientGroups[0].ingredients.slice(1),
              ],
            },
          ],
        };

        const { harness } = await refused(
          { 'ingredientGroups[0].ingredients[1].quantity': ['A quantity must be greater than zero.'] },
          blanked,
        );
        selectEditTab(harness, 'Ingredients');

        // Submitted lines were "line 1" and "line 2"; position 1 is the second of those.
        const marked = harness.routeNativeElement!.querySelector('.row:has(.row-problem)');
        expect(marked?.textContent).toContain('line 2');
      });

      it('puts a refused step on that step, and a refused heading on that heading', async () => {
        const { harness } = await refused({
          'instructions[0].steps[1].text': ['An instruction step cannot be blank.'],
          'instructions[0].title': ['An instruction group heading can be at most 120 characters.'],
        });
        selectEditTab(harness, 'Instructions');

        const stepField = harness.routeNativeElement!.querySelector('textarea[id="step-text-s1"]')!.closest('cp-field');
        expect(stepField?.textContent).toContain('An instruction step cannot be blank.');

        // And not on the step beside it.
        const other = harness.routeNativeElement!.querySelector('textarea[id="step-text-s0"]')!.closest('cp-field');
        expect(other?.textContent).not.toContain('cannot be blank');

        const heading = harness.routeNativeElement!.querySelector('input[id="group-title-ig1"]')!.closest('cp-field');
        expect(heading?.textContent).toContain('at most 120 characters');
      });

      // An indexed key still belongs to its list's tab, so the reveal has to read it as one.
      it('still selects the tab for an indexed key', async () => {
        const { component } = await refused({
          'ingredientGroups[0].ingredients[1].quantity': ['A quantity must be greater than zero.'],
        });

        expect(component.selectedTabId()).toBe('ingredients');
      });

      /**
       * A position naming a row that is no longer there is dropped rather than pinned on whichever row moved
       * into the slot — that would blame a line the creator never wrote.
       */
      it('drops a position that names no row rather than blaming the wrong one', async () => {
        const { harness } = await refused({
          'ingredientGroups[0].ingredients[9].quantity': ['A quantity must be greater than zero.'],
        });
        selectEditTab(harness, 'Ingredients');

        expect(rowProblems(harness)).toEqual([]);
      });

      it('clears the row marks once the next save succeeds', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: THREE_LINES });
        recipeService.updateRecipe.and.resolveTo({
          status: 'validation_failed',
          fieldErrors: { 'ingredientGroups[0].ingredients[1].quantity': ['A quantity must be greater than zero.'] },
        });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

        await component.save();
        harness.detectChanges();
        selectEditTab(harness, 'Ingredients');
        expect(rowProblems(harness).length).toBe(1);

        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...THREE_LINES, concurrencyToken: 'AAAAAAAAB9I=' },
        });
        component.form.title.set('Weeknight Chili');
        await component.save();
        harness.detectChanges();

        expect(rowProblems(harness)).toEqual([]);
      });
    });
  });

  /**
   * Total time, derived from prep + cook + rest and not editable.
   *
   * The reversal worth stating: the server's own model argues for a stored total, because prep overlaps
   * cooking and "about two hours, mostly waiting" is a creator meaning it. The editor no longer offers that —
   * the total moves with its parts and has no control of its own — so what these tests are about is the two
   * things that follow: the number arriving without an interaction, and a recipe saved with a total of its own
   * being told beforehand that a save will replace it.
   */
  describe('total time', () => {
    function total(harness: RouterTestingHarness): string {
      return harness.routeNativeElement!.querySelector('[id="recipe-total-time"]')?.textContent?.trim() ?? '';
    }

    function overflowNote(harness: RouterTestingHarness): string {
      return harness.routeNativeElement!.querySelector('[id="recipe-total-time-overflow"]')?.textContent?.trim() ?? '';
    }

    function replacementNote(harness: RouterTestingHarness): string {
      return harness.routeNativeElement!.querySelector('.total-time-replacement')?.textContent?.trim() ?? '';
    }

    it('has no control of its own, so nothing can be typed into it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(harness.routeNativeElement!.querySelector('input[id="recipe-total-time"]')).toBeNull();

      const output = harness.routeNativeElement!.querySelector('output[id="recipe-total-time"]');
      expect(output).not.toBeNull();

      // Explicitly off, not merely unset: `output` carries an implicit role="status", which is a polite live
      // region, so three number fields feeding it would announce a bare integer per keystroke.
      expect(output!.getAttribute('aria-live')).toBe('off');

      // And not a focus target: there is nothing here to correct, so revealFirstFieldError aims at the section.
      expect(output!.hasAttribute('tabindex')).toBeFalse();
    });

    // A recipe that says nothing about its timing has no total, and 0 would be an answer rather than the
    // absence of one. The dash is what stands in, and the note says what would fill it.
    it('all three blank: no total, and never a total of 0', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.form.timingSum()).toBeNull();
      expect(component.form.totalTimeMinutes()).toBeNull();
      // The dash is aria-hidden and the words beside it are what is announced: an em dash is not spoken at
      // default punctuation levels, so on its own the state would read as an empty field.
      expect(total(harness)).toContain('No total yet');
      expect(harness.routeNativeElement!.querySelector('.derived-total-absent')?.getAttribute('aria-hidden')).toBe(
        'true',
      );
    });

    // The whole point of the change: the number is there once the part is entered, with nothing to press.
    it('a part entered updates the total with no further interaction', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.cookTimeMinutes.set(45);
      harness.detectChanges();

      expect(component.form.totalTimeMinutes()).toBe(45);
      // Self-describing, because an `output` is read on its own in browse mode.
      expect(total(harness)).toBe('45 minutes');
      // Nothing to explain in the ordinary case: the total is the parts added up, and the section says so.
      expect(overflowNote(harness)).toBe('');

      component.form.prepTimeMinutes.set(15);
      harness.detectChanges();

      expect(component.form.totalTimeMinutes()).toBe(60);
      expect(total(harness)).toBe('60 minutes');

      // And downwards too, which a sum that only ever grew would get wrong.
      component.form.cookTimeMinutes.set(5);
      harness.detectChanges();

      expect(component.form.totalTimeMinutes()).toBe(20);
    });

    it('a recorded zero counts, because the creator recorded it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.prepTimeMinutes.set(0);
      component.form.cookTimeMinutes.set(20);
      harness.detectChanges();

      expect(component.form.timingSum()).toEqual({ minutes: 20, parts: ['prep 0', 'cook 20'] });
      expect(component.form.totalTimeMinutes()).toBe(20);
    });

    it('the derived total is what a create submits', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      component.form.prepTimeMinutes.set(15);
      component.form.cookTimeMinutes.set(30);
      harness.detectChanges();

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.totalTimeMinutes).toBe(45);
      expect(request.prepTimeMinutes).toBe(15);
      expect(request.cookTimeMinutes).toBe(30);
    });

    /**
     * The one case the old behaviour existed to protect, now handled by saying so rather than by keeping the
     * number. A recipe saved with a total of its own shows the derived one, is told what a save would do to
     * the stored one, and submits the derived one.
     */
    it('a stored total that disagrees is announced, and replaced by a save', async () => {
      const recipeService = recipeServiceSpy();
      const loaded: RecipeDetail = {
        ...RECIPE_DETAIL,
        prepTimeMinutes: 20,
        cookTimeMinutes: 40,
        restTimeMinutes: 30,
        totalTimeMinutes: 65,
      };
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: loaded });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...loaded, totalTimeMinutes: 90, concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(component.form.totalTimeMinutes()).withContext('the sum, not the stored 65').toBe(90);
      expect(replacementNote(harness)).toBe(
        'This recipe is saved with a total of 65 minutes. Saving will replace it with 90.',
      );
      // Loading is not an edit: the total is no longer part of the form, so nothing about it can make the
      // form dirty on arrival and warn about leaving a recipe nobody touched.
      expect(component.isDirty()).toBeFalse();

      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.totalTimeMinutes).toEqual({ submitted: true, value: 90 });

      // The saved recipe now agrees, so there is nothing left to announce.
      harness.detectChanges();
      expect(replacementNote(harness)).toBe('');
    });

    it('a stored total that already agrees is not announced', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          prepTimeMinutes: 20,
          cookTimeMinutes: 40,
          restTimeMinutes: 30,
          totalTimeMinutes: 90,
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(component.form.totalTimeMinutes()).toBe(90);
      expect(replacementNote(harness)).toBe('');
    });

    // Three times each inside the server's limit can add to a sum outside it. There is no control to correct
    // it on now, so the note has to carry the whole explanation — and nothing unsendable is submitted.
    it('a sum beyond the recordable maximum yields no total and says why', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Aged Vinegar',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Aged Vinegar');
      component.form.prepTimeMinutes.set(525_600);
      component.form.cookTimeMinutes.set(60);
      harness.detectChanges();

      expect(component.form.totalTimeMinutes()).toBeNull();
      expect(total(harness)).toContain('No total yet');
      // Said once, across the section: the total column is too narrow to carry a sentence.
      expect(overflowNote(harness)).toContain('more than the longest time that can be recorded');

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.totalTimeMinutes).toBeNull();
    });

    it('a stored total that the parts can no longer produce is announced as a clearing', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          prepTimeMinutes: 525_600,
          cookTimeMinutes: 60,
          restTimeMinutes: null,
          totalTimeMinutes: 120,
        },
      });
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(replacementNote(harness)).toBe(
        'This recipe is saved with a total of 120 minutes. Saving will clear it, because its parts no longer add up to a total that can be recorded.',
      );
    });
  });
  describe('idempotency key stability', () => {
    it('reuses the same key across a retry with an unchanged payload, but a fresh one once the payload changes', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({ status: 'unavailable' });
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      await component.save();
      const [, , firstKey] = recipeService.createRecipe.calls.mostRecent().args;

      await component.save(); // same payload — a true retry after a transient failure
      const [, , secondKey] = recipeService.createRecipe.calls.mostRecent().args;
      expect(secondKey).toBe(firstKey);

      component.form.title.set('Weeknight Chili With Beans'); // a different, new logical operation
      await component.save();
      const [, , thirdKey] = recipeService.createRecipe.calls.mostRecent().args;
      expect(thirdKey).not.toBe(firstKey);
    });

    it('generates a fresh key for the next save once a prior save already succeeded', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      await component.save();
      const [, , , firstKey] = recipeService.updateRecipe.calls.mostRecent().args;

      await component.save(); // identical payload, but the prior attempt already succeeded
      const [, , , secondKey] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(secondKey).not.toBe(firstKey);
    });
  });

  describe('instructions', () => {
    /**
     * Instructions is one of the three form tabs, and its panel mounts when that tab is first
     * selected — so this is where the cases below get their DOM. The single place that changes again if the
     * section ever moves.
     */
    async function openInstructionsTab(path: string, recipeService: ReturnType<typeof recipeServiceSpy>) {
      const { harness, component } = await createHarness(path, recipeService);
      expect(harness.routeNativeElement!.querySelector('#section-instructions'))
        .withContext('before selecting the tab')
        .toBeNull();

      selectEditTab(harness, 'Instructions');

      expect(harness.routeNativeElement!.querySelector('#section-instructions')).toBeTruthy();
      return { harness, component };
    }

    describe('steps closed to their words', () => {
      const METHOD: RecipeDetail = {
        ...RECIPE_DETAIL,
        instructionGroups: [
          {
            id: 'ig1',
            title: null,
            sortOrder: 0,
            steps: [
              { text: 'Peel and cut the potatoes.', durationMinutes: null, note: null },
              { text: 'Simmer until very tender.', durationMinutes: 15, note: 'A knife should slide in.' },
            ].map((step, index) => ({
              id: `s${index}`,
              sortOrder: index,
              text: step.text,
              techniqueId: null,
              durationMinutes: step.durationMinutes,
              temperatureValue: null,
              temperatureUnitId: null,
              note: step.note,
            })),
          },
        ],
      };

      /** The instructions tab as a creator finds it: selected, with nothing opened for them. */
      async function openClosed(fieldErrors?: Record<string, string[]>) {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: METHOD });
        if (fieldErrors) recipeService.updateRecipe.and.resolveTo({ status: 'validation_failed', fieldErrors });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        if (fieldErrors) {
          await component.save();
          harness.detectChanges();
        }
        harness
          .routeNativeElement!.querySelector<HTMLButtonElement>('button[role="tab"][data-tab-id="instructions"]')!
          .click();
        harness.detectChanges();

        return { harness, component, root: harness.routeNativeElement! };
      }

      it('opens with every step as a line of its words, its buttons beside it and no fields', async () => {
        const { root } = await openClosed();

        expect(root.querySelectorAll('.step-line').length).toBe(2);
        expect(root.querySelector('.step-line')!.textContent).toContain('Peel and cut the potatoes.');
        expect(root.querySelector('textarea[id^="step-text-"]')).toBeNull();
        expect(root.querySelector('button[aria-label="Edit step 1"]')!.getAttribute('aria-expanded')).toBe('false');
        expect(root.querySelector('button[aria-label="Remove step 2"]')).toBeTruthy();
      });

      it('says a closed step’s duration and note under its words, and nothing for one with neither', async () => {
        const { root } = await openClosed();
        const extras = Array.from(root.querySelectorAll('.step-extras')).map((each) => each.textContent?.trim());

        expect(extras).toEqual(['15 min · Note: A knife should slide in.']);
      });

      it('opens one step’s fields with its Edit button, and closes them again keeping what was typed', async () => {
        const { harness, component, root } = await openClosed();

        root.querySelector<HTMLButtonElement>('button[aria-label="Edit step 1"]')!.click();
        harness.detectChanges();
        // ngModel writes the value to a field that has just been drawn on the next turn.
        await harness.fixture.whenStable();
        harness.detectChanges();

        const text = root.querySelector<HTMLTextAreaElement>('textarea[id="step-text-s0"]')!;
        expect(text.value).toBe('Peel and cut the potatoes.');
        expect(root.querySelector('textarea[id="step-text-s1"]')).withContext('the other stays closed').toBeNull();
        expect(root.querySelector('button[aria-label="Edit step 1"]')!.getAttribute('aria-expanded')).toBe('true');

        text.value = 'Peel, then cut the potatoes.';
        text.dispatchEvent(new Event('input'));
        harness.detectChanges();
        root.querySelector<HTMLButtonElement>('button[aria-label="Edit step 1"]')!.click();
        harness.detectChanges();

        expect(root.querySelector('textarea[id="step-text-s0"]')).toBeNull();
        expect(root.querySelector('.step-line')!.textContent).toContain('Peel, then cut the potatoes.');
        expect(component.isDirty()).toBeTrue();
      });

      it('opens a step the server refused, and only that one', async () => {
        const { root } = await openClosed({
          'instructions[0].steps[1].text': ['An instruction step cannot be blank.'],
        });

        expect(root.querySelector('textarea[id="step-text-s1"]')).toBeTruthy();
        expect(root.querySelector('textarea[id="step-text-s0"]')).toBeNull();
        expect(root.querySelector('textarea[id="step-text-s1"]')!.closest('cp-field')!.textContent).toContain(
          'An instruction step cannot be blank.',
        );
      });

      describe('a phase’s heading', () => {
        const PHASES: RecipeDetail = {
          ...METHOD,
          instructionGroups: [{ ...METHOD.instructionGroups[0], title: 'Cook the potatoes' }],
        };

        async function openPhases(fieldErrors?: Record<string, string[]>) {
          const recipeService = recipeServiceSpy();
          recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: PHASES });
          if (fieldErrors) recipeService.updateRecipe.and.resolveTo({ status: 'validation_failed', fieldErrors });
          const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
          if (fieldErrors) {
            await component.save();
            harness.detectChanges();
          }
          harness
            .routeNativeElement!.querySelector<HTMLButtonElement>('button[role="tab"][data-tab-id="instructions"]')!
            .click();
          harness.detectChanges();

          return { harness, root: harness.routeNativeElement! };
        }

        it('reads as a heading, with its buttons beside it and no field', async () => {
          const { root } = await openPhases();

          expect(root.querySelector('h3.group-title')!.textContent).toContain('Cook the potatoes');
          expect(root.querySelector('input[id^="group-title-"]')).toBeNull();
          expect(root.querySelector('button[aria-label="Edit group 1"]')!.getAttribute('aria-expanded')).toBe('false');
          expect(root.querySelector('button[aria-label="Move group 1 down"]')).toBeTruthy();
          expect(root.querySelector('button[aria-label="Remove group 1"]')).toBeTruthy();
        });

        it('opens its field with Edit group, and closes it again keeping what was typed', async () => {
          const { harness, root } = await openPhases();

          root.querySelector<HTMLButtonElement>('button[aria-label="Edit group 1"]')!.click();
          harness.detectChanges();
          await harness.fixture.whenStable();
          harness.detectChanges();

          const field = root.querySelector<HTMLInputElement>('input[id^="group-title-"]')!;
          expect(field.value).toBe('Cook the potatoes');

          field.value = 'Boil the potatoes';
          field.dispatchEvent(new Event('input'));
          harness.detectChanges();
          root.querySelector<HTMLButtonElement>('button[aria-label="Edit group 1"]')!.click();
          harness.detectChanges();

          expect(root.querySelector('input[id^="group-title-"]')).toBeNull();
          expect(root.querySelector('h3.group-title')!.textContent).toContain('Boil the potatoes');
        });

        it('opens a heading the server refused, so its sentence is never folded away', async () => {
          const { root } = await openPhases({ 'instructions[0].title': ['A heading can be at most 120 characters.'] });

          expect(root.querySelector('input[id^="group-title-"]')!.closest('cp-field')!.textContent).toContain(
            'at most 120 characters',
          );
        });
      });

      it('opens a step the creator has just added, since it has no words yet to show closed', async () => {
        const { harness, root } = await openClosed();

        Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
          .find((button) => button.textContent?.trim() === 'Add step')!
          .click();
        harness.detectChanges();

        expect(root.querySelectorAll('textarea[id^="step-text-"]').length).toBe(1);
        expect(root.querySelectorAll('.step-line').length).toBe(2);
      });
    });

    it('adds a group and a step to it, each with a labelled, keyboard-operable remove action', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/new', recipeService);

      component.form.addInstructionGroup();
      harness.detectChanges();
      expect(component.form.instructionGroups().length).toBe(1);

      const groupKey = component.form.instructionGroups()[0].key;
      component.form.addInstructionStep(groupKey);
      harness.detectChanges();
      expect(component.form.instructionGroups()[0].steps.length).toBe(1);

      const removeStep = harness.routeNativeElement!.querySelector('[aria-label="Remove step 1"]') as HTMLButtonElement;
      const moveGroupUp = harness.routeNativeElement!.querySelector('[aria-label="Move group 1 up"]');
      expect(removeStep).toBeTruthy();
      expect(moveGroupUp).toBeTruthy(); // present even though disabled — an assistive-tech user can still discover it

      removeStep.click();
      harness.detectChanges();
      expect(component.form.instructionGroups()[0].steps.length).toBe(0);
    });

    it('removes a group entirely, steps and all', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await openInstructionsTab('/cozy-fall/recipes/new', recipeService);

      component.form.addInstructionGroup();
      const groupKey = component.form.instructionGroups()[0].key;
      component.form.addInstructionStep(groupKey);

      component.form.removeInstructionGroup(groupKey);

      expect(component.form.instructionGroups().length).toBe(0);
    });

    it('reorders steps within a group with the move buttons, disabled at each end', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/new', recipeService);

      component.form.addInstructionGroup();
      const groupKey = component.form.instructionGroups()[0].key;
      component.form.addInstructionStep(groupKey);
      component.form.addInstructionStep(groupKey);
      component.form.updateInstructionStep(groupKey, component.form.instructionGroups()[0].steps[0].key, {
        text: 'First',
      });
      component.form.updateInstructionStep(groupKey, component.form.instructionGroups()[0].steps[1].key, {
        text: 'Second',
      });
      harness.detectChanges();

      const firstStepKey = component.form.instructionGroups()[0].steps[0].key;
      component.form.moveInstructionStep(groupKey, firstStepKey, 1);

      expect(component.form.instructionGroups()[0].steps.map((step) => step.text)).toEqual(['Second', 'First']);

      // A move past either end is a no-op, not an out-of-range mutation.
      component.form.moveInstructionStep(groupKey, firstStepKey, 1);
      expect(component.form.instructionGroups()[0].steps.map((step) => step.text)).toEqual(['Second', 'First']);
    });

    it('reorders groups with the move buttons', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await openInstructionsTab('/cozy-fall/recipes/new', recipeService);

      component.form.addInstructionGroup();
      component.form.updateInstructionGroupTitle(component.form.instructionGroups()[0].key, 'Batter');
      component.form.addInstructionGroup();
      component.form.updateInstructionGroupTitle(component.form.instructionGroups()[1].key, 'Frosting');

      component.form.moveInstructionGroup(component.form.instructionGroups()[1].key, -1);

      expect(component.form.instructionGroups().map((group) => group.title)).toEqual(['Frosting', 'Batter']);
    });

    it('submits instructions on save, dropping steps left blank and trimming the rest', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { component } = await openInstructionsTab('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      component.form.addInstructionGroup();
      const groupKey = component.form.instructionGroups()[0].key;
      component.form.updateInstructionGroupTitle(groupKey, ' Batter ');
      component.form.addInstructionStep(groupKey); // left blank — must not reach the request
      component.form.addInstructionStep(groupKey);
      const [, secondStepKey] = component.form.instructionGroups()[0].steps.map((step) => step.key);
      component.form.updateInstructionStep(groupKey, secondStepKey, {
        text: '  Cream the butter.  ',
        note: 'Room temperature',
        durationMinutes: 5,
      });

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.instructions).toEqual([
        {
          id: null,
          title: 'Batter',
          steps: [
            {
              id: null,
              text: 'Cream the butter.',
              durationMinutes: 5,
              note: 'Room temperature',
              // Submitted although no control sets them: an omitted field is applied as null, so leaving
              // them out is how a save wipes a step's technique and temperature.
              techniqueId: null,
              temperatureValue: null,
              temperatureUnitId: null,
            },
          ],
        },
      ]);
    });

    it('loads an existing recipe’s instructions into editable state, carrying their ids', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          instructionGroups: [
            {
              id: 'g1',
              title: 'Batter',
              sortOrder: 0,
              steps: [
                {
                  id: 's1',
                  sortOrder: 0,
                  text: 'Mix.',
                  techniqueId: null,
                  durationMinutes: 3,
                  temperatureValue: null,
                  temperatureUnitId: null,
                  note: 'Gently',
                },
              ],
            },
          ],
        },
      });
      const { component } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

      expect(component.form.instructionGroups()).toEqual([
        {
          key: 'g1',
          id: 'g1',
          title: 'Batter',
          steps: [
            {
              key: 's1',
              id: 's1',
              text: 'Mix.',
              note: 'Gently',
              durationMinutes: 3,
              // Shown without being asked for, because the recipe already records one.
              showDuration: true,
              // And the note, for the same reason.
              showNote: true,
              // Carried on the working copy although no control edits them, so a save cannot drop them.
              techniqueId: null,
              temperatureValue: null,
              temperatureUnitId: null,
            },
          ],
        },
      ]);
    });

    it('sends an edited existing step with its id, so the server updates it in place rather than adding a new one', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          instructionGroups: [
            {
              id: 'g1',
              title: 'Batter',
              sortOrder: 0,
              steps: [
                {
                  id: 's1',
                  sortOrder: 0,
                  text: 'Mix.',
                  techniqueId: null,
                  durationMinutes: null,
                  temperatureValue: null,
                  temperatureUnitId: null,
                  note: null,
                },
              ],
            },
          ],
        },
      });
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: RECIPE_DETAIL });
      const { component } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

      component.form.updateInstructionStep('g1', 's1', { text: 'Mix thoroughly.' });
      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.instructions.value).toEqual([
        {
          id: 'g1',
          title: 'Batter',
          steps: [
            {
              id: 's1',
              text: 'Mix thoroughly.',
              durationMinutes: null,
              note: null,
              techniqueId: null,
              temperatureValue: null,
              temperatureUnitId: null,
            },
          ],
        },
      ]);
    });

    /**
     * A step's duration is optional and always was, but a number box on every step read as something a creator
     * was expected to fill in. It is offered instead — except where the recipe already records one, which the
     * creator must never have to go looking for.
     */
    describe('a step’s duration', () => {
      const WITH_DURATION: RecipeDetail = {
        ...RECIPE_DETAIL,
        instructionGroups: [
          {
            id: 'g1',
            title: null,
            sortOrder: 0,
            steps: [
              {
                id: 's1',
                sortOrder: 0,
                text: 'Brown the beef.',
                techniqueId: null,
                durationMinutes: 25,
                temperatureValue: null,
                temperatureUnitId: null,
                note: null,
              },
              {
                id: 's2',
                sortOrder: 1,
                text: 'Add the tomatoes.',
                techniqueId: null,
                durationMinutes: null,
                temperatureValue: null,
                temperatureUnitId: null,
                note: null,
              },
            ],
          },
        ],
      };

      function durationBox(harness: RouterTestingHarness, stepKey: string): HTMLInputElement | null {
        return harness.routeNativeElement!.querySelector<HTMLInputElement>(`input[id="step-duration-${stepKey}"]`);
      }

      function revealButton(harness: RouterTestingHarness, stepIndex: number): HTMLButtonElement | null {
        return harness.routeNativeElement!.querySelector<HTMLButtonElement>(
          `button[aria-label="Add a duration to step ${stepIndex}"]`,
        );
      }

      function stepKeys(component: RecipeEditorComponent): readonly string[] {
        return component.form.instructionGroups()[0].steps.map((step) => step.key);
      }

      it('offers the field on a new step rather than presenting it, and saves cleanly without one', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.createRecipe.and.resolveTo({
          status: 'created',
          recipe: {
            recipeId: 'new-id',
            title: 'Weeknight Chili',
            status: 'Draft',
            versionId: 'v1',
            versionNumber: 1,
            createdAt: '2026-01-01T00:00:00Z',
          },
        });
        const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/new', recipeService);

        component.form.title.set('Weeknight Chili');
        component.form.addInstructionStep();
        const [stepKey] = stepKeys(component);
        component.form.updateInstructionStep(component.form.instructionGroups()[0].key, stepKey, {
          text: 'Brown the beef.',
        });
        harness.detectChanges();
        openInstructionSteps(harness);

        expect(durationBox(harness, stepKey)).withContext('no box until it is asked for').toBeNull();
        expect(revealButton(harness, 1)).withContext('the offer').toBeTruthy();

        await component.save();

        // Still on the wire, still submitted — as null, which is what a step with no duration has always sent.
        const [, request] = recipeService.createRecipe.calls.mostRecent().args;
        expect(request.instructions![0].steps![0].durationMinutes).toBeNull();
      });

      it('shows a recorded duration without being asked, and still submits it', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_DURATION });
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...WITH_DURATION, concurrencyToken: 'AAAAAAAAB9I=' },
        });
        const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

        // The restriction this guards: an existing duration is not hidden behind the offer.
        expect(durationBox(harness, 's1')?.value).toBe('25');
        expect(revealButton(harness, 1)).withContext('nothing to offer on a step that has one').toBeNull();

        // And the step beside it, which has none, is the offer.
        expect(durationBox(harness, 's2')).toBeNull();
        expect(revealButton(harness, 2)).toBeTruthy();

        await component.save();

        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        expect(request.instructions.value![0].steps![0].durationMinutes).toBe(25);
        expect(request.instructions.value![0].steps![1].durationMinutes).toBeNull();
      });

      it('takes a duration away with Remove duration, which submits as none and brings the offer back', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_DURATION });
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...WITH_DURATION, concurrencyToken: 'AAAAAAAAB9I=' },
        });
        const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);
        expect(durationBox(harness, 's1')?.value).toBe('25');

        harness
          .routeNativeElement!.querySelector<HTMLButtonElement>('button[aria-label="Remove the duration from step 1"]')!
          .click();
        harness.detectChanges();

        expect(durationBox(harness, 's1')).withContext('the field is put away').toBeNull();
        expect(revealButton(harness, 1)).withContext('and the offer is back').toBeTruthy();
        expect(component.isDirty()).withContext('removing a recorded duration is an edit').toBeTrue();

        await component.save();

        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        expect(request.instructions.value![0].steps![0].durationMinutes).toBeNull();
      });

      // Revealing writes no duration, so it is not an edit to the recipe. Dirty state is built from
      // buildInstructions(), which the flag is deliberately not part of.
      it('revealing the field does not make the recipe dirty', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_DURATION });
        const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

        expect(component.isDirty()).toBeFalse();

        revealButton(harness, 2)!.click();
        harness.detectChanges();

        expect(durationBox(harness, 's2')).withContext('the revealed field').toBeTruthy();
        expect(component.isDirty()).withContext('asking for a field is not filling one in').toBeFalse();

        // Typing in it is.
        component.form.updateInstructionStep(component.form.instructionGroups()[0].key, 's2', { durationMinutes: 4 });
        expect(component.isDirty()).toBeTrue();
      });

      // A field vanishing out from under the cursor is worse than an empty one, so it stays for the life of the
      // form — and the emptied value still submits as null.
      it('keeps the field once revealed, even when the creator empties it', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_DURATION });
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...WITH_DURATION, concurrencyToken: 'AAAAAAAAB9I=' },
        });
        const { harness, component } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

        component.form.updateInstructionStep(component.form.instructionGroups()[0].key, 's1', {
          durationMinutes: null,
        });
        harness.detectChanges();

        expect(durationBox(harness, 's1')).withContext('still there').toBeTruthy();
        expect(revealButton(harness, 1)).toBeNull();

        await component.save();
        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        expect(request.instructions.value![0].steps![0].durationMinutes).toBeNull();
      });

      it('is a plain, optional number box whose placeholder says what goes in it', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_DURATION });
        const { harness } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

        const box = durationBox(harness, 's1')!;
        expect(box.getAttribute('placeholder')).toContain('min');
        // No hint line under it, and optional means optional: nothing claims otherwise to assistive technology.
        expect(harness.routeNativeElement!.querySelector(`[id="step-duration-s1-hint"]`)).toBeNull();
        expect(box.getAttribute('aria-required')).toBeNull();
      });

      /**
       * The convention the asterisk relies on, stated once. Three fields across the three tabs are required and
       * sixteen are not, so marking the optional ones would mean marking almost everything.
       */
      it('states once what the asterisk means, and marks the step text required to assistive tech', async () => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_DURATION });
        const { harness } = await openInstructionsTab('/cozy-fall/recipes/r1', recipeService);

        const legend = harness.routeNativeElement!.querySelector('.required-legend');
        expect(legend?.textContent).toContain('are required');
        // The glyph is decoration; the words beside it are what is read out.
        expect(legend?.querySelector('[aria-hidden="true"]')?.textContent).toBe('*');
        expect(legend?.querySelector('.cp-sr-only')?.textContent).toContain('asterisk');

        const stepText = harness.routeNativeElement!.querySelector('textarea[id="step-text-s1"]');
        expect(stepText?.getAttribute('aria-required')).withContext('the * is no longer visual only').toBe('true');
      });
    });
  });

  describe('ingredients', () => {
    // These build rows directly, which covers what this component does with a row it is given. What a row
    // arrives carrying is the child editor's business, and the test below drives that path through the DOM.
    it('submits ingredient groups on save, dropping lines left blank and trimming the rest', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      component.form.editedIngredientGroups.set([
        editableGroup({
          title: ' Dry ingredients ',
          ingredients: [
            editableRow({ displayText: '   ' }), // left blank — must not reach the request
            editableRow({
              displayText: '  2 cups flour  ',
              quantityText: '2',
              unitId: 'unit1',
              ingredientId: 'ref1',
              preparationNote: '  sifted  ',
              isOptional: true,
              scalingBehavior: 'Fixed',
            }),
          ],
        }),
      ]);

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.ingredientGroups).toEqual([
        {
          id: null,
          title: 'Dry ingredients',
          ingredients: [
            {
              id: null,
              displayText: '2 cups flour',
              // The row was given its text outright, so nothing here may re-derive it.
              displayTextSource: 'Creator',
              ingredientNameText: null,
              unitText: null,
              quantity: 2,
              quantityUpper: null,
              measurementUnitId: 'unit1',
              ingredientId: 'ref1',
              preparationNote: 'sifted',
              isOptional: true,
              scalingBehavior: 'Fixed',
            },
          ],
        },
      ]);
    });

    it('loads an existing recipe’s ingredients into editable state, carrying their ids, without waiting on the child editor to resync', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          ingredientGroups: [
            {
              id: 'g1',
              title: 'Dry ingredients',
              sortOrder: 0,
              ingredients: [
                {
                  id: 'ing1',
                  sortOrder: 0,
                  displayText: '2 cups flour',
                  ingredientNameText: 'flour',
                  quantity: 2,
                  quantityUpper: null,
                  measurementUnitId: 'unit1',
                  ingredientId: 'ref1',
                  displayTextSource: 'Creator',
                  unitText: null,
                  matchStatus: 'Matched',
                  preparationNote: null,
                  isOptional: false,
                  scalingBehavior: 'Proportional',
                },
              ],
            },
          ],
        },
      });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      // Asserted with no harness.detectChanges() in between: applyDetail sets editedIngredientGroups
      // synchronously rather than waiting on the child editor's own effect to resync from [initialGroups].
      expect(component.form.editedIngredientGroups()).toEqual([
        {
          key: 'g1',
          id: 'g1',
          title: 'Dry ingredients',
          ingredients: [
            {
              key: 'ing1',
              id: 'ing1',
              displayText: '2 cups flour',
              displayTextIsComposed: false,
              ingredientNameText: 'flour',
              quantityText: '2',
              quantityUpper: null,
              detectedQuantityText: null,
              unitId: 'unit1',
              unitLabel: '',
              ingredientId: 'ref1',
              matchState: 'matched',
              preparationNote: '',
              isOptional: false,
              scalingBehavior: 'Proportional',
              ingredientCandidates: [],
              unitCandidates: [],
            },
          ],
        },
      ]);
    });

    it('sends an edited existing ingredient line with its id, so the server updates it in place rather than adding a new one', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: {
          ...RECIPE_DETAIL,
          ingredientGroups: [
            {
              id: 'g1',
              title: null,
              sortOrder: 0,
              ingredients: [
                {
                  id: 'ing1',
                  sortOrder: 0,
                  displayText: '2 cups flour',
                  ingredientNameText: null,
                  quantity: 2,
                  quantityUpper: null,
                  measurementUnitId: null,
                  ingredientId: null,
                  displayTextSource: 'Creator',
                  unitText: null,
                  matchStatus: 'NotAttempted',
                  preparationNote: null,
                  isOptional: false,
                  scalingBehavior: 'Proportional',
                },
              ],
            },
          ],
        },
      });
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      const [group] = component.form.editedIngredientGroups();
      component.form.editedIngredientGroups.set([
        {
          ...group,
          ingredients: group.ingredients.map((row) =>
            row.id === 'ing1' ? { ...row, displayText: '3 cups flour', quantityText: '3' } : row,
          ),
        },
      ]);

      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.ingredientGroups.value).toEqual([
        {
          id: 'g1',
          title: null,
          ingredients: [
            {
              id: 'ing1',
              displayText: '3 cups flour',
              displayTextSource: 'Creator',
              ingredientNameText: null,
              unitText: null,
              quantity: 3,
              quantityUpper: null,
              measurementUnitId: null,
              ingredientId: null,
              preparationNote: null,
              isOptional: false,
              scalingBehavior: 'Proportional',
            },
          ],
        },
      ]);
    });

    /**
     * The hand-entry path end to end, through the real child editor and its real inputs: the bug this covers
     * was a line filled into every visible field, reported as saved, and absent from the request body — because
     * every test until this one built its rows directly and set the one field no control in the UI sets.
     */
    it('a line typed into the row’s own fields reaches the request and survives a reload', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      selectEditTab(harness, 'Ingredients');

      const clickButton = (label: string) => {
        const button = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).find(
          (candidate) => candidate.textContent?.trim() === label,
        );
        expect(button).withContext(`the "${label}" button`).toBeTruthy();
        button!.click();
        harness.detectChanges();
      };

      const typeInto = (field: string, rowKey: string, value: string) => {
        const input = harness.routeNativeElement!.querySelector<HTMLInputElement>(`[id="row-${field}-${rowKey}"]`);
        expect(input).withContext(`the row's ${field} input`).toBeTruthy();
        input!.value = value;
        input!.dispatchEvent(new Event('input'));
        harness.detectChanges();
      };

      clickButton('Add ingredient group');
      clickButton('Add ingredient');

      const rowKey = component.form.editedIngredientGroups()[0].ingredients[0].key;
      typeInto('quantity', rowKey, '2');
      typeInto('unit', rowKey, 'cups');
      typeInto('ingredient', rowKey, 'all-purpose flour');
      typeInto('prep', rowKey, 'sifted');

      const saved: RecipeDetail = {
        ...RECIPE_DETAIL,
        concurrencyToken: 'AAAAAAAAB9I=',
        ingredientGroups: [
          {
            id: 'g9',
            title: null,
            sortOrder: 0,
            ingredients: [
              {
                id: 'ing9',
                sortOrder: 0,
                displayText: '2 cups all-purpose flour, sifted',
                ingredientNameText: null,
                quantity: 2,
                quantityUpper: null,
                measurementUnitId: null,
                ingredientId: null,
                displayTextSource: 'Creator',
                unitText: null,
                matchStatus: 'NotAttempted',
                preparationNote: 'sifted',
                isOptional: false,
                scalingBehavior: 'Proportional',
              },
            ],
          },
        ],
      };
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: saved });

      await component.save();

      // In the request body: the line is there, carrying the creator's own wording of the quantity, unit and
      // ingredient — the last two have nowhere else to go, since IngredientInput has no free-text field for
      // either one.
      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.ingredientGroups).toEqual({
        submitted: true,
        value: [
          {
            id: null,
            title: null,
            ingredients: [
              {
                id: null,
                displayText: '2 cups all-purpose flour, sifted',
                // Assembled from the fields, and said to be — so a reload keeps assembling it rather than
                // freezing a line that would then contradict the fields beside it.
                displayTextSource: 'Composed',
                // The creator's own words for the name and the unit, neither of which resolved to a reference.
                ingredientNameText: 'all-purpose flour',
                unitText: 'cups',
                quantity: 2,
                quantityUpper: null,
                measurementUnitId: null,
                ingredientId: null,
                preparationNote: 'sifted',
                isOptional: false,
                scalingBehavior: 'Proportional',
              },
            ],
          },
        ],
      });

      // And still there after a full reload, rendered rather than blank.
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: saved });
      await component.reloadAfterConflict();
      harness.detectChanges();

      expect(component.form.editedIngredientGroups()[0].ingredients[0].displayText).toBe(
        '2 cups all-purpose flour, sifted',
      );
      expect(harness.routeNativeElement!.textContent).toContain('2 cups all-purpose flour, sifted');
    });

    /**
     * The other half of the hand-entry path: an assembled line is still assembling one when the recipe is
     * opened again, and a line the creator wrote is still theirs. The difference is the recipe's own record of
     * which it is — not a comparison of the line against its parts, which cannot tell a line somebody wrote
     * from one that merely reads like its parts.
     */
    it('an assembled line keeps following the fields after a reload, and a written one never does', async () => {
      const lineFrom = (displayTextSource: 'Creator' | 'Composed'): RecipeDetail => ({
        ...RECIPE_DETAIL,
        ingredientGroups: [
          {
            id: 'g1',
            title: null,
            sortOrder: 0,
            ingredients: [
              {
                id: 'ing1',
                sortOrder: 0,
                displayText: '2 cups flour',
                displayTextSource,
                ingredientNameText: 'flour',
                unitText: 'cups',
                quantity: 2,
                quantityUpper: null,
                measurementUnitId: null,
                ingredientId: null,
                matchStatus: 'NotAttempted' as const,
                preparationNote: null,
                isOptional: false,
                scalingBehavior: 'Proportional',
              },
            ],
          },
        ],
      });

      const editQuantityTo = async (detail: RecipeDetail, value: string) => {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: detail });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        selectEditTab(harness, 'Ingredients');
        openIngredientLines(harness);

        const rowKey = component.form.editedIngredientGroups()[0].ingredients[0].key;
        const input = harness.routeNativeElement!.querySelector<HTMLInputElement>(`input[id="row-quantity-${rowKey}"]`);
        expect(input).withContext('the row quantity input').toBeTruthy();
        input!.value = value;
        input!.dispatchEvent(new Event('input'));
        harness.detectChanges();

        return component.form.editedIngredientGroups()[0].ingredients[0];
      };

      // The unit and the name come back as the creator wrote them — they have no reference to be read from.
      const composed = await editQuantityTo(lineFrom('Composed'), '3');
      expect(composed.unitLabel).toBe('cups');
      expect(composed.ingredientNameText).toBe('flour');
      expect(composed.displayText).toBe('3 cups flour');

      const written = await editQuantityTo(lineFrom('Creator'), '3');
      expect(written.unitLabel).toBe('cups');
      expect(written.displayText).toBe('2 cups flour');
    });

    it('ingredient edits survive a save and a reload', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.editedIngredientGroups.set([
        editableGroup({
          title: 'Dry ingredients',
          ingredients: [editableRow({ displayText: '2 cups flour', quantityText: '2', unitId: 'unit1' })],
        }),
      ]);
      expect(component.isDirty()).toBeTrue();

      const saved: RecipeDetail = {
        ...RECIPE_DETAIL,
        concurrencyToken: 'AAAAAAAAB9I=',
        ingredientGroups: [
          {
            id: 'g1',
            title: 'Dry ingredients',
            sortOrder: 0,
            ingredients: [
              {
                id: 'ing1',
                sortOrder: 0,
                displayText: '2 cups flour',
                ingredientNameText: null,
                quantity: 2,
                quantityUpper: null,
                measurementUnitId: 'unit1',
                ingredientId: null,
                displayTextSource: 'Creator',
                unitText: null,
                matchStatus: 'NotAttempted',
                preparationNote: null,
                isOptional: false,
                scalingBehavior: 'Proportional',
              },
            ],
          },
        ],
      };
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: saved });

      await component.save();

      // Survives the save: dirty clears, and the working copy now carries the server-assigned ids.
      expect(component.isDirty()).toBeFalse();
      expect(component.form.editedIngredientGroups()[0].id).toBe('g1');
      expect(component.form.editedIngredientGroups()[0].ingredients[0].id).toBe('ing1');

      // Survives a full reload too (e.g. coming back to this recipe later) — not just the in-memory
      // post-save state. The form is clean, so this reloads without asking.
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: saved });
      await component.reloadAfterConflict();

      expect(component.form.editedIngredientGroups()).toEqual([
        {
          key: 'g1',
          id: 'g1',
          title: 'Dry ingredients',
          ingredients: [
            {
              key: 'ing1',
              id: 'ing1',
              displayText: '2 cups flour',
              displayTextIsComposed: false,
              ingredientNameText: '',
              quantityText: '2',
              quantityUpper: null,
              detectedQuantityText: null,
              unitId: 'unit1',
              unitLabel: '',
              ingredientId: null,
              matchState: 'unreviewed',
              preparationNote: '',
              isOptional: false,
              scalingBehavior: 'Proportional',
              ingredientCandidates: [],
              unitCandidates: [],
            },
          ],
        },
      ]);
      expect(component.isDirty()).toBeFalse();
    });

    /**
     * A recorded range, which the editor offers no control for and therefore has to carry.
     *
     * `IngredientGroups` is a full replace and the server applies a submitted line wholesale, so a working copy
     * that drops the upper bound is a working copy whose next save clears it — a recipe losing "2–3 cups"
     * because someone renamed the title, and being told it saved.
     */
    describe('an ingredient line that records a range', () => {
      const RANGED_DETAIL: RecipeDetail = {
        ...RECIPE_DETAIL,
        ingredientGroups: [
          {
            id: 'g1',
            title: null,
            sortOrder: 0,
            ingredients: [
              {
                id: 'ing1',
                sortOrder: 0,
                displayText: '2–3 cups flour',
                displayTextSource: 'Creator',
                ingredientNameText: 'flour',
                unitText: 'cups',
                quantity: 2,
                quantityUpper: 3,
                measurementUnitId: null,
                ingredientId: null,
                matchStatus: 'NotAttempted',
                preparationNote: null,
                isOptional: false,
                scalingBehavior: 'Proportional',
              },
            ],
          },
        ],
      };

      async function loadedWithRange(recipeService: ReturnType<typeof recipeServiceSpy>) {
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RANGED_DETAIL });
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...RANGED_DETAIL, concurrencyToken: 'AAAAAAAAB9I=' },
        });
        return createHarness('/cozy-fall/recipes/r1', recipeService);
      }

      function submittedLine(recipeService: ReturnType<typeof recipeServiceSpy>) {
        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        return request.ingredientGroups.value![0].ingredients![0];
      }

      // The bug, as a creator hits it: change the title and nothing else.
      it('keeps the upper bound through a save that never touched the line', async () => {
        const recipeService = recipeServiceSpy();
        const { harness, component } = await loadedWithRange(recipeService);

        const title = harness.routeNativeElement!.querySelector<HTMLInputElement>('#recipe-title')!;
        title.value = 'Weeknight Chili';
        title.dispatchEvent(new Event('input'));
        harness.detectChanges();

        await component.save();

        expect(submittedLine(recipeService).quantity).toBe(2);
        expect(submittedLine(recipeService).quantityUpper).withContext('the range the recipe recorded').toBe(3);
        // And the creator's own wording for the line, which is where the range is actually written.
        expect(submittedLine(recipeService).displayText).toBe('2–3 cups flour');
      });

      /**
       * The other half of carrying it: there is no control for the upper bound, so once the quantity itself is
       * retyped the recorded range no longer describes what the creator wrote. "2–3" edited to "5" must not be
       * submitted as 5–3.
       */
      it('drops the upper bound once the quantity itself is retyped', async () => {
        const recipeService = recipeServiceSpy();
        const { harness, component } = await loadedWithRange(recipeService);
        selectEditTab(harness, 'Ingredients');
        openIngredientLines(harness);

        const quantity = harness.routeNativeElement!.querySelector<HTMLInputElement>('input[id="row-quantity-ing1"]')!;
        expect(quantity).withContext("the row's quantity input").toBeTruthy();
        quantity.value = '5';
        quantity.dispatchEvent(new Event('input'));
        harness.detectChanges();

        await component.save();

        expect(submittedLine(recipeService).quantity).toBe(5);
        expect(submittedLine(recipeService).quantityUpper).toBeNull();
        // The line is the creator's, so their wording of the old range stays theirs to edit.
        expect(submittedLine(recipeService).displayText).toBe('2–3 cups flour');
      });

      // Editing a different field on the same line leaves the range alone — only the quantity invalidates it.
      it('keeps the upper bound when another field on the same line is edited', async () => {
        const recipeService = recipeServiceSpy();
        const { harness, component } = await loadedWithRange(recipeService);
        selectEditTab(harness, 'Ingredients');
        openIngredientLines(harness);

        const prep = harness.routeNativeElement!.querySelector<HTMLInputElement>('[id="row-prep-ing1"]')!;
        prep.value = 'sifted';
        prep.dispatchEvent(new Event('input'));
        harness.detectChanges();

        await component.save();

        expect(submittedLine(recipeService).preparationNote).toBe('sifted');
        expect(submittedLine(recipeService).quantityUpper).toBe(3);
      });
    });
  });

  /**
   * Sections are opt-in on both halves of the form. The wire contract is unchanged — lines still travel inside
   * an IngredientGroupInput and steps inside an InstructionGroupInput (R.1) — so what these prove is that the
   * group a creator never asked for is untitled, invisible, and submitted exactly as the untitled group it is.
   */
  describe('ungrouped by default', () => {
    const clickButton = (harness: RouterTestingHarness, label: string) => {
      const button = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).find(
        (candidate) => candidate.textContent?.trim() === label,
      );
      expect(button).withContext(`the "${label}" button`).toBeTruthy();
      button!.click();
      harness.detectChanges();
    };

    const typeInto = (harness: RouterTestingHarness, selector: string, value: string) => {
      const field = harness.routeNativeElement!.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
      expect(field).withContext(selector).toBeTruthy();
      field!.value = value;
      field!.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };

    it('takes an ingredient and a step with no group made first, and saves each in one untitled group', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      typeInto(harness, '#recipe-title', 'Weeknight Chili');

      // Ingredients: the empty state's own action, with no group made first and no heading shown for the one
      // the wire needs.
      selectEditTab(harness, 'Ingredients');
      clickButton(harness, 'Add ingredient');
      const rowKey = component.form.editedIngredientGroups()[0].ingredients[0].key;
      typeInto(harness, `#row-quantity-${rowKey}`, '2');
      typeInto(harness, `#row-unit-${rowKey}`, 'cups');
      typeInto(harness, `#row-ingredient-${rowKey}`, 'kidney beans');
      expect(harness.routeNativeElement!.querySelector('input[id^="ingredient-group-title-"]')).toBeNull();

      // Instructions: the same, from its own empty state.
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      const stepKey = component.form.instructionGroups()[0].steps[0].key;
      typeInto(harness, `#step-text-${stepKey}`, 'Simmer for an hour.');
      expect(harness.routeNativeElement!.querySelector('input[id^="group-title-"]')).toBeNull();

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.ingredientGroups).toEqual([
        {
          id: null,
          title: null,
          ingredients: [
            {
              id: null,
              displayText: '2 cups kidney beans',
              displayTextSource: 'Composed',
              ingredientNameText: 'kidney beans',
              unitText: 'cups',
              quantity: 2,
              quantityUpper: null,
              measurementUnitId: null,
              ingredientId: null,
              preparationNote: null,
              isOptional: false,
              scalingBehavior: 'Proportional',
            },
          ],
        },
      ]);
      expect(request.instructions).toEqual([
        {
          id: null,
          title: null,
          steps: [
            {
              id: null,
              text: 'Simmer for an hour.',
              durationMinutes: null,
              note: null,
              techniqueId: null,
              temperatureValue: null,
              temperatureUnitId: null,
            },
          ],
        },
      ]);
    });

    /**
     * The group nav scrolls; it does not mount. So a line typed into the second group and then navigated away
     * from is still in the DOM, still in the working copy, and still in the request — which is the property a
     * lazily-mounted nav would have quietly broken.
     */
    it('counts an edit in a group the creator has navigated away from: still lights the pill and still submits', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Streusel cake',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      const root = () => harness.routeNativeElement!;

      const clickButton = (label: string) => {
        const button = Array.from(root().querySelectorAll<HTMLButtonElement>('button')).find(
          (candidate) => candidate.textContent?.trim() === label,
        );
        expect(button).withContext(`the "${label}" button`).toBeTruthy();
        button!.click();
        harness.detectChanges();
      };

      const typeInto = (selector: string, value: string) => {
        const field = root().querySelector<HTMLInputElement>(selector);
        expect(field).withContext(selector).toBeTruthy();
        field!.value = value;
        field!.dispatchEvent(new Event('input'));
        harness.detectChanges();
      };

      component.form.title.set('Streusel cake');
      selectEditTab(harness, 'Ingredients');

      // Two groups, the second of which gets the line.
      clickButton('Add ingredient group');
      clickButton('Add ingredient group');
      const [first, second] = component.form.editedIngredientGroups();
      typeInto(`#ingredient-group-title-${first.key}`, 'For the cake');
      typeInto(`#ingredient-group-title-${second.key}`, 'For the streusel');

      // Grouped, so the toolbar has no "Add ingredient" of its own: each group's is the only one, and the second is second.
      const addToSecond = Array.from(root().querySelectorAll<HTMLButtonElement>('button')).filter(
        (button) => button.textContent?.trim() === 'Add ingredient',
      )[1];
      addToSecond.click();
      harness.detectChanges();
      const rowKey = component.form.editedIngredientGroups()[1].ingredients[0].key;
      typeInto(`#row-quantity-${rowKey}`, '3');
      typeInto(`#row-unit-${rowKey}`, 'tbsp');
      typeInto(`#row-ingredient-${rowKey}`, 'demerara sugar');

      // Navigate back to the first group: the second is now scrolled away from, not unmounted.
      const navLinks = Array.from(root().querySelectorAll<HTMLAnchorElement>('nav[aria-label="Ingredient groups"] a'));
      expect(navLinks.length).toBe(2);
      navLinks[0].click();
      harness.detectChanges();
      expect(navLinks[0].getAttribute('aria-current')).toBe('true');
      expect(root().querySelector(`#row-ingredient-${rowKey}`))
        .withContext('still rendered')
        .toBeTruthy();

      // Still dirty, and the pill says so.
      expect(component.isDirty()).toBeTrue();
      expect(root().querySelector('.dirty-indicator')?.textContent).toContain('Unsaved changes');

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      const groups = request.ingredientGroups as IngredientGroupInput[];
      expect(groups.map((group) => group.title)).toEqual(['For the cake', 'For the streusel']);
      expect(groups[0].ingredients).toEqual([]);
      expect(groups[1].ingredients!.map((line) => line.displayText)).toEqual(['3 tbsp demerara sugar']);
    });

    it('opens a recipe that has titled groups showing them, and round-trips them unchanged', async () => {
      const titled: RecipeDetail = {
        ...RECIPE_DETAIL,
        ingredientGroups: [
          {
            id: 'g1',
            title: 'For the crust',
            sortOrder: 0,
            ingredients: [
              {
                id: 'ing1',
                sortOrder: 0,
                displayText: '2 cups flour',
                displayTextSource: 'Creator',
                ingredientNameText: 'flour',
                unitText: 'cups',
                quantity: 2,
                quantityUpper: null,
                measurementUnitId: null,
                ingredientId: null,
                matchStatus: 'NotAttempted',
                preparationNote: null,
                isOptional: false,
                scalingBehavior: 'Proportional',
              },
            ],
          },
          { id: 'g2', title: 'For the filling', sortOrder: 1, ingredients: [] },
        ],
        instructionGroups: [
          {
            id: 'ig1',
            title: 'The day before',
            sortOrder: 0,
            steps: [
              {
                id: 'step1',
                sortOrder: 0,
                text: 'Chill the dough.',
                techniqueId: null,
                durationMinutes: null,
                temperatureValue: null,
                temperatureUnitId: null,
                note: null,
              },
            ],
          },
          { id: 'ig2', title: 'On the day', sortOrder: 1, steps: [] },
        ],
      };

      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: titled });
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: titled });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      selectEditTab(harness, 'Ingredients');
      await harness.fixture.whenStable();
      harness.detectChanges();
      expect(
        Array.from(
          harness.routeNativeElement!.querySelectorAll<HTMLInputElement>('input[id^="ingredient-group-title-"]'),
        ).map((input) => input.value),
      ).toEqual(['For the crust', 'For the filling']);

      selectEditTab(harness, 'Instructions');
      await harness.fixture.whenStable();
      harness.detectChanges();
      expect(component.form.showInstructionGroups()).toBeTrue();
      expect(
        Array.from(harness.routeNativeElement!.querySelectorAll<HTMLInputElement>('input[id^="group-title-"]')).map(
          (input) => input.value,
        ),
      ).toEqual(['The day before', 'On the day']);

      // An edit elsewhere must not flatten or rename anything: both groups go back with their own ids and
      // titles, and the empty second group is still a group.
      component.form.title.set('Renamed');
      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      const submittedIngredients = request.ingredientGroups.value as IngredientGroupInput[];
      const submittedInstructions = request.instructions.value as InstructionGroupInput[];

      expect(submittedIngredients.map((group) => [group.id, group.title])).toEqual([
        ['g1', 'For the crust'],
        ['g2', 'For the filling'],
      ]);
      expect(submittedIngredients[0].ingredients!.map((line) => line.displayText)).toEqual(['2 cups flour']);
      expect(submittedInstructions.map((group) => [group.id, group.title])).toEqual([
        ['ig1', 'The day before'],
        ['ig2', 'On the day'],
      ]);
      expect(submittedInstructions[0].steps!.map((step) => step.text)).toEqual(['Chill the dough.']);
    });

    it('keeps existing steps in the first group when the creator asks for phases', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');

      clickButton(harness, 'Add step');
      const firstGroupKey = component.form.instructionGroups()[0].key;
      const firstStepKey = component.form.instructionGroups()[0].steps[0].key;
      typeInto(harness, `#step-text-${firstStepKey}`, 'Toast the spices.');
      clickButton(harness, 'Add step');
      const secondStepKey = component.form.instructionGroups()[0].steps[1].key;
      typeInto(harness, `#step-text-${secondStepKey}`, 'Add the tomatoes.');

      expect(component.form.showInstructionGroups()).toBeFalse();

      clickButton(harness, 'Add instruction group');

      const groups = component.form.instructionGroups();
      expect(groups.length).toBe(2);
      expect(groups[0].key).toBe(firstGroupKey);
      expect(groups[0].steps.map((step) => step.text)).toEqual(['Toast the spices.', 'Add the tomatoes.']);
      expect(groups[1].steps).toEqual([]);
      expect(component.form.showInstructionGroups()).toBeTrue();

      // The headings are now there to name, empty rather than invented — and the steps are still submitted.
      openInstructionSteps(harness);
      await harness.fixture.whenStable();
      harness.detectChanges();
      const headings = Array.from(
        harness.routeNativeElement!.querySelectorAll<HTMLInputElement>('input[id^="group-title-"]'),
      );
      expect(headings.length).toBe(2);
      expect(headings.map((input) => input.value)).toEqual(['', '']);
    });
  });

  /**
   * The nav down the side of the Instructions tab — the same `CpAnchorNavComponent` the ingredient editor
   * renders, over a list that is always rendered in full. It scrolls; it never mounts.
   */
  describe('the instruction group nav', () => {
    const navHost = (harness: RouterTestingHarness) =>
      harness.routeNativeElement!.querySelector<HTMLElement>('cp-anchor-nav.group-nav');

    const navLinks = (harness: RouterTestingHarness) =>
      Array.from(
        harness.routeNativeElement!.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Instruction groups"] a'),
      );

    const clickButton = (harness: RouterTestingHarness, label: string) => {
      const button = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).find(
        (candidate) => candidate.textContent?.trim() === label,
      );
      expect(button).withContext(`the "${label}" button`).toBeTruthy();
      button!.click();
      harness.detectChanges();
    };

    const typeInto = (harness: RouterTestingHarness, selector: string, value: string) => {
      const field = harness.routeNativeElement!.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
      expect(field).withContext(selector).toBeTruthy();
      field!.value = value;
      field!.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };

    /** Two phases, one named and one not, with different numbers of steps. */
    async function twoPhases(recipeService: ReturnType<typeof recipeServiceSpy>) {
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');

      clickButton(harness, 'Add step');
      const firstKey = component.form.instructionGroups()[0].key;
      typeInto(harness, `#step-text-${component.form.instructionGroups()[0].steps[0].key}`, 'Toast the spices.');
      clickButton(harness, 'Add instruction group');
      // The first phase was there before it had a name to show, so its heading is closed until it is opened.
      openInstructionSteps(harness);
      typeInto(harness, `#group-title-${firstKey}`, 'The day before');

      const secondKey = component.form.instructionGroups()[1].key;
      const addSteps = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).filter(
        (button) => button.textContent?.trim() === 'Add step',
      );
      // Grouped, so the toolbar has no "Add step" of its own: each group's is the only one, and the second is second.
      addSteps[1].click();
      harness.detectChanges();

      return { harness, component, firstKey, secondKey };
    }

    it('lists every instruction group, named and counted, and is the shared nav rather than a local copy', async () => {
      const { harness } = await twoPhases(recipeServiceSpy());

      expect(navLinks(harness).map((link) => link.querySelector('.label')?.textContent?.trim())).toEqual([
        'The day before',
        'Group 2 (untitled)',
      ]);
      expect(navLinks(harness).map((link) => link.querySelector('.detail')?.textContent?.trim())).toEqual([
        '1 step',
        '1 step',
      ]);

      // One implementation for both tabs: this nav is CpAnchorNavComponent, exactly as the ingredient editor's
      // is, so neither can drift into a nav of its own.
      expect(navHost(harness)).withContext('rendered by CpAnchorNavComponent').toBeTruthy();
      expect(navLinks(harness)[0].closest('cp-anchor-nav')).toBe(navHost(harness));

      // Ordinary navigation, not a tablist: tabbable in order, and every href names a group that exists.
      expect(navLinks(harness).some((link) => link.hasAttribute('tabindex'))).toBeFalse();
      for (const link of navLinks(harness)) {
        expect(harness.routeNativeElement!.querySelector(link.getAttribute('href')!.replace('#', '#')))
          .withContext(link.getAttribute('href')!)
          .toBeTruthy();
      }
    });

    it('reaches every group: each item scrolls to its own group and focuses its heading', async () => {
      const { harness, firstKey, secondKey } = await twoPhases(recipeServiceSpy());
      const scrollSpy = spyOn(Element.prototype, 'scrollIntoView');

      for (const [index, key] of [firstKey, secondKey].entries()) {
        navLinks(harness)[index].click();
        harness.detectChanges();

        expect((scrollSpy.calls.mostRecent().object as Element).id)
          .withContext(`group ${index + 1}`)
          .toBe(`instruction-group-${key}`);
        expect(document.activeElement)
          .withContext(`group ${index + 1} heading`)
          .toBe(harness.routeNativeElement!.querySelector(`#group-title-${key}`));
        expect(navLinks(harness)[index].getAttribute('aria-current')).toBe('true');
      }

      expect(navLinks(harness).filter((link) => link.getAttribute('aria-current') === 'true').length).toBe(1);
    });

    it('counts a step edited in a group navigated away from: still lights the pill and still submits', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component, secondKey } = await twoPhases(recipeService);

      component.form.title.set('Chili');
      const stepKey = component.form.instructionGroups()[1].steps[0].key;
      typeInto(harness, `#step-text-${stepKey}`, 'Simmer for an hour.');
      typeInto(harness, `#group-title-${secondKey}`, 'On the day');

      // Jump back to the first phase: the second is scrolled away from, not unmounted.
      navLinks(harness)[0].click();
      harness.detectChanges();
      expect(harness.routeNativeElement!.querySelector(`#step-text-${stepKey}`))
        .withContext('still rendered')
        .toBeTruthy();

      expect(component.isDirty()).toBeTrue();
      expect(harness.routeNativeElement!.querySelector('.dirty-indicator')?.textContent).toContain('Unsaved changes');

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      const groups = request.instructions as InstructionGroupInput[];
      expect(groups.map((group) => group.title)).toEqual(['The day before', 'On the day']);
      expect(groups[1].steps!.map((step) => step.text)).toEqual(['Simmer for an hour.']);
    });

    it('renders no nav for a method with no phases, nor for a single one', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');

      expect(navHost(harness)).withContext('nothing written yet').toBeNull();

      clickButton(harness, 'Add step');
      expect(component.form.instructionGroups().length).toBe(1);
      expect(navHost(harness)).withContext('one ungrouped method').toBeNull();

      clickButton(harness, 'Add instruction group');
      expect(navLinks(harness).length).toBe(2);
    });

    it('keeps the toolbar on screen under the topbar on a wide editor, and not on a phone', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      const root = harness.routeNativeElement!;
      root.style.setProperty('--cp-topbar-height', '4.25rem');
      const toolbar = () => root.querySelector<HTMLElement>('.toolbar')!;

      root.style.width = '60rem';
      harness.detectChanges();
      expect(getComputedStyle(toolbar()).position).toBe('sticky');
      // On a window large enough for the page body to scroll on its own, the topbar is outside that box.
      const bodyScrolls = window.matchMedia('(min-width: 901px) and (min-height: 40rem)').matches;
      expect(getComputedStyle(toolbar()).top).toBe(bodyScrolls ? '0px' : `${4.25 * 16}px`);

      root.style.width = '30rem';
      harness.detectChanges();
      expect(getComputedStyle(toolbar()).position).toBe('static');
    });

    it('offers one "Add step" at a time: the toolbar one while empty, then one beneath the last step of each phase', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      const root = harness.routeNativeElement!;
      const addSteps = () =>
        Array.from(root.querySelectorAll<HTMLButtonElement>('button')).filter(
          (button) => button.textContent?.trim() === 'Add step',
        );

      expect(addSteps().length).withContext('before anything is added').toBe(1);
      expect(root.querySelector('.toolbar')!.contains(addSteps()[0])).toBeTrue();

      clickButton(harness, 'Add step');
      clickButton(harness, 'Add step');
      expect(addSteps().length).withContext('a single list: just the one').toBe(1);
      expect(root.querySelector('.toolbar')!.contains(addSteps()[0]))
        .withContext('no longer in the toolbar')
        .toBeFalse();
      const steps = root.querySelectorAll('.step');
      expect(steps.length).toBe(2);
      expect(steps[steps.length - 1].compareDocumentPosition(addSteps()[0]) & Node.DOCUMENT_POSITION_FOLLOWING)
        .withContext('beneath the last step')
        .toBeTruthy();

      clickButton(harness, 'Add instruction group');
      expect(addSteps().length).withContext('two phases: one beneath each').toBe(2);
      expect(
        addSteps().every((button) => !harness.routeNativeElement!.querySelector('.toolbar')!.contains(button)),
      ).toBeTrue();
    });

    // A long method used to mean scrolling back to the top for every new step, then down again to write it.
    it('takes the creator to the step it adds, and to the heading of a phase it adds', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');

      for (let count = 0; count < 3; count += 1) {
        clickButton(harness, 'Add step');
        await harness.fixture.whenStable();
      }
      const steps = component.form.instructionGroups()[0].steps;
      expect(steps.length).toBe(3);
      expect(document.activeElement?.id)
        .withContext('the newest step, not the button')
        .toBe(`step-text-${steps[2].key}`);

      clickButton(harness, 'Add instruction group');
      await harness.fixture.whenStable();
      expect(document.activeElement?.id).toBe(`group-title-${component.form.instructionGroups().at(-1)!.key}`);
    });

    it('offers a note and a duration under the step’s words, and opens each there, moving nothing above it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      const root = harness.routeNativeElement!;
      const key = component.form.instructionGroups()[0].steps[0].key;
      // Measured from the page's own top, not the window's: focusing what opens may scroll the window, which moves
      // everything and nothing.
      const page = () => root.getBoundingClientRect().top;
      const top = (selector: string) => root.querySelector(selector)!.getBoundingClientRect().top - page();
      const bottom = (selector: string) => root.querySelector(selector)!.getBoundingClientRect().bottom - page();
      const noteOffer = 'button[aria-label="Add a note to step 1"]';
      const durationOffer = 'button[aria-label="Add a duration to step 1"]';

      // Offered, not presented: no empty note box on a step that has no note.
      expect(root.querySelector(`#step-note-${key}`)).toBeNull();
      expect(root.querySelector(`#step-duration-${key}`)).toBeNull();
      expect(top(noteOffer))
        .withContext('the offers are under the words')
        .toBeGreaterThanOrEqual(bottom(`#step-text-${key}`) - 1);
      const textTop = top(`#step-text-${key}`);

      root.querySelector<HTMLButtonElement>(noteOffer)!.click();
      harness.detectChanges();
      expect(top(`#step-note-${key}`)).toBeGreaterThanOrEqual(bottom(`#step-text-${key}`) - 1);
      expect(top(`#step-text-${key}`))
        .withContext('nothing above the note moved')
        .toBe(textTop);
      expect(root.querySelector(noteOffer)).withContext('its offer has gone').toBeNull();
      const noteTop = top(`#step-note-${key}`);

      root.querySelector<HTMLButtonElement>(durationOffer)!.click();
      harness.detectChanges();
      // After the note, not between the text and the note, and nothing above it pushed.
      expect(top(`#step-duration-${key}`)).toBeGreaterThanOrEqual(bottom(`#step-note-${key}`) - 1);
      expect(top(`#step-text-${key}`)).toBe(textTop);
      expect(top(`#step-note-${key}`)).toBe(noteTop);
      expect(root.querySelector(durationOffer)).toBeNull();
      expect(root.querySelector('.step-offers')).withContext('nothing left to offer').toBeNull();
    });

    it('puts an opened note away again: an empty one at once, with "+ Note" back and focus on it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      const root = harness.routeNativeElement!;
      const key = component.form.instructionGroups()[0].steps[0].key;
      const noteOffer = 'button[aria-label="Add a note to step 1"]';

      root.querySelector<HTMLButtonElement>(noteOffer)!.click();
      harness.detectChanges();
      expect(root.querySelector(`#step-note-${key}`)).not.toBeNull();

      root.querySelector<HTMLButtonElement>('button[aria-label="Remove the note from step 1"]')!.click();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(confirmService.confirm).not.toHaveBeenCalled();
      expect(root.querySelector(`#step-note-${key}`)).toBeNull();
      expect(root.querySelector('button[aria-label="Remove the note from step 1"]')).toBeNull();
      const offer = root.querySelector<HTMLButtonElement>(noteOffer)!;
      expect(offer).not.toBeNull();
      expect(document.activeElement).toBe(offer);
    });

    it('asks before taking away a note with words in it, and keeps it when the creator says to', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      const root = harness.routeNativeElement!;
      const key = component.form.instructionGroups()[0].steps[0].key;
      const step = () => component.form.instructionGroups()[0].steps[0];
      const remove = () =>
        root.querySelector<HTMLButtonElement>('button[aria-label="Remove the note from step 1"]')!.click();

      root.querySelector<HTMLButtonElement>('button[aria-label="Add a note to step 1"]')!.click();
      harness.detectChanges();
      // A new field's first write of its empty value is a microtask; typing waits for it, as a creator does.
      await harness.fixture.whenStable();
      const note = root.querySelector<HTMLInputElement>(`#step-note-${key}`)!;
      note.value = 'Make sure the bowl is dry.';
      note.dispatchEvent(new Event('input'));
      harness.detectChanges();
      expect(step().note).toBe('Make sure the bowl is dry.');

      // Kept: asked, answered no, and nothing changed.
      remove();
      expect(confirmService.confirm).toHaveBeenCalledTimes(1);
      confirmService.answer(false);
      await harness.fixture.whenStable();
      harness.detectChanges();
      expect(root.querySelector<HTMLInputElement>(`#step-note-${key}`)!.value).toBe('Make sure the bowl is dry.');
      expect(step().note).toBe('Make sure the bowl is dry.');

      // Removed: its words go with the field, so the next save does not write them back.
      remove();
      confirmService.answer(true);
      await harness.fixture.whenStable();
      harness.detectChanges();
      expect(root.querySelector(`#step-note-${key}`)).toBeNull();
      expect(step().note).toBe('');
      expect(root.querySelector('button[aria-label="Add a note to step 1"]')).not.toBeNull();
    });

    it('reads as a numbered list: the number before the words, move and remove level with them at the right', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      const root = harness.routeNativeElement!;
      root.style.width = '80rem';
      harness.detectChanges();
      // The field wires required onto its control after it renders.
      await harness.fixture.whenStable();

      const key = component.form.instructionGroups()[0].steps[0].key;
      const rect = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
      const step = rect('.step');
      const text = rect(`#step-text-${key}`);
      const controls = rect('.step-controls');

      // The number is the ruled list's own, drawn in the margin from a counter; "Step 1" is what a screen reader
      // hears, as the text's own label.
      const stepElement = root.querySelector<HTMLElement>('.step')!;
      expect(getComputedStyle(stepElement, '::before').content).toBe('counter(cp-ruled)');
      expect(root.querySelector('cp-sheet ol[cpRuledList]'))
        .withContext('on a sheet, ruled like a method')
        .toBeTruthy();
      expect(root.querySelector(`label[for="step-text-${key}"]`)?.textContent).toContain('Step 1');
      expect(root.querySelector(`#step-text-${key}`)!.getAttribute('aria-required')).toBe('true');

      expect(parseFloat(getComputedStyle(stepElement).paddingInlineStart))
        .withContext('room in the margin for the number before the words')
        .toBeGreaterThan(0);
      expect(controls.left)
        .withContext('the controls after the words')
        .toBeGreaterThanOrEqual(text.right - 1);
      expect(Math.abs(controls.top - text.top))
        .withContext('level with the first line')
        .toBeLessThan(4);
      expect(step.right - controls.right)
        .withContext('at the right edge')
        .toBeLessThan(2);
      // Quiet: a bin, named for the step it acts on — never a red "Remove step" button.
      expect(
        root.querySelector('button[aria-label="Remove step 1"] cp-icon[aria-hidden="true"]')?.getAttribute('data-name'),
      ).toBe('trash');
      // Moved by its handle, at the start of its line, rather than by an up and a down button at the end of it.
      expect(root.querySelector(`#step-handle-${key}`)?.getAttribute('aria-label')).toBe('Move step 1');
      expect(root.querySelector('button[aria-label="Move step 1 up"]')).toBeNull();
      expect(rect(`#step-handle-${key}`).right).toBeLessThanOrEqual(text.left);

      // Narrow — a phone, or 200% zoom: the words keep the width, and the controls go under them.
      root.style.width = '24rem';
      harness.detectChanges();
      const narrowText = rect(`#step-text-${key}`);
      expect(rect('.step-controls').top).toBeGreaterThanOrEqual(narrowText.bottom - 1);
      expect(root.scrollWidth)
        .withContext('nothing spills sideways')
        .toBeLessThanOrEqual(root.clientWidth + 1);
    });

    it('moves a step with its handle’s arrow keys and says where it went', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      clickButton(harness, 'Add step');
      const root = harness.routeNativeElement!;
      const [first, second] = component.form.instructionGroups()[0].steps;

      const handle = root.querySelector<HTMLButtonElement>(`#step-handle-${first.key}`)!;
      expect(document.getElementById(handle.getAttribute('aria-describedby')!)?.textContent).toContain('arrow keys');
      const press = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      handle.dispatchEvent(press);
      harness.detectChanges();

      expect(press.defaultPrevented).toBeTrue();
      expect(component.form.instructionGroups()[0].steps.map((step) => step.key)).toEqual([second.key, first.key]);
      expect(root.textContent).toContain('Moved step to position 2 of 2.');
    });

    it('asks before removing a step with words in it, and removes an empty one at once', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');
      clickButton(harness, 'Add step');
      const root = harness.routeNativeElement!;
      const [first] = component.form.instructionGroups()[0].steps;
      typeInto(harness, `#step-text-${first.key}`, 'Preheat the oven.');

      root.querySelector<HTMLButtonElement>('button[aria-label="Remove step 1"]')!.click();
      await harness.fixture.whenStable();
      expect(confirmService.isOpen).withContext('a written step asks first').toBeTrue();
      confirmService.answer(false);
      await harness.fixture.whenStable();
      expect(component.form.instructionGroups()[0].steps.length).withContext('kept on "Keep it"').toBe(2);

      root.querySelector<HTMLButtonElement>('button[aria-label="Remove step 2"]')!.click();
      await harness.fixture.whenStable();
      expect(confirmService.isOpen).withContext('an empty step does not ask').toBeFalse();
      expect(component.form.instructionGroups()[0].steps.map((step) => step.text)).toEqual(['Preheat the oven.']);
    });

    it('draws no sheet until there is a step to put on it, only the sentence that says there are none', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      const root = harness.routeNativeElement!;

      expect(root.textContent).toContain('No instructions yet.');
      expect(root.querySelector('cp-sheet ol[cpRuledList]'))
        .withContext('no empty ruled row under that sentence')
        .toBeNull();

      clickButton(harness, 'Add step');

      expect(root.querySelector('cp-sheet ol[cpRuledList] .step'))
        .withContext('the sheet arrives with its step')
        .toBeTruthy();
      expect(root.textContent).not.toContain('No instructions yet.');
    });

    it('keeps a step open, in the same field, when the server answers a save while it is being written', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      selectEditTab(harness, 'Instructions');
      const root = harness.routeNativeElement!;

      clickButton(harness, 'Add step');
      const key = component.form.instructionGroups()[0].steps[0].key;
      const field = root.querySelector<HTMLTextAreaElement>(`#step-text-${key}`)!;
      field.value = 'Preheat the oven';
      field.dispatchEvent(new Event('input'));
      harness.detectChanges();

      // What a save answers with: the same step, now holding the server's ids.
      component.form.load({
        ...RECIPE_DETAIL,
        instructionGroups: [
          {
            id: 'ig-server',
            title: null,
            sortOrder: 0,
            steps: [
              {
                id: 'step-server',
                sortOrder: 0,
                text: 'Preheat the oven',
                techniqueId: null,
                durationMinutes: null,
                temperatureValue: null,
                temperatureUnitId: null,
                note: null,
              },
            ],
          },
        ],
      });
      harness.detectChanges();

      const step = component.form.instructionGroups()[0].steps[0];
      expect(step.id).withContext('the server’s id is what is sent next time').toBe('step-server');
      expect(step.key).withContext('the screen’s name for the line does not change').toBe(key);
      expect(root.querySelector(`#step-text-${key}`))
        .withContext('the very same field, so focus and caret survive')
        .toBe(field);
    });

    it('gives a step the server’s id for its key when the lists do not line up, as a recipe read afresh does', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      selectEditTab(harness, 'Instructions');

      clickButton(harness, 'Add step');
      clickButton(harness, 'Add step');
      const [first] = component.form.instructionGroups()[0].steps;
      component.form.updateInstructionStep(component.form.instructionGroups()[0].key, first.key, { text: 'One' });

      // Two steps on screen, one written: the server keeps the written one. Matched by the written steps, in order.
      component.form.load({
        ...RECIPE_DETAIL,
        instructionGroups: [
          {
            id: 'ig-server',
            title: null,
            sortOrder: 0,
            steps: [
              {
                id: 'step-server',
                sortOrder: 0,
                text: 'One',
                techniqueId: null,
                durationMinutes: null,
                temperatureValue: null,
                temperatureUnitId: null,
                note: null,
              },
            ],
          },
        ],
      });
      expect(component.form.instructionGroups()[0].steps[0].key).toBe(first.key);
      expect(component.form.instructionGroups()[0].steps.length)
        .withContext('the blank step the save left out is still there to be written')
        .toBe(2);

      // A different number of steps than were written is not guessed at.
      const written = component.form.instructionGroups()[0].steps[0];
      component.form.load({
        ...RECIPE_DETAIL,
        instructionGroups: [
          {
            id: 'ig-server',
            title: null,
            sortOrder: 0,
            steps: ['a', 'b'].map((id, index) => ({
              id,
              sortOrder: index,
              text: id,
              techniqueId: null,
              durationMinutes: null,
              temperatureValue: null,
              temperatureUnitId: null,
              note: null,
            })),
          },
        ],
      });
      expect(component.form.instructionGroups()[0].steps.map((step) => step.key)).toEqual(['a', 'b']);
      expect(written.key).not.toBe('a');
    });

    it('gives the steps the full width when no nav sits beside them, and a gutter when one does', async () => {
      const trackCount = (element: Element) => {
        const value = getComputedStyle(element).gridTemplateColumns;
        return value === 'none' || value === '' ? 0 : value.split(/\s+/).length;
      };

      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      selectEditTab(harness, 'Instructions');
      clickButton(harness, 'Add step');

      const root = harness.routeNativeElement!;
      root.style.width = '80rem';
      harness.detectChanges();

      // No nav, so no gutter: the steps have the width, and a step's own fields are not squeezed into 12rem.
      const layout = () => root.querySelector('.grouped-layout')!;
      expect(navHost(harness)).toBeNull();
      expect(trackCount(layout())).withContext('columns with no nav').toBe(1);
      const groups = root.querySelector('.groups')!;
      expect(groups.getBoundingClientRect().width).toBeGreaterThan(root.getBoundingClientRect().width * 0.8);

      // A second phase brings the nav, and with it the gutter.
      clickButton(harness, 'Add instruction group');
      expect(trackCount(layout())).withContext('columns with a nav').toBe(2);
      expect(getComputedStyle(navHost(harness)!).position).toBe('sticky');
      expect(getComputedStyle(navHost(harness)!.querySelector('ul')!).flexDirection).toBe('column');

      // Narrow — a phone, or 200% zoom. One column, full-size targets, nothing spilling sideways.
      root.style.width = '24rem';
      harness.detectChanges();
      expect(trackCount(layout())).withContext('columns at 24rem').toBe(1);
      expect(getComputedStyle(navHost(harness)!).position).toBe('static');
      for (const link of navLinks(harness)) {
        expect(link.getBoundingClientRect().height).withContext(link.textContent?.trim()).toBeGreaterThanOrEqual(40);
      }
      const limit = root.getBoundingClientRect().right + 1;
      const overflowing = Array.from(root.querySelectorAll('*'))
        .filter((node) => node.getBoundingClientRect().right > limit)
        .map((node) => node.tagName.toLowerCase() + (node.id ? '#' + node.id : ''));
      expect(overflowing).withContext('overflowing the editor at 24rem').toEqual([]);

      expect(component.form.instructionGroups().length).toBe(2);
    });
  });

  describe('unsaved-change detection and leave confirmation', () => {
    it('is not dirty on a fresh create-mode form, becomes dirty on a field edit', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.isDirty()).toBeFalse();
      component.form.title.set('Weeknight Chili');
      expect(component.isDirty()).toBeTrue();
    });

    it('is not dirty right after loading an existing recipe, becomes dirty on a field edit', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(component.isDirty()).toBeFalse();
      component.form.title.set('New Chili');
      expect(component.isDirty()).toBeTrue();
    });

    it('becomes dirty from an instruction edit', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.isDirty()).toBeFalse();
      component.form.addInstructionGroup();
      expect(component.isDirty()).toBeTrue();
    });

    it('becomes dirty from an ingredient edit', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.isDirty()).toBeFalse();
      component.form.editedIngredientGroups.set([
        editableGroup({ ingredients: [editableRow({ displayText: 'Salt' })] }),
      ]);
      expect(component.isDirty()).toBeTrue();
    });

    it('lights the "Unsaved changes" pill for an ingredient-only edit', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      harness.detectChanges();
      expect(harness.routeNativeElement?.querySelector('.dirty-indicator')).toBeFalsy();

      component.form.editedIngredientGroups.set([
        editableGroup({ ingredients: [editableRow({ displayText: 'Salt' })] }),
      ]);
      harness.detectChanges();

      const pill = harness.routeNativeElement?.querySelector('.dirty-indicator');
      expect(pill?.textContent).toContain('Unsaved changes');
    });

    /**
     * One Save writes all three tabs, so the pill has to light for an edit in any of them — the property the
     * split most easily breaks, since each tab is its own panel and two of them are not even mounted at load.
     */
    it('lights the "Unsaved changes" pill for an edit made in each of the three form tabs', async () => {
      const pillText = (harness: RouterTestingHarness) =>
        harness.routeNativeElement?.querySelector('.dirty-indicator')?.textContent ?? null;

      // General — typed into the real control, in the tab that is showing at load.
      {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        expect(pillText(harness)).withContext('General, before the edit').toBeNull();

        const title = harness.routeNativeElement!.querySelector<HTMLInputElement>('#recipe-title')!;
        title.value = 'Weeknight chili, again';
        title.dispatchEvent(new Event('input'));
        harness.detectChanges();

        expect(component.isDirty()).withContext('General').toBeTrue();
        expect(pillText(harness)).withContext('General').toContain('Unsaved changes');
      }

      // Ingredients — a row added and typed into through the child editor's own inputs.
      {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        selectEditTab(harness, 'Ingredients');
        expect(pillText(harness)).withContext('Ingredients, before the edit').toBeNull();

        const addGroup = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).find(
          (button) => button.textContent?.trim() === 'Add ingredient group',
        )!;
        addGroup.click();
        harness.detectChanges();
        const addRow = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('button')).find(
          (button) => button.textContent?.trim() === 'Add ingredient',
        )!;
        addRow.click();
        harness.detectChanges();

        const rowKey = component.form.editedIngredientGroups()[0].ingredients[0].key;
        const ingredient = harness.routeNativeElement!.querySelector<HTMLInputElement>(`#row-ingredient-${rowKey}`)!;
        ingredient.value = 'flaky sea salt';
        ingredient.dispatchEvent(new Event('input'));
        harness.detectChanges();

        expect(component.isDirty()).withContext('Ingredients').toBeTrue();
        expect(pillText(harness)).withContext('Ingredients').toContain('Unsaved changes');
      }

      // Instructions — a step added and typed into, in a tab that was not mounted when the editor loaded.
      {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        selectEditTab(harness, 'Instructions');
        expect(pillText(harness)).withContext('Instructions, before the edit').toBeNull();

        component.form.addInstructionGroup();
        harness.detectChanges();
        const groupKey = component.form.instructionGroups()[0].key;
        component.form.addInstructionStep(groupKey);
        harness.detectChanges();
        openInstructionSteps(harness);

        const stepKey = component.form.instructionGroups()[0].steps[0].key;
        const step = harness.routeNativeElement!.querySelector<HTMLTextAreaElement>(`#step-text-${stepKey}`);
        expect(step).withContext('the new step textarea').toBeTruthy();
        step!.value = 'Toast the spices.';
        step!.dispatchEvent(new Event('input'));
        harness.detectChanges();

        expect(component.isDirty()).withContext('Instructions').toBeTrue();
        expect(pillText(harness)).withContext('Instructions').toContain('Unsaved changes');
      }
    });

    it('blocks a real router navigation when only an ingredient edit is unsaved, until the user confirms discarding', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      component.form.editedIngredientGroups.set([
        editableGroup({ ingredients: [editableRow({ displayText: 'Salt' })] }),
      ]);

      const navPromise = harness.navigateByUrl('/cozy-fall/elsewhere');
      await waitUntil(() => confirmService.isOpen);
      harness.detectChanges();

      expect(confirmService.isOpen).toBeTrue();
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/new');

      confirmService.answer(true);
      await navPromise;
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/elsewhere');
    });

    it('clears dirty state after a successful update with only an ingredient edit', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...RECIPE_DETAIL, concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.editedIngredientGroups.set([
        editableGroup({ ingredients: [editableRow({ displayText: 'Salt' })] }),
      ]);
      expect(component.isDirty()).toBeTrue();
      await component.save();

      expect(component.isDirty()).toBeFalse();
    });

    it('is dirty while typing an uncommitted tag, independent of the saved baseline', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      expect(component.isDirty()).toBeFalse();
      component.form.newTagText.set('vegetarian');
      expect(component.isDirty()).toBeTrue();
      component.form.newTagText.set('');
      expect(component.isDirty()).toBeFalse();
    });

    it('clears dirty state after a successful create, right before navigating away', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      expect(component.isDirty()).toBeTrue();
      await component.save();

      expect(component.isDirty()).toBeFalse();
    });

    it('clears dirty state after a successful update', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...RECIPE_DETAIL, title: 'New Chili', concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      expect(component.isDirty()).toBeTrue();
      await component.save();

      expect(component.isDirty()).toBeFalse();
    });

    it('stays dirty after a validation_failed, unavailable, or forbidden save failure', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      for (const status of ['validation_failed', 'unavailable', 'forbidden'] as const) {
        component.form.title.set(`Chili (${status})`);
        recipeService.updateRecipe.and.resolveTo(
          status === 'validation_failed' ? { status, fieldErrors: {} } : { status },
        );
        await component.save();
        expect(component.isDirty()).withContext(status).toBeTrue();
      }
    });

    it('stays dirty immediately after a conflict save, and only clears once reloadAfterConflict is confirmed and completes', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'conflict' });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      await component.save();
      expect(component.isDirty()).toBeTrue();

      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: { ...RECIPE_DETAIL, title: 'Server Chili', concurrencyToken: 'AAAAAAAAB9Z=' },
      });
      // reloadAfterConflict() discards the local edit, so — same as any other way of losing unsaved
      // work — it awaits confirmDiscardIfDirty() first rather than reloading synchronously.
      const reloadPromise = component.reloadAfterConflict();
      expect(confirmService.isOpen).toBeTrue();
      confirmService.answer(true);
      await reloadPromise;

      expect(component.isDirty()).toBeFalse();
    });

    it('leaves the form untouched if the user declines to discard when reloading after a conflict', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'conflict' });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.title.set('New Chili');
      await component.save();

      const reloadPromise = component.reloadAfterConflict();
      confirmService.answer(false);
      await reloadPromise;

      expect(recipeService.getRecipeDetail).toHaveBeenCalledTimes(1); // only the initial load — no reload fetch
      expect(component.form.title()).toBe('New Chili');
    });

    describe('confirmDiscardIfDirty', () => {
      it('resolves true immediately when the form is clean', async () => {
        const recipeService = recipeServiceSpy();
        const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

        await expectAsync(component.confirmDiscardIfDirty()).toBeResolvedTo(true);

        // Nothing to lose, so nothing to ask about: a clean form must not raise a modal at all.
        expect(confirmService.confirm).not.toHaveBeenCalled();
      });

      it('asks for a confirmation and resolves once it is answered when dirty', async () => {
        const recipeService = recipeServiceSpy();
        const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        component.form.title.set('Weeknight Chili');

        const pending = component.confirmDiscardIfDirty();
        expect(confirmService.isOpen).toBeTrue();

        confirmService.answer(true);
        await expectAsync(pending).toBeResolvedTo(true);
        expect(confirmService.isOpen).toBeFalse();
      });

      it('names the destructive action rather than asking the creator to agree to "OK"', async () => {
        const recipeService = recipeServiceSpy();
        const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        component.form.title.set('Weeknight Chili');

        void component.confirmDiscardIfDirty();

        // The wording is the whole safety mechanism of a discard prompt, so it is pinned rather than left to
        // whatever a future edit makes it.
        expect(confirmService.confirm).toHaveBeenCalledWith(
          jasmine.objectContaining({ confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', tone: 'danger' }),
        );

        confirmService.answer(false);
      });

      it('answering "keep editing" leaves the form untouched', async () => {
        const recipeService = recipeServiceSpy();
        const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        component.form.title.set('Weeknight Chili');

        const pending = component.confirmDiscardIfDirty();
        confirmService.answer(false);

        await expectAsync(pending).toBeResolvedTo(false);
        expect(component.form.title()).toBe('Weeknight Chili');
      });

      it('answers two concurrent attempts with one dialog rather than stacking a second', async () => {
        const recipeService = recipeServiceSpy();
        const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        component.form.title.set('Weeknight Chili');

        const first = component.confirmDiscardIfDirty();
        const second = component.confirmDiscardIfDirty();

        // One modal, one question, one answer for both callers. SweetAlert2 permits only one popup at a time,
        // and a second `fire()` would silently dismiss the first — so sharing the pending promise is what keeps
        // the two navigation attempts from disagreeing about what the creator said.
        expect(confirmService.confirm).toHaveBeenCalledTimes(1);

        confirmService.answer(true);
        await expectAsync(first).toBeResolvedTo(true);
        await expectAsync(second).toBeResolvedTo(true);
      });

      it('asks again on the next attempt once a confirmation has been answered', async () => {
        const recipeService = recipeServiceSpy();
        const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);
        component.form.title.set('Weeknight Chili');

        const first = component.confirmDiscardIfDirty();
        confirmService.answer(false);
        await expectAsync(first).toBeResolvedTo(false);

        // The shared promise must be released when it settles, or "keep editing" would answer every later
        // attempt too and the creator could never leave.
        void component.confirmDiscardIfDirty();
        expect(confirmService.confirm).toHaveBeenCalledTimes(2);
        confirmService.answer(false);
      });
    });

    it('prevents an unload (tab close/refresh) while dirty, does nothing while clean', async () => {
      // Actually firing a real 'beforeunload' event on `window` makes a real browser (this suite runs
      // under real Chrome, not jsdom) treat the page as navigating away, which disconnects Karma's
      // socket ("Some of your tests did a full page reload!") — so this intercepts the handler the
      // component registers instead of dispatching a genuine event through the DOM.
      const addEventListenerSpy = spyOn(window, 'addEventListener').and.callThrough();
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      const registration = addEventListenerSpy.calls.allArgs().find(([type]) => type === 'beforeunload');
      const handler = registration?.[1] as (event: BeforeUnloadEvent) => void;
      expect(handler).toBeTruthy();

      const cleanEvent = {
        preventDefault: jasmine.createSpy('preventDefault'),
        returnValue: '',
      } as unknown as BeforeUnloadEvent;
      handler(cleanEvent);
      expect(cleanEvent.preventDefault).not.toHaveBeenCalled();

      component.form.title.set('Weeknight Chili');
      const dirtyEvent = {
        preventDefault: jasmine.createSpy('preventDefault'),
        returnValue: '',
      } as unknown as BeforeUnloadEvent;
      handler(dirtyEvent);
      expect(dirtyEvent.preventDefault).toHaveBeenCalled();
    });

    it('blocks a real router navigation while dirty until the user confirms discarding, then proceeds', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      component.form.title.set('Weeknight Chili');

      const navPromise = harness.navigateByUrl('/cozy-fall/elsewhere');
      // The router resolves canDeactivate through several internal async hops (and at least one
      // macrotask, not just microtasks) before our guard's pending promise is reachable from here —
      // poll with real delays rather than guessing a fixed number of Promise.resolve() ticks.
      await waitUntil(() => confirmService.isOpen);
      harness.detectChanges();

      expect(confirmService.isOpen).toBeTrue();
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/new');

      confirmService.answer(true);

      await navPromise;
      expect(TestBed.inject(Router).url).toBe('/cozy-fall/elsewhere');
    });

    it('allows a real router navigation immediately, with no dialog, when the form is clean', async () => {
      const recipeService = recipeServiceSpy();
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeService);

      await harness.navigateByUrl('/cozy-fall/elsewhere');

      expect(TestBed.inject(Router).url).toBe('/cozy-fall/elsewhere');
    });

    it('still navigates to the newly created recipe on save success — the guard does not deadlock its own post-create redirect', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      await component.save();

      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/new-id');
    });
  });

  describe('archiving and bringing back', () => {
    const ARCHIVED: RecipeDetail = { ...RECIPE_DETAIL, status: 'Archived', concurrencyToken: 'AAAAAAAAB9Z=' };

    function archiveButton(root: HTMLElement): HTMLButtonElement | undefined {
      return Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Archive'));
    }

    function bringBackButton(root: HTMLElement): HTMLButtonElement | undefined {
      return Array.from(root.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Bring it back'),
      );
    }

    function saveButton(root: HTMLElement): HTMLButtonElement | undefined {
      return Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Save');
    }

    /** Loads a recipe, answers the confirmation with `agree`, and returns once the command has settled. */
    async function loaded(recipe: RecipeDetail, role: WorkspaceRole | null = 'Editor') {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe });
      const confirm = confirmServiceStub();
      const harness = await createHarness('/cozy-fall/recipes/r1', recipeService, confirm, role);
      await waitUntil(() => harness.component.loadState().status === 'ready');
      harness.harness.detectChanges();

      return { ...harness, recipeService, confirm };
    }

    it('offers archiving to an Editor, and not to a Contributor', async () => {
      const editor = await loaded(RECIPE_DETAIL, 'Editor');
      expect(archiveButton(editor.harness.routeNativeElement!)).toBeTruthy();

      const contributor = await loaded(RECIPE_DETAIL, 'Contributor');
      expect(archiveButton(contributor.harness.routeNativeElement!)).toBeUndefined();

      const unknownRole = await loaded(RECIPE_DETAIL, null);
      expect(archiveButton(unknownRole.harness.routeNativeElement!)).toBeUndefined();
    });

    it('asks first, and the question never says the recipe is deleted', async () => {
      const { component, confirm } = await loaded(RECIPE_DETAIL);

      const command = component.setArchived(true);
      await waitUntil(() => confirm.isOpen);

      const question = confirm.confirm.calls.mostRecent().args[0] as {
        title: string;
        message: string;
        confirmLabel: string;
        cancelLabel: string;
        tone: string;
      };
      expect(question.title).toBe('Archive this recipe?');
      expect(question.message).toContain('nothing is deleted');
      expect(question.message).toContain('bring it back');
      expect(question.message).toContain('filter for Archived');
      expect(question.confirmLabel).toBe('Archive recipe');
      expect(question.cancelLabel).toBe('Keep it active');

      // Archiving is reversible and destroys nothing, so it is not dressed as a destructive action. The word
      // "deleted" appears only in the sentence denying it.
      expect(question.tone).toBe('neutral');
      expect(`${question.title} ${question.message}`).not.toMatch(
        /permanent|for good|cannot be undone|gone forever|delete (this|the) recipe|remove (this|the) recipe/i,
      );

      confirm.answer(false);
      await command;
    });

    it('warns about unsaved edits only when there are some', async () => {
      const clean = await loaded(RECIPE_DETAIL);
      const first = clean.component.setArchived(true);
      await waitUntil(() => clean.confirm.isOpen);
      expect((clean.confirm.confirm.calls.mostRecent().args[0] as { message: string }).message).not.toContain(
        'unsaved edits',
      );
      clean.confirm.answer(false);
      await first;

      const dirty = await loaded(RECIPE_DETAIL);
      dirty.component.form.title.set('Half-written edit');
      const second = dirty.component.setArchived(true);
      await waitUntil(() => dirty.confirm.isOpen);
      expect((dirty.confirm.confirm.calls.mostRecent().args[0] as { message: string }).message).toContain(
        "You won't be able to save them until you bring it back.",
      );
      dirty.confirm.answer(false);
      await second;
    });

    it('archives nothing when the question is declined', async () => {
      const { component, confirm, recipeService } = await loaded(RECIPE_DETAIL);

      const command = component.setArchived(true);
      await waitUntil(() => confirm.isOpen);
      confirm.answer(false);
      await command;

      expect(recipeService.setArchived).not.toHaveBeenCalled();
      expect(component.isArchived()).toBeFalse();
    });

    it('quotes the token, applies the recipe that comes back, and turns editing off', async () => {
      const { harness, component, confirm, recipeService } = await loaded(RECIPE_DETAIL);
      recipeService.setArchived.and.resolveTo({ status: 'updated', recipe: ARCHIVED });

      const command = component.setArchived(true);
      await waitUntil(() => confirm.isOpen);
      confirm.answer(true);
      await command;
      harness.detectChanges();

      expect(recipeService.setArchived).toHaveBeenCalledWith('cozy-fall', 'r1', true, {
        expectedConcurrencyToken: 'AAAAAAAAB9E=',
      });

      expect(component.isArchived()).toBeTrue();
      expect(component.canSave()).toBeFalse();
      expect(saveButton(harness.routeNativeElement!)?.disabled).toBeTrue();

      expect(component.notice()?.text).toContain('Nothing was deleted');
    });

    it('says what is still true in the banner, and offers the way back', async () => {
      const { harness } = await loaded(ARCHIVED);

      const banner = harness.routeNativeElement?.querySelector('#recipe-archived-banner');
      expect(banner?.textContent).toContain('shelved, not deleted');
      expect(banner?.textContent).toContain('Every version, tag and photo is still here');
      expect(banner?.textContent).toContain('filter for Archived');
      expect(bringBackButton(harness.routeNativeElement!)).toBeTruthy();

      // The archive action is gone while it is archived — there is nothing left to archive.
      expect(archiveButton(harness.routeNativeElement!)).toBeUndefined();
    });

    it('explains the unavailable Save by pointing at the banner that says why', async () => {
      const { harness } = await loaded(ARCHIVED);
      const root = harness.routeNativeElement!;
      const save = saveButton(root)!;

      // In the page head with everything else that acts on the whole recipe, and described by a banner that
      // is really on the page: an aria-describedby that points at nothing explains nothing.
      expect(save.closest('cp-page-head')).toBeTruthy();
      expect(save.getAttribute('aria-describedby')).toBe('recipe-archived-banner');
      expect(root.querySelector('#recipe-archived-banner')).toBeTruthy();
      expect(save.getAttribute('title')).toContain('Archived recipes cannot be saved');
    });

    it('shows the banner to a member who cannot bring it back, without offering them the button', async () => {
      const { harness } = await loaded(ARCHIVED, 'Contributor');

      expect(harness.routeNativeElement?.querySelector('#recipe-archived-banner')).toBeTruthy();
      expect(bringBackButton(harness.routeNativeElement!)).toBeUndefined();
    });

    // The form no longer carries a status at all (TESTRUN-005), so there is nothing here that could hold
    // Archived: an edit never sends one, and editorial state moves through a readiness transition. What the
    // form still reads off the recipe is whether it is archived, which the tests above assert through the
    // banner, the disabled save and the absent archive button.
    it('has no status control for an edit to send', async () => {
      const { harness } = await loaded(ARCHIVED);

      expect(harness.routeNativeElement?.querySelector('#recipe-status')).toBeNull();
    });

    it('says the recipe comes back as a Draft before bringing it back', async () => {
      const { component, confirm, recipeService } = await loaded(ARCHIVED);
      recipeService.setArchived.and.resolveTo({ status: 'updated', recipe: RECIPE_DETAIL });

      const command = component.setArchived(false);
      await waitUntil(() => confirm.isOpen);

      const question = confirm.confirm.calls.mostRecent().args[0] as { title: string; message: string };
      expect(question.title).toBe('Bring this recipe back?');
      expect(question.message).toContain('as a Draft');

      confirm.answer(true);
      await command;

      expect(recipeService.setArchived).toHaveBeenCalledWith('cozy-fall', 'r1', false, {
        expectedConcurrencyToken: 'AAAAAAAAB9Z=',
      });
      expect(component.isArchived()).toBeFalse();
      expect(component.canSave()).toBeTrue();
      expect(component.notice()?.text).toContain('as a Draft');
    });

    it('reports a stale token as a conflict that moved nothing, and offers a reload', async () => {
      const { harness, component, confirm, recipeService } = await loaded(RECIPE_DETAIL);
      recipeService.setArchived.and.resolveTo({ status: 'conflict' });

      const command = component.setArchived(true);
      await waitUntil(() => confirm.isOpen);
      confirm.answer(true);
      await command;
      harness.detectChanges();

      expect(component.isArchived()).toBeFalse();
      const alert = harness.routeNativeElement?.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('nothing was moved');
      expect(alert?.textContent).toContain('Reload latest');
    });

    it('names the role on a refusal, because the server has the last word', async () => {
      const { harness, component, confirm, recipeService } = await loaded(RECIPE_DETAIL);
      recipeService.setArchived.and.resolveTo({ status: 'forbidden' });

      const command = component.setArchived(true);
      await waitUntil(() => confirm.isOpen);
      confirm.answer(true);
      await command;
      harness.detectChanges();

      expect(harness.routeNativeElement?.querySelector('[role="alert"]')?.textContent).toContain('Editor role');
    });

    it('offers another attempt after a transient failure', async () => {
      const { harness, component, confirm, recipeService } = await loaded(RECIPE_DETAIL);
      recipeService.setArchived.and.resolveTo({ status: 'unavailable' });

      const command = component.setArchived(true);
      await waitUntil(() => confirm.isOpen);
      confirm.answer(true);
      await command;
      harness.detectChanges();

      expect(harness.routeNativeElement?.querySelector('[role="alert"]')?.textContent).toContain(
        'Check your connection',
      );
      expect(archiveButton(harness.routeNativeElement!)?.disabled).toBeFalse();
    });
  });

  describe('the history drawer', () => {
    async function open() {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      return createHarness('/cozy-fall/recipes/r1', recipeService);
    }

    function historyControl(root: HTMLElement): HTMLButtonElement {
      return root.querySelector('cp-page-head #recipe-history-control') as HTMLButtonElement;
    }

    it('is a control in the page head, not a tab, and mounts nothing until it is opened', async () => {
      const { harness } = await open();
      const root = harness.routeNativeElement!;

      expect(historyControl(root).textContent?.trim()).toBe('History');
      expect(tabButton(root, 'History')).toBeUndefined();
      expect(root.querySelector('cp-recipe-history')).toBeNull();
    });

    it('opens as a wide drawer over the recipe and shows the version history', async () => {
      const { harness } = await open();
      const root = harness.routeNativeElement!;

      historyControl(root).click();
      harness.detectChanges();

      const drawer = toolsDrawer(harness)!;
      expect(drawer.parentElement).toBe(document.body);
      expect(drawer.classList).toContain('wide');
      expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('History');
      expect(drawer.querySelector('cp-recipe-history')).not.toBeNull();
      // The recipe stays in view behind it and cannot be acted on.
      expect(root.closest('[inert]')).toBeTruthy();
    });

    it('closes without asking, and keeps the panel it mounted for the next time', async () => {
      const { harness, component } = await open();
      const root = harness.routeNativeElement!;
      const panel = () => harness.fixture.debugElement.query(By.css('cp-recipe-history'))?.componentInstance;

      historyControl(root).click();
      harness.detectChanges();
      const first = panel();
      expect(first).toBeTruthy();
      component.form.title.set('An unsaved edit');

      component.closeHistory();
      harness.detectChanges();

      expect(toolsDrawer(harness)).toBeNull();
      expect(confirmService.isOpen).toBeFalse();
      expect(component.form.title()).toBe('An unsaved edit');

      // The same panel, not a new one: the history and any comparison are what the creator left.
      historyControl(root).click();
      harness.detectChanges();
      expect(panel()).toBe(first);
    });

    it('is where the test kitchen sends a creator who follows a version to be read', async () => {
      const { harness, component } = await open();

      component.onTestVersionActivated();
      harness.detectChanges();

      expect(component.historyOpen()).toBeTrue();
      expect(toolsDrawer(harness)?.querySelector('cp-recipe-history')).not.toBeNull();
    });

    it('is not offered while a recipe is being created', async () => {
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeServiceSpy());

      expect(harness.routeNativeElement!.querySelector('#recipe-history-control')).toBeNull();
      component.openHistory();
      expect(component.historyOpen()).toBeFalse();
    });
  });

  describe('a version restored from the history panel', () => {
    const restoredRecipe: RecipeDetail = { ...RECIPE_DETAIL, title: 'Chilli', concurrencyToken: 'AAAAAAAAB9Z=' };

    it('re-seeds the form from the response, shuts the history and lands the creator on the content', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');

      component.selectedTabId.set('media');
      component.openHistory();
      expect(component.historyOpen()).toBeTrue();
      component.form.title.set('Half-written edit');
      expect(component.isDirty()).toBeTrue();

      component.onVersionRestored({ recipe: restoredRecipe, fromVersionNumber: 3, newVersionNumber: 9 });
      harness.detectChanges();

      expect(component.form.title()).toBe('Chilli');
      expect(component.selectedTabId()).toBe('general');
      expect(component.historyOpen()).toBeFalse();
      // The restore replaced the form wholesale, so there is nothing unsaved left to warn about.
      expect(component.isDirty()).toBeFalse();
      expect(harness.routeNativeElement?.textContent).toContain('Version 3 restored as version 9.');

      // No second read: the restore answered with the whole recipe.
      expect(recipeService.getRecipeDetail).toHaveBeenCalledTimes(1);
    });

    it('quotes the refreshed token on the next save, not the one the restore consumed', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: restoredRecipe });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');

      component.onVersionRestored({ recipe: restoredRecipe, fromVersionNumber: 3, newVersionNumber: 9 });
      component.form.title.set('Chilli con carne');
      await component.save();

      const request = recipeService.updateRecipe.calls.mostRecent().args[2] as { expectedConcurrencyToken: string };
      expect(request.expectedConcurrencyToken).toBe('AAAAAAAAB9Z=');
    });

    /** A restore that would change nothing writes no version, and saying otherwise would name one that isn't there. */
    it('says no new version was written when the restore changed nothing', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');

      component.onVersionRestored({ recipe: RECIPE_DETAIL, fromVersionNumber: 8, newVersionNumber: null });
      harness.detectChanges();

      const banner = harness.routeNativeElement?.textContent ?? '';
      expect(banner).toContain('no new version was written');
      expect(banner).not.toContain('restored as version');
    });

    it('takes the creator to the copy a duplicate created', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');

      await component.onRecipeDuplicated({ recipe: COPY, fromVersionNumber: 3 });

      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/r2');
    });

    /** The copy was created before the navigation was attempted, so staying must not hide it or repeat it. */
    it('names the copy and links to it when unsaved edits keep the creator here', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const confirm = confirmServiceStub();
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService, confirm);
      await waitUntil(() => component.loadState().status === 'ready');

      component.form.title.set('Half-written edit');
      const followed = component.onRecipeDuplicated({ recipe: COPY, fromVersionNumber: 3 });
      await waitUntil(() => confirm.isOpen);
      confirm.answer(false);
      await followed;
      harness.detectChanges();

      expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/r1');
      expect(component.notice()?.recipeLink?.recipeId).toBe('r2');
      expect(component.isDirty()).toBeTrue();

      const banner = harness.routeNativeElement?.textContent ?? '';
      expect(banner).toContain('Skillet Cornbread — sourdough');
      expect(banner).toContain('a new Draft');

      // A link, never a button that would make a second copy.
      const link = harness.routeNativeElement?.querySelector('a[href="/cozy-fall/recipes/r2"]');
      expect(link?.textContent).toContain('Open Skillet Cornbread — sourdough');
    });

    it('says the recipe is still out of date when the creator declines the reload a conflict asked for', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      const confirm = confirmServiceStub();
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService, confirm);
      await waitUntil(() => component.loadState().status === 'ready');

      component.form.title.set('Half-written edit');
      const reload = component.onHistoryReloadRequested();
      await waitUntil(() => confirm.isOpen);
      confirm.answer(false);
      await reload;
      harness.detectChanges();

      // Keeping the edits means keeping the stale token, so every later restore would be refused the same
      // way — with the same remedy offered. Saying so is what stops that loop.
      expect(component.notice()?.isProblem).toBeTrue();
      expect(harness.routeNativeElement?.textContent).toContain('out of date');
      expect(recipeService.getRecipeDetail).toHaveBeenCalledTimes(1);
    });

    it('drops the restore notice once the creator saves again', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: RECIPE_DETAIL });
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: restoredRecipe });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');

      component.onVersionRestored({ recipe: restoredRecipe, fromVersionNumber: 3, newVersionNumber: 9 });
      await component.save();
      harness.detectChanges();

      expect(component.notice()).toBeNull();
      expect(harness.routeNativeElement?.textContent).not.toContain('restored as version 9');
    });
  });

  /**
   * The apply handshake (7.12c): a calculation preview becomes a recipe diff and is written through the
   * ordinary REC-004 update route — the same token, the same idempotency behaviour, the same history. The
   * panels decide *whether* a result can be applied and prove it in their own specs; these cover what the
   * editor does once one asks.
   */
  describe('applying a calculation', () => {
    const STEP_WITH_TEMPERATURE = {
      id: 's1',
      sortOrder: 0,
      text: 'Bake until golden',
      techniqueId: 't1',
      durationMinutes: 40,
      temperatureValue: 180,
      temperatureUnitId: 'unit-celsius',
      note: 'rotate halfway',
    };

    const SIBLING_STEP = {
      id: 's2',
      sortOrder: 1,
      text: 'Rest before slicing',
      techniqueId: 't2',
      durationMinutes: 10,
      temperatureValue: 74,
      temperatureUnitId: 'unit-celsius',
      note: 'centre should read 74',
    };

    const DETAIL_WITH_STEPS: RecipeDetail = {
      ...RECIPE_DETAIL,
      yieldQuantity: 12,
      yieldUnitId: 'unit-cup',
      currentVersion: {
        id: 'v3',
        versionNumber: 3,
        source: 'CreatorEdit',
        readiness: 'Draft',
        reason: null,
        createdAt: '2026-03-01T00:00:00Z',
      },
      instructionGroups: [{ id: 'g1', title: null, sortOrder: 0, steps: [STEP_WITH_TEMPERATURE, SIBLING_STEP] }],
    };

    const TEMPERATURE_APPLICATION = {
      stepId: 's1',
      stepLabel: 'Step 1 — Bake until golden',
      temperatureValue: 356,
      temperatureUnitId: 'unit-fahrenheit',
      beforeLabel: '180 °C',
      afterLabel: '356 °F',
    };

    const YIELD_APPLICATION = { yieldQuantity: 24, beforeLabel: '12', afterLabel: '24' };

    function updatedDetail(versionNumber: number): RecipeDetail {
      return {
        ...DETAIL_WITH_STEPS,
        concurrencyToken: 'BBBBBBBBB9E=',
        currentVersion: { ...DETAIL_WITH_STEPS.currentVersion!, versionNumber },
      };
    }

    async function loadedEditor() {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: DETAIL_WITH_STEPS });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');
      harness.detectChanges();
      return { harness, component, recipeService };
    }

    // ---- From the drawer ----

    it('applies a calculation raised from a tool in the drawer through the same handshake, and says so in the drawer', async () => {
      const { harness, component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const drawer = openTool(harness, 'Yield & display');
      const tool = harness.fixture.debugElement.query(By.css('cp-recipe-yield-reconciliation')).componentInstance as {
        applyRequested: { emit(value: typeof YIELD_APPLICATION): void };
      };

      // Raised by the tool itself, through its own output: the drawer adds no way round the confirmation.
      tool.applyRequested.emit(YIELD_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      expect(recipeService.updateRecipe).not.toHaveBeenCalled();

      confirmService.answer(true);
      await waitUntil(() => recipeService.updateRecipe.calls.count() === 1);
      await harness.fixture.whenStable();
      harness.detectChanges();

      // The same single write as from anywhere else: the recipe's token, and a new version.
      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.expectedConcurrencyToken).toBe('AAAAAAAAB9E=');
      expect(component.currentVersionNumber()).toBe(4);
      // It was saved, not left in the form: nothing here is an unsaved edit for the guard to ask about.
      expect(component.isDirty()).toBeFalse();

      // The page behind is inert, so the drawer says what happened itself — and stays open on the tool.
      expect(toolsDrawerOf(harness).toolsOpen()).toBeTrue();
      expect(drawer.querySelector('.tool-outcome')?.textContent).toContain('The recipe is now at version 4.');
      expect(drawer.querySelector('.tool-outcome')?.getAttribute('role')).toBe('status');
    });

    it('never leaves one tool’s outcome above another tool, or above the same tool reopened', async () => {
      const { harness, component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const drawer = openTool(harness, 'Yield & display');
      const applying = component.onYieldApplyRequested(YIELD_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;
      harness.detectChanges();
      expect(drawer.querySelector('.tool-outcome')?.textContent).toContain('version 4');

      toolsDrawerOf(harness).chooseTool('scaling');
      harness.detectChanges();
      expect(toolsDrawerOf(harness).toolOutcome()).toBeNull();
      expect(drawer.querySelector('.tool-outcome')?.textContent?.trim()).toBe('');

      // And not when the drawer is shut and opened again on the tool that raised it.
      toolsDrawerOf(harness).chooseTool('yield-display');
      const again = component.onYieldApplyRequested(YIELD_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await again;
      toolsDrawerOf(harness).closeTools();
      harness.detectChanges();
      component.openTools();
      harness.detectChanges();

      expect(toolsDrawerOf(harness).toolOutcome()).toBeNull();
    });

    it('says inside the drawer when an apply raised from it did not happen', async () => {
      const { harness, component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'unavailable' });

      const drawer = openTool(harness, 'Yield & display');
      const applying = component.onYieldApplyRequested(YIELD_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;
      harness.detectChanges();

      expect(toolsDrawerOf(harness).toolOutcome()?.isProblem).toBeTrue();
      expect(drawer.querySelector('.tool-outcome')?.textContent?.trim()).not.toBe('');
      expect(component.currentVersionNumber()).toBe(3);
    });

    it('writes nothing when a calculation raised from the drawer is not confirmed', async () => {
      const { harness, component, recipeService } = await loadedEditor();

      const drawer = openTool(harness, 'Yield & display');
      const tool = harness.fixture.debugElement.query(By.css('cp-recipe-yield-reconciliation')).componentInstance as {
        applyRequested: { emit(value: typeof YIELD_APPLICATION): void };
      };

      tool.applyRequested.emit(YIELD_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(false);
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(recipeService.updateRecipe).not.toHaveBeenCalled();
      expect(component.currentVersionNumber()).toBe(3);
      expect(toolsDrawerOf(harness).toolsOpen()).toBeTrue();
      expect(drawer.querySelector('.tool-outcome')?.textContent?.trim()).toBe('');
    });

    // ---- Success ----

    it('writes one narrow patch through the ordinary update route, quoting the recipe token', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;

      expect(recipeService.updateRecipe).toHaveBeenCalledTimes(1);
      const [slug, recipeId, request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(slug).toBe('cozy-fall');
      expect(recipeId).toBe('r1');
      expect(request.expectedConcurrencyToken).toBe('AAAAAAAAB9E=');
      expect(request.reason).toContain('180 °C → 356 °F');

      // Narrow: every field this patch does not name is left exactly as it is, so one confirmed change
      // writes one version holding only that change.
      expect(Object.keys(request).sort()).toEqual(['expectedConcurrencyToken', 'instructions', 'reason']);
    });

    it('moves only the named step and leaves every sibling exactly as the recipe holds it', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;

      const steps = recipeService.updateRecipe.calls.mostRecent().args[2].instructions.value[0].steps;

      expect(steps[0]).toEqual(
        jasmine.objectContaining({
          id: 's1',
          temperatureValue: 356,
          temperatureUnitId: 'unit-fahrenheit',
          techniqueId: 't1',
          note: 'rotate halfway',
        }),
      );
      expect(steps[1]).toEqual(
        jasmine.objectContaining({
          id: 's2',
          temperatureValue: 74,
          temperatureUnitId: 'unit-celsius',
          techniqueId: 't2',
          note: 'centre should read 74',
        }),
      );
    });

    it('reports the new version and re-seeds the form from the response', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;

      expect(component.notice()?.isProblem).toBeFalse();
      expect(component.notice()?.text).toContain('356 °F');
      expect(component.notice()?.text).toContain('version 4');
      expect(component.currentVersionNumber()).toBe(4);
      // The refreshed token is what the next write must quote.
      expect(component.concurrencyToken()).toBe('BBBBBBBBB9E=');
    });

    it('records a reconciled yield as a patch naming only the yield quantity', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const applying = component.onYieldApplyRequested(YIELD_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;

      const request = recipeService.updateRecipe.calls.mostRecent().args[2];
      expect(Object.keys(request).sort()).toEqual(['expectedConcurrencyToken', 'reason', 'yieldQuantity']);
      expect(request.yieldQuantity).toEqual({ submitted: true, value: 24 });
    });

    // ---- Rejection ----

    it('writes nothing when the confirmation is declined', async () => {
      const { component, recipeService } = await loadedEditor();

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(false);
      await applying;

      expect(recipeService.updateRecipe).not.toHaveBeenCalled();
      expect(component.notice()).toBeNull();
      expect(component.currentVersionNumber()).toBe(3);
    });

    // The confirmation names the change and its consequence, so a creator is never asked a bare "are you sure".
    it('names the change and says a version will be written when it asks', async () => {
      const { component } = await loadedEditor();

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);

      const question = confirmService.confirm.calls.mostRecent().args[0];
      expect(question.message).toContain('180 °C');
      expect(question.message).toContain('356 °F');
      expect(question.message).toContain('new version');
      expect(question.confirmLabel).not.toBe('OK');

      confirmService.answer(false);
      await applying;
    });

    // ---- Conflict ----

    it('reports a conflict as nothing written, and does not retry on its own', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'conflict' });

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;

      expect(recipeService.updateRecipe).toHaveBeenCalledTimes(1);
      expect(component.notice()?.isProblem).toBeTrue();
      expect(component.notice()?.text).toContain('Someone else changed this recipe');
      expect(component.notice()?.text).toContain('nothing was applied');
      // The recipe is untouched: still the version and token it was loaded with.
      expect(component.currentVersionNumber()).toBe(3);
      expect(component.concurrencyToken()).toBe('AAAAAAAAB9E=');
    });

    it('states that nothing was written for every other refusal', async () => {
      for (const status of ['forbidden', 'not_found', 'validation_failed', 'unavailable'] as const) {
        const { component, recipeService } = await loadedEditor();
        recipeService.updateRecipe.and.resolveTo(
          status === 'validation_failed' ? { status, fieldErrors: {} } : { status },
        );

        const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(true);
        await applying;

        expect(component.notice()?.isProblem).toBeTrue();
        expect(component.notice()?.text).toContain('nothing was');
        expect(component.currentVersionNumber()).toBe(3);
      }
    });

    // ---- Replay ----

    // A lost response is the case this exists for: the client retries, the server recognises the key, and
    // the one change stays one version rather than becoming two.
    it('reuses one idempotency key across a retry of the identical apply', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'unavailable' });

      const first = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await first;

      const second = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await second;

      const [firstKey, secondKey] = recipeService.updateRecipe.calls.all().map((call) => call.args[3]);
      expect(firstKey).toBeTruthy();
      expect(secondKey).toBe(firstKey);
    });

    it('treats a replayed response as the one success it is, claiming no second version', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: true });

      const applying = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await applying;

      expect(component.notice()?.isProblem).toBeFalse();
      expect(component.notice()?.text).toContain('version 4');
      expect(component.currentVersionNumber()).toBe(4);
    });

    it('starts a fresh key once the apply has landed, so the next one is its own operation', async () => {
      const { component, recipeService } = await loadedEditor();
      recipeService.updateRecipe.and.resolveTo({ status: 'updated', recipe: updatedDetail(4), replayed: false });

      const first = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await first;

      const second = component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);
      await waitUntil(() => confirmService.isOpen);
      confirmService.answer(true);
      await second;

      const [firstKey, secondKey] = recipeService.updateRecipe.calls.all().map((call) => call.args[3]);
      expect(secondKey).not.toBe(firstKey);
    });

    // ---- Ineligibility ----

    // A narrow patch would write the calculated field and leave the creator's unsaved edits in a form that
    // then contradicts the recipe. The panels disable the control; this is the gate behind it.
    it('refuses to apply while the editor has unsaved changes, without even asking', async () => {
      const { component, recipeService, harness } = await loadedEditor();
      component.form.title.set('Chili, reworked');
      harness.detectChanges();
      expect(component.isDirty()).toBeTrue();

      await component.onTemperatureApplyRequested(TEMPERATURE_APPLICATION);

      expect(confirmService.confirm).not.toHaveBeenCalled();
      expect(recipeService.updateRecipe).not.toHaveBeenCalled();
    });

    /**
     * A converted ingredient amount, recorded on the line it came from.
     *
     * The third apply path, and it goes through the same handshake as the other two — same confirmation, same
     * token, same idempotency key, same one narrow patch. What is particular to it is the wording: the target
     * line is re-derived from its own fields, and only ever because it was already a line the recipe assembled.
     */
    describe('a converted ingredient amount', () => {
      const COMPOSED_LINE: RecipeIngredient = {
        id: 'i1',
        sortOrder: 0,
        displayText: '2 cups flour',
        displayTextSource: 'Composed',
        ingredientNameText: 'flour',
        unitText: 'cups',
        quantity: 2,
        quantityUpper: null,
        measurementUnitId: 'unit-cup',
        ingredientId: 'ref-flour',
        matchStatus: 'Matched',
        preparationNote: 'sifted',
        isOptional: false,
        scalingBehavior: 'Proportional',
      };

      /** The creator's own wording, which nothing may rewrite — here to prove it comes back untouched. */
      const CREATOR_LINE: RecipeIngredient = {
        ...COMPOSED_LINE,
        id: 'i2',
        sortOrder: 1,
        displayText: 'a good pinch of flaky salt',
        displayTextSource: 'Creator',
        ingredientNameText: 'flaky salt',
        unitText: 'pinch',
        quantity: 1,
        measurementUnitId: 'unit-pinch',
        ingredientId: null,
        matchStatus: 'NoMatch',
        preparationNote: null,
      };

      const DETAIL_WITH_LINES: RecipeDetail = {
        ...DETAIL_WITH_STEPS,
        ingredientGroups: [{ id: 'ig1', title: null, sortOrder: 0, ingredients: [COMPOSED_LINE, CREATOR_LINE] }],
      };

      const CONVERSION_APPLICATION = {
        recipeIngredientId: 'i1',
        quantity: 473.18,
        measurementUnitId: 'unit-milliliter',
        unitText: 'milliliter',
        lineLabel: '2 cups flour',
        beforeLabel: '2 cup',
        afterLabel: '473.18 ml',
      };

      async function editorWithLines() {
        const recipeService = recipeServiceSpy();
        recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: DETAIL_WITH_LINES });
        const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
        await waitUntil(() => component.loadState().status === 'ready');
        harness.detectChanges();
        return { harness, component, recipeService };
      }

      it('asks first, then writes one narrow patch quoting the recipe token', async () => {
        const { component, recipeService } = await editorWithLines();
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...DETAIL_WITH_LINES, concurrencyToken: 'BBBBBBBBB9E=' },
          replayed: false,
        });

        const applying = component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);
        await waitUntil(() => confirmService.isOpen);

        // Nothing has been written while the question is on screen.
        expect(recipeService.updateRecipe).not.toHaveBeenCalled();
        confirmService.answer(true);
        await applying;

        expect(recipeService.updateRecipe).toHaveBeenCalledTimes(1);
        const [slug, recipeId, request, key] = recipeService.updateRecipe.calls.mostRecent().args;
        expect(slug).toBe('cozy-fall');
        expect(recipeId).toBe('r1');
        expect(request.expectedConcurrencyToken).toBe('AAAAAAAAB9E=');
        expect(key).toBeTruthy();

        // One field group, and the reason that will appear in the version history.
        expect(Object.keys(request).sort()).toEqual(['expectedConcurrencyToken', 'ingredientGroups', 'reason']);
        expect(request.reason).toContain('2 cup');
      });

      it('moves the named line and re-derives its wording from its own fields', async () => {
        const { component, recipeService } = await editorWithLines();
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...DETAIL_WITH_LINES, concurrencyToken: 'BBBBBBBBB9E=' },
          replayed: false,
        });

        const applying = component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(true);
        await applying;

        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        const [target] = request.ingredientGroups.value![0].ingredients!;

        expect(target.quantity).toBe(473.18);
        expect(target.measurementUnitId).toBe('unit-milliliter');
        expect(target.unitText).toBe('milliliter');
        // Assembled from the line's own fields, in the order the line reads — not invented and not the old text.
        expect(target.displayText).toBe('473.18 milliliter flour, sifted');
        expect(target.displayTextSource).toBe('Composed');
        // Everything the conversion has no business touching comes back as the recipe holds it.
        expect(target.ingredientId).toBe('ref-flour');
        expect(target.preparationNote).toBe('sifted');
        expect(target.scalingBehavior).toBe('Proportional');
      });

      /**
       * `IngredientGroups` is a full replace and the server applies a submitted line wholesale, so a sibling
       * left out — or submitted differently — is a sibling quietly rewritten.
       */
      it('submits every other line exactly as the recipe holds it, wording included', async () => {
        const { component, recipeService } = await editorWithLines();
        recipeService.updateRecipe.and.resolveTo({
          status: 'updated',
          recipe: { ...DETAIL_WITH_LINES, concurrencyToken: 'BBBBBBBBB9E=' },
          replayed: false,
        });

        const applying = component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(true);
        await applying;

        const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
        const sibling = request.ingredientGroups.value![0].ingredients![1];

        expect(sibling).toEqual({
          id: 'i2',
          displayText: 'a good pinch of flaky salt',
          displayTextSource: 'Creator',
          ingredientNameText: 'flaky salt',
          unitText: 'pinch',
          quantity: 1,
          quantityUpper: null,
          measurementUnitId: 'unit-pinch',
          ingredientId: null,
          preparationNote: null,
          isOptional: false,
          scalingBehavior: 'Proportional',
        });
      });

      // The restriction, in one test: no calculation writes to the recipe without an explicit confirmation.
      it('a declined confirmation writes nothing at all', async () => {
        const { component, recipeService } = await editorWithLines();

        const applying = component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(false);
        await applying;

        expect(recipeService.updateRecipe).not.toHaveBeenCalled();
        expect(component.notice()).toBeNull();
        // Still the version and token it loaded with.
        expect(component.currentVersionNumber()).toBe(3);
        expect(component.concurrencyToken()).toBe('AAAAAAAAB9E=');
      });

      it('reuses one idempotency key across a retry of the identical apply', async () => {
        const { component, recipeService } = await editorWithLines();
        recipeService.updateRecipe.and.resolveTo({ status: 'unavailable' });

        const first = component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(true);
        await first;

        const second = component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);
        await waitUntil(() => confirmService.isOpen);
        confirmService.answer(true);
        await second;

        const [firstKey, secondKey] = recipeService.updateRecipe.calls.all().map((call) => call.args[3]);
        expect(firstKey).toBeTruthy();
        expect(secondKey).toBe(firstKey);
      });

      // The editorIsDirty contract, enforced a second time here: the panel refuses, and so does this.
      it('refuses outright while the form holds unsaved edits, without even asking', async () => {
        const { component, recipeService } = await editorWithLines();
        component.form.title.set('Something else');

        await component.onUnitConversionApplyRequested(CONVERSION_APPLICATION);

        expect(confirmService.confirm).not.toHaveBeenCalled();
        expect(recipeService.updateRecipe).not.toHaveBeenCalled();
      });
    });
  });

  /**
   * `Instructions` is a full replace and the server applies a submitted step wholesale, so a field this form
   * omits is a field the next save sets to null. These guard the fields no control here edits.
   */
  describe('preserving instruction fields no control edits', () => {
    const DETAIL_WITH_RICH_STEP: RecipeDetail = {
      ...RECIPE_DETAIL,
      instructionGroups: [
        {
          id: 'g1',
          title: null,
          sortOrder: 0,
          steps: [
            {
              id: 's1',
              sortOrder: 0,
              text: 'Bake until golden',
              techniqueId: 't1',
              durationMinutes: 40,
              temperatureValue: 180,
              temperatureUnitId: 'unit-celsius',
              note: null,
            },
          ],
        },
      ],
    };

    it('carries technique and temperature through an ordinary save of an unrelated field', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: DETAIL_WITH_RICH_STEP });
      recipeService.updateRecipe.and.resolveTo({ status: 'unavailable' });

      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      await waitUntil(() => component.loadState().status === 'ready');

      component.form.title.set('Chili, reworked');
      harness.detectChanges();
      await component.save();

      const step = recipeService.updateRecipe.calls.mostRecent().args[2].instructions.value[0].steps[0];
      expect(step.techniqueId).toBe('t1');
      expect(step.temperatureValue).toBe(180);
      expect(step.temperatureUnitId).toBe('unit-celsius');
    });
  });

  /**
   * The yield unit, as a picker over the shared platform catalogue.
   *
   * `yieldUnitId` and `yieldText` are two different facts and both exist deliberately (recipes.md): one is the
   * creator's own sentence about how much a recipe makes, the other is the vocabulary entry a scaling or pan
   * calculation reads. Most of what follows is about keeping them apart, and about the picker never costing
   * the recipe a value it had already recorded.
   */
  describe('the yield unit picker', () => {
    const GATEWAY = 'https://gateway.example';
    const UNITS_URL = `${GATEWAY}/api/v1/reference/units`;

    function unitJson(
      id: string,
      displayName: string,
      abbreviation: string,
      dimension: string,
    ): Record<string, unknown> {
      return {
        id,
        code: displayName.toLowerCase(),
        displayName,
        pluralName: displayName,
        abbreviation,
        dimension,
        system: 'Neutral',
        baseUnitFactor: 1,
        displayPrecision: 2,
      };
    }

    const SERVINGS = unitJson('u-servings', 'Servings', 'srv', 'Count');
    const GRAMS = unitJson('u-grams', 'Grams', 'g', 'Mass');
    const CELSIUS = unitJson('u-celsius', 'Celsius', 'degC', 'Temperature');

    /** The recipe an edit-mode case loads: a saved yield of four servings. */
    const WITH_YIELD_UNIT: RecipeDetail = { ...RECIPE_DETAIL, yieldQuantity: 4, yieldUnitId: 'u-servings' };

    /** Answers the catalogue read the editor starts as it is constructed. */
    async function settleUnits(
      harness: RouterTestingHarness,
      component: RecipeEditorComponent,
      units: readonly Record<string, unknown>[] = [SERVINGS, GRAMS, CELSIUS],
    ): Promise<void> {
      TestBed.inject(HttpTestingController)
        .expectOne((request) => request.url === UNITS_URL)
        .flush({ items: units, nextCursor: null });
      await waitUntil(() => component.form.unitCatalogue().status !== 'loading');
      harness.detectChanges();
    }

    async function failUnits(harness: RouterTestingHarness, component: RecipeEditorComponent): Promise<void> {
      TestBed.inject(HttpTestingController)
        .expectOne((request) => request.url === UNITS_URL)
        .flush({}, { status: 500, statusText: 'Server Error' });
      await waitUntil(() => component.form.unitCatalogue().status === 'unavailable');
      harness.detectChanges();
    }

    function unitBox(harness: RouterTestingHarness): HTMLInputElement {
      const input = harness.routeNativeElement!.querySelector<HTMLInputElement>('input[id="recipe-yield-unit"]');
      expect(input).withContext('the yield unit box').toBeTruthy();
      return input!;
    }

    /** `mousedown`, as the combobox listens for — a click would blur the box before it landed. */
    function pickUnit(harness: RouterTestingHarness, unitId: string): void {
      const option = harness.routeNativeElement!.querySelector(`[id="recipe-yield-unit-option-${unitId}"]`);
      expect(option).withContext(`the "${unitId}" option`).toBeTruthy();
      option!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      harness.detectChanges();
    }

    function clickLabelled(harness: RouterTestingHarness, ariaLabel: string): void {
      const button = harness.routeNativeElement!.querySelector<HTMLButtonElement>(`button[aria-label="${ariaLabel}"]`);
      expect(button).withContext(`the "${ariaLabel}" button`).toBeTruthy();
      button!.click();
      harness.detectChanges();
    }

    it('records the unit a creator picks and leaves their own Yield wording alone', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      component.form.title.set('Weeknight Chili');
      component.form.yieldText.set('About 4 generous bowls');
      component.form.yieldQuantity.set(4);
      harness.detectChanges();

      pickUnit(harness, 'u-servings');

      expect(component.form.yieldUnitId()).toBe('u-servings');
      expect(unitBox(harness).value).toBe('Servings');
      // The sentence the creator wrote is a different fact, and picking a unit is not an edit to it.
      expect(component.form.yieldText()).toBe('About 4 generous bowls');

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.yieldUnitId).toBe('u-servings');
      expect(request.yieldText).toBe('About 4 generous bowls');
      expect(request.yieldQuantity).toBe(4);
    });

    it('shows a loaded recipe’s unit by name, and counts a change to it as unsaved', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_YIELD_UNIT });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/r1',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      // The id arrives with the recipe and the name only with the catalogue, so this is what the constructor's
      // effect is for.
      expect(unitBox(harness).value).toBe('Servings');
      expect(component.isDirty()).withContext('loading a recipe is not editing it').toBeFalse();

      pickUnit(harness, 'u-grams');

      expect(component.form.yieldUnitId()).toBe('u-grams');
      expect(component.isDirty()).toBeTrue();
    });

    it('clears a recorded unit, and submits the clearance rather than omitting it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_YIELD_UNIT });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...WITH_YIELD_UNIT, yieldUnitId: null, concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/r1',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      // Restricted text reverts to the chosen unit's name when the field is left, so this button is the only
      // way back to "no unit" — hence a control of its own rather than an empty box.
      clickLabelled(harness, 'Clear the yield unit');

      expect(component.form.yieldUnitId()).toBeNull();
      expect(unitBox(harness).value).toBe('');
      expect(component.isDirty()).toBeTrue();

      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.yieldUnitId).toEqual({ submitted: true, value: null });
      // The creator's own wording was never part of this.
      expect(request.yieldText).toEqual({ submitted: true, value: null });
    });

    it('offers no Clear until there is a unit to clear', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);
      revealMeasuredBatch(harness);

      expect(harness.routeNativeElement!.querySelector('button[aria-label="Clear the yield unit"]')).toBeNull();
      pickUnit(harness, 'u-servings');
      expect(harness.routeNativeElement!.querySelector('button[aria-label="Clear the yield unit"]')).toBeTruthy();
    });

    // Business refuses a temperature yield unit outright, so offering one would be offering a choice that can
    // only ever come back as an error.
    it('does not offer a unit the server would refuse', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      expect(component.form.yieldUnitOptions().map((option) => option.id)).toEqual(['u-grams', 'u-servings']);
      expect(harness.routeNativeElement!.querySelector('[id="recipe-yield-unit-option-u-celsius"]')).toBeNull();
    });

    /**
     * The failure this guards against: an unreadable catalogue quietly costing the recipe a unit it had
     * already recorded. The form holds an id, not a name, so there is nothing for a missing list to take.
     */
    it('keeps a recorded unit when the unit list cannot be read, and offers a retry', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_YIELD_UNIT });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...WITH_YIELD_UNIT, concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/r1',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await failUnits(harness, component);

      // Nothing to pick from, so the box is not offered as if there were.
      expect(unitBox(harness).disabled).toBeTrue();
      expect(component.form.yieldUnitHint()).toContain('cannot be named');
      expect(component.isDirty()).withContext('a failed read is not an edit').toBeFalse();

      await component.save();
      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.yieldUnitId).toEqual({ submitted: true, value: 'u-servings' });

      // And the outage is not inherited for the rest of the session.
      clickLabelled(harness, 'Try reading the unit list again');
      await settleUnits(harness, component);

      expect(unitBox(harness).disabled).toBeFalse();
      expect(unitBox(harness).value).toBe('Servings');
    });

    it('lets a creator take a unit off even while the list is unreadable', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_YIELD_UNIT });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/r1',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await failUnits(harness, component);

      clickLabelled(harness, 'Clear the yield unit');

      expect(component.form.yieldUnitId()).toBeNull();
      expect(component.form.yieldUnitHint()).toContain('nothing to pick from');
    });

    // The saved value is the recipe's; the form field is the form's. The reconciliation panel reads the saved
    // one because a calculation is computed against the saved version.
    it('leaves the saved yield unit where it is when the form field moves', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: WITH_YIELD_UNIT });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/r1',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      expect(component.savedYieldUnitId()).toBe('u-servings');

      clickLabelled(harness, 'Clear the yield unit');

      expect(component.form.yieldUnitId()).toBeNull();
      expect(component.savedYieldUnitId()).withContext('the saved unit is the recipe, not the form').toBe('u-servings');
    });

    // The server requires both halves of the pair. Said on the field rather than discovered by a refused save.
    it('says a unit needs a quantity beside it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);
      revealMeasuredBatch(harness);

      // Nothing to say while nothing is wrong: no hint or warning under the box until there is a problem.
      expect(component.form.yieldUnitHint()).toBe('');
      expect(component.form.fieldWarning('yieldUnitId')).toBe('');

      // A warning, not an error: it shows while the creator is still filling in the other half, and blocks nothing.
      pickUnit(harness, 'u-servings');
      expect(component.form.fieldWarning('yieldUnitId')).toContain('Add a yield quantity as well');
      expect(component.form.fieldError('yieldUnitId')).toBe('');

      component.form.yieldQuantity.set(4);
      harness.detectChanges();
      expect(component.form.fieldWarning('yieldUnitId')).toBe('');
    });

    it('shows the yield pairing as a warning beside the unit, and keeps Save available', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);
      revealMeasuredBatch(harness);
      component.form.title.set('Soup');

      pickUnit(harness, 'u-servings');
      await harness.fixture.whenStable();

      const field = harness.routeNativeElement!.querySelector('#recipe-yield-unit')!.closest('cp-field')!;
      expect(field.querySelector('.warning')!.textContent).toContain('Add a yield quantity as well');
      expect(field.querySelector('[role="alert"]')).toBeNull();
      expect(component.canSave()).toBeTrue();
      // Advice stays beside its field; it is not a line in the summary.
      expect(harness.routeNativeElement!.querySelector('cp-validation-summary section')).toBeNull();
    });

    /**
     * The serving size shares this unit, so its hint belongs to this suite: the ready-state messages need a
     * settled catalogue, which is what settleUnits provides.
     */
    it('says a serving size needs a unit, before a save can refuse it', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      expect(component.form.servingSizeHint()).toBe('');
      expect(component.form.fieldWarning('servingSize')).toBe('');

      // Entered without one, which the server refuses (CK_Recipes_ServingSize_RequiresYieldUnit). Said here
      // rather than learned from a refused save.
      component.form.servingSize.set(250);
      harness.detectChanges();
      expect(component.form.fieldWarning('servingSize')).toContain('Pick a yield unit as well');

      // And once there is a unit, the hint names it — a bare 250 is otherwise ambiguous between the units one
      // field away.
      component.form.yieldQuantity.set(2000);
      pickUnit(harness, 'u-grams');
      harness.detectChanges();
      // The unit is the placeholder's to say, not a line of hint beneath the box.
      expect(component.form.servingSizeHint()).toBe('');
      expect(component.form.fieldWarning('servingSize')).toBe('');
      expect(component.form.servingSizePlaceholder()).toContain('grams');
    });

    it('shows a server error on the yield unit beside the control', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { yieldUnitId: ['A yield cannot be measured in degrees.'] },
      });
      const { harness, component } = await createHarness(
        '/cozy-fall/recipes/new',
        recipeService,
        undefined,
        'Editor',
        GATEWAY,
      );
      await settleUnits(harness, component);

      component.form.title.set('Weeknight Chili');
      await component.save();
      harness.detectChanges();

      expect(component.form.fieldError('yieldUnitId')).toBe('A yield cannot be measured in degrees.');
      const field = unitBox(harness).closest('cp-field');
      expect(field?.querySelector('.error')?.textContent?.trim()).toBe('A yield cannot be measured in degrees.');
    });
  });

  /**
   * The servings half of the yield.
   *
   * The gap it closes: before this the only structured amount a recipe could record was a measured batch, so
   * a creator writing "serves 12" had nowhere to put the 12 except their own prose — and scaling, which reads
   * the structured values, could not see it. `servingCount` is that number and is unitless on purpose;
   * `servingSize` is how much one serving is and shares the recipe's yield unit, because that is the only
   * arrangement in which batch, count and size describe the same thing.
   */
  describe('servings', () => {
    function numberInput(harness: RouterTestingHarness, id: string): HTMLInputElement {
      const input = harness.routeNativeElement!.querySelector<HTMLInputElement>(`input[id="${id}"]`);
      if (input === null) throw new Error(`No input with id ${id}.`);
      return input;
    }

    it('offers a serving count that needs no unit, and submits it', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'created',
        recipe: {
          recipeId: 'new-id',
          title: 'Weeknight Chili',
          status: 'Draft',
          versionId: 'v1',
          versionNumber: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      // The field exists at all, which is the whole of the complaint: a number of servings had nowhere to go.
      expect(numberInput(harness, 'recipe-serving-count')).toBeTruthy();

      component.form.title.set('Weeknight Chili');
      component.form.servingCount.set(12);
      harness.detectChanges();

      await component.save();

      const [, request] = recipeService.createRecipe.calls.mostRecent().args;
      expect(request.servingCount).toBe(12);
      // Unitless, deliberately: nothing about a serving count asks for a yield unit, and a recipe that says
      // only "serves 12" must be savable.
      expect(request.yieldUnitId).toBeNull();
      expect(request.yieldQuantity).toBeNull();
      expect(request.servingSize).toBeNull();
    });

    it('keeps the creator’s own yield wording untouched while the numbers are filled in', async () => {
      const recipeService = recipeServiceSpy();
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.yieldText.set('Makes 2 loaves, serves 12');
      component.form.servingCount.set(12);
      component.form.yieldQuantity.set(2);
      harness.detectChanges();

      expect(component.form.yieldText()).toBe('Makes 2 loaves, serves 12');
      expect(component.form.servingCount()).toBe(12);
    });

    it('a loaded recipe’s servings reach the form, and loading is not an edit', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({
        status: 'found',
        recipe: { ...RECIPE_DETAIL, yieldQuantity: 2000, yieldUnitId: 'u-ml', servingCount: 8, servingSize: 250 },
      });
      const { component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      expect(component.form.servingCount()).toBe(8);
      expect(component.form.servingSize()).toBe(250);
      expect(component.isDirty()).toBeFalse();
    });

    it('a serving count edit is a change, and reaches the patch', async () => {
      const recipeService = recipeServiceSpy();
      const loaded: RecipeDetail = { ...RECIPE_DETAIL, servingCount: 4 };
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: loaded });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...loaded, servingCount: 6, concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.servingCount.set(6);
      harness.detectChanges();
      expect(component.isDirty()).toBeTrue();

      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.servingCount).toEqual({ submitted: true, value: 6 });
      expect(component.isDirty()).withContext('saved, so no longer dirty').toBeFalse();
    });

    it('a serving size edit is a change, and reaches the patch', async () => {
      const recipeService = recipeServiceSpy();
      const loaded: RecipeDetail = { ...RECIPE_DETAIL, yieldQuantity: 4, yieldUnitId: 'u-cup', servingSize: 1 };
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: loaded });
      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: { ...loaded, servingSize: 2, concurrencyToken: 'AAAAAAAAB9I=' },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/r1', recipeService);

      component.form.servingSize.set(2);
      harness.detectChanges();
      expect(component.isDirty()).toBeTrue();

      await component.save();

      const [, , request] = recipeService.updateRecipe.calls.mostRecent().args;
      expect(request.servingSize).toEqual({ submitted: true, value: 2 });
    });

    /**
     * The server refuses a serving size with no unit to read it in
     * (`CK_Recipes_ServingSize_RequiresYieldUnit`). Said on the field, so it is not learned from a refused
     * save — the same choice the yield unit's own hint makes about the quantity it needs.
     */
    // The degraded state its neighbour already had: with the catalogue unreadable the unit box is disabled, so
    // telling a creator to pick a unit would be telling them to do what the page has made impossible.
    it('says why a serving size cannot be measured when the unit list cannot be read', async () => {
      const recipeService = recipeServiceSpy();
      const { component } = await createHarness('/cozy-fall/recipes/new', recipeService);
      await waitUntil(() => component.form.unitCatalogue().status !== 'loading');

      expect(component.form.servingSizeHint()).toContain('The unit list cannot be read');
    });

    it('routes a server error on a serving field to that field', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.createRecipe.and.resolveTo({
        status: 'validation_failed',
        fieldErrors: { servingCount: ['A serving count must be greater than zero.'] },
      });
      const { harness, component } = await createHarness('/cozy-fall/recipes/new', recipeService);

      component.form.title.set('Weeknight Chili');
      await component.save();
      harness.detectChanges();

      expect(component.form.fieldError('servingCount')).toBe('A serving count must be greater than zero.');
      const field = numberInput(harness, 'recipe-serving-count').closest('cp-field');
      expect(field?.querySelector('.error')?.textContent?.trim()).toBe('A serving count must be greater than zero.');
    });
  });

  describe('Media tab (12.10j)', () => {
    const STEP = {
      sortOrder: 0,
      techniqueId: null,
      durationMinutes: null,
      temperatureValue: null,
      temperatureUnitId: null,
      note: null,
    };

    const WITH_STEPS: RecipeDetail = {
      ...RECIPE_DETAIL,
      instructionGroups: [
        {
          id: 'ig1',
          title: null,
          sortOrder: 0,
          steps: [
            { ...STEP, id: 's1', text: 'Cream the butter and sugar.' },
            { ...STEP, id: 's2', sortOrder: 1, text: 'Fold in the flour.' },
          ],
        },
      ],
    };

    const LINKED: RecipeDetail = {
      ...WITH_STEPS,
      concurrencyToken: 'AAAAAAAAB9I=',
      currentVersion: {
        id: 'v4',
        versionNumber: 4,
        source: 'CreatorEdit',
        readiness: 'Draft',
        reason: null,
        createdAt: '2026-01-03T00:00:00Z',
      },
      assetLinks: [
        {
          id: 'l1',
          sortOrder: 0,
          mediaAssetId: 'a1',
          mediaAssetVersionNumber: null,
          instructionStepId: null,
          role: 'Hero',
          caption: null,
        },
      ],
    };

    async function open(role: WorkspaceRole | null = 'Editor', recipe: RecipeDetail = WITH_STEPS) {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe });
      const created = await createHarness('/cozy-fall/recipes/r1', recipeService, confirmServiceStub(), role);
      await waitUntil(() => created.component.loadState().status === 'ready');

      return { ...created, recipeService };
    }

    it('replaces the placeholder with the recipe’s pictures panel', async () => {
      const { harness } = await open();

      tabButton(harness.routeNativeElement!, 'Media')!.click();
      harness.detectChanges();

      const panel = harness.routeNativeElement!.querySelector('cp-recipe-media');
      expect(panel).not.toBeNull();
      expect(panel?.textContent).toContain('No pictures linked yet');
      expect(harness.routeNativeElement!.textContent).not.toContain('arrives in a later phase');
    });

    it('offers the actions to a Contributor and above, and to nobody whose role is not yet known', async () => {
      for (const [role, allowed] of [
        ['Viewer', false],
        ['Contributor', true],
        ['Editor', true],
        ['Owner', true],
        [null, false],
      ] as const) {
        const { component } = await open(role);

        expect(component.canChangeMedia()).withContext(String(role)).toBe(allowed);
        TestBed.resetTestingModule();
      }
    });

    it('numbers the saved steps through the method and leaves out one not yet saved', async () => {
      const { component } = await open();

      expect(component.mediaSteps()).toEqual([
        { id: 's1', number: 1, text: 'Cream the butter and sugar.' },
        { id: 's2', number: 2, text: 'Fold in the flour.' },
      ]);

      component.form.instructionGroups.update((groups) =>
        groups.map((group) => ({
          ...group,
          steps: [group.steps[0], { ...group.steps[1], key: 'new', id: null, text: 'Not saved yet.' }, group.steps[1]],
        })),
      );

      // The unsaved step still takes its place in the count — "Step 3" is what the creator sees — but
      // cannot be linked to.
      expect(component.mediaSteps()).toEqual([
        { id: 's1', number: 1, text: 'Cream the butter and sugar.' },
        { id: 's2', number: 3, text: 'Fold in the flour.' },
      ]);
    });

    it('takes the recipe a link returns: its links, its token and its version, staying on the tab', async () => {
      const { harness, component, recipeService } = await open();
      component.selectedTabId.set('media');

      component.onMediaChanged({ recipe: LINKED, message: 'Picture linked.' });
      harness.detectChanges();

      expect(component.savedAssetLinks()).toEqual(LINKED.assetLinks);
      expect(component.concurrencyToken()).toBe('AAAAAAAAB9I=');
      expect(component.isDirty()).toBeFalse();
      expect(component.selectedTabId()).toBe('media');
      expect(harness.routeNativeElement?.textContent).toContain('Picture linked. The recipe is now at version 4.');

      // No second read: the command answered with the whole recipe.
      expect(recipeService.getRecipeDetail).toHaveBeenCalledTimes(1);
    });

    it('re-reads the recipe when the panel reports it stale', async () => {
      const { component, recipeService } = await open();

      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe: LINKED });
      await component.onMediaReloadRequested();

      expect(recipeService.getRecipeDetail).toHaveBeenCalledTimes(2);
      expect(component.savedAssetLinks()).toEqual(LINKED.assetLinks);
    });
  });

  describe('the page head and the facts under it (AU.4.3)', () => {
    /** The lead picture's asset and bytes, asked for only when the recipe has a lead picture. */
    class StubDamAssetService {
      readonly calls: string[] = [];

      detail(workspaceSlug: string, assetId: string): Observable<DamAssetDetailOutcome> {
        this.calls.push(`detail ${workspaceSlug} ${assetId}`);
        return of({ status: 'found', asset: assetDetail({ id: assetId, altText: 'A bowl of chili with sour cream' }) });
      }

      content(): Observable<DamAssetContentOutcome> {
        return of({ status: 'found', bytes: new Blob(['picture'], { type: 'image/png' }) });
      }
    }

    const TIMED: RecipeDetail = {
      ...RECIPE_DETAIL,
      yieldText: 'A big pot',
      servingCount: 8,
      prepTimeMinutes: 20,
      cookTimeMinutes: 120,
      // Not the sum of the two above, on purpose: the stored total is what is shown.
      totalTimeMinutes: 180,
    };

    function factsOf(root: HTMLElement): string[] {
      return Array.from(root.querySelectorAll('dl[cpFacts] > div')).map(
        (fact) => `${fact.querySelector('dt')?.textContent?.trim()}: ${fact.querySelector('dd')?.textContent?.trim()}`,
      );
    }

    async function open(recipe: RecipeDetail, assets = new StubDamAssetService()) {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'found', recipe });
      const opened = await createHarness('/cozy-fall/recipes/r1', recipeService, undefined, 'Editor', null, [
        { provide: DamAssetService, useValue: assets },
      ]);

      return { ...opened, recipeService, assets, root: opened.harness.routeNativeElement! };
    }

    it('sets the yield and times under the head as stored, in one strip, the serving count a fact of its own', async () => {
      const { root } = await open(TIMED);

      const strip = root.querySelector('cp-page-head + cp-page-body > dl[cpFacts]:first-child');
      expect(strip?.getAttribute('data-layout')).toBe('across');
      expect(factsOf(root)).toEqual(['Makes: A big pot', 'Serves: 8', 'Prep: 20 min', 'Cook: 2 hr', 'Total: 3 hr']);
    });

    it('has no strip for a recipe that records none of them', async () => {
      expect((await open(RECIPE_DETAIL)).root.querySelector('dl[cpFacts]')).toBeNull();
    });

    it('has no strip for a recipe being created', async () => {
      const { harness } = await createHarness('/cozy-fall/recipes/new', recipeServiceSpy());
      expect(harness.routeNativeElement!.querySelector('dl[cpFacts]')).toBeNull();
    });

    it('says what the recipe is until a save says otherwise, not what the form is about to make it', async () => {
      const { root, harness, component, recipeService } = await open(TIMED);

      component.form.yieldText.set('Two big pots');
      component.form.prepTimeMinutes.set(45);
      harness.detectChanges();
      expect(factsOf(root)).toContain('Makes: A big pot');
      expect(factsOf(root)).toContain('Prep: 20 min');

      recipeService.updateRecipe.and.resolveTo({
        status: 'updated',
        recipe: {
          ...TIMED,
          yieldText: 'Two big pots',
          prepTimeMinutes: 45,
          totalTimeMinutes: 165,
          concurrencyToken: 'AAAAAAAAB9I=',
        },
      });
      await component.save();
      harness.detectChanges();

      expect(factsOf(root)).toEqual([
        'Makes: Two big pots',
        'Serves: 8',
        'Prep: 45 min',
        'Cook: 2 hr',
        'Total: 2 hr 45 min',
      ]);
    });

    it("puts the recipes section's icon in the head's tile", async () => {
      expect((await open(RECIPE_DETAIL)).root.querySelector('cp-page-head .icon cp-shell-nav-icon')).not.toBeNull();
    });

    it("keeps the section's icon in the head of a recipe that is not there", async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.resolveTo({ status: 'not_found' });
      const { harness } = await createHarness('/cozy-fall/recipes/missing', recipeService);
      expect(harness.routeNativeElement!.querySelector('cp-page-head .icon cp-shell-nav-icon')).not.toBeNull();
    });

    it("shows the recipe's lead picture in the head, described by the alt text the creator wrote", async () => {
      const { root, assets } = await open({
        ...RECIPE_DETAIL,
        assetLinks: [
          mediaLink({ id: 'g', role: 'Gallery', mediaAssetId: 'a1' }),
          mediaLink({ id: 'h', role: 'Hero', mediaAssetId: 'a7' }),
        ],
      });

      const picture = root.querySelector<HTMLImageElement>('cp-page-head .media img');
      // The Media tab reads every linked asset for its own rows; the head reads the lead picture's.
      expect(assets.calls).toContain('detail cozy-fall a7');
      expect(picture?.getAttribute('src')).toMatch(/^blob:/);
      expect(picture?.alt).toBe('A bowl of chili with sour cream');
    });

    it('gives a recipe with no lead picture no picture, whatever else it links', async () => {
      const { root } = await open({ ...RECIPE_DETAIL, assetLinks: [mediaLink({ role: 'Gallery' })] });

      expect(root.querySelector('cp-page-head .media')!.children.length).toBe(0);
    });

    it('draws the page that is coming while it loads, and says so once, offscreen', async () => {
      const recipeService = recipeServiceSpy();
      recipeService.getRecipeDetail.and.returnValue(new Promise(() => undefined));
      const { harness } = await createHarness('/cozy-fall/recipes/r1', recipeService);
      const root = harness.routeNativeElement!;

      expect(root.querySelectorAll('.loading[aria-busy="true"] cp-skeleton').length).toBe(3);
      const status = root.querySelector('[role="status"]');
      expect(status?.textContent?.trim()).toBe('Loading recipe…');
      expect(status?.classList).toContain('cp-sr-only');
    });
  });
});
