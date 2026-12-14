import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';

import { ContentChannel } from '../../models/brand-profile.models';
import { ContentPipelineConfig, emptyContentPipelineConfig } from '../../models/content-pipeline.models';
import { BrandProfileService, ContentChannelsOutcome } from '../../services/brand-profile.service';
import { WeeklyThemesService } from '../../services/weekly-themes.service';
import { WorkspaceSettingsService } from '../../services/workspace-settings.service';
import { ContentPipelineSetupStepComponent } from './content-pipeline-setup-step.component';

const CHANNELS: readonly ContentChannel[] = [
  { key: 'blog', displayName: 'Blog', isActive: true },
  { key: 'instagram', displayName: 'Instagram', isActive: true },
  { key: 'vine', displayName: 'Vine', isActive: false },
];

@Component({
  imports: [ContentPipelineSetupStepComponent],
  template: `<cp-content-pipeline-setup-step
    [config]="config()"
    [showDay]="showDay()"
    [linkedRecipeTitle]="linkedRecipeTitle()"
    [show]="show()"
    [bare]="bare()"
    [pictureCountDefault]="pictureCountDefault()"
    [workspaceSlug]="workspaceSlug()"
    (changed)="apply($event)"
  />`,
})
class HostComponent {
  readonly config = signal<ContentPipelineConfig>(emptyContentPipelineConfig());
  readonly showDay = signal(true);
  readonly linkedRecipeTitle = signal<string | null>(null);
  readonly show = signal<'everything' | 'subject' | 'name' | 'concept' | 'defaults'>('everything');
  readonly bare = signal(false);
  readonly pictureCountDefault = signal<number | null>(null);
  readonly workspaceSlug = signal<string | null>(null);
  readonly emitted: ContentPipelineConfig[] = [];

  apply(next: ContentPipelineConfig): void {
    this.emitted.push(next);
    this.config.set(next);
  }
}

let fixture: ComponentFixture<HostComponent>;
let host: HostComponent;
let el: HTMLElement;
let channels: ContentChannelsOutcome;

async function settle(): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function mount(config: ContentPipelineConfig = emptyContentPipelineConfig()): Promise<void> {
  fixture = TestBed.createComponent(HostComponent);
  host = fixture.componentInstance;
  host.config.set(config);
  el = fixture.nativeElement;
  await settle();
}

const latest = (): ContentPipelineConfig => host.emitted[host.emitted.length - 1];
const byId = <T extends HTMLElement>(id: string): T => el.querySelector<T>('#' + id)!;

function buttonWith(text: string): HTMLButtonElement {
  return Array.from(el.querySelectorAll('button')).find((button) =>
    (button.textContent ?? '').trim().startsWith(text),
  ) as HTMLButtonElement;
}

async function type(id: string, value: string): Promise<void> {
  const control = byId<HTMLInputElement | HTMLTextAreaElement>(id);
  control.value = value;
  control.dispatchEvent(new Event('input'));
  await settle();
}

