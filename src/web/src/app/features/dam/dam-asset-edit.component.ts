import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  CpButtonComponent,
  CpComboboxComponent,
  CpComboboxOption,
  CpDrawerComponent,
  CpFieldComponent,
  CpFormSectionComponent,
  CpNoticeComponent,
  CpSkeletonComponent,
} from '@creator-pantry/ui';

import { ConfirmService } from '../../core/confirm.service';
import { ContentChannel } from '../../models/brand-profile.models';
import { DAY_OF_WEEK_VALUES, DayOfWeek } from '../../models/content-seed.models';
import {
  DAM_ASSET_DAYS,
  DAM_ASSET_LIMITS,
  DAM_METADATA_FIELDS,
  DamAssetDetail,
  DamAssetMetadataDraft,
  DamMetadataField,
  DamMetadataTextField,
  damMetadataChanges,
  damMetadataDraftOf,
  damMetadataFieldFor,
  encodeDamAssetPatch,
  rebaseDamMetadataDraft,
  validateDamMetadataDraft,
} from '../../models/dam-asset.models';
import { decodeEnum } from '../../models/recipe.models';
import { WorkspaceTag } from '../../models/workspace-tag.models';
import { DamAssetService } from '../../services/dam-asset.service';
import { WorkspaceTagService } from '../../services/workspace-tag.service';
import { DamTagRecipeComponent } from './dam-tag-recipe.component';

type SaveState = 'editing' | 'saving' | 'reloading';
type TagPhase = 'loading' | 'ready' | 'unavailable';

interface ChannelOption {
  readonly key: string;
  readonly label: string;
}

/** The control each field's error is put beside, and focus is sent to. */
const FIELD_IDS: Readonly<Record<DamMetadataField, string>> = {
  title: 'cp-dam-edit-title',
  description: 'cp-dam-edit-description',
  altText: 'cp-dam-edit-alt-text',
  channelKey: 'cp-dam-edit-channel',
  platformKey: 'cp-dam-edit-platform',
  day: 'cp-dam-edit-day',
  styleKey: 'cp-dam-edit-style',
  rightsHolder: 'cp-dam-edit-rights-holder',
  attributionText: 'cp-dam-edit-attribution',
  tagIds: 'cp-dam-edit-add-tag',
};

/**
 * Editing what a creator said about one library asset (DAM-UI-004).
 *
 * `CpDrawerComponent` rather than `ConfirmService`: this hosts a form with its own fields, validation and focus
 * order, not a question with two answers.
 *
 * **Only what changed is sent.** The save is a merge patch: a field the creator did not touch is left out, so
 * it cannot be blanked by accident, and a field they emptied is sent as a clear. Nothing about the picture
 * itself can be reached from here — a new file is a new version, which is the other dialog.
 *
 * **A conflict keeps the creator's work.** When someone else has changed the asset, nothing is saved and
 * nothing typed is lost: the dialog stays open, says so, and offers to load the latest. Their own changes are
 * carried onto it; every field they did not touch takes the newer value, so a stale copy is never sent back
 * over a collaborator's edit.
 *
 * **Leaving with unsaved changes asks first**, through `ConfirmService`, where dismissing means "stay".
 *
 * **Tags are chosen from the workspace's own vocabulary** and never invented here: the route refuses an id it
 * does not know, so a typo cannot become a permanent tag. The vocabulary failing to load does not stop the
 * edit — the tags already on the asset can still be removed.
 *
 * **Alt text is only ever the creator's own words.** Nothing here writes it for them or suggests one from the
 * title: nothing in this application has looked at the picture (.claude/rules/media.md).
 *
 * **Inline, it is the same form on a guided step** (13A.21): no drawer, the parts of it that step is about, and
 * a {@link saveForStep} the step's Continue calls. A save there leaves the form open on what the server answered,
 * rather than closing, because the step is still on screen.
 */
