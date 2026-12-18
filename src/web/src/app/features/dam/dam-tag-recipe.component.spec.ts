import { Component, forwardRef, inject, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { Observable, of } from 'rxjs';

import { RecipeSummary } from '../../models/recipe.models';
import { RecipeSearchOutcome, RecipeService } from '../../services/recipe.service';
import { RecipeEditorHost } from '../recipes/recipe-editor-host';
import { RecipeEditorComponent } from '../recipes/recipe-editor.component';
import { DamTagRecipeComponent } from './dam-tag-recipe.component';

const SLUG = 'cozy-fall';

/** The real editor needs a whole recipe service; what matters here is what this drawer asks of it. */
/**
 * Answers to the real editor's name as well, because the drawer finds its editor by that class — a view query
 * matches the providers on an element as well as its component.
 */
@Component({
  selector: 'cp-recipe-editor',
  standalone: true,
  template: '<p class="stub">Editor</p>',
  providers: [{ provide: RecipeEditorComponent, useExisting: forwardRef(() => StubEditorComponent) }],
})
class StubEditorComponent {
  readonly host = inject(RecipeEditorHost);
  readonly dirty = signal(false);
  readonly isDirty = this.dirty.asReadonly();
  readonly confirmDiscardIfDirty = jasmine.createSpy('confirmDiscardIfDirty').and.callFake(() => {
    return Promise.resolve(!this.dirty() || this.keep);
  });
  keep = false;
}

@Component({
  standalone: true,
  imports: [DamTagRecipeComponent],
  template: `<cp-dam-tag-recipe [open]="open()" [workspaceSlug]="slug" (closed)="closes = closes + 1" />`,
})
class HostComponent {
  readonly open = signal(false);
  readonly slug = SLUG;
  closes = 0;
}

function recipe(id: string, title: string): RecipeSummary {
  return { id, title } as RecipeSummary;
}

function found(...items: RecipeSummary[]): RecipeSearchOutcome {
  return { status: 'found', page: { items, nextCursor: null, totalCount: items.length } };
}

describe('DamTagRecipeComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let search: jasmine.Spy<(slug: string, query: { search: string }) => Observable<RecipeSearchOutcome>>;

  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    }
  }

  async function create(outcome: RecipeSearchOutcome = found(recipe('r1', 'Soda bread'), recipe('r2', 'Granola'))) {
    search = jasmine.createSpy('searchRecipes').and.callFake(() => of(outcome));
    TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideRouter([]), { provide: RecipeService, useValue: { searchRecipes: search } }],
    });
    TestBed.overrideComponent(DamTagRecipeComponent, {
      remove: { imports: [RecipeEditorComponent] },
      add: { imports: [StubEditorComponent] },
    });
    await TestBed.compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    await settle();
    fixture.componentInstance.open.set(true);
    await settle();
  }

  const drawer = (): DamTagRecipeComponent =>
    fixture.debugElement.query(By.directive(DamTagRecipeComponent)).componentInstance as DamTagRecipeComponent;

  const pick = (id: string, label: string): Promise<void> =>
    (drawer() as unknown as { pick(option: { id: string; label: string }): Promise<void> }).pick({ id, label });

  const editor = (): StubEditorComponent | null =>
    (fixture.debugElement.query(By.directive(StubEditorComponent))?.componentInstance as
      StubEditorComponent | undefined) ?? null;

  const dialogText = (): string =>
    (fixture.debugElement.query(By.css('[role="dialog"]'))?.nativeElement as HTMLElement | undefined)?.textContent ??
    '';

  it('stays closed, and reads nothing, until it is opened', async () => {
    await create();
    fixture.componentInstance.open.set(false);
    await settle();
    search.calls.reset();

    expect(fixture.debugElement.query(By.css('[role="dialog"]'))).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it('reads the workspace’s recipes when it opens and asks for one to tag', async () => {
    await create();

    expect(search).toHaveBeenCalledWith(SLUG, jasmine.objectContaining({ search: '' }));
    expect(dialogText()).toContain('Tag a recipe');
    expect(dialogText()).toContain('Recipe');
    expect(editor()).toBeNull();
  });

  it('shows the recipe’s Details in the editor once one is chosen', async () => {
    await create();

    await pick('r1', 'Soda bread');
    await settle();

    expect(editor()).not.toBeNull();
    expect(editor()?.host.recipeId).toBe('r1');
    expect(editor()?.host.focus).toBe('details');
    expect(editor()?.host.workspaceSlug).toBe(SLUG);
  });

  it('makes a new editor for another recipe, once unsaved edits are given up', async () => {
    await create();
    await pick('r1', 'Soda bread');
    await settle();
    const first = editor();
    first?.dirty.set(true);

    // Kept: the creator said to keep editing, so the first recipe stays.
    await pick('r2', 'Granola');
    await settle();
    expect(editor()).toBe(first);
    expect(first?.host.recipeId).toBe('r1');

    // Discarded: the editor is made again for the other recipe.
    first!.keep = true;
    await pick('r2', 'Granola');
    await settle();
    expect(editor()).not.toBe(first);
    expect(editor()?.host.recipeId).toBe('r2');
  });

  it('says there are no recipes when the workspace has none, and where to make one', async () => {
    await create(found());

    expect(dialogText()).toContain('You have no recipes yet');
    const link = fixture.debugElement.query(By.css('[role="dialog"] a'))?.nativeElement as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(`/${SLUG}/workflows`);
  });

  it('says so, and offers another try, when the recipes cannot be read', async () => {
    await create({ status: 'unavailable' });

    expect(dialogText()).toContain('couldn’t be read');
    search.calls.reset();
    search.and.callFake(() => of(found(recipe('r1', 'Soda bread'))));
    const retry = Array.from(
      (fixture.debugElement.query(By.css('[role="dialog"]')).nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((each) => each.textContent?.includes('Try again'));
    retry?.click();
    await settle();

    expect(search).toHaveBeenCalledTimes(1);
    expect(dialogText()).not.toContain('couldn’t be read');
  });

  it('closes at once when nothing is unsaved', async () => {
    await create();
    await pick('r1', 'Soda bread');
    await settle();

    await (drawer() as unknown as { requestClose(): Promise<void> }).requestClose();

    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('stays open when the creator keeps editing, and closes when they discard', async () => {
    await create();
    await pick('r1', 'Soda bread');
    await settle();
    editor()?.dirty.set(true);
    const close = (): Promise<void> => (drawer() as unknown as { requestClose(): Promise<void> }).requestClose();

    await close();
    expect(fixture.componentInstance.closes).toBe(0);

    editor()!.keep = true;
    await close();
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('starts the next opening with nothing chosen', async () => {
    await create();
    await pick('r1', 'Soda bread');
    await settle();
    expect(editor()).not.toBeNull();

    fixture.componentInstance.open.set(false);
    await settle();
    fixture.componentInstance.open.set(true);
    await settle();

    expect(editor()).toBeNull();
  });
});
