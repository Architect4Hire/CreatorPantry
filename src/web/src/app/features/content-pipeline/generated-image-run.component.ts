import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  CpButtonComponent,
  CpChoiceGroupComponent,
  CpDrawerComponent,
  CpChoiceOption,
  CpEmptyStateComponent,
  CpFieldComponent,
  CpFormSectionComponent,
  CpGeneratedComponent,
  CpNoticeComponent,
  CpProgressComponent,
  CpSkeletonComponent,
  CpStatusPillComponent,
} from '@creator-pantry/ui';

import { ConfirmService } from '../../core/confirm.service';
import {
  CONTENT_PIPELINE_LIMITS,
  ContentPipelineImagesState,
  clampVariantCount,
} from '../../models/content-pipeline.models';
import { CreativeContextReference } from '../../models/creative-context.models';
import {
  DAM_ASSET_LIMITS,
  DamCreatedAsset,
  DamKeepDraft,
  DamKeepRecipe,
  encodeDamKeep,
  validateDamKeepDraft,
} from '../../models/dam-asset.models';
import {
  GeneratedImageSubject,
  StagedImage,
  generatedImageFailureSentence,
  isStagedImageActionable,
} from '../../models/generated-image.models';
import { DamAssetService } from '../../services/dam-asset.service';
import { matchSavedPictures } from '../../services/dam-saved-pictures';
import { GeneratedImageService, StagedImageRejectOutcome } from '../../services/generated-image.service';
import { AccountAiUsage } from '../../models/ai-usage.models';
import {
  GeneratedImageLimitRefusal,
  GeneratedImageQualityClass,
  GeneratedImageQualityClasses,
  GeneratedImageQuote,
} from '../../models/generated-image.models';
import { AiUsageService } from '../../services/ai-usage.service';
import { allowanceIsCountable, formatAllowanceAmount, formatAllowanceReset } from '../../shared/allowance-text';
import { IdempotencyKey } from './content-pipeline-idempotency';
import { ContentPipelineImageGridComponent } from './content-pipeline-image-grid.component';
import { ContentPipelineImageLightboxComponent } from './content-pipeline-image-lightbox.component';
import {
  GENERATED_IMAGE_RUN_DETAIL,
  GENERATED_IMAGE_RUN_LABELS,
  GENERATED_IMAGE_RUN_TONES,
  StagedImageSave,
  retentionDeadlineText,
} from './content-pipeline-image-presentation';
import { GeneratedImageTracker } from './generated-image-tracker';

/** "One picture" or "3 pictures" — the count a sentence can be built around. */
function pictureCount(count: number): string {
  return count === 1 ? 'One picture' : `${count} pictures`;
}

/**
 * The sentences that depend on where this run is shown.
 *
 * A run is the same work on a pipeline step and on the Image Studio, but "change it on the previous step" is
 * only true on one of them. Everything a caller may reword is here, so nothing else about the run can drift
 * between the two.
 */
export interface GeneratedImageRunWording {
  /** Under the first section's heading: where the prompt being shown came from. */
  readonly makeIntro: string;
  /** Shown instead of the recap when there is no prompt to send. */
  readonly noPrompt: string;
  /** Finishes "Your prompt is longer than we can send — n of m characters." with where to shorten it. */
  readonly tooLongRemedy: string;
  /** Finishes "Asking for n pictures." with where to change the count. */
  readonly countRemedy: string;
  readonly forbidden: string;
  /** The second section's heading, which differs because what the creator does there differs. */
  readonly chooseHeading: string;
  readonly chooseIntro: string;
  /** What keeping — or saving — a picture means here, said above the grid. */
  readonly keepNote: string;
  /** Finishes "These pictures stop being available after <when>," with what to do about it. */
  readonly expiryRemedy: string;
}

/** How long a quote waits after the count last changed before it asks, so stepping through counts asks once. */
export const QUOTE_SETTLE_MS = 250;

/** A count of pictures inside a sentence; {@link pictureCount} starts one. */
function picturesInSentence(count: number): string {
  return count === 1 ? 'one picture' : `${count} pictures`;
}

/**
 * Today's pictures and a trial's, in the server's figures (DL.9), or null when it states neither. Both are said when
 * both apply rather than one chosen by comparing them: which of the two binds is admission's to judge, not this one's.
 */
function picturesLeftSentence(usage: AccountAiUsage): string | null {
  const today = usage.picturesToday;
  const trial = usage.trialPictures;
  const parts: string[] = [];

  if (today !== null) {
    const plan = usage.plan === null ? 'your plan’s' : `your ${usage.plan.name} plan’s`;
    parts.push(`${leftWord(today.left)} of ${plan} ${today.cap} pictures left today. ${moreComeBack(today.resetsAt)}`);
  }

  if (trial !== null) {
    parts.push(`${leftWord(trial.left)} of your trial’s ${trial.cap} pictures left in all.`);
  }

  return parts.length === 0 ? null : parts.join(' ');
}

function leftWord(count: number): string {
  return count === 0 ? 'None' : String(count);
}

/** When a day's pictures come back. The day is UTC's (LimitDay), so it is said in UTC whatever the creator's zone. */
function moreComeBack(resetsAt: string | null): string {
  const when = resetsAt === null ? null : formatAllowanceReset(resetsAt, 'Etc/UTC');

  return when === null ? 'More come back at midnight UTC.' : `More come back on ${when} (UTC).`;
}

/**
 * What each quality class is called and what it is for (AP.3.1A), in words the owner approved. A plain steer
 * between classes, never a promise about how a particular picture will look; the price beside it is always the
 * server's.
 */
export const QUALITY_CLASS_WORDING: Readonly<
  Record<GeneratedImageQualityClass, { readonly label: string; readonly purpose: string }>
> = {
  Draft: { label: 'Draft', purpose: 'Quick, for trying an idea.' },
  Standard: { label: 'Standard', purpose: 'Good for most posts.' },
  High: { label: 'High', purpose: 'Finer detail.' },
  High2K: { label: 'High, 2K', purpose: 'Finer detail, larger.' },
  High4K: { label: 'High, 4K', purpose: 'Finer detail, at the largest size.' },
};

/** The Content Pipeline's wording, and the default — it was the first caller. */
export const PIPELINE_IMAGE_RUN_WORDING: GeneratedImageRunWording = {
  makeIntro:
    'This is the prompt from the last step, exactly as it will be sent. Change it there if it is not right yet.',
  noPrompt: 'There is no prompt yet. Go back a step and write one, or have one written for you.',
  tooLongRemedy: 'Shorten it on the previous step.',
  countRemedy: 'Change that on the first step.',
  forbidden: 'You do not have permission to make pictures in this workspace. Ask an Owner or Editor to run this step.',
  chooseHeading: 'Choose the keepers',
  chooseIntro: 'Keep the ones worth using. Downloading gives you a copy you keep yourself.',
  keepNote: 'Keeping a picture here marks it for the steps that follow. Nothing is filed in your library on this step.',
  expiryRemedy: 'so download anything you want to keep for longer.',
};

/**
 * What a run needs to file its pictures in the library (AF.4.2). Null on a surface that files none.
 *
 * Supplying it is what turns marking a keeper into saving one: the two are the same decision, so a surface
 * that files pictures offers one control for it and not two.
 */
export interface GeneratedImageRunLibrary {
  /**
   * A title to start the save form with — the work's own, or its recipe's.
   *
   * Never one built from the prompt: a prompt describes what was asked for, which is not a fact about the
   * picture that came back (.claude/rules/media.md).
   */
  readonly defaultTitle: string;
  /** The recipe the work is about, offered as the asset's link and removable in the form. */
  readonly defaultRecipe: DamKeepRecipe | null;
  /**
   * The work's creative-context references, where a picture saved before this visit is found again.
   *
   * A staged picture's own row says it is `Kept` and never which asset holds it, so the asset is matched back
   * through the `DamAsset` references the work names — which is exactly what saving one puts there.
   */
  readonly references: readonly CreativeContextReference[];
  /** The piece of work these pictures are for, once it is filed, so a save names the asset on it. */
  readonly creativeContextId?: string | null;
}

/** One picture's save, as this run holds it between the form and the screen. */
interface SaveRecord {
  readonly state: 'saving' | 'saved' | 'failed';
  /** The asset it is in the library as, once that is known. */
  readonly assetId: string | null;
  readonly title: string | null;
  /** Why the last attempt did not land. Empty unless `failed`. */
  readonly problem: string;
}

const STAGED_SAVE: StagedImageSave = { state: 'staged', assetId: null, title: null, problem: '' };