@Component({
  selector: 'cp-dam-asset-edit',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    CpButtonComponent,
    CpComboboxComponent,
    CpDrawerComponent,
    CpFieldComponent,
    CpFormSectionComponent,
    CpNoticeComponent,
    CpSkeletonComponent,
    DamTagRecipeComponent,
  ],
  templateUrl: './dam-asset-edit.component.html',
  styleUrl: './dam-asset-edit.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DamAssetEditComponent {
  private readonly assets = inject(DamAssetService);
  private readonly tagService = inject(WorkspaceTagService);
  private readonly confirm = inject(ConfirmService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly open = input(false);
  readonly workspaceSlug = input.required<string>();
  /** The asset as last read. Its values and its token are taken when the dialog opens, not while it is open. */
  readonly asset = input.required<DamAssetDetail>();
  readonly channels = input<readonly ContentChannel[]>([]);
  /** True on a guided step: the form is drawn in place, open for as long as it is on screen (13A.21). */
  readonly inline = input(false);
  /** Which parts of the form show: all of them, what the picture is (and is for, and its rights), or its tags. */
  readonly sections = input<'all' | 'describe' | 'tags'>('all');

  readonly closed = output<void>();
  /** The asset as the server now has it, after a save. */
  readonly saved = output<DamAssetDetail>();
  /** A newer read of the asset, fetched to resolve a conflict, so the page behind the dialog is not stale. */
  readonly refreshed = output<DamAssetDetail>();

  protected readonly limits = DAM_ASSET_LIMITS;
  protected readonly dayChoices = [
    { id: '', label: 'No day' },
    ...DAM_ASSET_DAYS.map((day) => ({ id: day, label: day })),
  ];
  protected readonly channelChoices = computed(() => [
    { id: '', label: 'No channel' },
    ...this.channelOptions().map((option) => ({ id: option.key, label: option.label })),
  ]);
  protected readonly ids = FIELD_IDS;

  /**
   * What the form started from. A signal, because the dirty state is derived from it and it moves — on open,
   * and again when a conflict is resolved onto a newer read.
   */
  private readonly baseline = signal<DamAssetMetadataDraft | null>(null);
  protected readonly draft = signal<DamAssetMetadataDraft | null>(null);
  /** The token the next save quotes. From the read the baseline came from, never from anywhere newer. */
  private readonly token = signal('');

  protected readonly saveState = signal<SaveState>('editing');
  /** A problem about the whole edit, as opposed to one field. */
  protected readonly problem = signal('');
  /** True while the asset is known to have moved under this edit and the latest has not been loaded. */
  protected readonly conflicted = signal(false);
  /** Said once after a conflict is resolved, so the creator knows what just happened to the form. */
  protected readonly rebasedNotice = signal('');
  private readonly fieldErrors = signal<Readonly<Partial<Record<DamMetadataField, string>>>>({});

  /**
   * The key one logical edit is saved under. Held across a retry of the same edit, so a save whose response
   * was lost replays instead of conflicting with itself — and dropped whenever the edit changes.
   */
  private idempotencyKey: string | null = null;

  protected readonly tagPhase = signal<TagPhase>('loading');
  private readonly vocabulary = signal<readonly WorkspaceTag[]>([]);
  protected readonly tagQuery = signal('');
  protected readonly tagToAdd = signal<CpComboboxOption | null>(null);

  protected readonly busy = computed(() => this.saveState() !== 'editing');

  /** Open as a drawer, or always when inline. */
  protected readonly isOpen = computed(() => this.inline() || this.open());

  protected readonly showsDescribe = computed(() => this.sections() !== 'tags');
  protected readonly showsTags = computed(() => this.sections() !== 'describe');

  /**
   * Whether the Tags part is drawn. With no tag on the picture and none in the workspace there is nothing to
   * remove and nothing to pick, so it is left out rather than shown empty. While the vocabulary is still being
   * read it waits, so it does not appear and vanish; a failed read still shows, with its way to try again. A
   * step that is only about tags always draws it.
   */
  protected readonly showsTagSection = computed(
    () =>
      this.showsTags() &&
      (this.sections() === 'tags' ||
        this.chosenTags().length > 0 ||
        this.vocabulary().length > 0 ||
        this.tagPhase() === 'unavailable'),
  );

  /** True while a save is on its way, for a step's "Saving…". */
  readonly saving = computed(() => this.saveState() === 'saving');

  /** The asset the form was seeded from, so an inline form is seeded once per asset and not on every read of it. */
  private seededId: string | null = null;

  /** True when saving would change something. Public, so the page can warn before navigating away. */
  readonly dirty = computed(() => {
    const baseline = this.baseline();
    const draft = this.draft();

    return this.isOpen() && baseline !== null && draft !== null && damMetadataChanges(baseline, draft).length > 0;
  });

  /**
   * Active channels, plus the one this asset already carries when it is retired or unknown — so opening the
   * form and saving another field never appears to change the channel.
   */
  protected readonly channelOptions = computed<readonly ChannelOption[]>(() => {
    const options: ChannelOption[] = this.channels()
      .filter((channel) => channel.isActive)
      .map((channel) => ({ key: channel.key, label: channel.displayName }));

    const current = this.draft()?.channelKey.trim() ?? '';
    if (current !== '' && !options.some((option) => option.key === current)) {
      const known = this.channels().find((channel) => channel.key === current);
      options.push({ key: current, label: known ? `${known.displayName} (retired)` : current });
    }

    return options;
  });

  /** A name for every tag id the form can hold: the vocabulary, and the asset's own tags, retired or not. */
  private readonly tagNames = computed(() => {
    const names = new Map<string, string>();
    for (const tag of this.vocabulary()) names.set(tag.id, tag.name);
    for (const tag of this.asset().tags) if (!names.has(tag.id)) names.set(tag.id, tag.name);

    return names;
  });

  protected readonly chosenTags = computed<readonly WorkspaceTag[]>(() => {
    const names = this.tagNames();

    return (this.draft()?.tagIds ?? []).map((id) => ({ id, name: names.get(id) ?? 'Unnamed tag' }));
  });

  protected readonly addableTags = computed<readonly CpComboboxOption[]>(() => {
    const chosen = new Set(this.draft()?.tagIds ?? []);

    return this.vocabulary()
      .filter((tag) => !chosen.has(tag.id))
      .map((tag) => ({ id: tag.id, label: tag.name }));
  });

  constructor() {
    // Seeded when the dialog opens and not again while it is open: the asset input can change underneath an
    // open form (a conflict re-read does that), and re-seeding then would throw the creator's typing away.
    effect(() => {
      if (this.inline()) {
        // Inline, the form is open as long as it is on screen; a new asset seeds it, a newer read of this one
        // does not — that is what the save and the conflict re-read hand back, and seeding then would lose typing.
        const id = this.asset().id;
        if (id === this.seededId) return;

        this.seededId = id;
        untracked(() => this.begin());
        return;
      }

      if (!this.open()) return;

      untracked(() => this.begin());
    });
  }

  /**
   * For a guided step's Continue (13A.21): saves what changed, and says whether the step may move on. Nothing
   * changed is nothing to save. A refusal keeps the creator on the form, with the reason beside it.
   */
  async saveForStep(): Promise<boolean> {
    if (this.conflicted() || this.busy()) return false;
    if (!this.dirty()) return true;

    return this.save();
  }

  // ---- Fields ----

  protected setText(field: DamMetadataTextField, event: Event): void {
    const target = event.target;
    const value = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target.value : '';

    this.change({ [field]: value }, field);
  }

  protected setChannel(value: string): void {
    this.change({ channelKey: value }, 'channelKey');
  }

  protected setDay(value: string): void {
    this.change({ day: decodeEnum<DayOfWeek>(DAY_OF_WEEK_VALUES, value) }, 'day');
  }

  protected pickTag(option: CpComboboxOption | null): void {
    this.tagToAdd.set(option);
  }

  protected addTag(): void {
    const option = this.tagToAdd();
    const draft = this.draft();
    if (option === null || draft === null || draft.tagIds.includes(option.id)) return;

    this.change({ tagIds: [...draft.tagIds, option.id] }, 'tagIds');
    this.tagToAdd.set(null);
    this.tagQuery.set('');
  }

  protected removeTag(tagId: string): void {
    const draft = this.draft();
    if (draft === null) return;

    this.change({ tagIds: draft.tagIds.filter((id) => id !== tagId) }, 'tagIds');
    // The button just pressed is gone, so focus goes to the control that adds one back.
    this.focusField('tagIds');
  }

  protected retryTags(): void {
    void this.loadTags();
  }

  /** The drawer that tags a recipe, where this workspace's tags are made. */
  protected readonly tagRecipeOpen = signal(false);
  /** Made the first time it is asked for, so a form nobody tags a recipe from never reads the recipes. */
  protected readonly tagRecipeMounted = signal(false);

  protected openTagRecipe(event: Event): void {
    // Focus first, so the drawer gives it back to the button that asked.
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    this.tagRecipeMounted.set(true);
    this.tagRecipeOpen.set(true);
  }

  /** A recipe may have made a tag while the drawer was open: read them again, and carry on from the picker. */
  protected async tagRecipeClosed(): Promise<void> {
    this.tagRecipeOpen.set(false);
    await this.loadTags();
    if (this.addableTags().length > 0) this.focusField('tagIds');
  }

  protected errorFor(field: DamMetadataField): string {
    return this.fieldErrors()[field] ?? '';
  }

  // ---- Save, conflict, cancel ----

  protected async save(): Promise<boolean> {
    const baseline = this.baseline();
    const draft = this.draft();
    if (baseline === null || draft === null || this.busy() || this.conflicted()) return false;

    const errors = validateDamMetadataDraft(draft);
    this.fieldErrors.set(errors);
    const firstInvalid = DAM_METADATA_FIELDS.find((field) => errors[field]);
    if (firstInvalid) {
      this.problem.set('');
      this.focusField(firstInvalid);
      return false;
    }

    if (damMetadataChanges(baseline, draft).length === 0) return true;

    const slug = this.workspaceSlug();
    const assetId = this.asset().id;
    this.idempotencyKey ??= crypto.randomUUID();
    this.saveState.set('saving');
    this.problem.set('');
    this.rebasedNotice.set('');

    const outcome = await this.assets.patchMetadata(
      slug,
      assetId,
      encodeDamAssetPatch(this.token(), baseline, draft),
      this.idempotencyKey,
    );

    this.saveState.set('editing');

    switch (outcome.status) {
      case 'updated':
        this.saved.emit(outcome.asset);
        if (this.inline()) {
          // Still on screen: the form now stands on what the server answered, with the token it gave.
          const saved = damMetadataDraftOf(outcome.asset);
          this.baseline.set(saved);
          this.draft.set(saved);
          this.token.set(outcome.asset.concurrencyToken);
          this.idempotencyKey = null;
          this.rebasedNotice.set('Saved.');
          return true;
        }
        this.end();
        return true;

      case 'stale':
        // The token this was composed against is spent, and so is the key: the next save is a different
        // edit, against an asset the creator has not seen yet. Everything they typed stays.
        this.idempotencyKey = null;
        this.conflicted.set(true);
        this.problem.set(
          'Someone else changed this picture while you were editing, so nothing was saved. Your changes are still here.',
        );
        return false;

      case 'invalid': {
        const mapped: Partial<Record<DamMetadataField, string>> = {};
        for (const [name, messages] of Object.entries(outcome.fieldErrors)) {
          const field = damMetadataFieldFor(name);
          if (field !== null && messages.length > 0) mapped[field] = messages[0];
        }

        this.fieldErrors.set(mapped);
        this.problem.set(
          Object.keys(mapped).length > 0 ? 'Some of these changes could not be saved.' : outcome.message,
        );

        const first = DAM_METADATA_FIELDS.find((field) => mapped[field]);
        if (first) this.focusField(first);
        return false;
      }

      case 'forbidden':
        this.problem.set('You need Contributor access in this workspace to change a picture. Nothing was saved.');
        return false;

      case 'not_found':
        this.problem.set('This picture is no longer in the library, so there is nothing to save to.');
        return false;

      default:
        this.problem.set('The changes could not be saved just now. They are still here, so try again.');
        return false;
    }
  }

  /**
   * Resolve a conflict: read the asset again, and carry the creator's changes onto it.
   *
   * Nothing is saved by this. It puts the form on a fresh footing — the newer values for what was not touched,
   * the creator's own for what was, and the new token — and leaves Save to them, so they can see what moved.
   */
  protected async loadLatest(): Promise<void> {
    const staleBaseline = this.baseline();
    const draft = this.draft();
    if (staleBaseline === null || draft === null || this.busy()) return;

    this.saveState.set('reloading');
    const outcome = await firstValueFrom(this.assets.detail(this.workspaceSlug(), this.asset().id));
    this.saveState.set('editing');

    if (outcome.status === 'found') {
      const latest = damMetadataDraftOf(outcome.asset);

      this.draft.set(rebaseDamMetadataDraft(staleBaseline, draft, latest));
      this.baseline.set(latest);
      this.token.set(outcome.asset.concurrencyToken);
      this.idempotencyKey = null;
      this.conflicted.set(false);
      this.fieldErrors.set({});
      this.problem.set('');
      this.rebasedNotice.set(
        this.dirty()
          ? 'The latest version is loaded and your changes are still here. Check them, then save.'
          : 'The latest version is loaded. It already has everything you changed, so there is nothing left to save.',
      );
      this.refreshed.emit(outcome.asset);
      return;
    }

    this.problem.set(
      outcome.status === 'not_found'
        ? 'This picture is no longer in the library, so there is nothing to save to.'
        : 'The latest version could not be loaded just now. Your changes are still here, so try again.',
    );
  }

  /** Close without saving. Asks first when that would lose something, and never while a save is running. */
  protected async cancel(): Promise<void> {
    if (this.busy()) return;

    if (this.dirty()) {
      const discard = await this.confirm.confirm({
        title: 'Discard your changes?',
        message: 'What you changed here has not been saved, and closing now will lose it.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
      });
      if (!discard) return;
    }

    this.end();
  }

  /**
   * Escape in the tag picker belongs to the picker: it closes the picker's own list and never the drawer.
   * Marking it handled is what the drawer looks for before it asks to close; Escape anywhere else reaches the
   * drawer untouched, which asks through `closeRequested` and so through {@link cancel}.
   */
  protected onEscape(event: Event): void {
    if (event.target instanceof Element && event.target.closest('cp-combobox')) event.preventDefault();
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  // ---- Internals ----

  private begin(): void {
    const asset = this.asset();
    const draft = damMetadataDraftOf(asset);

    this.baseline.set(draft);
    this.draft.set(draft);
    this.token.set(asset.concurrencyToken);
    this.idempotencyKey = null;
    this.saveState.set('editing');
    this.problem.set('');
    this.conflicted.set(false);
    this.rebasedNotice.set('');
    this.fieldErrors.set({});
    this.tagQuery.set('');
    this.tagToAdd.set(null);

    void this.loadTags();
  }

  private end(): void {
    this.baseline.set(null);
    this.draft.set(null);
    this.closed.emit();
  }

  private change(patch: Partial<DamAssetMetadataDraft>, field: DamMetadataField): void {
    const draft = this.draft();
    if (draft === null) return;

    this.draft.set({ ...draft, ...patch });
    // A different edit from the one the key was minted for.
    this.idempotencyKey = null;
    this.rebasedNotice.set('');

    if (this.fieldErrors()[field]) {
      const { [field]: _cleared, ...rest } = this.fieldErrors();
      this.fieldErrors.set(rest);
    }
  }

  private async loadTags(): Promise<void> {
    const slug = this.workspaceSlug();
    this.tagPhase.set('loading');

    const outcome = await this.tagService.list(slug);
    // The dialog may have been closed, or the workspace changed, while the vocabulary was being read.
    if (!this.isOpen() || this.workspaceSlug() !== slug) return;

    if (outcome.status === 'found') {
      this.vocabulary.set(outcome.tags);
      this.tagPhase.set('ready');
    } else {
      this.vocabulary.set([]);
      this.tagPhase.set('unavailable');
    }
  }

  private focusField(field: DamMetadataField): void {
    // After the render that shows the error, so the control is described by it when focus arrives.
    setTimeout(() => {
      // From the document, not this element: an open drawer moves its content to <body>.
      this.host.nativeElement.ownerDocument.getElementById(FIELD_IDS[field])?.focus();
    });
  }
}
