import { Component, forwardRef, inject, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { RecipeEditorHost } from '../../features/recipes/recipe-editor-host';
import { RecipeEditorComponent } from '../../features/recipes/recipe-editor.component';
import { RecipeDrawerComponent } from './recipe-drawer.component';

let flushAnswer = true;
let discardAnswer = true;
let discardAsked = 0;
let flushes = 0;
/** What the editor was told by its host as it was made, which is all it reads. */
const madeWith: { slug: string; recipeId: string | null; focus: string }[] = [];

/** The recipe editor, as far as the drawer reads it: the real one is a form of its own, tested on its own. */
@Component({
  selector: 'cp-recipe-editor',
  template: '<p data-testid="editor">editor</p>',
  providers: [{ provide: RecipeEditorComponent, useExisting: forwardRef(() => StubRecipeEditor) }],
})
class StubRecipeEditor {
  private readonly host = inject(RecipeEditorHost);
  readonly isDirty = signal(false);
  readonly saving = signal(false);

  constructor() {
    madeWith.push({ slug: this.host.workspaceSlug, recipeId: this.host.recipeId, focus: this.host.focus });
  }

  flush(): Promise<boolean> {
    flushes += 1;

    return Promise.resolve(flushAnswer);
  }

  confirmDiscardIfDirty(): Promise<boolean> {
    discardAsked += 1;

    return Promise.resolve(discardAnswer);
  }
}

@Component({
  imports: [RecipeDrawerComponent],
  template: `<cp-recipe-drawer
    [open]="open()"
    [workspaceSlug]="slug()"
    [recipeId]="recipeId()"
    title="Soda bread"
    (saved)="events.push('saved')"
    (closed)="events.push('closed')"
  />`,
})
class HostComponent {
  readonly open = signal(false);
  readonly slug = signal('cozy-fall');
  readonly recipeId = signal('r-soda');
  readonly events: string[] = [];
}

describe('RecipeDrawerComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const editor = (): StubRecipeEditor | undefined =>
    fixture.debugElement.query(By.directive(StubRecipeEditor))?.componentInstance;
  const save = (): HTMLButtonElement | null =>
    (Array.from(document.querySelectorAll('button')).find((each) =>
      /Save recipe|Saving…/.test(each.textContent ?? ''),
    ) ?? null) as HTMLButtonElement | null;

  async function settle(): Promise<void> {
    for (let turn = 0; turn < 6; turn += 1) {
      fixture.detectChanges();
      await Promise.resolve();
    }
    fixture.detectChanges();
  }

  async function open(): Promise<void> {
    host.open.set(true);
    await settle();
  }

  beforeEach(async () => {
    flushAnswer = true;
    discardAnswer = true;
    discardAsked = 0;
    flushes = 0;
    madeWith.length = 0;

    TestBed.overrideComponent(RecipeDrawerComponent, {
      remove: { imports: [RecipeEditorComponent] },
      add: { imports: [StubRecipeEditor] },
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await settle();
  });

  afterEach(() => fixture.destroy());

  it('mounts nothing while closed', () => {
    expect(editor()).toBeUndefined();
    expect(madeWith.length).toBe(0);
  });

  it('shows the whole of the named recipe, hosted, and names the drawer for it', async () => {
    await open();

    expect(editor()).toBeDefined();
    expect(madeWith).toEqual([{ slug: 'cozy-fall', recipeId: 'r-soda', focus: 'all' }]);
    expect(document.body.textContent).toContain('Soda bread');
    expect(document.body.textContent).toContain('The version linked to this piece stays as it was.');
  });

  it('leaves nothing in the recipe pinned: it is one document that scrolls as a whole', async () => {
    await open();

    const hosted = document.querySelector('cp-recipe-editor')!;
    expect(getComputedStyle(hosted).getPropertyValue('--cp-sticky-position').trim()).toBe('static');
  });

  it('reads the recipe again at each opening, with a fresh editor', async () => {
    await open();
    host.open.set(false);
    await settle();
    expect(editor()).toBeUndefined();

    host.recipeId.set('r-chili');
    await open();

    expect(madeWith.map((made) => made.recipeId)).toEqual(['r-soda', 'r-chili']);
  });

  it('keeps the recipe and closes when Save is pressed after a change, telling the host both', async () => {
    await open();
    editor()!.isDirty.set(true);
    await settle();

    save()!.click();
    await settle();

    expect(flushes).toBe(1);
    expect(host.events).toEqual(['saved', 'closed']);
  });

  it('closes without saying the recipe changed when nothing was changed', async () => {
    await open();

    save()!.click();
    await settle();

    expect(host.events).toEqual(['closed']);
  });

  it('stays open, saying nothing, when the save is refused', async () => {
    await open();
    editor()!.isDirty.set(true);
    flushAnswer = false;

    save()!.click();
    await settle();

    expect(flushes).toBe(1);
    expect(host.events).toEqual([]);
  });

  it('says it is saving, and does not save twice, while a save is in flight', async () => {
    await open();
    editor()!.saving.set(true);
    await settle();

    expect(save()?.textContent?.trim()).toBe('Saving…');
    save()!.click();
    await settle();

    expect(flushes).toBe(0);
  });

  it('asks before closing, and closes only when the creator says so', async () => {
    await open();

    discardAnswer = false;
    document.querySelector<HTMLElement>('button.close')?.click();
    await settle();
    expect(discardAsked).toBe(1);
    expect(host.events).toEqual([]);

    discardAnswer = true;
    document.querySelector<HTMLElement>('button.close')?.click();
    await settle();
    expect(discardAsked).toBe(2);
    expect(host.events).toEqual(['closed']);
  });
});