/**
 * One run of pictures: from a prompt to the ones worth keeping (IMG-003, IMG-005/006).
 *
 * **Written once for its two callers** — the Content Pipeline's images step and the Image Studio. The tracker's
 * staleness discipline and the per-workspace follow key below are what keep one workspace's run out of
 * another's screen, and a second copy of them would be a second thing to keep right.
 *
 * **Two sections in the order the work happens** — asking for the pictures, then choosing among them. The
 * second appears once there is something in it, because an empty contact sheet is not a thing to choose from.
 *
 * **One checkbox, "Keep this one", and what it means depends on the surface.** Without
 * {@link GeneratedImageRunComponent.library} a tick is a mark: `GeneratedImageStatus.Kept` then never arrives, a
 * marked picture is still `Staged` server-side, and retention will collect it on its own schedule — which the
 * run says rather than letting a tick imply something was put away safely. **With a library a tick chooses what
 * to file** (AF.4.2): the ticked pictures are saved together, from a title and a button in the page and in the
 * drawer — no dialog — and a saved picture is permanent, can no longer be declined here, and carries the way to
 * its asset. What is left unticked is what "Tidy away" removes.
 *
 * **A saved picture is saved because the server says so**, not because this screen remembers it. The `Kept`
 * status is the authority and survives a reload, another device and another tab; the asset's own id is the
 * one thing a staged row does not carry, so it is handed over by a save made here and matched back through
 * the work's references otherwise.
 *
 * **Nothing here cancels.** The contract offers asking, reading, looking, downloading and declining; a control
 * claiming to cancel a generation would promise what the server cannot honour, so "Stop checking" says what it
 * actually does.
 *
 * Controlled: it renders the state handed in and emits the next one, so its caller stays the single source of
 * truth and what is on screen is always what is kept.
 */
