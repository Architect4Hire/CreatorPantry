import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { RecipeStatus } from '../../models/recipe.models';
import { RecipeDetail } from '../../models/recipe.models';
import { RecipeDetailOutcome, RecipeService } from '../../services/recipe.service';
import { RecipePublishPanelComponent } from './recipe-publish-panel.component';
import { RecipeReadinessComponent } from './recipe-readiness.component';
import { RecipeShareComponent } from './recipe-share.component';

/**
 * The two panels are tested on their own. Here they are stand-ins that take the same inputs and raise the same
 * outputs, so what is asserted is the page: what it hands them, and what it does with what they say.
 */
@Component({ selector: 'cp-recipe-readiness', standalone: true, template: '<p class="stub-readiness"></p>' })
class StubReadinessComponent {
  readonly workspaceSlug = input.required<string>();
  readonly recipeId = input.required<string>();
  readonly status = input.required<RecipeStatus>();
  readonly concurrencyToken = input.required<string>();
  readonly heading = input('Readiness');
  readonly headingLevel = input<2 | 3>(2);
  readonly inStep = input(false);
  readonly transitioned = output<RecipeDetail>();
  readonly evidenceActivated = output<unknown>();
}

@Component({ selector: 'cp-recipe-publish-panel', standalone: true, template: '<p class="stub-publish"></p>' })
class StubPublishComponent {
  readonly workspaceSlug = input.required<string>();
  readonly recipeId = input.required<string>();
  readonly versionHint = input<number | null>(null);
}

@Component({ standalone: true, template: 'the recipe' })
class RecipePageStubComponent {}

const RECIPE: RecipeDetail = {
  id: 'r1',
  title: 'Skillet Cornbread',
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
  status: 'ReadyForReview',
  duplicatedFrom: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  concurrencyToken: 'token-1',
  currentVersion: {
    id: 'v3',
    versionNumber: 3,
    source: 'CreatorEdit',
    readiness: 'Draft',
    reason: null,
    createdAt: '2026-01-02T00:00:00Z',
  },
  ingredientGroups: [],
  instructionGroups: [],
  equipment: [],
  assetLinks: [],
  tags: [],
};

class StubRecipeService {
  outcome: RecipeDetailOutcome = { status: 'found', recipe: RECIPE };
  calls: { readonly workspaceSlug: string; readonly recipeId: string }[] = [];

  getRecipeDetail(workspaceSlug: string, recipeId: string): Promise<RecipeDetailOutcome> {
    this.calls.push({ workspaceSlug, recipeId });
    return Promise.resolve(this.outcome);
  }
}

