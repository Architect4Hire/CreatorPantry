import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  CpButtonComponent,
  CpCardComponent,
  CpCheckboxComponent,
  CpChoiceGroupComponent,
  CpChoiceOption,
  CpComboboxComponent,
  CpComboboxOption,
  CpFieldComponent,
  CpFieldRowComponent,
  CpFormSectionComponent,
  CpNoticeComponent,
  CpPageBodyComponent,
  CpPageHeadComponent,
  CpSkeletonComponent,
  CpToast,
  CpToastRegionComponent,
  CpTopicCardComponent,
  CpValidationIssue,
  CpValidationSummaryComponent,
} from '@creator-pantry/ui';

import { injectRouteTitle } from '../../core/route-title';

import { ConfirmService } from '../../core/confirm.service';
import { FormRules, required, webAddress } from '../../core/forms/form-rules';
import { FormValidator } from '../../core/forms/form-validator';
import {
  BRAND_LIMITS,
  BRAND_LINK_KINDS,
  BrandAsset,
  BrandDraft,
  BrandLinkKind,
  BrandProfile,
  ContentChannel,
  EMPTY_BRAND_DRAFT,
  buildCreateRequest,
  buildUpdateRequest,
  draftDiffers,
  draftFromProfile,
  newLinkDraftId,
} from '../../models/brand-profile.models';
import { BrandProfileService } from '../../services/brand-profile.service';
import { BrandLogosComponent } from './brand-logos.component';
import { WorkspaceMembershipService } from '../../services/workspace-membership.service';

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready' }
  /** The workspace has no profile yet; saving creates it. */
  | { readonly status: 'first_use' }
  | { readonly status: 'not_found' }
  | { readonly status: 'unavailable' };

type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'saving' }
  | { readonly status: 'invalid' }
  /** Someone else saved first. The creator's edits are still in the form. */
  | { readonly status: 'conflict' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'retry_key' }
  | { readonly status: 'unavailable' };

/** One channel checkbox: a live channel, or a stored key the creator can still see and untick. */
interface ChannelRow {
  readonly key: string;
  readonly label: string;
}

/** A sensible spread of language tags; the field is free text, so anything well formed is accepted. */
const COMMON_LOCALES: readonly CpComboboxOption[] = [
  ['en-US', 'English (United States)'],
  ['en-GB', 'English (United Kingdom)'],
  ['en-CA', 'English (Canada)'],
  ['en-AU', 'English (Australia)'],
  ['fr-FR', 'French (France)'],
  ['fr-CA', 'French (Canada)'],
  ['es-ES', 'Spanish (Spain)'],
  ['es-MX', 'Spanish (Mexico)'],
  ['de-DE', 'German (Germany)'],
  ['it-IT', 'Italian (Italy)'],
  ['pt-BR', 'Portuguese (Brazil)'],
  ['nl-NL', 'Dutch (Netherlands)'],
  ['ja-JP', 'Japanese (Japan)'],
].map(([id, label]) => ({ id, label }));

/** Used only where the browser cannot list IANA zones itself. */
const FALLBACK_TIME_ZONES: readonly string[] = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function listTimeZones(): readonly string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const zones = intl.supportedValuesOf?.('timeZone') ?? [...FALLBACK_TIME_ZONES];
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
}

/** The id attribute each server field key focuses, for the keys that are not list rows. */
const FIELD_IDS: Readonly<Record<string, string>> = {
  brandName: 'brand-name',
  shortDescription: 'brand-short-description',
  defaultAudience: 'brand-default-audience',
  locale: 'brand-locale',
  timeZoneId: 'brand-time-zone',
  reason: 'brand-reason',
};

/** What each field is called in the summary below Save: the label the creator sees on it. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  brandName: 'Brand name',
  shortDescription: 'Short description',
  defaultAudience: 'Default audience',
  locale: 'Language',
  timeZoneId: 'Time zone',
  links: 'Links',
  defaultPictureCount: 'Content defaults',
  reason: 'Note for history',
};

const LINK_FIELD_LABELS: Readonly<Record<string, string>> = { url: 'address', kind: 'type', label: 'label' };

const LINK_PATTERN = /^links\[(\d+)]\.(url|kind|label)$/;
const CHANNEL_PATTERN = /^channelDefaults(\[\d+]\.channelKey)?$/;

/**
 * The server's own sentence for a link address it refuses (`BrandProfileInputChecks.Links`), blank or malformed
 * alike — so both rules on an address say it.
 */