describe('ContentPipelineSetupStepComponent', () => {
  beforeEach(() => {
    channels = { status: 'found', channels: CHANNELS };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        // The step is mounted under a workspace route, which is where the themed-days drawer finds its workspace.
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ workspaceSlug: 'sams-kitchen' }) }, parent: null },
        },
        { provide: BrandProfileService, useValue: { listContentChannels: () => Promise.resolve(channels) } },
        // Read only once the themed days drawer is opened.
        { provide: WeeklyThemesService, useValue: { getWeek: () => Promise.resolve({ status: 'found', themes: [] }) } },
        {
          provide: WorkspaceSettingsService,
          useValue: {
            get: () =>
              Promise.resolve({
                status: 'found',
                workspace: { workspaceId: 'w1', name: 'Kitchen', slug: 'sams-kitchen', role: 'Owner' },
              }),
          },
        },
      ],
    });
  });

  it('offers the active channels and no particular channel at all', async () => {
    await mount();

    const options = Array.from(byId<HTMLSelectElement>('cp-pipeline-channel').options).map((option) => option.value);
    expect(options).toEqual(['', 'blog', 'instagram']);
  });

  it('still shows a retired channel that is already chosen, so a creator is not told it does not exist', async () => {
    await mount({ ...emptyContentPipelineConfig(), channelKey: 'vine' });

    const select = byId<HTMLSelectElement>('cp-pipeline-channel');
    const options = Array.from(select.options).map((option) => option.textContent?.trim());
    expect(options).toContain('Vine (no longer offered)');
    expect(select.value).toBe('vine');
  });

  it('leaves the channel field usable-but-empty and says so when the list cannot be read', async () => {
    channels = { status: 'unavailable' };
    await mount();

    expect(byId<HTMLSelectElement>('cp-pipeline-channel').disabled).toBeTrue();
    expect(el.textContent).toContain('list of channels could not be loaded');
    // The rest of the step still works: a creator who cannot reach the vocabulary can still describe a picture.
    await type('cp-pipeline-concept', 'A tight crop of the first slice.');
    expect(latest().concept).toBe('A tight crop of the first slice.');
  });

  it('defaults to two pictures and reports a different count as a number', async () => {
    await mount();

    const two = el.querySelector<HTMLInputElement>('input[value="2"]')!;
    expect(two.checked).toBeTrue();

    el.querySelector<HTMLInputElement>('input[value="4"]')!.click();
    await settle();

    expect(latest().variantCount).toBe(4);
    // Recorded as this run's own answer, which is what stops the brand's default replacing it.
    expect(latest().variantCountChosen).toBeTrue();
  });

  it('asks only what the run is about when its host shows the brand’s answers elsewhere', async () => {
    let channelReads = 0;
    TestBed.overrideProvider(BrandProfileService, {
      useValue: { listContentChannels: () => ((channelReads += 1), Promise.resolve(channels)) },
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    host.show.set('subject');
    el = fixture.nativeElement;
    await settle();

    expect(byId('cp-pipeline-subject')).not.toBeNull();
    expect(byId('cp-pipeline-concept')).not.toBeNull();
    expect(byId('cp-pipeline-day')).not.toBeNull();
    expect(el.textContent).toContain('When it is for');
    expect(byId('cp-pipeline-channel')).toBeNull();
    expect(el.textContent).not.toContain('How many pictures to try');
    expect(el.textContent).not.toContain('Add a scene element');
    expect(el.textContent).not.toContain('Add a style direction');
    expect(channelReads).withContext('no channel field, so no channel list is read').toBe(0);
  });

  it('asks only the name when a host lays the two halves of the subject out apart', async () => {
    let channelReads = 0;
    TestBed.overrideProvider(BrandProfileService, {
      useValue: { listContentChannels: () => ((channelReads += 1), Promise.resolve(channels)) },
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    host.show.set('name');
    el = fixture.nativeElement;
    await settle();

    expect(byId('cp-pipeline-subject')).not.toBeNull();
    expect(byId('cp-pipeline-concept')).toBeNull();
    expect(byId('cp-pipeline-channel')).toBeNull();
    expect(byId('cp-pipeline-day')).toBeNull();
    expect(el.textContent).not.toContain('How many pictures to try');
    expect(channelReads).withContext('nothing here asks for a channel, so none is read').toBe(0);
  });

  it('asks only the picture in mind for the other half, and reports it as written', async () => {
    let channelReads = 0;
    TestBed.overrideProvider(BrandProfileService, {
      useValue: { listContentChannels: () => ((channelReads += 1), Promise.resolve(channels)) },
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    host.show.set('concept');
    el = fixture.nativeElement;
    await settle();

    expect(byId('cp-pipeline-concept')).not.toBeNull();
    expect(byId('cp-pipeline-subject')).toBeNull();
    expect(byId('cp-pipeline-channel')).toBeNull();
    expect(channelReads).toBe(0);

    const concept = byId<HTMLTextAreaElement>('cp-pipeline-concept');
    concept.value = '  Torn open, steam rising  ';
    concept.dispatchEvent(new Event('input'));
    await settle();

    expect(latest().concept).toBe('  Torn open, steam rising  ');
  });

  it('asks the name and the description as bare fields, with no section round either, when its host names the part', async () => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    host.bare.set(true);
    host.show.set('name');
    el = fixture.nativeElement;
    await settle();

    expect(byId('cp-pipeline-subject')).not.toBeNull();
    expect(el.querySelector('cp-form-section')).toBeNull();
    expect(el.textContent).not.toContain('Or name the dish');

    host.show.set('concept');
    await settle();

    expect(byId('cp-pipeline-concept')).not.toBeNull();
    expect(el.querySelector('cp-form-section')).toBeNull();
    expect(el.querySelector('h2')).toBeNull();
  });

  it('gives the description the whole width, and the one-line name only the reading measure', async () => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    host.bare.set(true);
    host.show.set('concept');
    el = fixture.nativeElement;
    el.style.display = 'block';
    el.style.width = '90rem';
    // The library's tokens are not loaded in a spec, so the measure is given here as the app's stylesheet gives it.
    el.style.setProperty('--cp-measure-field', '30rem');
    document.body.appendChild(el);
    await settle();

    const hostWidth = el.getBoundingClientRect().width;
    expect(byId('cp-pipeline-concept').getBoundingClientRect().width).toBeGreaterThan(hostWidth - 2);

    host.show.set('name');
    await settle();

    expect(byId('cp-pipeline-subject').closest('cp-field')!.getBoundingClientRect().width).toBeLessThanOrEqual(480);
    el.remove();
  });

  it('asks only what a run may change about its brand’s answers, starting from the brand’s count', async () => {
    await mount();
    host.show.set('defaults');
    host.pictureCountDefault.set(3);
    await settle();

    expect(byId('cp-pipeline-subject')).toBeNull();
    expect(byId('cp-pipeline-concept')).toBeNull();
    expect(byId('cp-pipeline-day')).toBeNull();
    expect(byId('cp-pipeline-channel')).not.toBeNull();
    expect(el.textContent).toContain('Add a scene element');
    expect(el.querySelector<HTMLInputElement>('input[value="3"]')!.checked).toBeTrue();

    el.querySelector<HTMLInputElement>('input[value="1"]')!.click();
    await settle();

    expect(latest()).toEqual(jasmine.objectContaining({ variantCount: 1, variantCountChosen: true }));
    expect(el.querySelector<HTMLInputElement>('input[value="1"]')!.checked).toBeTrue();
  });

  it('offers a day and no particular day, and reports the day by name', async () => {
    await mount();

    const select = byId<HTMLSelectElement>('cp-pipeline-day');
    expect(Array.from(select.options).map((option) => option.textContent?.trim())).toEqual([
      'No particular day',
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ]);

    select.value = 'Friday';
    select.dispatchEvent(new Event('change'));
    await settle();

    expect(latest().day).toBe('Friday');

    select.value = '';
    select.dispatchEvent(new Event('change'));
    await settle();

    expect(latest().day).toBeNull();
  });

  it('offers to manage themed days in a drawer beside the step, and not at all without a workspace', async () => {
    await mount();
    expect(buttonWith('Manage themed days')).toBeUndefined();
    expect(el.querySelector('a[href*="themed-days"]')).toBeNull();

    host.workspaceSlug.set('sams-kitchen');
    await settle();

    const open = buttonWith('Manage themed days');
    expect(open).toBeTruthy();
    expect(document.querySelector('cp-themed-days')).toBeNull();

    open.click();
    await settle();

    expect(document.querySelector('cp-themed-days')).not.toBeNull();
  });

  it('asks for no day where its caller says a day means nothing, and keeps every other question', async () => {
    await mount();
    host.showDay.set(false);
    await settle();

    expect(byId('cp-pipeline-day')).toBeNull();
    expect(byId('cp-pipeline-channel')).not.toBeNull();
    expect(el.textContent).toContain('How many pictures to try');
  });

  it('keeps the concept exactly as it was typed and caps it at the length the server accepts', async () => {
    await mount();

    expect(byId<HTMLTextAreaElement>('cp-pipeline-concept').maxLength).toBe(1000);

    await type('cp-pipeline-concept', '  Two hands lifting the lid.  ');
    expect(latest().concept).toBe('  Two hands lifting the lid.  ');
  });

  it('adds, edits and removes a scene element, dropping a row the creator emptied', async () => {
    await mount();
    expect(el.textContent).toContain('Nothing yet');

    buttonWith('Add a scene element').click();
    await settle();

    const row = el.querySelector<HTMLInputElement>('input[id^="cp-pipeline-scene-"]')!;
    row.value = 'marble slab';
    row.dispatchEvent(new Event('input'));
    await settle();
    expect(latest().scene).toEqual(['marble slab']);

    row.value = '   ';
    row.dispatchEvent(new Event('input'));
    await settle();
    expect(latest().scene).toEqual([]);

    buttonWith('Remove').click();
    await settle();
    expect(el.querySelector('input[id^="cp-pipeline-scene-"]')).toBeNull();
  });

  it('stops adding scene elements at the cap, and says why', async () => {
    await mount({ ...emptyContentPipelineConfig(), scene: Array.from({ length: 10 }, (_, i) => `p${i}`) });

    expect(buttonWith('Add a scene element').disabled).toBeTrue();
    expect(el.textContent).toContain('as many scene elements as one picture can carry');
  });

  it('caps one scene element at the length the server accepts', async () => {
    await mount({ ...emptyContentPipelineConfig(), scene: ['marble slab'] });

    expect(el.querySelector<HTMLInputElement>('input[id^="cp-pipeline-scene-"]')!.maxLength).toBe(300);
  });

  it('names every Remove so a screen reader hears which row it belongs to', async () => {
    await mount({ ...emptyContentPipelineConfig(), scene: ['marble slab'], style: ['soft window light'] });

    const labels = Array.from(el.querySelectorAll('button[aria-label]')).map((button) =>
      button.getAttribute('aria-label'),
    );
    expect(labels).toContain('Remove scene element 1');
    expect(labels).toContain('Remove style direction 1');
  });

  it('clears the rows on screen when the host replaces the draft, so a new run shows no old scene', async () => {
    await mount({ ...emptyContentPipelineConfig(), scene: ['marble slab'], style: ['soft window light'] });
    expect(el.querySelector<HTMLInputElement>('input[id^="cp-pipeline-scene-"]')!.value).toBe('marble slab');

    host.config.set(emptyContentPipelineConfig());
    await settle();

    expect(el.querySelector('input[id^="cp-pipeline-scene-"]')).toBeNull();
    expect(el.querySelector('input[id^="cp-pipeline-style-"]')).toBeNull();
  });

  it('keeps a row the creator has just added and not yet filled in', async () => {
    await mount();

    buttonWith('Add a scene element').click();
    await settle();

    expect(el.querySelector('input[id^="cp-pipeline-scene-"]')).not.toBeNull();
    expect(latest()).toBeUndefined();
  });

  it('marks no field optional, because the step says it once in its own legend', async () => {
    await mount();

    expect(el.querySelectorAll('[aria-required="true"]').length).toBe(0);
    expect(el.textContent).not.toContain('(optional)');
  });

  describe('what the picture is of', () => {
    it("keeps the creator's name for the dish, up to the length the context stores", async () => {
      await mount();

      await type('cp-pipeline-subject', 'Fattoush salad with radishes and grilled chicken shawarma');

      expect(latest().subject).toBe('Fattoush salad with radishes and grilled chicken shawarma');

      // Bounded at the control, so a creator is stopped while typing rather than by a refusal afterwards.
      expect(byId<HTMLInputElement>('cp-pipeline-subject').maxLength).toBe(200);
    });

    it('asks for the name as the way in when there is no recipe, with nothing said about being optional', async () => {
      await mount();

      expect(el.textContent).toContain('Or name the dish');
      const field = el.querySelector('#cp-pipeline-subject')!.closest('cp-field')!;
      expect(field.textContent).not.toMatch(/optional/i);
      expect(field.querySelector('[aria-required="true"]')).toBeNull();
    });

    it('stops asking for a name while a recipe is linked, keeps what was typed, and asks again when it is unlinked', async () => {
      await mount({ ...emptyContentPipelineConfig(), subject: 'Soda bread' });
      host.linkedRecipeTitle.set("Nan's Soda Bread");
      await settle();

      // One answer to "what is it?" at a time: the recipe wins, so a name field would be a second answer nothing reads.
      expect(byId('cp-pipeline-subject')).toBeNull();
      expect(el.textContent).not.toContain('Or name the dish');
      // The creator's own words are not cleared by it going away.
      expect(host.config().subject).toBe('Soda bread');

      host.linkedRecipeTitle.set(null);
      await settle();

      expect(byId<HTMLInputElement>('cp-pipeline-subject').value).toBe('Soda bread');
    });
  });
});