describe('RecipeShareComponent', () => {
  let recipes: StubRecipeService;
  let harness: RouterTestingHarness;

  beforeEach(() => {
    recipes = new StubRecipeService();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: ':workspaceSlug',
            children: [
              {
                path: 'recipes/:recipeId/share',
                component: RecipeShareComponent,
                data: { title: 'Ready to share' },
              },
              { path: 'recipes/:recipeId', component: RecipePageStubComponent },
              { path: 'recipes', component: RecipePageStubComponent },
            ],
          },
        ]),
        { provide: RecipeService, useValue: recipes },
      ],
    });
    TestBed.overrideComponent(RecipeShareComponent, {
      remove: { imports: [RecipeReadinessComponent, RecipePublishPanelComponent] },
      add: { imports: [StubReadinessComponent, StubPublishComponent] },
    });
  });

  async function open(url = '/cozy-fall/recipes/r1/share'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, RecipeShareComponent);
    await settle();

    return harness.routeNativeElement!;
  }

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function readiness(): StubReadinessComponent {
    return harness.fixture.debugElement.query((node) => node.name === 'cp-recipe-readiness')
      .componentInstance as StubReadinessComponent;
  }

  function publish(): StubPublishComponent {
    return harness.fixture.debugElement.query((node) => node.name === 'cp-recipe-publish-panel')
      .componentInstance as StubPublishComponent;
  }

  it('reads the recipe named by the route, in the workspace named by the route', async () => {
    await open();

    expect(recipes.calls).toEqual([{ workspaceSlug: 'cozy-fall', recipeId: 'r1' }]);
  });

  it('is the recipe’s page about being ready: its name as the one heading, and where it stands beside it', async () => {
    const root = await open();

    const headings = Array.from(root.querySelectorAll('h1')).map((node) => node.textContent?.trim());
    expect(headings).toEqual(['Skillet Cornbread']);
    expect(root.querySelector('cp-page-head cp-status-pill')?.textContent).toContain('Ready for review');
  });

  it('goes back to the recipe, and says so in the name of that page', async () => {
    const root = await open();

    const back = root.querySelector<HTMLAnchorElement>('a[cpBackLink]')!;
    expect(back.textContent).toContain('Edit recipe');
    expect(back.getAttribute('href')).toBe('/cozy-fall/recipes/r1');
  });

  it('holds two topics, in the order the work happens: is it ready, then the download', async () => {
    const root = await open();

    const topics = Array.from(root.querySelectorAll('cp-topic-card h2')).map((node) => node.textContent?.trim());
    expect(topics).toEqual(['Is it ready?', 'Download']);
    expect(root.querySelector('cp-topic-card .stub-readiness')).toBeTruthy();
    expect(root.querySelector('cp-topic-card .stub-publish')).toBeTruthy();
  });

  it('hands the readiness checks the saved status and token, as content of a card rather than a card', async () => {
    await open();

    expect(readiness().recipeId()).toBe('r1');
    expect(readiness().workspaceSlug()).toBe('cozy-fall');
    expect(readiness().status()).toBe('ReadyForReview');
    expect(readiness().concurrencyToken()).toBe('token-1');
    expect(readiness().inStep()).toBeTrue();
  });

  it('hands the downloads the saved version, so they are read again when it changes', async () => {
    await open();

    expect(publish().recipeId()).toBe('r1');
    expect(publish().versionHint()).toBe(3);
  });

  it('takes the recipe as the server returns it after a confirmed move, and only then shows the new status', async () => {
    const root = await open();

    readiness().transitioned.emit({
      ...RECIPE,
      status: 'Approved',
      concurrencyToken: 'token-after-approval',
      currentVersion: { ...RECIPE.currentVersion!, id: 'v4', versionNumber: 4 },
    });
    await settle();

    expect(root.querySelector('cp-page-head cp-status-pill')?.textContent).toContain('Approved');
    expect(readiness().status()).toBe('Approved');
    expect(readiness().concurrencyToken()).toBe('token-after-approval');
    expect(publish().versionHint()).toBe(4);
    // Taken from the answer, not asked for again.
    expect(recipes.calls.length).toBe(1);
  });

  it('takes a creator to the recipe when a check’s evidence is a record only the form shows', async () => {
    await open();

    readiness().evidenceActivated.emit({});
    await settle();

    expect(TestBed.inject(Router).url).toBe('/cozy-fall/recipes/r1');
  });

  describe('when the recipe cannot be shown', () => {
    it('says it was not found and goes up to the library, not to a recipe that is not there', async () => {
      recipes.outcome = { status: 'not_found' };

      const root = await open();

      expect(root.textContent).toContain('Recipe not found');
      expect(root.querySelector('cp-recipe-readiness')).toBeNull();
      expect(root.querySelector<HTMLAnchorElement>('a[cpBackLink]')?.getAttribute('href')).toBe('/cozy-fall/recipes');
      // The page's own name stands in for a title there is none of.
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('Ready to share');
    });

    it('says it could not be read and reads it again on asking', async () => {
      recipes.outcome = { status: 'unavailable' };
      const root = await open();

      expect(root.textContent).toContain("Couldn't load this recipe");

      recipes.outcome = { status: 'found', recipe: RECIPE };
      Array.from(root.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Try again'))!
        .click();
      await settle();

      expect(root.querySelector('h1')?.textContent?.trim()).toBe('Skillet Cornbread');
      expect(recipes.calls.length).toBe(2);
    });
  });

  describe('workspace isolation', () => {
    it('asks for the recipe in the workspace of its own route', async () => {
      const root = await open('/cozy-fall/recipes/r1/share');

      expect(recipes.calls).toEqual([{ workspaceSlug: 'cozy-fall', recipeId: 'r1' }]);
      expect(root.textContent).toContain('Skillet Cornbread');
    });

    it('shows nothing of a recipe the workspace of its route does not have, and answers as for one that never existed', async () => {
      // Workspace B has no such recipe: the answer is the same "not found" as for one that never existed.
      recipes.outcome = { status: 'not_found' };

      const root = await open('/other-kitchen/recipes/r1/share');

      expect(recipes.calls.map((call) => call.workspaceSlug)).toEqual(['other-kitchen']);
      expect(root.textContent).not.toContain('Skillet Cornbread');
      expect(root.textContent).toContain('Recipe not found');
    });
  });
});