const LINK_ADDRESS_MESSAGE = 'Use an http or https address without a username or password.';

/**
 * What this client says about the brand before the server is asked: a name, and an address on every link row.
 *
 * Both are the server's rules in the server's words, checked here so the creator hears about them on leaving the
 * field rather than after a round trip. The server still checks everything, including the ones not repeated here —
 * lengths (the controls already cap them), a link listed twice, a time zone it does not recognise.
 */
const BRAND_RULES: FormRules<BrandDraft> = {
  brandName: [required('A brand needs a name.')],
  'links[].url': [required(LINK_ADDRESS_MESSAGE), webAddress(LINK_ADDRESS_MESSAGE)],
};

/**
 * Brand settings (11.1c): the workspace's brand *facts* — name, description, audience, locale, scheduling time
 * zone, links and default channels — over the profile read/create/update contracts.
 *
 * **Not here, on purpose:** voice, tone, writing style and visual direction belong to the Brand Style Guide, and
 * this screen points there rather than editing any of it. Nothing on it generates text or trains anything.
 *
 * **One form, one Save.** Dirty state and validation are per form, never per section. An edit sends a merge patch
 * holding only what changed (`buildUpdateRequest`), so two creators editing different fields do not overwrite
 * each other, and a conflict keeps the creator's own edits while refreshing everything they did not touch.
 *
 * **Logos are part of this form** (12.10k): chosen from the workspace's library, held in the draft like every
 * other field, and written by the one Save. A logo the server refuses is named on its own row.
 */