@Component({
  selector: 'cp-generated-image-run',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    CpButtonComponent,
    CpChoiceGroupComponent,
    CpDrawerComponent,
    CpEmptyStateComponent,
    CpFieldComponent,
    CpFormSectionComponent,
    CpGeneratedComponent,
    CpNoticeComponent,
    CpProgressComponent,
    CpSkeletonComponent,
    CpStatusPillComponent,
    ContentPipelineImageGridComponent,
    ContentPipelineImageLightboxComponent,
  ],
  templateUrl: './generated-image-run.component.html',
  styleUrl: './generated-image-run.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GeneratedImageRunComponent {
  private readonly service = inject(GeneratedImageService);
  private readonly assets = inject(DamAssetService);
  private readonly confirm = inject(ConfirmService);
  private readonly usage = inject(AiUsageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly workspaceSlug = input.required<string>();
  /** The prompt as the caller holds it. Trimmed here before it is shown or sent; nothing here edits it. */
  readonly promptText = input.required<string>();
  /** What the request tells the provider to avoid, or null. Shown in the recap as well as sent. */
  readonly avoidText = input<string | null>(null);
  readonly variantCount = input.required<number>();
  /** What the pictures are for — the work and its recipe — sent with the request so the run records it. */
  readonly subject = input<GeneratedImageSubject | null>(null);
  readonly state = input.required<ContentPipelineImagesState>();
  /**
   * The pictures the creator has marked, where this surface marks rather than files.
   *
   * An input rather than part of {@link state} since AF.4.3, because the two live in different places: the
   * run id is kept on the device, and a mark is a decision about the work and belongs to the work. The run
   * renders what it is handed and announces a change; where that change is written is the caller's business.
   */
  readonly keepers = input<readonly string[]>([]);
  readonly wording = input<GeneratedImageRunWording>(PIPELINE_IMAGE_RUN_WORDING);
  /** Prefixes the two sections' ids, so a caller with its own in-page navigation can name them. */
  readonly sectionIdPrefix = input('cp-pipeline-images');
  /**
   * Whether the provenance line names the service and model that made the pictures. A guided step leaves them out
   * (13A.19): the pictures are still marked as generated, and what made them stays recorded on the server.
   */
  readonly showMaker = input(true);
  /**
   * Whether the pictures are looked at, kept and declined in a drawer rather than on the page. A guided workflow turns
   * this on: the page then holds a sentence on where things stand and a button, and pressing Make opens the drawer on
   * the pictures arriving. The request, the keeps and the saves are the same either way.
   */
  readonly inDrawer = input(false);

  /** True while the drawer holding the pictures is open. */
  protected readonly drawerOpen = signal(false);

  /** Focus goes to the button first, so that is where it returns when the drawer closes. */
  protected openDrawer(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    this.drawerOpen.set(true);
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
    this.drawerSteppedAside = false;
  }

  /**
   * The larger view is a modal that sits in the page, and a drawer makes the page inert while it is open — a view drawn
   * over it could not be used. So the drawer steps aside for it and comes back when it closes, on the same pictures,
   * rather than leaving either unreachable.
   */
  private drawerSteppedAside = false;

  private stepAside(): void {
    if (!this.drawerOpen()) return;

    this.drawerOpen.set(false);
    this.drawerSteppedAside = true;
  }

  private comeBack(): void {
    if (!this.drawerSteppedAside || this.lightboxId() !== null) return;

    this.drawerSteppedAside = false;
    this.drawerOpen.set(true);
  }

  /** What this surface needs to file pictures in the library, or null when it files none. */
  readonly library = input<GeneratedImageRunLibrary | null>(null);

  readonly changed = output<ContentPipelineImagesState>();
  /** One picture marked or unmarked. The caller writes it wherever its keepers live. */
  readonly keepToggled = output<{ readonly id: string; readonly keep: boolean }>();
  readonly announced = output<string>();
  /**
   * A picture is in the library as this asset — saved just now, or found already there.
   *
   * The caller's to put on the work's creative context: this run shows pictures and does not own what the
   * work is about.
   */
  readonly saved = output<DamCreatedAsset>();

  protected readonly tracker = new GeneratedImageTracker((operationId) =>
    this.service.watch(this.workspaceSlug(), operationId),
  );

  private readonly idempotency = new IdempotencyKey();

  /** The request the current idempotency key was first sent with, or null when there is no attempt in flight. */
  private keyedRequest: string | null = null;

  /** The picture open in the lightbox, or null. One place decides, so the grid and the dialog cannot disagree. */
  protected readonly lightboxId = signal<string | null>(null);

  /** True while a decline or a tidy-up is in flight, so the same picture cannot be acted on twice. */
  protected readonly working = signal(false);

  /** What the last decline or tidy-up did, in the creator's own terms. Cleared when they ask for anything else. */
  protected readonly report = signal('');

  /** What this run knows about each picture's save. The server's `Kept` status is the other half. */
  private readonly saveRecords = signal<ReadonlyMap<string, SaveRecord>>(new Map());

  /**
   * The pictures the creator has ticked, where this run files them: the ones they do not want to throw away.
   *
   * Local to this screen on purpose. A tick here is a step on the way to a save, which is what the server records;
   * the ids of pictures that have since been declined or saved are simply not read back out (`selectedImages`).
   */
  private readonly selected = signal<ReadonlySet<string>>(new Set());

  /** What the creator has typed in the Title box, or null until they have: then the work's own title stands. */
  private readonly titleText = signal<string | null>(null);

  /** True while the ticked pictures are being saved, one after another. */
  protected readonly savingAll = signal(false);

  /** What is wrong with the title, beside the box. Empty unless the last save was refused for it. */
  protected readonly titleError = signal('');

  /** What is wrong with the save as a whole, as opposed to the title or one picture. */
  protected readonly saveProblem = signal('');

  protected readonly titleMaxLength = DAM_ASSET_LIMITS.titleMaxLength;

  /** One key per picture and title, held across a retry of the same entry and so dropped when the title changes. */
  private readonly saveKeys = new Map<string, string>();

  protected readonly runLabels = GENERATED_IMAGE_RUN_LABELS;
  protected readonly runTones = GENERATED_IMAGE_RUN_TONES;
  protected readonly runDetail = GENERATED_IMAGE_RUN_DETAIL;

  /** The last phase announced, so one transition is announced once rather than on every change detection. */
  private announcedPhase = '';

  /**
   * The workspace and run this tracker is following, so the same one is not picked up twice.
   *
   * It is also what keeps this step correct **on its own** rather than by its caller's good manners. The shell
   * keys the step on the owner, so a change of workspace or of who is signed in destroys it; but the tracker's
   * poll reads the slug input on every request, so a step that was *reused* instead of rebuilt would ask the
   * new workspace for the old workspace's run. Nothing may depend on one caller for isolation
   * (.claude/rules/tenancy.md).
   */
  private followedKey: string | null = null;

  /** The pictures and references last matched against the library, so the same reading is not asked for twice. */
  private namedKey: string | null = null;

  /**
   * True once this run has been destroyed.
   *
   * A confirmation can still be open, and a decline still awaiting its answer, when the creator leaves — Back
   * works behind a dialog. Everything that continues after an `await` checks this first, so a screen that is
   * gone declines nothing further, asks for nothing, and reports to no one.
   */
  private gone = false;

  /**
   * What this request would cost, asked of the server before the creator asks for the pictures (AP.2.6).
   *
   * `error` covers a quote that failed and a quote that could not be read alike, and neither blocks anything:
   * only a known, spent allowance stops a request, and the server refuses an unaffordable one properly on its own.
   */
  protected readonly quoteState = signal<
    | { readonly status: 'loading' }
    | { readonly status: 'ready'; readonly quote: GeneratedImageQuote }
    | { readonly status: 'error' }
  >({ status: 'loading' });

  private quoteGeneration = 0;
  private quoteTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The qualities this host offers and what one picture of each costs (AP.3.1A). A list that has not arrived or
   * could not be read blocks nothing: the request then names no class and is made at the host's default, which is
   * exactly what the quote prices meanwhile.
   */
  protected readonly classesState = signal<
    | { readonly status: 'loading' }
    | { readonly status: 'ready'; readonly list: GeneratedImageQualityClasses }
    | { readonly status: 'error' }
  >({ status: 'loading' });

  /**
   * The class the creator has picked, or null before the list has said what there is.
   *
   * Held here for the visit rather than in the draft: it is a choice about the next request, and nothing about
   * the prompt or the count. Changing it changes the price and the next request, and touches neither.
   */
  protected readonly chosenClass = signal<GeneratedImageQualityClass | null>(null);

  private classesGeneration = 0;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.gone = true;
      this.tracker.destroy();
      if (this.quoteTimer !== null) clearTimeout(this.quoteTimer);
    });

    // Today's pictures (DL.9) come from the account's usage read, which other surfaces share: read once if nobody
    // has, and again whenever this run changes the count.
    void this.usage.ensureLoaded();

    // A fresh price whenever what it prices changes: the count, the quality, or the workspace it would be made
    // in. Asked wherever pictures can be made, the guided step included — leaving the maker's name off the
    // provenance line hides what made a picture, never what one costs.
    // Not until the price list has settled, either way: asked before it, the price is the default's and then
    // changes a moment later to the class the list picks — a figure that moves under the creator for nothing.
    effect(() => {
      const slug = this.workspaceSlug();
      const count = this.count();
      const qualityClass = this.requestClass();
      const listing = this.classesState().status === 'loading';
      untracked(() => (listing ? this.holdQuote() : this.requote(slug, count, qualityClass)));
    });

    // The price list belongs to the workspace it was read for, so another workspace reads its own and starts
    // again from its default: a pick is a choice made about one workspace's request.
    effect(() => {
      const slug = this.workspaceSlug();
      untracked(() => {
        this.chosenClass.set(null);
        void this.loadClasses(slug);
      });
    });

    // Follow whatever run the draft names, for whichever workspace the step is pointed at. One effect rather
    // than an `ngOnInit`, so arriving with a kept run, a change of workspace and a change of run are one path.
    effect(() => {
      const key = `${this.workspaceSlug()}|${this.state().operationId ?? ''}`;
      if (key === this.followedKey) return;

      this.followedKey = key;
      this.follow();
    });

    // A keeper the run can no longer account for is **not** dropped here any more (AF.4.3). A mark is a
    // reference on the work now, and a reference points at something that may have stopped being usable
    // rather than at nothing — which is what its own row says it means. Retention collecting a staged
    // picture is the ordinary way to reach that, and the step that reads the keepers says so on the picture
    // instead of quietly forgetting the creator chose it.

    // A picture the run reads back as `Kept` was saved, here or in an earlier visit, and the asset it became
    // is the one thing its row cannot say. Matched through the work's own references, once per set of
    // pictures and references, and not at all when every saved picture already names its asset.
    effect(() => {
      const library = this.library();
      const wanted = this.unnamedSaved();
      const slug = this.workspaceSlug();
      if (library === null || wanted.length === 0) return;

      const key = `${slug}|${wanted.join(',')}|${library.references.map((reference) => reference.id).join(',')}`;
      if (key === this.namedKey) return;

      this.namedKey = key;
      untracked(() => void this.nameSaved(slug, library.references, new Set(wanted)));
    });

    // Announced rather than left to be noticed: a creator who looked away while pictures were being made is
    // told when they arrive, or when the run stopped without any.
    effect(() => {
      const phase = this.tracker.phase();
      if (phase.kind === this.announcedPhase) return;

      this.announcedPhase = phase.kind;

      if (phase.kind === 'ready') {
        const sentence = `${pictureCount(phase.operation.images.length)} ready to choose from.`;
        untracked(() => void this.announceReady(sentence));
      } else if (phase.kind === 'failed') {
        this.announced.emit('Your pictures could not be made. The reason is on the step.');
        // The reason is on the page, behind the drawer, so a drawer opened on pictures that will never come gives way to it.
        untracked(() => this.closeDrawer());
        // Pictures never made give their place in the day back (DL.5), so the count is read again — and not said.
        untracked(() => void this.usage.refresh());
      }
    });
  }

  /** Pick up the run the draft names, or let go of the one it no longer does. */
  private follow(): void {
    const operationId = this.state().operationId;

    // Saves belong to the run whose pictures they are. Another run's pictures have other ids, so carrying
    // these would at best say nothing and at worst name an asset for a picture it was never made from.
    this.saveRecords.set(new Map());
    this.selected.set(new Set());
    this.titleError.set('');
    this.saveProblem.set('');
    this.saveKeys.clear();
    this.namedKey = null;
    // A drawer open on another run's pictures, or on none, has nothing left to show.
    this.closeDrawer();

    if (operationId === null) this.tracker.reset();
    else this.tracker.resume(operationId);
  }

  protected readonly imagesState = this.state;

  /** The prompt as it will be sent. */
  protected readonly sendText = computed(() => this.promptText().trim());

  protected readonly count = computed(() => clampVariantCount(this.variantCount()));

  protected readonly promptTooLong = computed(() => this.sendText().length > CONTENT_PIPELINE_LIMITS.promptMaxLength);

  protected readonly promptLengthText = computed(
    () => `${this.sendText().length} of ${CONTENT_PIPELINE_LIMITS.promptMaxLength} characters`,
  );

  /**
   * The class the next request names: the creator's pick from a list that arrived, or none — the host's default.
   *
   * Never a class the account's plan locks (AP.4.3). The picker cannot pick one, so this is the guard for a list
   * that changed under a pick already made; naming it would buy a 403 the browser could have avoided, and leaving
   * it out falls back to the default, which every plan allows.
   */
  protected readonly requestClass = computed<GeneratedImageQualityClass | null>(() => {
    const state = this.classesState();
    const chosen = this.chosenClass();
    if (state.status !== 'ready' || chosen === null) return null;

    return state.list.classes.some((row) => row.qualityClass === chosen && row.allowed) ? chosen : null;
  });

  /**
   * The qualities as tiles, each with its own price as the server states it. Formatting only (PRICE-004, PRICE-013):
   * no figure here is compared, added or worked out.
   */
  protected readonly classOptions = computed<readonly CpChoiceOption[]>(() => {
    const state = this.classesState();
    if (state.status !== 'ready') return [];

    return state.list.classes.map((row) => {
      const wording = QUALITY_CLASS_WORDING[row.qualityClass];
      const price = formatAllowanceAmount(row.perPicture, state.list.unit);

      // A locked class keeps its price and says what would unlock it (AP.4.3). The reason is in the hint, which
      // sits inside the tile's own label, so it is part of what the control is called rather than something only
      // the eye gets — and "Locked" is a word as well as a greyed tile, never colour alone.
      const purpose = row.allowed
        ? wording.purpose
        : row.requiresPlanName
          ? `Locked — the ${row.requiresPlanName} plan includes it.`
          : 'Locked — not on any plan yet.';

      return {
        value: row.qualityClass,
        label: wording.label,
        hint: price === null ? purpose : `${price} a picture. ${purpose}`,
        disabled: !row.allowed,
      };
    });
  });

  /**
   * What the plan locks, said in reading order rather than only inside tiles nobody can reach (AP.4.3).
   *
   * **Why this exists as well as the tile hints.** A locked tile is a disabled radio, so it is out of the tab
   * order and out of the group's arrow-key movement: a creator moving by keyboard never lands on it, and the
   * reason in its label is never read to them. `DESIGN-SYSTEM.md` ("locked by what locked the tab") says a
   * locked control is "described by the line that explains" it — this is that line, and it is wired as the
   * group's `aria-describedby`, so entering the group says what is not on offer and what would put it there.
   *
   * Semicolons rather than commas because two of the labels have commas of their own ("High, 2K").
   */
  protected readonly lockedSentence = computed(() => {
    const state = this.classesState();
    if (state.status !== 'ready') return '';

    const locked = state.list.classes.filter((row) => !row.allowed);
    if (locked.length === 0) return '';

    const parts = locked.map((row) => {
      const label = QUALITY_CLASS_WORDING[row.qualityClass].label;

      return row.requiresPlanName === null
        ? `${label} is not on any plan yet`
        : `${label} comes with the ${row.requiresPlanName} plan`;
    });

    return `Not on your plan: ${parts.join('; ')}.`;
  });

  /** The classes the creator may actually pick, in the server's order: the offered ones the plan allows. */
  protected readonly pickableClasses = computed<readonly GeneratedImageQualityClass[]>(() => {
    const state = this.classesState();
    if (state.status !== 'ready') return [];

    return state.list.classes.filter((row) => row.allowed).map((row) => row.qualityClass);
  });

  /**
   * The tiles offer a choice only when there are two or more; one class is a sentence, and none is nothing.
   *
   * A list with one class on the plan and the rest locked is still a choice to show: the locked tiles are how a
   * creator learns the higher qualities exist and what they would cost (AP.4.3).
   */
  protected readonly offersChoice = computed(() => this.classOptions().length > 1);

  /**
   * The one class a host offers, said rather than offered: "Pictures are made at Standard quality — …".
   *
   * One class and that class locked cannot happen: a host with plans allows its default class on every one of
   * them, so the single class is the default and is allowed.
   */
  protected readonly onlyClassSentence = computed(() => {
    const state = this.classesState();
    if (state.status !== 'ready' || state.list.classes.length !== 1) return '';

    const only = state.list.classes[0];
    const price = formatAllowanceAmount(only.perPicture, state.list.unit);
    const label = QUALITY_CLASS_WORDING[only.qualityClass].label;

    return price === null
      ? `Pictures are made at ${label} quality.`
      : `Pictures are made at ${label} quality — ${price} a picture.`;
  });

  protected readonly chosenValue = computed<readonly string[]>(() => {
    const chosen = this.requestClass();
    return chosen === null ? [] : [chosen];
  });

  /**
   * Whether the server has said this request cannot be afforded right now — spent, switched off, or a trial that
   * has ended. A quote still loading, failed or unavailable stops nothing: the server is the authority and refuses
   * properly.
   */
  protected readonly quoteBlocks = computed(() => {
    const state = this.quoteState();

    return (
      state.status === 'ready' &&
      (state.quote.outcome === 'Exhausted' ||
        state.quote.outcome === 'Suspended' ||
        state.quote.outcome === 'TrialEnded' ||
        state.quote.outcome === 'DailyImageCap' ||
        state.quote.outcome === 'TrialImageCap')
    );
  });

  /** Refused here rather than by the server, so the creator is told what to fix and where. */
  protected readonly canGenerate = computed(
    () =>
      this.sendText() !== '' && !this.promptTooLong() && !this.quoteBlocks() && !this.tracker.busy() && !this.working(),
  );

  /**
   * The price, said beside the count. Every figure is the server's: nothing here adds, subtracts or compares
   * amounts (PRICE-004). Empty while there is nothing to say — no quote yet, or a host with no image provider,
   * whose request reports that itself.
   */
  protected readonly quoteLine = computed(() => {
    const state = this.quoteState();

    // Nothing announced while asking: the template shows "Working out…" beside this, hidden from a screen reader.
    if (state.status === 'loading') return '';
    if (state.status === 'error') return 'We couldn’t work out what this costs just now.';

    const quote = state.quote;
    if (quote.outcome !== 'Affordable') return '';

    const total = this.amount(quote.total, quote.unit);
    const after = this.amount(quote.remainingAfter, quote.unit);
    const packAfter = this.hasPacks(quote) ? this.amount(quote.packRemainingAfter, quote.unit) : null;

    // A unit this product does not quote figures in is described rather than counted (allowance-text.ts). With a
    // pack balance, the two are said apart, as the server sends them: only the allowance comes back (AP.5.2).
    if (total === null || after === null) return 'This uses some of your AI allowance.';

    return packAfter === null
      ? `${pictureCount(quote.variants)} · ${total}. ${after} left after this.`
      : `${pictureCount(quote.variants)} · ${total}. ${after} of your allowance and ${packAfter} in credit packs left after this.`;
  });

  /** USAGE-010's warning: affordable, but going ahead leaves the allowance nearly spent — the server's line. */
  protected readonly quoteWarning = computed(() => {
    const state = this.quoteState();
    if (state.status !== 'ready' || state.quote.outcome !== 'Affordable' || !state.quote.leavesNearlySpent) {
      return null;
    }

    return `That leaves your AI allowance nearly spent ${this.untilReset(state.quote)}.`;
  });

  /**
   * Why the request cannot go ahead, said where it would be made. The filled-in request is left exactly as it
   * is: changing the count asks again, and the button comes back as soon as the request fits.
   */
  protected readonly quoteRefusal = computed(() => {
    const state = this.quoteState();
    if (state.status !== 'ready') return null;

    // The request was just refused for the same reason the price now gives: said once, by the refusal (DL.9). Two
    // alerts with near-identical sentences would be read out one after the other.
    if (this.refusedFor(state.quote)) return null;

    const quote = state.quote;

    if (quote.outcome === 'Suspended') {
      return 'AI assistance is switched off for your account, so pictures can’t be made just now. Get in touch and we can look into it.';
    }

    if (quote.outcome === 'TrialEnded') {
      return 'Your free trial has ended, so pictures can’t be made. Choose a plan to keep making them.';
    }

    // A picture cap the request would pass (AP.7.2): the server's cap and what it has left, said before the
    // creator asks rather than after. Nothing is worked out here — `picturesLeft` is the server's count.
    if (quote.outcome === 'TrialImageCap' || quote.outcome === 'DailyImageCap') {
      return this.capSentence(quote);
    }

    if (quote.outcome !== 'Exhausted') return null;

    const total = this.amount(quote.total, quote.unit);
    const allowanceLeft = this.amount(quote.remaining, quote.unit);
    const packLeft = this.hasPacks(quote) ? this.amount(quote.packRemaining, quote.unit) : null;
    const remaining =
      allowanceLeft === null || packLeft === null
        ? allowanceLeft
        : `${allowanceLeft} of your allowance and ${packLeft} in credit packs`;
    const reset = this.resetSentence(quote);

    if (total === null || remaining === null) {
      return `There isn’t enough of your AI allowance left for this. ${reset}`;
    }

    const fits =
      quote.affordableVariants > 0
        ? ` — enough for ${picturesInSentence(quote.affordableVariants)}. ${this.wording().countRemedy}`
        : '.';

    const need = quote.variants === 1 ? 'needs' : 'need';
    const asked = this.requestClass();

    // Without a choice on screen, the sentence is AP.2.6's. With one, it says which quality the figures are for,
    // and — when there is a lower one — that the choice is still open. Which lower one would fit is not worked
    // out here: that would be pricing in the browser. The list is in the server's order, lowest quality first.
    if (!this.offersChoice() || asked === null) {
      return `${pictureCount(quote.variants)} ${need} ${total}, and you have ${remaining} left${fits} ${reset}`;
    }

    // The lowest the creator can actually pick, not the lowest shown: offering "a lower quality" when the only
    // lower ones are locked by the plan would send them to a tile they cannot choose (AP.4.3). The list is in the
    // server's order, lowest quality first.
    const pickable = this.pickableClasses();
    const lower = pickable[0] === asked || pickable.length < 2 ? '' : ' You can also choose a lower quality.';

    return `At ${QUALITY_CLASS_WORDING[asked].label} quality, ${picturesInSentence(quote.variants)} ${need} ${total}, and you have ${remaining} left${fits}${lower} ${reset}`;
  });

  /**
   * Where today's pictures stand (DL.9). `none` when the server states no cap — no plan catalogue, limits off, an
   * account that can make nothing — and while the quote's cap refusal already says how many are left and when.
   * Nothing here blocks: the quote and the server decide.
   */
  protected readonly dayLine = computed<'loading' | 'none' | 'error' | 'ready'>(() => {
    const state = this.usage.state();

    if (state.status === 'loading') return 'loading';
    if (state.status === 'error') return 'error';
    if (this.capRefused()) return 'none';

    return picturesLeftSentence(state.usage) === null ? 'none' : 'ready';
  });

  protected readonly dayText = computed(() => {
    const state = this.usage.state();
    if (state.status !== 'ready' && state.status !== 'degraded') return '';

    const sentence = picturesLeftSentence(state.usage) ?? '';

    return state.status === 'degraded' ? `${sentence} These are the last figures we had.` : sentence;
  });

  /** The quote refuses on a picture cap, and says the count itself. */
  private readonly capRefused = computed(() => {
    const state = this.quoteState();

    return (
      state.status === 'ready' && (state.quote.outcome === 'DailyImageCap' || state.quote.outcome === 'TrialImageCap')
    );
  });

  /** What the Make button is described by: today's pictures when they are said, and the quote's refusal when it blocks. */
  protected readonly makeDescribedBy = computed(() => {
    const prefix = this.sectionIdPrefix();
    const day = this.dayLine();
    const refusal = this.tracker.phase().kind === 'refused';
    const ids = [
      ...(day === 'ready' || day === 'error' ? [`${prefix}-today`] : []),
      ...(refusal ? [`${prefix}-refusal`] : []),
      ...(this.quoteBlocks() && this.quoteRefusal() !== null ? [`${prefix}-quote-refusal`] : []),
    ];

    return ids.length === 0 ? null : ids.join(' ');
  });

  protected readonly detail = this.tracker.detail;

  protected readonly stagedImages = computed<readonly StagedImage[]>(() => this.detail()?.images ?? []);

  protected readonly hasPictures = computed(() => this.stagedImages().length > 0);

  /**
   * How many pictures the run is still making, each drawn as a skeleton tile until it lands: the whole count while
   * the ask is on its way, then whatever the run has not staged yet. None once the run has stopped working, or once
   * this page has stopped checking on it: a skeleton says something is on its way here, and nothing is being
   * watched for.
   */
  protected readonly pendingCount = computed(() => {
    if (this.tracker.stopped()) return 0;

    const phase = this.tracker.phase();
    if (phase.kind === 'submitting') return this.count();
    if (phase.kind !== 'watching') return 0;

    const asked = this.detail()?.variantCount ?? this.count();
    return Math.max(0, asked - this.stagedImages().length);
  });

  /**
   * The shape a picture still coming is drawn at: the first made picture's. Square before any is made — no size is
   * asked for, so each model's own default applies, and square is the usual one.
   */
  protected readonly pendingAspect = computed(() => {
    const first = this.stagedImages()[0];
    return first && first.width > 0 && first.height > 0 ? `${first.width} / ${first.height}` : '1 / 1';
  });

  protected readonly keeperCount = computed(() => this.keepers().length);

  /** True on a surface that files pictures, where saving is the decision rather than marking. */
  protected readonly files = computed(() => this.library() !== null);

  /**
   * Where each picture stands with the library, or null where there is no library.
   *
   * **The server's `Kept` decides, and this screen's record only adds to it.** A picture the run reads back as
   * `Kept` is in the library whatever happened here — including a save whose answer never arrived, which is
   * why `Kept` outranks a failure. The record is the sole account of the two states no row can carry: a save
   * in flight, and one that did not land.
   */
  protected readonly saves = computed<ReadonlyMap<string, StagedImageSave> | null>(() => {
    if (!this.files()) return null;

    const records = this.saveRecords();
    const saves = new Map<string, StagedImageSave>();

    for (const image of this.stagedImages()) {
      const record = records.get(image.id);

      if (record?.state === 'saving') {
        saves.set(image.id, { state: 'saving', assetId: null, title: null, problem: '' });
      } else if (record?.state === 'saved' || image.status === 'Kept') {
        saves.set(image.id, {
          state: 'saved',
          assetId: record?.assetId ?? null,
          title: record?.title ?? null,
          problem: '',
        });
      } else if (record?.state === 'failed') {
        saves.set(image.id, { state: 'failed', assetId: null, title: null, problem: record.problem });
      } else {
        saves.set(image.id, STAGED_SAVE);
      }
    }

    return saves;
  });

  protected readonly savedCount = computed(
    () => Array.from(this.saves()?.values() ?? []).filter((save) => save.state === 'saved').length,
  );

  /** The one line under the sheet: how many are marked, or how many are in the library for good. */
  protected readonly chosenText = computed(() => {
    if (!this.files()) {
      const count = this.keeperCount();

      return count === 0 ? 'Nothing kept yet.' : count === 1 ? 'One picture kept.' : `${count} pictures kept.`;
    }

    const saved = this.savedCount();
    const picked = this.selectedCount();
    const savedText =
      saved === 0 ? '' : saved === 1 ? 'One picture is in your library.' : `${saved} pictures are in your library.`;
    const pickedText =
      picked === 0 ? '' : picked === 1 ? 'One picture is ticked to save.' : `${picked} pictures are ticked to save.`;

    return [pickedText, savedText].filter((part) => part !== '').join(' ') || 'Nothing saved to your library yet.';
  });

  /**
   * The pictures a tidy-up would decline.
   *
   * Still staged, and not chosen — which on a filing surface means not ticked, not saved and not being saved. A
   * picture whose save failed is included unless it is still ticked, because it is a picture the creator does not
   * have and has not said they want.
   */
  protected readonly nonKeepers = computed(() => {
    const keepers = this.keepers();
    const saves = this.saves();
    const picked = this.selected();

    return this.stagedImages().filter((image) => {
      if (!isStagedImageActionable(image.status)) return false;
      if (saves === null) return !keepers.includes(image.id);

      const state = saves.get(image.id)?.state;

      return (state === 'staged' || state === 'failed') && !picked.has(image.id);
    });
  });

  /**
   * The ticked pictures that can still be saved: staged or failed, in the order of the set. A picture that has been
   * saved, declined or lost since it was ticked is not one of them, whatever the selection still remembers.
   */
  protected readonly selectedImages = computed<readonly StagedImage[]>(() => {
    const saves = this.saves();
    const picked = this.selected();
    if (saves === null) return [];

    return this.stagedImages().filter((image) => {
      if (!picked.has(image.id) || !isStagedImageActionable(image.status)) return false;

      const state = saves.get(image.id)?.state;

      return state === 'staged' || state === 'failed';
    });
  });

  protected readonly selectedCount = computed(() => this.selectedImages().length);

  /** What the grid and the lightbox show ticked: the choice of what to save where pictures are filed, else the marks. */
  protected readonly ticked = computed<readonly string[]>(() =>
    this.files() ? this.selectedImages().map((image) => image.id) : this.keepers(),
  );

  /** The title the creator sees in the box: theirs once they have typed, the work's own until then. */
  protected readonly titleValue = computed(() => this.titleText() ?? this.library()?.defaultTitle ?? '');

  /** Said under the title when several are saved at once, so the numbering is no surprise. */
  protected readonly titleHint = computed(() => {
    const count = this.selectedCount();
    const base = this.titleValue().trim();
    if (count < 2 || base === '') return '';

    return `Each is numbered: “${base} 1”, “${base} 2”${count > 2 ? ' and so on' : ''}.`;
  });

  protected readonly saveLabel = computed(() => {
    const count = this.selectedCount();

    return count === 1 ? 'Save this picture to your library' : `Save ${count} pictures to your library`;
  });

  protected readonly canTidyUp = computed(() => this.nonKeepers().length > 0 && !this.working());

  protected readonly tidyLabel = computed(() =>
    this.files() ? "Tidy away the ones I'm not saving" : "Tidy away the ones I didn't keep",
  );

  /** How far through the run is, as the count rather than a bare percentage. */
  protected readonly progressPercent = computed(() => {
    const detail = this.detail();
    if (detail === null || detail.variantCount <= 0) return 0;

    return Math.min(100, Math.round((detail.stagedCount / detail.variantCount) * 100));
  });

  protected readonly progressText = computed(() => {
    const detail = this.detail();
    if (detail === null) return '';

    return `${detail.stagedCount} of ${detail.variantCount} ready`;
  });

  /** True while the run is still working, which is when a progress figure means anything. */
  protected readonly isWatching = computed(() => this.tracker.phase().kind === 'watching');

  protected readonly failureSentence = computed(() => {
    const phase = this.tracker.phase();
    if (phase.kind !== 'failed') return '';

    return generatedImageFailureSentence(phase.operation.failureCategory, phase.operation.failureSummary);
  });

  /** What made the pictures. Provenance a creator deciding whether to publish one is entitled to see. */
  protected readonly provenance = computed(() => {
    const detail = this.detail();
    if (detail === null || detail.providerName === null) return '';

    return detail.modelName === null ? detail.providerName : `${detail.providerName}, ${detail.modelName}`;
  });

  /**
   * The pictures that will go if nothing is done: still waiting on a decision, and not in the library.
   *
   * What a saved picture's bytes are is the asset's business from then on, and retention has no claim on
   * them — so a run where everything has been saved has no deadline to state, and saying one would frighten a
   * creator about work that is already permanent.
   */
  protected readonly perishable = computed<readonly StagedImage[]>(() => {
    const saves = this.saves();

    return this.stagedImages().filter(
      (image) => isStagedImageActionable(image.status) && saves?.get(image.id)?.state !== 'saved',
    );
  });

  /** When the staged pictures stop being available. Empty when there is nothing with a readable deadline. */
  protected readonly retentionText = computed(() => retentionDeadlineText(this.perishable()));

  /** The run asked for more than it produced, which is `PartiallySucceeded` and worth saying plainly. */
  protected readonly shortfall = computed(() => {
    const detail = this.detail();
    if (detail === null || detail.status !== 'PartiallySucceeded') return '';

    return `${pictureCount(detail.images.length)} of the ${detail.variantCount} asked for arrived.`;
  });

  protected readonly refusalMessage = computed(() => {
    const phase = this.tracker.phase();
    if (phase.kind !== 'refused') return '';
    if (phase.limit !== undefined) return this.limitSentence(phase.limit, phase.message);

    const fields = Object.values(phase.fieldErrors).flat();

    return phase.message || fields[0] || 'The pictures could not be asked for.';
  });

  /**
   * True when this screen has no reading but the draft remembers a run.
   *
   * It is how a failed ask gets out of the way: the previous pictures are still there server-side, so the
   * creator is offered them back rather than left looking at an error with nothing behind it.
   */
  protected readonly canShowLastRun = computed(() => {
    const kind = this.tracker.phase().kind;
    const stranded = kind === 'unavailable' || kind === 'rate_limited' || kind === 'refused' || kind === 'idle';

    return stranded && this.imagesState().operationId !== null;
  });

  /**
   * Asks the price of `count` pictures at `qualityClass`, a moment after the last change so a creator stepping
   * through counts or qualities asks once. The most recently started ask wins whichever answers first.
   */
  private requote(slug: string, count: number, qualityClass: GeneratedImageQualityClass | null): void {
    const generation = ++this.quoteGeneration;
    this.quoteState.set({ status: 'loading' });

    if (this.quoteTimer !== null) clearTimeout(this.quoteTimer);

    this.quoteTimer = setTimeout(async () => {
      this.quoteTimer = null;

      let quote: GeneratedImageQuote | null;

      try {
        quote = await this.service.quote(slug, count, qualityClass);
      } catch {
        quote = null;
      }

      if (this.gone || generation !== this.quoteGeneration) return;

      this.quoteState.set(quote === null ? { status: 'error' } : { status: 'ready', quote });
    }, QUOTE_SETTLE_MS);
  }

  /** "Working out…" while the price list is still coming, with any ask already waiting called off. */
  private holdQuote(): void {
    ++this.quoteGeneration;
    if (this.quoteTimer !== null) clearTimeout(this.quoteTimer);
    this.quoteTimer = null;
    this.quoteState.set({ status: 'loading' });
  }

  /** Read the price list for `slug`. The latest read wins, so a change of workspace never shows the last one's. */
  protected async loadClasses(slug: string = this.workspaceSlug()): Promise<void> {
    const generation = ++this.classesGeneration;
    this.classesState.set({ status: 'loading' });

    let list: GeneratedImageQualityClasses | null;

    try {
      list = await this.service.qualityClasses(slug);
    } catch {
      list = null;
    }

    if (this.gone || generation !== this.classesGeneration) return;

    // A price this page cannot word is no price list: tiles with no figure would read as free (PRICE-013).
    if (list === null || (list.classes.length > 0 && !allowanceIsCountable(list.unit))) {
      this.classesState.set({ status: 'error' });
      return;
    }

    // A pick that is still offered and still on the plan stays — a retry after a failure must not undo a choice —
    // and anything else starts from the host's default, or the one class there is. A class the plan has stopped
    // allowing since it was picked is let go of here rather than sent and refused (AP.4.3); the default is always
    // allowed, because the server refuses a catalogue whose plans do not allow it.
    const chosen = this.chosenClass();
    const offered = list.classes.some((row) => row.qualityClass === chosen && row.allowed);
    const only = list.classes.length === 1 && list.classes[0].allowed ? list.classes[0].qualityClass : null;
    this.chosenClass.set(offered ? chosen : (list.defaultClass ?? only));
    this.classesState.set({ status: 'ready', list });
  }

  /**
   * Ask for the list again from the failed notice. The button goes with the notice while it loads, so focus is put
   * back once it settles: on the quality picked, on the next thing to do when there is nothing to pick, or on the
   * button again if it failed again.
   */
  protected async retryClasses(): Promise<void> {
    await this.loadClasses();
    if (this.gone) return;

    afterNextRender(
      () => {
        const root = this.host.nativeElement;
        const prefix = this.sectionIdPrefix();
        const status = this.classesState().status;
        const target =
          status === 'error'
            ? root.querySelector<HTMLElement>(`#${prefix}-quality-problem button`)
            : status === 'ready' && this.offersChoice()
              ? // Never a locked tile: its input is disabled, so focusing it would put focus nowhere (AP.4.3).
                (root.querySelector<HTMLElement>('.quality input:checked') ??
                root.querySelector<HTMLElement>('.quality input:not(:disabled)'))
              : root.querySelector<HTMLElement>('.cp-actions button');

        target?.focus();
      },
      { injector: this.injector },
    );
  }

  protected chooseClass(value: readonly string[]): void {
    const state = this.classesState();
    if (state.status !== 'ready') return;

    // Allowed only: a disabled tile cannot report a change, so this is the guard for a list that locked the
    // picked class between the render and the event (AP.4.3).
    const picked = state.list.classes.find((row) => row.qualityClass === value[0] && row.allowed);
    if (picked) this.chosenClass.set(picked.qualityClass);
  }

  private amount(value: number | null, unit: string | null): string | null {
    return value === null || unit === null ? null : formatAllowanceAmount(value, unit);
  }

  /**
   * Whether the server says the creator has a pack balance at all — credits beyond the allowance (AP.5.2). Not a
   * comparison of amounts: none and nought both mean there is nothing to name.
   */
  private hasPacks(quote: GeneratedImageQuote): boolean {
    return quote.packRemaining !== null && quote.packRemaining !== 0;
  }

  private capSentence(quote: GeneratedImageQuote): string {
    const left = quote.picturesLeft ?? 0;
    const fits = left > 0 ? ` — enough for ${picturesInSentence(left)}. ${this.wording().countRemedy}` : '.';

    if (quote.outcome === 'TrialImageCap') {
      const cap = quote.pictureCap === null ? 'a set number of' : String(quote.pictureCap);

      return (
        `Your free trial includes ${cap} pictures and has ${picturesInSentence(left)} left${fits}` +
        (left > 0 ? '' : ' Choose a plan to make more.')
      );
    }

    const when = quote.pictureCapResetsAt === null ? null : formatAllowanceReset(quote.pictureCapResetsAt, 'Etc/UTC');
    const day =
      quote.pictureCap === null ? 'Your plan’s pictures for today' : `Your plan’s ${quote.pictureCap} pictures a day`;

    return (
      `${day} would be passed: ${picturesInSentence(left)} left today${fits}` +
      (when === null ? ' More come back tomorrow (UTC).' : ` More come back on ${when} (UTC).`)
    );
  }

  /**
   * One of the three limits, said as itself (DL.9): the plan's day is the person's across every workspace, the
   * workspace's day is nobody's plan, and credits are not a day at all. Each ends by saying the request is kept,
   * because it is: a refusal leaves the prompt, the count and the quality exactly as they were.
   */
  private limitSentence(limit: GeneratedImageLimitRefusal, serverSentence: string): string {
    switch (limit.kind) {
      case 'plan-day': {
        const usage = this.usage.state();
        const name = usage.status === 'ready' || usage.status === 'degraded' ? (usage.usage.plan?.name ?? null) : null;
        const plan = name === null ? 'Your plan' : `Your ${name} plan`;
        const makes =
          limit.cap === null
            ? 'They count across all your workspaces.'
            : `${plan} makes ${limit.cap} a day, across all your workspaces.`;

        return `Your plan’s pictures for today are used up. ${makes} ${moreComeBack(limit.resetsAt)} Your request is still here, ready to ask for again then.`;
      }

      case 'workspace-day': {
        const made =
          limit.cap === null
            ? 'This workspace has made all its pictures for today.'
            : `This workspace has made its ${limit.cap} pictures for today.`;

        return `${made} That’s a limit on the workspace, not on your plan, so this didn’t use any of your own pictures. ${moreComeBack(limit.resetsAt)} Your request is still here.`;
      }

      case 'credits':
        return `Not enough credits for these pictures. ${serverSentence} Your request is still here.`;
    }
  }

  /** Whether the refusal on screen is the limit this quote refuses on, so only one of them says it. */
  private refusedFor(quote: GeneratedImageQuote): boolean {
    const phase = this.tracker.phase();
    if (phase.kind !== 'refused' || phase.limit === undefined) return false;

    return (
      (phase.limit.kind === 'plan-day' && quote.outcome === 'DailyImageCap') ||
      (phase.limit.kind === 'credits' && quote.outcome === 'Exhausted')
    );
  }

  /** Ask for today's pictures again, from the line that said they could not be checked. */
  protected checkPicturesAgain(): void {
    void this.usage.refresh();
  }

  /**
   * Says that a run's pictures are ready — with how many today now leaves, once the usage read has caught up with
   * the run (DL.9). One sentence, said once per run, so the count is announced when it moved and not on every read.
   */
  private async announceReady(sentence: string): Promise<void> {
    await this.usage.refresh();
    if (this.gone) return;

    const state = this.usage.state();
    const today = state.status === 'ready' ? state.usage.picturesToday : null;

    this.announced.emit(today === null ? sentence : `${sentence} ${leftWord(today.left)} left today.`);
  }

  private untilReset(quote: GeneratedImageQuote): string {
    const when = quote.resetsAt === null ? null : formatAllowanceReset(quote.resetsAt, quote.timeZoneId);

    return when === null ? 'until it comes back' : `until it comes back on ${when}`;
  }

  private resetSentence(quote: GeneratedImageQuote): string {
    const when = quote.resetsAt === null ? null : formatAllowanceReset(quote.resetsAt, quote.timeZoneId);

    return when === null
      ? 'Your allowance comes back when the period resets.'
      : `Your allowance comes back on ${when}.`;
  }

  /** Ask for the pictures — or ask again for the same ones, after an answer that never arrived. */
  protected async generate(): Promise<void> {
    if (!this.canGenerate()) return;

    this.report.set('');

    const request = {
      promptText: this.sendText(),
      avoidText: this.avoidText(),
      variantCount: this.count(),
      subject: this.subject(),
      qualityClass: this.requestClass(),
    };

    // A key names one request (12.10l). If what is being asked for has changed since the attempt that took
    // the key — the prompt was reworded, the count or the quality changed — this is a different ask and takes a
    // new one. The
    // server refuses a key reused for a different request, so keeping it would strand the creator on a retry
    // that can never succeed.
    const asked = JSON.stringify(request);
    if (this.keyedRequest !== null && this.keyedRequest !== asked) this.idempotency.clear();
    this.keyedRequest = asked;

    const operationId = await this.tracker.submit(() =>
      this.service.request(
        this.workspaceSlug(),
        request,
        // Reused across a retry of the same request on purpose: an ask that answered `unavailable` may have
        // reached the server anyway, and a fresh key would then buy a second set of pictures.
        this.idempotency.next(),
      ),
    );

    if (operationId === null) {
      // A limit has moved under the creator since the last price: read the figures again, so the line, the quote and
      // the button agree with the refusal they have just been shown. The request itself is left as it is.
      const phase = this.tracker.phase();
      if (phase.kind === 'refused' && phase.limit !== undefined) {
        void this.usage.refresh();
        this.requote(this.workspaceSlug(), this.count(), this.requestClass());

        afterNextRender(
          () => this.host.nativeElement.querySelector<HTMLElement>(`#${this.sectionIdPrefix()}-refusal`)?.focus(),
          { injector: this.injector },
        );
      }

      return;
    }

    this.idempotency.clear();
    this.keyedRequest = null;
    // Claimed before the draft carries it, so the effect above recognises this as the run already being
    // followed rather than resuming it a second time on top of the poll `submit` just started.
    this.followedKey = `${this.workspaceSlug()}|${operationId}`;
    this.emitImages({ operationId });
    this.announced.emit(`Making ${this.count() === 1 ? 'one picture' : this.count() + ' pictures'}.`);
    // Pressing Make is asking to see them arrive: the drawer opens on the pictures coming, only once the ask is accepted.
    if (this.inDrawer()) this.drawerOpen.set(true);

    // What is left has moved by exactly this request's hold, so the next price is read again rather than kept —
    // and today's pictures with it, which count a held request in full.
    this.requote(this.workspaceSlug(), this.count(), this.requestClass());
    void this.usage.refresh();
  }

  /**
   * A deliberately different question, so it takes a fresh key rather than replaying the last answer.
   *
   * Asks first when there are pictures on screen, because they are replaced and the marks go with them —
   * and a creator who pressed this by reflex should be able to download one first.
   */
  protected async generateFresh(): Promise<void> {
    if (!this.canGenerate()) return;

    if (this.hasPictures()) {
      const replace = await this.confirm.confirm({
        title: 'Make a new set of pictures?',
        message:
          'The pictures below are replaced by a new set, and anything you have kept here stops being kept. Download or tidy up first if you want to.',
        confirmLabel: 'Make new pictures',
        cancelLabel: 'Keep these',
        tone: 'neutral',
      });
      if (!replace || this.gone) return;
    }

    this.idempotency.clear();
    this.keyedRequest = null;
    await this.generate();
  }

  protected showLastRun(): void {
    const operationId = this.imagesState().operationId;
    if (operationId !== null) this.tracker.resume(operationId);
  }

  protected stopChecking(): void {
    this.tracker.stopChecking();
  }

  protected checkAgain(): void {
    this.tracker.reread();
  }

  protected onKeepToggled(change: { readonly id: string; readonly keep: boolean }): void {
    // Where pictures are filed a tick is this screen's own choice of what to save, and nothing is written for it.
    if (this.files()) {
      this.toggleSelected(change.id, change.keep);
      return;
    }

    // Announced upwards and written by the caller: a mark belongs to the work, and the run does not know
    // where the work keeps its own answers.
    this.keepToggled.emit(change);
  }

  protected onOpened(id: string): void {
    this.stepAside();
    this.lightboxId.set(id);
  }

  // ---- Saving to the library (AF.4.2) ----

  private toggleSelected(id: string, keep: boolean): void {
    this.selected.update((picked) => {
      const next = new Set(picked);
      if (keep) next.add(id);
      else next.delete(id);

      return next;
    });
    this.saveProblem.set('');
    this.report.set('');

    // Taking the tick off a picture whose save did not land lets go of that failure: it is just a picture again.
    if (!keep && this.saveRecords().get(id)?.state === 'failed') this.record(id, null);
  }

  /** Lets go of a picture's tick, for one declined or no longer there. */
  private deselect(id: string): void {
    if (!this.selected().has(id)) return;

    this.toggleSelected(id, false);
  }

  /** The id the Title box has in the page, or in the drawer: both can be in the document at once. */
  protected titleId(where: string): string {
    return `${this.sectionIdPrefix()}-save-title-${where}`;
  }

  protected onTitleInput(event: Event): void {
    this.titleText.set((event.target as HTMLInputElement).value);
    this.titleError.set('');
  }

  protected onSaveSubmit(event: Event): void {
    event.preventDefault();
    void this.saveSelected();
  }

  /**
   * Save every ticked picture to the library, one after another, from the one title.
   *
   * Sequential rather than together, as a tidy-up is: each is its own request, each says how it went, and a burst of
   * writes is the shape the edge's rate limiter turns away. A picture that does not land stays ticked and keeps its
   * place, so pressing the button again saves what is left; nothing already saved is asked for twice, because a
   * saved picture is no longer one of the ticked.
   *
   * **The title is the creator's, and so is nothing else.** No alt text, no tags and no prompt go with it: a run keeps
   * request ids and not a prompt's lineage, and nothing here has read these pixels (.claude/rules/media.md). The
   * recipe the work is about is linked, as the dialog offered it, and the rest is said about the picture later, in
   * the library or on the step that describes it. Several at once are numbered so they can be told apart.
   */
  protected async saveSelected(): Promise<void> {
    const library = this.library();
    const targets = this.selectedImages();
    if (library === null || targets.length === 0 || this.savingAll()) return;

    const base = this.titleValue().trim();
    const drafts = targets.map((image, index) => ({
      image,
      draft: this.draftFor(library, targets.length > 1 ? `${base} ${index + 1}` : base),
    }));

    const problem = drafts.map(({ draft }) => validateDamKeepDraft(draft).title).find((message) => !!message);
    if (problem) {
      this.titleError.set(problem);
      this.saveProblem.set('');
      this.focusTitle();
      return;
    }

    const slug = this.workspaceSlug();
    this.savingAll.set(true);
    this.titleError.set('');
    this.saveProblem.set('');
    this.report.set('');

    let saved = 0;
    let failed = 0;
    let gone = 0;
    let lastTitle = '';

    for (const { image, draft } of drafts) {
      this.record(image.id, { state: 'saving', assetId: null, title: null, problem: '' });

      const outcome = await this.assets.keepGeneratedImage(
        slug,
        encodeDamKeep(image.id, draft, null, library.creativeContextId ?? null),
        this.saveKey(image.id, draft.title),
      );
      // A screen that has gone, or been pointed at another workspace, reports nothing and records nothing.
      if (this.gone || this.workspaceSlug() !== slug) return;

      if (outcome.status === 'saved') {
        this.saveKeys.delete(`${image.id}|${draft.title}`);
        this.record(image.id, {
          state: 'saved',
          assetId: outcome.asset.id,
          title: outcome.asset.title,
          problem: '',
        });
        this.saved.emit(outcome.asset);
        this.deselect(image.id);
        saved += 1;
        lastTitle = outcome.asset.title;
        continue;
      }

      if (outcome.status === 'image_gone') {
        // Its own row is the truth about that, so the run reads it again; the picture is simply not here to save.
        this.record(image.id, null);
        this.deselect(image.id);
        gone += 1;
        continue;
      }

      failed += 1;

      if (outcome.status === 'invalid') {
        const title = outcome.fieldErrors['title']?.[0];
        if (title) this.titleError.set(title);
        this.fail(image.id, 'This picture could not be saved as entered. Nothing was saved.');
        this.saveProblem.set(title ? '' : outcome.message);
        break;
      }

      if (outcome.status === 'forbidden') {
        this.fail(image.id, 'You need Contributor access in this workspace to save a picture. Nothing was saved.');
        this.saveProblem.set('You need Contributor access in this workspace to save a picture. Nothing was saved.');
        break;
      }

      if (outcome.status === 'key_reused') this.saveKeys.delete(`${image.id}|${draft.title}`);
      this.fail(image.id, 'This picture could not be saved just now. Nothing was lost, so try again.');
    }

    this.savingAll.set(false);

    const parts: string[] = [];
    if (saved === 1 && failed === 0 && gone === 0) parts.push(`Saved to your library as “${lastTitle}”.`);
    else if (saved > 0) parts.push(`Saved ${picturesInSentence(saved)} to your library.`);
    if (failed > 0) parts.push(`${pictureCount(failed)} could not be saved. Nothing was lost, so try again.`);
    if (gone > 0) parts.push(`${pictureCount(gone)} ${gone === 1 ? 'was' : 'were'} no longer there to save.`);

    const sentence = parts.join(' ');
    this.report.set(sentence);
    this.announced.emit(sentence);
    this.tracker.reread();
  }

  private draftFor(library: GeneratedImageRunLibrary, title: string): DamKeepDraft {
    return { title, altText: '', tagIds: [], recipe: library.defaultRecipe, keepPrompt: false };
  }

  /** A save that did not land, said on the picture. It stays ticked, so the same button tries it again. */
  private fail(id: string, problem: string): void {
    this.record(id, { state: 'failed', assetId: null, title: null, problem });
  }

  /** Held across a retry of the same entry on purpose: an answer that never arrived may have saved it. */
  private saveKey(id: string, title: string): string {
    const entry = `${id}|${title}`;
    let key = this.saveKeys.get(entry);
    if (key === undefined) {
      key = crypto.randomUUID();
      this.saveKeys.set(entry, key);
    }

    return key;
  }

  /** Puts focus in the Title box that is showing: the drawer's while it is open, the page's otherwise. */
  private focusTitle(): void {
    const where = this.inDrawer() && this.drawerOpen() ? 'drawer' : 'page';

    afterNextRender(() => document.getElementById(this.titleId(where))?.focus(), { injector: this.injector });
  }

  private record(id: string, save: SaveRecord | null): void {
    this.saveRecords.update((records) => {
      const next = new Map(records);
      if (save === null) next.delete(id);
      else next.set(id, save);

      return next;
    });
  }

  /** The pictures the server says are in the library and whose asset this screen cannot yet name. */
  private readonly unnamedSaved = computed<readonly string[]>(() => {
    if (!this.files()) return [];

    const records = this.saveRecords();

    return this.stagedImages()
      .filter((image) => image.status === 'Kept' && (records.get(image.id)?.assetId ?? null) === null)
      .map((image) => image.id);
  });

  /** Find the assets behind pictures this run is told are already in the library. */
  private async nameSaved(
    slug: string,
    references: readonly CreativeContextReference[],
    wanted: Set<string>,
  ): Promise<void> {
    const found = await matchSavedPictures(
      this.assets,
      slug,
      references,
      wanted,
      // Checked between reads: a screen that has gone, or a workspace that has changed, stops asking, and an
      // answer about one workspace never lands on another's (.claude/rules/tenancy.md).
      () => !this.gone && this.workspaceSlug() === slug,
    );

    for (const [generatedImageId, saved] of found) {
      this.record(generatedImageId, { state: 'saved', assetId: saved.assetId, title: saved.title, problem: '' });
    }
  }

  protected onLightboxClosed(): void {
    this.lightboxId.set(null);
    this.comeBack();
  }

  /** Decline one picture. It asks, because the picture goes and a download is the only way to keep a copy. */
  protected async decline(id: string): Promise<void> {
    if (this.working()) return;

    const confirmed = await this.confirm.confirm({
      title: 'Delete this picture?',
      message: 'It will be removed and cannot be brought back. If you want a copy, download it first.',
      confirmLabel: 'Delete it',
      cancelLabel: 'Keep it for now',
    });
    if (!confirmed || this.gone) return;

    this.working.set(true);
    const outcome = await this.service.reject(this.workspaceSlug(), id);
    this.working.set(false);
    if (this.gone) return;

    // Un-marked whatever the outcome: a picture the server would not let us decline is still one the creator
    // has said they do not want, and leaving the mark on would carry it into the next step.
    this.unkeep(id);
    this.deselect(id);
    if (this.lightboxId() === id) this.lightboxId.set(null);

    const sentence = declineSentence(outcome);
    this.report.set(sentence);
    this.announced.emit(sentence);
    this.tracker.reread();
  }

  /**
   * Decline everything the creator did not keep.
   *
   * Sequential rather than four at once: the report says what happened to each picture, and a burst of deletes
   * is also the shape the edge's rate limiter exists to turn away. Each call is idempotent — the route answers
   * `204` whether this call declined the picture or an earlier one already had — so a half-finished tidy-up can
   * simply be run again.
   */
  protected async tidyUp(): Promise<void> {
    const targets = this.nonKeepers();
    if (targets.length === 0 || this.working()) return;

    const confirmed = await this.confirm.confirm({
      title: targets.length === 1 ? 'Tidy away one picture?' : `Tidy away ${targets.length} pictures?`,
      message: this.files()
        ? 'The pictures you have not saved will be removed and cannot be brought back. Save or download any you want to keep first.'
        : 'The pictures you have not kept will be removed and cannot be brought back. Download any you want a copy of first.',
      confirmLabel: 'Tidy them away',
      cancelLabel: 'Leave them',
    });
    if (!confirmed || this.gone) return;

    this.working.set(true);

    let declined = 0;
    const problems: string[] = [];

    for (const image of targets) {
      if (this.gone) return;

      const outcome = await this.service.reject(this.workspaceSlug(), image.id);
      if (outcome.status === 'declined') declined += 1;
      else problems.push(declineSentence(outcome));
    }

    this.working.set(false);
    if (this.gone) return;

    const parts: string[] = [];
    if (declined > 0) parts.push(`${pictureCount(declined)} ${declined === 1 ? 'was' : 'were'} deleted.`);
    // The distinct reasons rather than one per picture: three identical sentences say nothing the first did not.
    parts.push(...Array.from(new Set(problems)));

    const sentence = parts.join(' ');
    this.report.set(sentence);
    this.announced.emit(sentence);
    this.tracker.reread();
  }

  /** A declined picture is not one the creator wants, whatever mark it carried. */
  private unkeep(id: string): void {
    if (this.keepers().includes(id)) this.keepToggled.emit({ id, keep: false });
  }

  private emitImages(images: ContentPipelineImagesState): void {
    this.changed.emit(images);
  }
}

/** What one decline did, in a sentence. Every outcome has one, so nothing fails silently. */
function declineSentence(outcome: StagedImageRejectOutcome): string {
  switch (outcome.status) {
    case 'declined':
      return 'Deleted.';
    case 'conflict':
      // Kept or expired — every state but staged is terminal, and neither is something to retry.
      return 'That one could not be deleted, because it is no longer waiting on a decision.';
    case 'not_found':
      return 'That one had already gone.';
    case 'forbidden':
      return 'You do not have permission to delete pictures in this workspace.';
    default:
      return 'That one could not be deleted just now. Trying again usually works.';
  }
}