@Component({
  selector: 'cp-brand-settings',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    FormsModule,
    RouterLink,
    CpButtonComponent,
    CpCardComponent,
    CpCheckboxComponent,
    CpChoiceGroupComponent,
    CpComboboxComponent,
    CpFieldComponent,
    CpFieldRowComponent,
    CpFormSectionComponent,
    CpToastRegionComponent,
    BrandLogosComponent,
    CpNoticeComponent,
    CpPageBodyComponent,
    CpPageHeadComponent,
    CpSkeletonComponent,
    CpTopicCardComponent,
    CpValidationSummaryComponent,
  ],
  templateUrl: './brand-settings.component.html',
  styleUrl: './brand-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandSettingsComponent {
  /** The page's name, from its own route: what `cp-page-head` prints as the one `h1`. */
  protected readonly pageTitle = injectRouteTitle('Brand settings');
  /** The named parts the form is drawn with while it loads (AU.6.3): a few, not a count of the real ones. */
  protected readonly loadingParts = [0, 1, 2] as const;
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(BrandProfileService);
  private readonly memberships = inject(WorkspaceMembershipService);
  private readonly confirmService = inject(ConfirmService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /**
   * Drawn inside a drawer, beside the page it was opened from: no page head (the page owns the one `h1`) and no
   * card of its own. The form, its one Save and its dirty state are the same.
   */
  readonly embedded = input(false);

  /**
   * A save went through: the brand now says something different from what the host last read. Carries the profile as
   * the server holds it, so a host can show the new defaults without reading them again; a host that only needs to
   * know may ignore it.
   */
  readonly saved = output<BrandProfile>();

  readonly limits = BRAND_LIMITS;
  readonly linkKindChoices = BRAND_LINK_KINDS.map((kind) => ({ id: kind, label: kind }));
  readonly locales = COMMON_LOCALES;

  readonly workspaceSlug = this.resolveWorkspaceSlug();

  readonly load = signal<LoadState>({ status: 'loading' });
  readonly saveState = signal<SaveState>({ status: 'idle' });

  /** The profile as the server last sent it; null while the workspace has none. */
  readonly base = signal<BrandProfile | null>(null);
  readonly draft = signal<BrandDraft>(EMPTY_BRAND_DRAFT);
  readonly reason = signal('');
  /** What the server refused in the last save, by its own keys. Read through {@link validator}. */
  readonly fieldErrors = signal<Readonly<Record<string, readonly string[]>>>({});

  /**
   * The form's rules and the server's last refusal as one list. Links are submitted in the draft's own order with
   * none filtered out, so `links[2].url` always names the third row on screen.
   */
  readonly validator = new FormValidator<BrandDraft>(BRAND_RULES, this.draft, this.fieldErrors);

  /** Null while loading or when the channel list could not be loaded (the degraded state). */
  readonly channels = signal<readonly ContentChannel[] | null>(null);
  readonly toasts = signal<CpToast[]>([]);

  /** The zone combobox's selection, kept beside the draft because the combobox holds an option, not a string. */
  readonly zoneSelected = signal<CpComboboxOption | null>(null);
  readonly zoneText = signal('');

  private readonly allZoneOptions: readonly CpComboboxOption[] = listTimeZones().map((id) => ({ id, label: id }));

  private lastAttempt: { readonly fingerprint: string; readonly key: string } | null = null;
  private toastCounter = 0;
  private pendingLeaveConfirm: Promise<boolean> | null = null;

  readonly canEdit = computed(() => {
    const state = this.memberships.state();
    if (state.status !== 'ready') return false;
    const membership = state.memberships.find((m) => m.workspaceSlug === this.workspaceSlug);
    return membership?.role === 'Editor' || membership?.role === 'Owner';
  });

  /** Whether the degraded channel state applies: the list failed to load, so keys cannot be shown or safely edited. */
  readonly channelsUnavailable = computed(() => this.load().status !== 'loading' && this.channels() === null);

  readonly isDirty = computed(
    () => this.canEdit() && draftDiffers(this.base(), this.draft(), !this.channelsUnavailable()),
  );

  readonly isFirstUse = computed(() => this.load().status === 'first_use');

  /** The zone options, with the stored zone added when the browser's list does not include it. */
  readonly zoneOptions = computed<readonly CpComboboxOption[]>(() => {
    const current = this.draft().timeZoneId;
    return current && !this.allZoneOptions.some((option) => option.id === current)
      ? [{ id: current, label: current }, ...this.allZoneOptions]
      : this.allZoneOptions;
  });

  readonly channelRows = computed<readonly ChannelRow[]>(() => {
    const catalogue = this.channels();
    const selected = this.draft().channelKeys;
    if (catalogue === null) return selected.map((key) => ({ key, label: key }));

    const rows: ChannelRow[] = catalogue
      .filter((channel) => channel.isActive || selected.includes(channel.key))
      .map((channel) => ({
        key: channel.key,
        label: channel.isActive ? channel.displayName : `${channel.displayName} (no longer available)`,
      }));

    // A stored key the catalogue has never heard of still has to be visible, or it could not be unticked.
    for (const key of selected) {
      if (!rows.some((row) => row.key === key)) rows.push({ key, label: `${key} (unknown channel)` });
    }
    return rows;
  });

  readonly channelProblem = computed(() => this.collect((key) => CHANNEL_PATTERN.test(key)));

  readonly linksProblem = computed(() => this.validator.firstError('links'));

  readonly hasFieldErrors = computed(() => Object.keys(this.fieldErrors()).length > 0);

  /**
   * The logos the last save refused, by asset id. Held by id rather than by position, so the right rows stay
   * marked whatever the creator unlinks next; cleared by any change to the logos, since that is the remedy.
   */
  readonly refusedLogoIds = signal<readonly string[]>([]);
  readonly refusedLogoMessage = signal('');

  constructor() {
    void this.memberships.ensureLoaded();
    void this.init();

    const beforeUnload = (event: BeforeUnloadEvent): void => {
      if (!this.isDirty()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    this.destroyRef.onDestroy(() => window.removeEventListener('beforeunload', beforeUnload));
  }

  // ---- Loading ----

  async init(): Promise<void> {
    this.load.set({ status: 'loading' });

    const [profile, channels] = await Promise.all([
      this.service.getBrandProfile(this.workspaceSlug),
      this.service.listContentChannels(),
    ]);

    this.channels.set(channels.status === 'found' ? channels.channels : null);

    switch (profile.status) {
      case 'found':
        this.setBase(profile.profile);
        this.load.set({ status: 'ready' });
        break;
      case 'first_use':
        this.base.set(null);
        this.setDraft(EMPTY_BRAND_DRAFT);
        this.load.set({ status: 'first_use' });
        break;
      case 'not_found':
        this.load.set({ status: 'not_found' });
        break;
      default:
        this.load.set({ status: 'unavailable' });
    }
  }

  // ---- Editing ----
  //
  // Every edit drops what the server last said about the field it changes. The creator is acting on that refusal,
  // and a message about a value that is no longer there would still be shown at the field and listed below Save
  // until the next save. What the form's own rules say about the new value shows instead.

  setField<K extends 'brandName' | 'shortDescription' | 'defaultAudience' | 'locale'>(field: K, value: string): void {
    this.draft.update((draft) => ({ ...draft, [field]: value }));
    this.validator.clearServer(field);
  }

  setReason(value: string): void {
    this.reason.set(value);
    this.validator.clearServer('reason');
  }

  /** "" is the tile for leaving the count to the product; anything else is a number the policy allows. */
  protected readonly pictureCountChoices: readonly CpChoiceOption[] = [
    { value: '', label: 'No preference' },
    ...Array.from(
      { length: BRAND_LIMITS.maxDefaultPictureCount - BRAND_LIMITS.minDefaultPictureCount + 1 },
      (_, index) => {
        const count = BRAND_LIMITS.minDefaultPictureCount + index;
        return { value: String(count), label: count === 1 ? '1 picture' : `${count} pictures` };
      },
    ),
  ];

  protected pictureCountValue(): readonly string[] {
    const count = this.draft().defaultPictureCount;
    return [count === null ? '' : String(count)];
  }

  setPictureCount(values: readonly string[]): void {
    const value = values[0] ?? '';
    const count = Number(value);
    this.draft.update((draft) => ({
      ...draft,
      defaultPictureCount: value === '' || !Number.isInteger(count) ? null : count,
    }));
    this.validator.clearServer('defaultPictureCount');
  }

  onZoneSelected(option: CpComboboxOption | null): void {
    this.zoneSelected.set(option);
    this.draft.update((draft) => ({ ...draft, timeZoneId: option?.id ?? '' }));
    this.validator.clearServer('timeZoneId');
  }

  toggleChannel(key: string, checked: boolean): void {
    const chosen = new Set(this.draft().channelKeys);
    if (checked) chosen.add(key);
    else chosen.delete(key);

    // Catalogue order, so the same ticks always produce the same list; rows the creator did not touch keep
    // their stored order because this is only reached when they change one.
    const ordered = this.channelRows()
      .map((row) => row.key)
      .filter((candidate) => chosen.has(candidate));
    this.draft.update((draft) => ({ ...draft, channelKeys: ordered }));
    this.validator.clearServer('channelDefaults');
  }

  isChannelChecked(key: string): boolean {
    return this.draft().channelKeys.includes(key);
  }

  addLink(): void {
    if (this.draft().links.length >= BRAND_LIMITS.maxLinks) return;
    const id = newLinkDraftId();
    this.draft.update((draft) => ({ ...draft, links: [...draft.links, { id, kind: 'Website', url: '', label: '' }] }));
    this.focusSoon(`brand-link-${id}-url`);
  }

  removeLink(id: string): void {
    const links = this.draft().links;
    const index = links.findIndex((link) => link.id === id);
    this.draft.update((draft) => ({ ...draft, links: draft.links.filter((link) => link.id !== id) }));
    // Every row after this one moves up a place, so the server's positions no longer name the rows they were about.
    this.validator.clearServer('links');

    // Focus must land somewhere sensible, not vanish with the row that held it.
    const next = this.draft().links[Math.min(index, this.draft().links.length - 1)];
    this.focusSoon(next ? `brand-link-${next.id}-remove` : 'brand-add-link');
  }

  setLink(id: string, field: 'kind' | 'url' | 'label', value: string): void {
    const index = this.draft().links.findIndex((link) => link.id === id);
    if (index !== -1) this.validator.clearServer(`links[${index}].${field}`);

    this.draft.update((draft) => ({
      ...draft,
      links: draft.links.map((link) =>
        link.id === id ? { ...link, [field]: field === 'kind' ? (value as BrandLinkKind) : value } : link,
      ),
    }));
  }

  /** The logos section's whole new list. A change is the creator acting on a refusal, so the marks go. */
  setAssets(assets: readonly BrandAsset[]): void {
    this.draft.update((draft) => ({ ...draft, assets }));
    this.refusedLogoIds.set([]);
  }

  // ---- Errors ----

  fieldError(key: string): string {
    return this.validator.firstError(key);
  }

  linkError(index: number, field: 'url' | 'kind' | 'label'): string {
    return this.validator.firstError(`links[${index}].${field}`);
  }

  /**
   * The errors the summary below Save lists: every rule that holds Save back, whether or not its field shows it
   * yet, then whatever the server last refused. Save is disabled while any rule fails, and the list right under it
   * is what says why — a field only shows its own message once the creator has left it, and a stored value the
   * rules refuse (or a link row just added) would otherwise disable Save with nothing on screen to explain it.
   * Drawn after the button rather than above the form, so it never pushes the page down.
   */
  protected readonly summaryIssues = computed<readonly CpValidationIssue[]>(() =>
    this.validator.issues().filter((issue) => issue.severity === 'error'),
  );

  /**
   * Whether the "marked below" banner still has anything to point at. A refusal the creator has since corrected
   * field by field leaves nothing marked, and the banner would otherwise go on saying there is.
   */
  readonly showInvalidBanner = computed(
    () =>
      this.saveState().status === 'invalid' &&
      (this.validator.visibleErrors().length > 0 || this.refusedLogoIds().length > 0),
  );

  /** A field's own label for the summary — "Link 2 address" for a row — or nothing for a key this form does not name. */
  protected readonly summaryLabelOf = (path: string): string => {
    const link = LINK_PATTERN.exec(path);
    if (link) return `Link ${Number(link[1]) + 1} ${LINK_FIELD_LABELS[link[2]]}`;
    if (CHANNEL_PATTERN.test(path)) return 'Default channels';

    return FIELD_LABELS[path] ?? '';
  };

  /** Takes the creator to the field a summary line is about. A key with nothing on screen to reach is left alone. */
  protected revealIssue(issue: CpValidationIssue): void {
    const id = this.controlIdFor(issue.path);
    if (id !== null) this.focusSoon(id);
  }

  /** Every key with an error showing, once each, in the server's own spelling. */
  private errorPaths(): readonly string[] {
    return [...new Set(this.validator.visibleErrors().map((issue) => issue.path))];
  }

  private collect(match: (key: string) => boolean): string {
    const messages = Object.entries(this.fieldErrors())
      .filter(([key]) => match(key))
      .flatMap(([, list]) => list);
    return messages[0] ?? '';
  }

  // ---- Saving ----

  async save(): Promise<void> {
    if (!this.canEdit() || this.saveState().status === 'saving') return;

    this.refusedLogoIds.set([]);
    this.validator.clearServer();

    if (!this.validator.canSubmit()) {
      // The form's own rules say what is missing; this only makes them show.
      this.validator.attempt();
      this.saveState.set({ status: 'invalid' });
      this.focusFirstError(this.errorPaths());
      return;
    }

    const base = this.base();
    const includeChannels = !this.channelsUnavailable();
    const body =
      base === null
        ? buildCreateRequest(this.draft())
        : buildUpdateRequest(base, this.draft(), { reason: this.reason(), includeChannels });

    if (body === null) {
      this.toast('There is nothing new to save.', 'info');
      return;
    }

    this.saveState.set({ status: 'saving' });

    const key = this.keyFor(body);
    const outcome =
      base === null
        ? await this.service.createBrandProfile(this.workspaceSlug, body, key)
        : await this.service.updateBrandProfile(this.workspaceSlug, body, key);

    switch (outcome.status) {
      case 'saved':
        this.lastAttempt = null;
        this.setBase(outcome.profile);
        this.load.set({ status: 'ready' });
        this.saveState.set({ status: 'idle' });
        this.toast('Brand settings saved.', 'success');
        this.saved.emit(outcome.profile);
        break;
      case 'validation_failed':
        this.showInvalid(outcome.fieldErrors);
        break;
      case 'assets_refused': {
        // Positions are in the list that was sent, which is the draft's own order.
        const sent = this.draft().assets;

        this.lastAttempt = null;
        this.refusedLogoMessage.set(outcome.message);
        this.refusedLogoIds.set(
          outcome.positions.map((position) => sent[position]?.mediaAssetId).filter((id) => id !== undefined),
        );
        this.saveState.set({ status: 'invalid' });
        this.focusSoon('section-logo');
        break;
      }
      case 'conflict':
      case 'already_exists':
        await this.rebaseOntoLatest();
        break;
      case 'forbidden':
        this.saveState.set({ status: 'forbidden' });
        break;
      case 'idempotency_key_conflict':
        // The key belonged to a different body. A fresh one is all that is needed.
        this.lastAttempt = null;
        this.saveState.set({ status: 'retry_key' });
        break;
      default:
        this.saveState.set({ status: 'unavailable' });
    }
  }

  private showInvalid(errors: Readonly<Record<string, readonly string[]>>): void {
    this.validator.applyServerErrors(errors);
    this.saveState.set({ status: 'invalid' });
    this.focusFirstError(this.errorPaths());
  }

  /**
   * Somebody saved first. Fetches the latest, keeps every field the creator changed, and refreshes every field
   * they did not, so their edits survive and they review the merge before saving again.
   */
  private async rebaseOntoLatest(): Promise<void> {
    const latest = await this.service.getBrandProfile(this.workspaceSlug);
    if (latest.status !== 'found') {
      this.saveState.set({ status: 'unavailable' });
      return;
    }

    const before = this.base() === null ? EMPTY_BRAND_DRAFT : draftFromProfile(this.base()!);
    const mine = this.draft();
    const theirs = draftFromProfile(latest.profile);

    const sameLinks = (a: BrandDraft['links'], b: BrandDraft['links']): boolean =>
      a.length === b.length &&
      a.every(
        (l, i) => l.kind === b[i].kind && l.url.trim() === b[i].url.trim() && l.label.trim() === b[i].label.trim(),
      );
    const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
      a.length === b.length && a.every((k, i) => k === b[i]);
    const sameAssets = (a: BrandDraft['assets'], b: BrandDraft['assets']): boolean =>
      a.length === b.length &&
      a.every((asset, i) => asset.mediaAssetId === b[i].mediaAssetId && asset.role === b[i].role);

    const merged: BrandDraft = {
      brandName: mine.brandName.trim() === before.brandName.trim() ? theirs.brandName : mine.brandName,
      shortDescription:
        mine.shortDescription.trim() === before.shortDescription.trim()
          ? theirs.shortDescription
          : mine.shortDescription,
      defaultAudience:
        mine.defaultAudience.trim() === before.defaultAudience.trim() ? theirs.defaultAudience : mine.defaultAudience,
      locale: mine.locale.trim() === before.locale.trim() ? theirs.locale : mine.locale,
      timeZoneId: mine.timeZoneId.trim() === before.timeZoneId.trim() ? theirs.timeZoneId : mine.timeZoneId,
      defaultPictureCount:
        mine.defaultPictureCount === before.defaultPictureCount ? theirs.defaultPictureCount : mine.defaultPictureCount,
      channelKeys: sameKeys(mine.channelKeys, before.channelKeys) ? theirs.channelKeys : mine.channelKeys,
      links: sameLinks(mine.links, before.links) ? theirs.links : mine.links,
      assets: sameAssets(mine.assets, before.assets) ? theirs.assets : mine.assets,
    };

    this.base.set(latest.profile);
    this.load.set({ status: 'ready' });
    this.setDraft(merged);
    this.saveState.set({ status: 'conflict' });
  }

  async reload(): Promise<void> {
    if (!(await this.confirmDiscardIfDirty())) return;
    this.saveState.set({ status: 'idle' });
    this.validator.reset();
    await this.init();
  }

  // ---- Leaving ----

  /** Asked by the route's `CanDeactivate` guard; a full browser close is the `beforeunload` listener's job. */
  confirmDiscardIfDirty(): Promise<boolean> {
    if (!this.isDirty()) return Promise.resolve(true);

    this.pendingLeaveConfirm ??= this.confirmService
      .confirm({
        title: 'Discard unsaved changes?',
        message: "Your edits to the brand settings haven't been saved yet. If you leave now, they'll be lost.",
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
        tone: 'danger',
      })
      .finally(() => {
        this.pendingLeaveConfirm = null;
      });

    return this.pendingLeaveConfirm;
  }

  // ---- Toasts ----

  dismissToast(id: string): void {
    this.toasts.update((list) => list.filter((toast) => toast.id !== id));
  }

  private toast(message: string, severity: CpToast['severity']): void {
    this.toastCounter += 1;
    this.toasts.update((list) => [...list, { id: `brand-toast-${this.toastCounter}`, message, severity }]);
  }

  // ---- Internals ----

  private setBase(profile: BrandProfile): void {
    this.base.set(profile);
    this.setDraft(draftFromProfile(profile));
    this.reason.set('');
    // A profile the server holds is a fresh start: nothing refused, nothing left yet.
    this.validator.reset();
  }

  private setDraft(draft: BrandDraft): void {
    this.draft.set(draft);
    this.zoneSelected.set(draft.timeZoneId ? { id: draft.timeZoneId, label: draft.timeZoneId } : null);
    this.zoneText.set(draft.timeZoneId);
  }

  /** The same key for a retry of the same body, a new one the moment the body changes. */
  private keyFor(body: Record<string, unknown>): string {
    const fingerprint = JSON.stringify(body);
    if (this.lastAttempt?.fingerprint !== fingerprint) {
      this.lastAttempt = { fingerprint, key: crypto.randomUUID() };
    }
    return this.lastAttempt.key;
  }

  private focusFirstError(keys: readonly string[]): void {
    const present = new Set(keys);
    const ordered = [...Object.keys(FIELD_IDS), ...keys.filter((key) => !(key in FIELD_IDS))];
    for (const key of ordered) {
      if (!present.has(key)) continue;

      const id = this.controlIdFor(key);
      // A key this form does not know still lands somewhere a creator can start from; a link row that has gone
      // since the refusal lands nowhere, rather than on whichever row moved into its place.
      if (id !== null) this.focusSoon(id);
      else if (!LINK_PATTERN.test(key)) this.focusSoon('brand-name');
      return;
    }
  }

  /** The id of the control a server key is about, or null when nothing on screen answers to it. */
  private controlIdFor(key: string): string | null {
    const link = LINK_PATTERN.exec(key);
    if (link) {
      const row = this.draft().links[Number(link[1])];
      return row ? `brand-link-${row.id}-${link[2]}` : null;
    }
    if (key === 'links') return 'brand-add-link';
    if (CHANNEL_PATTERN.test(key)) return 'section-channels';

    return FIELD_IDS[key] ?? null;
  }

  private focusSoon(id: string): void {
    afterNextRender(
      () => {
        const element = document.getElementById(id);
        if (element === null) return;
        element.scrollIntoView?.({ block: 'center' });
        if (element.tabIndex < 0 && !element.matches('input,select,textarea,button')) element.tabIndex = -1;
        element.focus();
      },
      { injector: this.injector },
    );
  }

  private resolveWorkspaceSlug(): string {
    for (let node: ActivatedRoute | null = this.route; node; node = node.parent) {
      const slug = node.snapshot.paramMap.get('workspaceSlug');
      if (slug) return slug;
    }
    throw new Error('BrandSettingsComponent route is missing a workspaceSlug segment.');
  }
}
