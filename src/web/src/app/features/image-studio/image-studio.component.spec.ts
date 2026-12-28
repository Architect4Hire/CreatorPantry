import { Location } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, Subject, of } from 'rxjs';

import { ConfirmService } from '../../core/confirm.service';
import { WorkflowRun } from '../../models/workflow-run.models';
import { WorkspaceRole } from '../../models/auth.models';
import { DamCreatedAsset } from '../../models/dam-asset.models';
import {
  GeneratedImageOperationDetail,
  GeneratedImageOperationStatus,
  RequestGeneratedImagesRequest,
  StagedImage,
} from '../../models/generated-image.models';
import { ImageStudioDraft, ImageStudioKeptWork, emptyImageStudioDraft } from '../../models/image-studio.models';
import { PHOTOGRAPHY_SHOT_KIND_LABELS, PhotographyShotKind } from '../../models/photography-concept.models';
import { RequestPhotographyConceptsRequest } from '../../models/photography-concept.models';
import { AiAllowanceState, AiUsageService, AiUsageState } from '../../services/ai-usage.service';
import { AiRequestOutcome, AiWatchOperationOutcome } from '../../services/ai-request';
import { ContentSeed, ContentSeedQuery } from '../../models/content-seed.models';
import { ContentSeedService } from '../../services/content-seed.service';
import { DishFacetService } from '../../services/dish-facet.service';
import { ReferenceService } from '../../services/reference.service';
import { BrandProfileService } from '../../services/brand-profile.service';
import { BrandVisualGuideService } from '../../services/brand-visual-guide.service';
import { WorkflowRunService } from '../../services/workflow-run.service';
import { ImageStudioHost } from './image-studio-host';
import { BrandLibraryOutcome, BrandSourceDocumentService } from '../../services/brand-source-document.service';
import { CreativeContextSession } from '../../services/creative-context-session';
import { FakeCreativeContextService } from '../../services/creative-context.fake';
import { CreativeContextService } from '../../services/creative-context.service';
import { CreativeContextFiling, CreativeContextFilingStore } from '../../services/device-draft-store';
import {
  GeneratedImageRequestOutcome,
  GeneratedImageService,
  GeneratedImageWatchOutcome,
} from '../../services/generated-image.service';
import {
  ImageStudioDraftOwner,
  ImageStudioDraftService,
  ImageStudioReadResult,
} from '../../services/image-studio-draft.service';
import { ImagePromptService } from '../../services/image-prompt.service';
import { DamAssetKeepOutcome, DamAssetService } from '../../services/dam-asset.service';
import { FakeRecipeLibrary } from '../../services/recipe-library.fake';
import { RecipeService } from '../../services/recipe.service';
import { PhotographyConceptService } from '../../services/photography-concept.service';
import { ReferenceImageService } from '../../services/reference-image.service';
import { MyMembershipsState, WorkspaceMembershipService } from '../../services/workspace-membership.service';
import { ImageStudioComponent } from './image-studio.component';
import { chooseOption } from '../../testing/combobox';

/** Every name sent to be read, so a spec can say how many readings typing bought. */
let nameAsks: string[];
let seedAsks: ContentSeedQuery[];

const facet = (key: string, displayName: string) => ({ key, displayName, pinned: false, fromRecipe: false });

/** The one idea the stub generator offers, about whatever name it was asked for. */
function idea(query: ContentSeedQuery): ContentSeed {
  return {
    token: 'abc-123',
    cuisine: facet(query.cuisine ?? 'thai', query.cuisine ?? 'Thai'),
    dishType: facet('salad', 'Salad'),
    method: { ...facet('grill', 'Grill'), requiresSafetyCaution: false },
    photographyStyle: facet('dark-and-moody', 'Dark and moody'),
    channel: null,
    day: { day: 'Wednesday', pinned: false, theme: null },
    occasion: facet('weeknight', 'Weeknight'),
    description: 'Develop a grilled Thai salad.',
    recipe: null,
    subject: query.subject ?? null,
  };
}

/** A finished reading of a name: Levantine, and nothing said about the rest. */
function nameRead(): AiRequestOutcome {
  const row = (fieldName: string, afterValue: string) => ({
    changeId: `c-${fieldName}`,
    changeKind: 'Set' as const,
    targetKind: 'DishFacetSuggestion' as const,
    targetId: 't1',
    fieldName,
    beforeValue: null,
    afterValue,
    proposedPosition: null,
    disposition: 'Pending' as const,
  });

  return {
    status: 'accepted',
    replayed: false,
    operation: {
      aiProposalRequestId: 'name-1',
      status: 'Proposed',
      taskType: 'DishFacetSuggestion',
      scope: 'NotApplicable',
      sourceVersionId: null,
      requestedAt: '2026-10-10T12:00:00Z',
      statusChangedAt: '2026-10-10T12:00:00Z',
      failureCategory: null,
      proposal: {
        proposalId: 'p1',
        outputSchemaVersion: '1',
        promptTemplateId: 'recipe.dish-facets',
        promptTemplateVersion: '1.0.0',
        promptTemplateBodyChecksum: 'abc',
        providerName: 'provider',
        modelName: 'model',
        createdAt: '2026-10-10T12:00:00Z',
        changes: [
          row('facet.Cuisine', 'levantine'),
          row('facet.Cuisine.confidence', 'Likely'),
          row('facet.Cuisine.rationale', 'Fattoush is a Levantine dish.'),
        ],
        warnings: [],
      },
    },
  };
}

const SLUG = 'cozy-fall';
const OTHER_SLUG = 'other-kitchen';
const PROMPT = 'A tight crop of the first slice, in soft morning light.';

/** The stub store keys the way the real one does: by workspace id and membership id, never by slug. */
const ownerKey = (owner: ImageStudioDraftOwner): string => `${owner.workspaceId}.${owner.membershipId}`;
/** The slug of the workspace an owner key belongs to, for putting its context on the fake server. */
const SLUG_OF: Readonly<Record<string, string>> = { w1: 'cozy-fall', w2: 'other-kitchen' };
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function membershipState(role: WorkspaceRole | null, status: 'ready' | 'loading' | 'error') {
  if (status !== 'ready') return signal<MyMembershipsState>({ status });

  return signal<MyMembershipsState>({
    status: 'ready',
    memberships:
      role === null
        ? []
        : [
            {
              workspaceId: 'w1',
              workspaceSlug: SLUG,
              workspaceName: 'Cozy Fall',
              membershipId: 'm1',
              role,
              status: 'Active' as const,
            },
            {
              workspaceId: 'w2',
              workspaceSlug: OTHER_SLUG,
              workspaceName: 'Other Kitchen',
              membershipId: 'm2',
              role,
              status: 'Active' as const,
            },
          ],
  });
}

function picture(index: number): StagedImage {
  return {
    id: `img-${index}`,
    variantIndex: index,
    status: 'Staged',
    mediaType: 'image/png',
    width: 1024,
    height: 1024,
    sizeBytes: 482000,
    retentionExpiresAt: '2026-10-09T12:00:00Z',
    createdAt: '2026-10-08T12:00:00Z',
  };
}

function run(status: GeneratedImageOperationStatus, images: readonly StagedImage[]): GeneratedImageOperationDetail {
  return {
    id: 'op-1',
    status,
    variantCount: 2,
    stagedCount: images.length,
    providerName: 'Foundry',
    modelName: 'image-model',
    failureCategory: null,
    failureSummary: null,
    requestedAt: '2026-10-08T12:00:00Z',
    completedAt: null,
    images,
  };
}

function draftWith(overrides: Partial<ImageStudioDraft> = {}): ImageStudioDraft {
  const base = emptyImageStudioDraft(new Date('2026-10-08T12:00:00Z'));

  return { ...base, prompt: { ...base.prompt, finalPrompt: PROMPT, promptSource: 'creator' }, ...overrides };
}

let harness: RouterTestingHarness;

/** How the next hosted studio's host is set, as a guided step sets it before the studio is made. */
let hostSetup: ((host: ImageStudioHost) => void) | null = null;
let hostedFilings: string[];

@Component({
  imports: [ImageStudioComponent],
  providers: [ImageStudioHost],
  template: `<cp-image-studio />`,
})
class HostedStudioComponent {
  constructor() {
    const host = inject(ImageStudioHost);
    host.filed = (contextId) => hostedFilings.push(contextId);
    hostSetup?.(host);
  }
}
let server: FakeCreativeContextService;
let library: FakeRecipeLibrary;
/**
 * What this device holds for each owner — the work itself, whichever of the store's two places it is in.
 *
 * One record per owner on purpose: these specs are about the studio's behaviour, and "is this owner's work
 * kept, and under whose key" is the question they ask. Which place it is in is `unfiled` and `contextOf`.
 */
let stored: Record<string, ImageStudioDraft | null>;
/** Owners whose work is not on a context yet. */
let unfiled: Record<string, ImageStudioDraft | undefined>;
/** The context each owner's kept work is on, which is also the one this device last had open for them. */
let contextOf: Record<string, string | undefined>;
let filings: Record<string, CreativeContextFiling | undefined>;
let discardNext: boolean;
let writes: { readonly key: string; readonly draft: ImageStudioDraft }[];
let cleared: string[];
let refuseWrites: boolean;
let membershipSignal: ReturnType<typeof membershipState>;
let confirmAnswer: boolean;
let confirmCalls: string[];
/** The body of every save the run sent, and what the next one answers. */
let keepBodies: Record<string, any>[];
let keepAnswer: (body: Record<string, any>) => Promise<DamAssetKeepOutcome>;
let membershipLoads: number;
let requests: { readonly slug: string; readonly request: RequestGeneratedImagesRequest; readonly key: string }[];
let requestOutcome: GeneratedImageRequestOutcome;
let watchedSlugs: string[];
let conceptAsks: RequestPhotographyConceptsRequest[];
let watches: Subject<GeneratedImageWatchOutcome>[];
/** What the account's usage read last said (DL.9): nothing, until a case gives it today's pictures. */
const studioUsage = signal<AiUsageState>({ status: 'loading' });

const draftStore = {
  read: (owner: ImageStudioDraftOwner): ImageStudioReadResult => {
    const discarded = discardNext;
    discardNext = false;

    return { draft: unfiled[ownerKey(owner)] ?? null, discarded };
  },
  write: (owner: ImageStudioDraftOwner, draft: ImageStudioDraft): boolean => {
    if (refuseWrites) return false;

    unfiled[ownerKey(owner)] = draft;
    stored[ownerKey(owner)] = draft;
    writes.push({ key: ownerKey(owner), draft });

    return true;
  },
  clear: (owner: ImageStudioDraftOwner): void => {
    const key = ownerKey(owner);
    delete unfiled[key];
    // Work that has moved onto a context is still held, under that context; only unfiled work goes with this.
    if (contextOf[key] === undefined) {
      stored[key] = null;
      cleared.push(key);
    }
  },
  readKept: (
    owner: ImageStudioDraftOwner,
    contextId: string,
  ): { kept: ImageStudioKeptWork | null; discarded: boolean } => {
    const key = ownerKey(owner);
    const draft = contextOf[key] === contextId ? (stored[key] ?? null) : null;

    return { kept: draft === null ? null : { draft, unsent: null }, discarded: false };
  },
  writeKept: (owner: ImageStudioDraftOwner, contextId: string, kept: ImageStudioKeptWork): boolean => {
    if (refuseWrites) return false;

    const key = ownerKey(owner);
    contextOf[key] = contextId;
    stored[key] = kept.draft;
    writes.push({ key, draft: kept.draft });

    return true;
  },
  clearKept: (owner: ImageStudioDraftOwner): void => {
    stored[ownerKey(owner)] = null;
    cleared.push(ownerKey(owner));
  },
  lastContextId: (owner: ImageStudioDraftOwner): string | null => contextOf[ownerKey(owner)] ?? null,
  rememberContext: (owner: ImageStudioDraftOwner, contextId: string): void => {
    contextOf[ownerKey(owner)] = contextId;
  },
  forgetContext: (owner: ImageStudioDraftOwner): void => {
    delete contextOf[ownerKey(owner)];
  },
  filing: (owner: ImageStudioDraftOwner): CreativeContextFilingStore => {
    const key = ownerKey(owner);

    return {
      read: () => filings[key] ?? null,
      write: (filing) => void (filings[key] = filing),
      clear: () => void delete filings[key],
    };
  },
  purgeAll: (): void => {
    stored = {};
  },
};

const images = {
  request: (
    slug: string,
    request: RequestGeneratedImagesRequest,
    key: string,
  ): Promise<GeneratedImageRequestOutcome> => {
    requests.push({ slug, request, key });

    return Promise.resolve(requestOutcome);
  },
  watch: (slug: string, operationId: string): Observable<GeneratedImageWatchOutcome> => {
    watchedSlugs.push(`${slug}|${operationId}`);
    const subject = new Subject<GeneratedImageWatchOutcome>();
    watches.push(subject);

    return subject.asObservable();
  },
  // The bytes arrive, so a picture is on screen and its glass is drawn.
  preview: () => of({ status: 'found' as const, bytes: new Blob(['picture'], { type: 'image/png' }) }),
  reject: () => Promise.resolve({ status: 'declined' as const }),
  downloadUrl: (_slug: string, id: string) => `https://gateway.example/generated-images/${id}/content`,
};

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await delay(0);
    harness.detectChanges();
  }
}

async function create(
  options: {
    drafts?: Record<string, ImageStudioDraft | null>;
    /** Whole drafts from before the studio's work lived on a context, sitting on this device alone. */
    unfiled?: Record<string, ImageStudioDraft>;
    offline?: boolean;
    setup?: (server: FakeCreativeContextService) => void;
    discarded?: boolean;
    role?: WorkspaceRole | null;
    memberships?: 'ready' | 'loading' | 'error';
    url?: string;
  } = {},
): Promise<void> {
  stored = { ...(options.drafts ?? {}) };
  unfiled = {};
  contextOf = {};
  filings = {};
  server = new FakeCreativeContextService();
  library = new FakeRecipeLibrary([
    { slug: SLUG, id: 'r-soda', title: 'Soda bread', versionIds: ['v-soda-1', 'v-soda-2'] },
    { slug: OTHER_SLUG, id: 'r-theirs', title: 'Their soda bread', versionIds: ['v-theirs-1'] },
  ]);

  // Work a spec starts with is work already on a creative context: its channel and picture are on the server,
  // the rest is on this device, and it is the context this device last had open for that owner.
  for (const [key, draft] of Object.entries(stored)) {
    if (draft === null) continue;

    contextOf[key] = `ctx-${key}`;
    server.seed(SLUG_OF[key.split('.')[0]], `ctx-${key}`, {
      channelKeys: draft.config.channelKey === null ? [] : [draft.config.channelKey],
      pictureBrief: draft.config.concept === '' ? null : draft.config.concept,
    });
  }
  for (const [key, draft] of Object.entries(options.unfiled ?? {})) {
    unfiled[key] = draft;
    stored[key] = draft;
  }
  options.setup?.(server);
  server.offline = options.offline === true;
  membershipSignal = membershipState(
    options.role === undefined ? 'Editor' : options.role,
    options.memberships ?? 'ready',
  );
  discardNext = options.discarded === true;

  const neverAnswers = (): Observable<AiWatchOperationOutcome> => of<AiWatchOperationOutcome>();
  const ai = { request: () => Promise.resolve({ status: 'unavailable' as const }), watch: neverAnswers };
  conceptAsks = [];
  nameAsks = [];
  seedAsks = [];
  const entries = (...codes: string[]) =>
    Promise.resolve({
      status: 'found' as const,
      entries: codes.map((code) => ({ id: code, code, displayName: code })),
    });
  const concepts = {
    request: (_slug: string, request: RequestPhotographyConceptsRequest) => {
      conceptAsks.push(request);

      return Promise.resolve({ status: 'unavailable' as const });
    },
    watch: neverAnswers,
  };

  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: ':workspaceSlug/image-studio', component: ImageStudioComponent },
        { path: ':workspaceSlug/image-studio/context/:contextId', component: ImageStudioComponent },
        { path: ':workspaceSlug/workflows/runs/:runId', component: HostedStudioComponent },
      ]),
      {
        provide: BrandVisualGuideService,
        useValue: { get: () => Promise.resolve({ status: 'unavailable' as const }) },
      },
      {
        provide: WorkflowRunService,
        useValue: {
          get: () =>
            Promise.resolve({
              status: 'found' as const,
              run: { goal: 'Create food images' } as unknown as WorkflowRun,
            }),
        },
      },
      { provide: ImageStudioDraftService, useValue: draftStore },
      { provide: CreativeContextService, useValue: server },
      { provide: RecipeService, useValue: library },
      // The reference panel's library picker and linked-asset card. Nothing here chooses a library picture, so
      // the library is empty: an unreachable one would put a second "Try again" on the page.
      {
        provide: DamAssetService,
        useValue: {
          search: () => of({ status: 'found' as const, page: { items: [], nextCursor: null, totalCount: 0 } }),
          detail: () => of({ status: 'unavailable' as const }),
          content: () => of({ status: 'unavailable' as const }),
          versionContent: () => of({ status: 'unavailable' as const }),
          keepGeneratedImage: (_slug: string, body: Record<string, any>) => {
            keepBodies.push(body);

            return keepAnswer(body);
          },
        },
      },
      {
        provide: WorkspaceMembershipService,
        useValue: {
          state: membershipSignal,
          ensureLoaded: () => Promise.resolve(),
          load: () => {
            membershipLoads += 1;

            return Promise.resolve();
          },
        },
      },
      {
        provide: BrandProfileService,
        useValue: { listContentChannels: () => Promise.resolve({ status: 'found', channels: [] }) },
      },
      {
        provide: ConfirmService,
        useValue: {
          confirm: (request: { title: string }) => {
            confirmCalls.push(request.title);

            return Promise.resolve(confirmAnswer);
          },
        },
      },
      { provide: PhotographyConceptService, useValue: concepts },
      {
        provide: ContentSeedService,
        useValue: {
          generate: (_slug: string, query: ContentSeedQuery) => {
            seedAsks.push(query);

            return of({ status: 'found' as const, seed: idea(query) });
          },
        },
      },
      {
        provide: DishFacetService,
        useValue: {
          request: (_slug: string, dishName: string) => {
            nameAsks.push(dishName);

            return Promise.resolve(nameRead());
          },
          watch: neverAnswers,
        },
      },
      {
        provide: ReferenceService,
        useValue: {
          listCuisines: () => entries('levantine', 'thai'),
          listCourses: () => entries('salad'),
          listTechniques: () =>
            Promise.resolve({
              status: 'found' as const,
              techniques: [{ id: 'grill', code: 'grill', displayName: 'grill', requiresSafetyCaution: false }],
            }),
          listPhotographyStyles: () => Promise.resolve({ status: 'unavailable' as const }),
          listOccasions: () => Promise.resolve({ status: 'unavailable' as const }),
        },
      },
      { provide: ImagePromptService, useValue: ai },
      { provide: ReferenceImageService, useValue: ai },
      {
        provide: AiUsageService,
        useValue: {
          allowance: signal<AiAllowanceState>({ kind: 'unknown' }),
          // The picture run reads today's pictures from here (DL.9); none stated, as on a host with no plans.
          state: studioUsage,
          ensureLoaded: () => Promise.resolve(),
          refresh: () => Promise.resolve(),
        },
      },
      {
        provide: BrandSourceDocumentService,
        useValue: {
          searchLibrary: (): Observable<BrandLibraryOutcome> =>
            of({ status: 'ok', page: { items: [], nextCursor: null } }),
          upload: () => Promise.resolve({ status: 'failed' as const, reason: 'unavailable' as const }),
        },
      },
      { provide: GeneratedImageService, useValue: images },
    ],
  }).compileComponents();

  harness = await RouterTestingHarness.create();
  if (options.url?.includes('/workflows/runs/')) await harness.navigateByUrl(options.url);
  else await harness.navigateByUrl(options.url ?? `/${SLUG}/image-studio`, ImageStudioComponent);
  await settle();
}

/** The studio a guided step hosts, showing one part (13A.19). */
async function hosted(
  setup: (host: ImageStudioHost) => void,
  options: { drafts?: Record<string, ImageStudioDraft | null> } = {},
): Promise<void> {
  hostSetup = setup;
  hostedFilings = [];
  await create({ ...options, url: `/${SLUG}/workflows/runs/run-1` });
}

function hostedStudio(): ImageStudioComponent {
  return harness.routeDebugElement!.query(By.directive(ImageStudioComponent)).componentInstance;
}

function hostedSession(): CreativeContextSession {
  return harness.routeDebugElement!.query(By.directive(ImageStudioComponent)).injector.get(CreativeContextSession);
}

function root(): HTMLElement {
  return harness.routeNativeElement as HTMLElement;
}

/** The session of the studio on screen now — a navigation between address shapes builds a new one. */
function session(): CreativeContextSession {
  return harness.routeDebugElement!.injector.get(CreativeContextSession);
}

/** Send whatever the autosave is waiting to send, without waiting out its delay. */
async function saved(): Promise<void> {
  await session().flush();
  await settle();
}

/**
 * The studio goes one step at a time (AU.5.2). The step names, in order, as the step card's heading prints them, so
 * a spec can move to the step holding what it is about the way a creator would: by Back and Continue.
 */
const STEP_LABELS = {
  about: 'Choose what the picture is for',
  plan: 'Plan the picture',
  make: 'Make pictures and keep the best',
} as const;
type StudioStep = keyof typeof STEP_LABELS;
const STEP_ORDER: readonly StudioStep[] = ['about', 'plan', 'make'];

/** The step on screen, or null for a hosted part, which shows one part and has no steps of its own. */
function stepOnScreen(): StudioStep | null {
  const heading = root().querySelector('#cp-studio-step-heading')?.textContent?.trim();
  return STEP_ORDER.find((part) => STEP_LABELS[part] === heading) ?? null;
}

/**
 * Move to one step by Back and Continue, as a creator does, and say whether it moved. A hosted part has no steps,
 * so it stays put.
 */
function showStep(part: StudioStep): boolean {
  let moved = false;
  for (let moves = 0; moves < STEP_ORDER.length; moves += 1) {
    const current = stepOnScreen();
    if (current === null || current === part) return moved;

    const forward = STEP_ORDER.indexOf(part) > STEP_ORDER.indexOf(current);
    const control = Array.from(root().querySelectorAll<HTMLButtonElement>('[cpTopicCardActions] button')).find(
      (each) => each.textContent?.trim() === (forward ? 'Continue' : 'Back'),
    );
    control!.click();
    harness.detectChanges();
    moved = true;
  }
  return moved;
}

/** Pick one of the first step's three ways by the words on its segment, which the picked one prefixes with a tick. */
async function chooseWay(label: string): Promise<void> {
  const segment = Array.from(root().querySelectorAll<HTMLLabelElement>('cp-choice-group label')).find(
    (each) => each.textContent?.replace('✓', '').trim() === label,
  );
  segment!.click();
  await settle();
}

/** Ensures the way that shows a field is the one on screen, as a creator would by picking it. */
async function showWayFor(selector: string, label: string): Promise<void> {
  if (showStep('about')) await settle();
  const offered = Array.from(root().querySelectorAll('cp-choice-group label')).some(
    (each) => each.textContent?.replace('✓', '').trim() === label,
  );
  if (root().querySelector(selector) === null && offered) await chooseWay(label);
}

/** Typed once the step's fields have taken their values: a field typed into in the tick it mounts is overwritten. */
async function typeConcept(value: string): Promise<void> {
  await showWayFor('#cp-pipeline-concept', 'A description');
  const concept = root().querySelector<HTMLTextAreaElement>('#cp-pipeline-concept')!;
  concept.value = value;
  concept.dispatchEvent(new Event('input'));
  await settle();
}

/** Read after the step's fields have had their tick when the step changed: a field it shows takes its value a beat later. */
async function subjectValue(): Promise<string> {
  await showWayFor('#cp-pipeline-subject', 'A dish name');
  return root().querySelector<HTMLInputElement>('#cp-pipeline-subject')!.value;
}

async function typeSubject(value: string): Promise<void> {
  await showWayFor('#cp-pipeline-subject', 'A dish name');
  const field = root().querySelector<HTMLInputElement>('#cp-pipeline-subject')!;
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await settle();
}

async function conceptValue(): Promise<string> {
  await showWayFor('#cp-pipeline-concept', 'A description');
  return root().querySelector<HTMLTextAreaElement>('#cp-pipeline-concept')!.value;
}

function text(): string {
  return root().textContent ?? '';
}

/** On the page, or in a drawer a step has opened: a drawer moves itself to the body while it is open. */
function button(label: string): HTMLButtonElement | null {
  const named = (scope: ParentNode): HTMLButtonElement | null =>
    (Array.from(scope.querySelectorAll('button')).find((each) => each.textContent?.trim() === label) as
      HTMLButtonElement | undefined) ?? null;

  return named(root()) ?? named(document.body);
}

/** Press a button by its words, moving to the step that has it when the one on screen does not. */
async function click(label: string): Promise<void> {
  for (const part of [stepOnScreen(), ...STEP_ORDER]) {
    if (button(label) !== null) break;
    if (part !== null) showStep(part);
  }
  button(label)!.click();
  await settle();
}

async function promptValue(): Promise<string> {
  if (showStep('plan')) await settle();
  return promptBox().value;
}

function promptBox(): HTMLTextAreaElement {
  showStep('plan');
  return root().querySelector<HTMLTextAreaElement>('#cp-pipeline-final-prompt')!;
}

/** The tick on one picture, by its place in the run: the one control for choosing what to save. */
function tickBox(position: number): HTMLInputElement | null {
  showStep('make');
  return (
    root()
      .querySelectorAll<HTMLElement>('.sheet > li:not(.pending)')
      [position - 1]?.querySelector('input[type="checkbox"]') ?? null
  );
}

/** Types into a title box, the way a creator does. */
function typeTitle(box: HTMLInputElement, value: string): void {
  box.value = value;
  box.dispatchEvent(new Event('input'));
}

/** The page's button for saving what is ticked, or null while nothing is. */
function saveButton(): HTMLButtonElement | null {
  showStep('make');
  return (
    Array.from(root().querySelectorAll<HTMLButtonElement>('button')).find((each) =>
      /^Save .* to your library$/.test(each.textContent?.trim() ?? ''),
    ) ?? null
  );
}

function savedAsset(overrides: Partial<DamCreatedAsset> = {}): DamCreatedAsset {
  return {
    id: 'asset-1',
    title: 'The first slice',
    kind: 'AiGenerated',
    currentVersionNumber: 1,
    mediaType: 'image/png',
    width: 1024,
    height: 1024,
    sizeBytes: 482000,
    sourceGeneratedImageId: 'img-1',
    promptRecordId: null,
    recipeId: null,
    createdAt: '2026-10-09T12:00:00Z',
    ...overrides,
  };
}

async function typePrompt(value: string): Promise<void> {
  if (showStep('plan')) await settle();
  const box = promptBox();
  box.value = value;
  box.dispatchEvent(new Event('input'));
  await settle();
}

function accepted(): GeneratedImageRequestOutcome {
  return {
    status: 'accepted',
    operation: {
      id: 'op-1',
      status: 'Requested',
      variantCount: 2,
      stagedCount: 0,
      providerName: null,
      modelName: null,
      failureCategory: null,
      failureSummary: null,
      requestedAt: '2026-10-08T12:00:00Z',
      completedAt: null,
    },
  };
}

/** Ask for pictures and let a run in `status` with `count` of them arrive. */
async function generate(count = 2, status: GeneratedImageOperationStatus = 'Succeeded'): Promise<void> {
  requestOutcome = accepted();
  await click('Make the pictures');
  watches[watches.length - 1].next({
    status: 'found',
    operation: run(
      status,
      Array.from({ length: count }, (_value, index) => picture(index + 1)),
    ),
  });
  await settle();
}

describe('ImageStudioComponent', () => {
  beforeEach(() => {
    writes = [];
    cleared = [];
    refuseWrites = false;
    confirmAnswer = true;
    confirmCalls = [];
    keepBodies = [];
    keepAnswer = (body) =>
      Promise.resolve({
        status: 'saved' as const,
        asset: savedAsset({ title: body['metadata'].title, sourceGeneratedImageId: body['generatedImageId'] }),
      });
    membershipLoads = 0;
    requests = [];
    requestOutcome = { status: 'unavailable' };
    watchedSlugs = [];
    watches = [];
  });

  describe('before the studio opens', () => {
    it('says it is loading while the memberships are being read', async () => {
      await create({ memberships: 'loading' });

      expect(text()).toContain('Loading your studio');
      expect(root().querySelector('cp-form-section')).toBeNull();
      // The shape of the form, not a sentence in its place (APP-003): said offscreen, drawn in a busy region.
      expect(root().querySelector('p.loading-status[role="status"]')?.textContent).toContain('Loading your studio');
      expect(root().querySelector('.loading[aria-busy="true"] cp-skeleton')).not.toBeNull();
    });

    it('says the workspaces could not be loaded, and offers to try again', async () => {
      await create({ memberships: 'error' });

      expect(root().querySelector('[role="alert"]')?.textContent).toContain("couldn't be loaded");

      await click('Try again');

      expect(membershipLoads).toBe(1);
    });

    it('answers an unknown workspace and one the creator is not in alike', async () => {
      await create({ url: '/never-created/image-studio' });
      const unknown = text();

      await create({ role: null });

      expect(text()).toBe(unknown);
      expect(text()).toContain("We couldn't find this workspace");
      expect(root().querySelector('cp-form-section')).toBeNull();
    });

    it('stops a Viewer at the door, and asks the server for nothing on their behalf', async () => {
      await create({
        role: 'Viewer',
        drafts: { 'w1.m1': draftWith({ images: { operationId: 'op-1' } }) },
      });

      expect(text()).toContain('view-only access');
      expect(root().querySelector('cp-form-section')).toBeNull();
      expect(watchedSlugs).toEqual([]);
    });
  });

  describe('the page', () => {
    it("wears the studio's icon in its page head", async () => {
      await create();

      expect(root().querySelector('cp-page-head cp-shell-nav-icon[cpPageHeadIcon]')).not.toBeNull();
    });

    it('lays each step out as named sections, in the order the work happens', async () => {
      await create();

      const headings = (): (string | undefined)[] =>
        Array.from(root().querySelectorAll('cp-form-section h2')).map((heading) => heading.textContent?.trim());

      expect(headings()).toEqual([
        // One question, answered one way: a recipe, a dish name or a description.
        'What is the picture of?',
        'Where it is going',
        'How many pictures to try',
        'Scene',
        'Style',
        // No "A brief": it is optional, so it waits in the card's menu until one is attached.
      ]);

      showStep('plan');
      // The idea sits before the look, and is asked for rather than shown.
      expect(headings()).toEqual(['What you already know', 'The look', 'A reference picture', 'The prompt']);

      showStep('make');
      expect(headings()).toEqual(['Make the pictures']);
    });

    describe('a brief, from the card’s menu', () => {
      const BRIEF = { documentId: 'd1', title: 'Shoot notes.pdf' };
      const trigger = (): HTMLButtonElement | null =>
        root().querySelector<HTMLButtonElement>('cp-topic-card cp-overflow-menu button.trigger');
      const menuItems = (): string[] =>
        Array.from(root().querySelectorAll('cp-overflow-menu [role="menuitem"]')).map((each) =>
          each.textContent!.trim(),
        );
      const drawer = (): HTMLElement | null => document.querySelector('cp-drawer [role="dialog"], [role="dialog"]');

      async function openBriefFromMenu(): Promise<void> {
        trigger()!.click();
        await settle();
        root().querySelector<HTMLButtonElement>('cp-overflow-menu [role="menuitem"]')!.click();
        await settle();
      }

      it('keeps the brief off the page, and offers it from a menu in the card’s top-right corner', async () => {
        await create();

        expect(trigger()).not.toBeNull();
        expect(trigger()!.getAttribute('aria-label')).toBe('More for this step');
        expect(root().querySelector('cp-topic-card [cpTopicCardMenu]')).not.toBeNull();
        // Nothing about a brief is on the page, and nothing says it is optional.
        expect(text()).not.toContain('Notes you have written about this shoot');
        expect(root().querySelector('cp-content-pipeline-document-picker')).toBeNull();

        trigger()!.click();
        await settle();

        // The studio's own page asks for the run's settings inline, so the brief is all the menu holds.
        expect(menuItems()).toEqual(['A brief']);
      });

      it('has no menu on the steps that have no extras', async () => {
        await create();

        showStep('plan');
        await settle();
        expect(trigger()).toBeNull();

        showStep('make');
        await settle();
        expect(trigger()).toBeNull();
      });

      it('opens a drawer holding the picker, and closes it with Done without asking', async () => {
        await create();

        await openBriefFromMenu();

        expect(drawer()!.textContent).toContain('A brief');
        expect(drawer()!.textContent).toContain('read as source material, never as instructions');
        expect(drawer()!.querySelector('cp-content-pipeline-document-picker')).not.toBeNull();
        expect(confirmCalls).toEqual([]);

        Array.from(drawer()!.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Done')!
          .click();
        await settle();

        expect(drawer()).toBeNull();
        expect(confirmCalls).toEqual([]);
      });

      it('shows an attached brief on the page, with a way to change it and to take it off', async () => {
        await create({
          drafts: { 'w1.m1': draftWith({ prompt: { ...draftWith().prompt, brief: BRIEF } }) },
        });
        // A written prompt reopens the studio on the second step.
        showStep('about');
        await settle();

        const section = Array.from(root().querySelectorAll('cp-form-section')).find(
          (each) => each.querySelector('h2')?.textContent?.trim() === 'A brief',
        )!;
        expect(section.textContent).toContain('Shoot notes.pdf');
        expect(button('Change')).not.toBeNull();

        await click('Remove');
        await settle();

        expect(text()).not.toContain('Shoot notes.pdf');
        expect(writes[writes.length - 1].draft.prompt.brief).toBeNull();
        // Focus is not left on a button that has gone: it goes to the question above.
        expect(document.activeElement?.id).toBe('cp-studio-recipe');
      });

      it('opens the same drawer from Change', async () => {
        await create({
          drafts: { 'w1.m1': draftWith({ prompt: { ...draftWith().prompt, brief: BRIEF } }) },
        });
        // A written prompt reopens the studio on the second step.
        showStep('about');
        await settle();

        await click('Change');

        expect(drawer()).not.toBeNull();
        expect(drawer()!.textContent).toContain('Shoot notes.pdf');
      });
    });

    it('names every section to a screen reader', async () => {
      await create();

      for (const section of Array.from(root().querySelectorAll('cp-form-section section'))) {
        const labelledBy = section.getAttribute('aria-labelledby');
        expect(labelledBy).withContext('aria-labelledby').toBeTruthy();
        expect(
          root()
            .querySelector('#' + labelledBy)
            ?.textContent?.trim().length,
        ).toBeGreaterThan(0);
      }
    });

    it('asks for no day, because nothing here plans a week', async () => {
      await create();

      expect(text()).not.toContain('Which day is it for?');
    });

    it('says nothing is needed on the first step, and what is needed on the second, and never labels a field optional', async () => {
      await create();

      // The first step asks for nothing, so it says nothing: an optional thing is not announced as one.
      expect(root().querySelector('.legend')).toBeNull();
      expect(text()).not.toMatch(/optional/i);
      expect(root().querySelectorAll('[aria-required="true"]').length).toBe(0);

      showStep('plan');
      TestBed.tick();

      expect(root().querySelector('#cp-pipeline-final-prompt')!.getAttribute('aria-required')).toBe('true');
      expect(text()).not.toMatch(/optional|is needed to make pictures/i);
    });

    it('has one polite live region, and announcements land in it', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });

      const regions = root().querySelectorAll('.studio > [role="status"][aria-live="polite"]');
      expect(regions.length).toBe(1);

      requestOutcome = accepted();
      await click('Make the pictures');

      expect(regions[0].textContent).toContain('Making 2 pictures.');
    });

    it('nests no control inside another', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      await generate();

      const controls = 'a[href], button, input, select, textarea, summary';
      for (const control of Array.from(root().querySelectorAll(controls))) {
        expect(control.querySelector(controls)).withContext(control.outerHTML.slice(0, 80)).toBeNull();
      }
    });
  });

  describe('an idea', () => {
    const select = (id: string): HTMLInputElement => document.body.querySelector<HTMLInputElement>(`#${id}`)!;

    it('does not read the name while it is being typed, only when asked', async () => {
      await create();

      await typeSubject('Fattoush');
      await typeSubject('Fattoush salad');

      expect(nameAsks).toEqual([]);

      await click('Fill these in from the name');
      await settle();

      expect(nameAsks).toEqual(['Fattoush salad']);
      expect(select('cp-pipeline-stated-cuisine').value).toBe('levantine');
      expect(text()).toContain('Suggested from the name');
    });

    it('reads the name before the first idea, so the idea is about the dish it names', async () => {
      await create();
      await typeSubject('Fattoush salad');

      await click('Suggest an idea');
      await settle();

      expect(nameAsks).toEqual(['Fattoush salad']);
      expect(seedAsks[seedAsks.length - 1].cuisine).toBe('levantine');
      expect(select('cp-pipeline-facet-cuisine').value).toBe('levantine');

      await click('Try another');
      await settle();

      expect(nameAsks.length).toBe(1);
    });

    it('offers each part of an idea its own picker, and no day to keep', async () => {
      await create();

      await click('Suggest an idea');

      expect(select('cp-pipeline-facet-cuisine').value).toBe('thai');
      expect(document.body.querySelector('#cp-pipeline-facet-day')).toBeNull();
      expect(document.body.querySelector('.facets')!.textContent).not.toContain('Wednesday');

      chooseOption(harness.fixture, 'cp-pipeline-facet-cuisine', 'levantine');
      await settle();

      expect(seedAsks[seedAsks.length - 1].cuisine).toBe('levantine');
      expect(seedAsks[seedAsks.length - 1].token).toBe('abc-123');
      expect(seedAsks[seedAsks.length - 1].day).toBeNull();
    });

    it('plans the looks from a picked idea when there is no description', async () => {
      await create();

      await click('Suggest an idea');
      await click('Pick this idea');
      await click('Plan some looks');

      expect(conceptAsks[0].creatorConcept).toBe('Develop a grilled Thai salad.');
    });

    it('plans the looks from the description until the creator chooses otherwise', async () => {
      await create();
      await typeConcept('A tight crop.');

      await click('Suggest an idea');
      await click('Pick this idea');
      await click('Plan some looks');

      expect(conceptAsks[0].creatorConcept).toBe('A tight crop.');
      expect(text()).toContain('You described a picture in the brief above');
    });

    it('counts a picked idea as something Start over would throw away', async () => {
      await create();

      await click('Suggest an idea');

      expect(button('Start over')!.disabled).toBeFalse();
    });
  });

  describe('getting around', () => {
    function stepper(): { label: string; current: boolean }[] {
      return Array.from(root().querySelectorAll<HTMLElement>('cp-stepper li')).map((row) => ({
        label: row.textContent ?? '',
        current: row.getAttribute('aria-current') === 'step',
      }));
    }

    it('goes one step at a time, through the same three steps as the "Create food images" workflow', async () => {
      await create();

      // A flow: the progress and the steps beside one card headed by the step's name (AU.5.2).
      expect(root().querySelector('cp-anchor-nav')).toBeNull();
      expect(root().querySelector('cp-progress')?.textContent).toContain('Step 1 of 3');
      const rows = stepper();
      expect(rows.length).toBe(3);
      expect(rows[0].label).toContain(STEP_LABELS.about);
      expect(rows[1].label).toContain(STEP_LABELS.plan);
      expect(rows[2].label).toContain(STEP_LABELS.make);
      expect(rows.map((row) => row.current)).toEqual([true, false, false]);
      expect(button('Back')).toBeNull();
    });

    it('moves on with Continue and back with Back, taking focus to the step it arrives on', async () => {
      await create();

      await click('Continue');
      expect(stepOnScreen()).toBe('plan');
      expect(document.activeElement?.id).toBe('cp-studio-step-heading');
      expect(root().querySelector('.studio > [role="status"]')?.textContent).toContain(
        'Step 2 of 3: Plan the picture.',
      );
      expect(stepper().map((row) => row.current)).toEqual([false, true, false]);
      expect(root().querySelector('cp-progress')?.textContent).toContain('Step 2 of 3');

      await click('Continue');
      expect(stepOnScreen()).toBe('make');
      expect(button('Continue')).withContext('the last step has nowhere to continue to').toBeNull();

      await click('Back');
      expect(stepOnScreen()).toBe('plan');
      expect(document.activeElement?.id).toBe('cp-studio-step-heading');
    });

    it('names the step in the address, so a refresh opens the same step', async () => {
      await create();
      await click('Continue');

      expect(TestBed.inject(Location).path()).toContain('step=plan');

      await create({ url: `/${SLUG}/image-studio?step=make` });
      expect(stepOnScreen()).toBe('make');
    });

    it('opens work that has a prompt on the step that holds it', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });

      expect(stepOnScreen()).toBe('plan');
      // Said, not left to be noticed: the creator did not choose this step.
      expect(root().querySelector('.studio > [role="status"]')?.textContent).toContain('Picked up where you left off');
    });
  });

  describe('the prompt', () => {
    it('is there to write in before any look has been picked', async () => {
      await create();

      expect(promptBox()).not.toBeNull();
      expect(text()).toContain('Pick a look and a shot above');
    });

    it("keeps what the creator types as theirs, under this workspace's and this member's key", async () => {
      await create();

      await typePrompt(PROMPT);

      const last = writes[writes.length - 1];
      expect(last.key).toBe('w1.m1');
      expect(last.draft.prompt.finalPrompt).toBe(PROMPT);
      expect(last.draft.prompt.promptSource).toBe('creator');
      // The first answer is what gives the work its context; the prompt itself stays on this device.
      expect(server.creates.length).toBe(1);
      expect(server.creates[0].slug).toBe(SLUG);
      expect(text()).toContain('Your prompt, your picks and your pictures are kept on this device.');
    });

    it('brings a kept prompt back', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });

      expect(await promptValue()).toBe(PROMPT);
    });

    it('does not claim an edit was kept when the store refused it', async () => {
      // A lapsed session reaches neither this device's store nor the server.
      await create({ offline: true });
      refuseWrites = true;

      await typePrompt(PROMPT);

      expect(await promptValue())
        .withContext('the edit stays on screen')
        .toBe(PROMPT);
      expect(text()).toContain('not being kept on this device');
      expect(text()).not.toContain('Saved at');
    });

    it('says so when something kept could not be read', async () => {
      await create({ discarded: true });

      expect(text()).toContain("couldn't be read");
    });
  });

  describe('making the pictures', () => {
    it("says how many of the plan's pictures are left today beside the price (DL.9)", async () => {
      studioUsage.set({
        status: 'ready',
        usage: {
          period: {
            unit: 'Credits',
            allowance: 1000,
            carriedOver: 0,
            consumed: 0,
            reserved: 0,
            remaining: 1000,
            periodLength: 'Monthly',
            timeZoneId: 'Etc/UTC',
            startsAt: '2026-10-01T00:00:00+00:00',
            resetsAt: '2026-11-01T00:00:00+00:00',
          },
          isSuspended: false,
          byTask: [],
          byWorkspace: [],
          isNearlySpent: false,
          pictures: 0,
          writing: 0,
          packRemaining: 0,
          plan: { key: 'creator', name: 'Creator', allowanceRenews: true },
          lowCredit: { isNoticed: false, isDismissed: false, noticeEnabled: true, spendable: 1000 },
          picturesToday: { cap: 25, used: 4, left: 21, resetsAt: '2026-10-31T00:00:00+00:00' },
          trialPictures: null,
        },
      });

      try {
        await create();
        showStep('make');
        await settle();

        expect(text()).toContain('21 of your Creator plan’s 25 pictures left today.');
      } finally {
        studioUsage.set({ status: 'loading' });
      }
    });

    it('will not ask without a prompt, and says where to write one', async () => {
      await create();
      showStep('make');

      expect(button('Make the pictures')!.disabled).toBeTrue();
      expect(text()).toContain('There is no prompt yet. Go back a step to write one');
    });

    it('sends the prompt the creator typed, with no look picked, to the workspace in the route', async () => {
      await create();
      await typePrompt(`  ${PROMPT}  `);

      requestOutcome = accepted();
      await click('Make the pictures');

      expect(requests.length).toBe(1);
      expect(requests[0].slug).toBe(SLUG);
      expect(requests[0].request).toEqual(
        jasmine.objectContaining({ promptText: PROMPT, avoidText: null, variantCount: 2 }),
      );
      expect(requests[0].key.length).toBeGreaterThan(0);
    });

    it('shows what comes back, and keeps the run — and nothing about the pictures', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      await generate();

      expect(root().querySelectorAll('.sheet > li').length).toBe(2);

      const last = writes[writes.length - 1].draft;
      expect(last.images).toEqual({ operationId: 'op-1' });

      const kept = JSON.stringify(writes.map((write) => write.draft));
      for (const field of [
        'mediaType',
        'sizeBytes',
        'width',
        'height',
        'providerName',
        'modelName',
        'retentionExpiresAt',
      ]) {
        expect(kept).withContext(field).not.toContain(field);
      }
    });

    it('offers one checkbox to choose what to save, and no save button on a picture (AF.4.2)', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      await generate();

      expect(text()).toContain('A picture you save is yours from then on');
      expect(text()).not.toContain('Nothing is filed in your library from this page');
      expect(root().querySelector('#cp-pipeline-keep-img-1')).not.toBeNull();
      expect(tickBox(1)).not.toBeNull();
      expect(
        Array.from(root().querySelectorAll('button')).some(
          (each) => each.getAttribute('aria-label') === 'Save to library: picture 1 of 2',
        ),
      ).toBeFalse();
      // Nothing is ticked, so there is nothing to save yet.
      expect(saveButton()).toBeNull();
      // An unsaved picture still goes, and the page says when.
      expect(text()).toContain('stop being available after');
      expect(text()).toContain('so save anything you want to keep.');
    });

    it('picks a kept run back up on return, without asking for a new one', async () => {
      await create({ drafts: { 'w1.m1': draftWith({ images: { operationId: 'op-1' } }) } });

      expect(watchedSlugs).toEqual([`${SLUG}|op-1`]);
      expect(requests).toEqual([]);
    });

    it('says a failed ask is safe to repeat, and repeats it under the same key', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });

      await click('Make the pictures');

      expect(root().querySelector('[role="alert"]')?.textContent).toContain('Trying again is safe');

      await click('Try again');

      expect(requests.length).toBe(2);
      expect(requests[1].key).toBe(requests[0].key);
    });

    it('tells a member who may not make pictures so, in words that fit this page', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      requestOutcome = { status: 'forbidden' };

      await click('Make the pictures');

      expect(text()).toContain('Ask an Owner or Editor to make them');
      expect(text()).not.toContain('run this step');
    });
  });

  describe('cancelling', () => {
    it('offers to stop checking and never to cancel, because nothing can', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      await generate(1, 'Running');

      expect(
        Array.from(root().querySelectorAll('button')).some((each) => /cancel/i.test(each.textContent ?? '')),
      ).toBeFalse();

      await click('Stop checking');

      expect(text()).toContain('Nothing here cancels it');
      expect(button('Check again')).not.toBeNull();
    });

    it('lets go of a run that is still being watched when the page is left', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      await generate(1, 'Running');
      const watching = watches[watches.length - 1];
      const before = writes.length;

      TestBed.resetTestingModule();

      expect(watching.observed).toBeFalse();
      expect(writes.length).toBe(before);
    });
  });

  describe('starting over', () => {
    it('is not offered when there is nothing to throw away', async () => {
      await create();

      expect(button('Start over')!.disabled).toBeTrue();
    });

    it('asks first, and keeps everything when the answer is no', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      confirmAnswer = false;

      await click('Start over');

      expect(confirmCalls).toEqual(['Start this over?']);
      expect(cleared).toEqual([]);
      expect(await promptValue()).toBe(PROMPT);
    });

    it('throws the draft away, takes the pictures off the screen, and says so', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      await generate();
      const watching = watches[watches.length - 1];

      await click('Start over');

      // Said before anything else moves: going to another step says that step instead.
      expect(root().querySelector('.studio > [role="status"]')?.textContent).toContain('Started over');
      expect(cleared).toEqual(['w1.m1']);
      expect(root().querySelectorAll('.sheet > li').length).toBe(0);
      expect(await promptValue()).toBe('');

      // The run that was on screen is abandoned, not left to write itself back into the empty draft.
      const before = writes.length;
      watching.next({ status: 'found', operation: run('Succeeded', [picture(1), picture(2)]) });
      await settle();

      expect(root().querySelectorAll('.sheet > li').length).toBe(0);
      expect(writes.length).toBe(before);
    });
  });

  describe('on its creative context', () => {
    const STUDIO = `/${SLUG}/image-studio`;
    const url = (): string => TestBed.inject(Router).url;

    it('opens the work this device last had at its own address, where the context is read', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });

      expect(url()).toBe(`${STUDIO}/context/ctx-w1.m1`);
      expect(server.gets).toEqual([{ slug: SLUG, id: 'ctx-w1.m1' }]);
      expect(await promptValue()).toBe(PROMPT);
    });

    it('shows what the context holds with nothing kept on this device — a fresh browser profile', async () => {
      await create({
        url: `${STUDIO}/context/ctx-shared`,
        setup: (fake) =>
          fake.seed(SLUG, 'ctx-shared', {
            channelKeys: ['instagram'],
            pictureBrief: 'A tight crop of the first slice.',
          }),
      });

      expect(await conceptValue()).toBe('A tight crop of the first slice.');
      expect(text()).toContain('Saved');
      expect(server.patches.length).withContext('reading is not an edit').toBe(0);
      expect(writes.length).withContext('opening leaves no record').toBe(0);
    });

    it('saves the picture to the context as it is typed, and leaves the day and theme a context came with alone', async () => {
      await create({
        url: `${STUDIO}/context/ctx-shared`,
        setup: (fake) => fake.seed(SLUG, 'ctx-shared', { day: 'Friday', weeklyThemeKey: 'fish-friday' }),
      });

      await typeConcept('A tight crop of the first slice.');
      await saved();

      expect(server.patches.length).toBe(1);
      expect(server.patches[0].patch).toEqual({ pictureBrief: 'A tight crop of the first slice.' });
      expect(server.stored(SLUG, 'ctx-shared')?.day).toBe('Friday');
      expect(server.stored(SLUG, 'ctx-shared')?.weeklyThemeKey).toBe('fish-friday');
    });

    it('reads an id that does not resolve as not found, never as an empty studio', async () => {
      await create({ url: `${STUDIO}/context/ctx-nowhere` });

      expect(text()).toContain("couldn't find this piece of work");
      expect(root().querySelector('#cp-pipeline-final-prompt')).toBeNull();
      expect(server.creates.length).toBe(0);
    });

    it("reads another workspace's context as not found", async () => {
      await create({
        url: `${STUDIO}/context/ctx-theirs`,
        setup: (fake) => fake.seed(OTHER_SLUG, 'ctx-theirs', { pictureBrief: 'Theirs.' }),
      });

      expect(text()).toContain("couldn't find this piece of work");
      expect(text()).not.toContain('Theirs.');
    });

    it('moves a draft from before contexts onto a new one once, and clears it from where it was', async () => {
      const old = draftWith({
        config: { ...emptyImageStudioDraft().config, channelKey: 'instagram', concept: 'A tight crop.' },
      });
      await create({ unfiled: { 'w1.m1': old } });

      expect(server.creates.length).toBe(1);
      expect(server.creates[0].draft).toEqual({ channelKeys: ['instagram'], pictureBrief: 'A tight crop.' });
      expect(url()).toBe(`${STUDIO}/context/ctx-1`);
      expect(unfiled['w1.m1']).withContext('the old draft is cleared').toBeUndefined();
      expect(contextOf['w1.m1']).toBe('ctx-1');
      expect(await promptValue())
        .withContext('the prompt came along')
        .toBe(PROMPT);
      expect(await conceptValue()).toBe('A tight crop.');
    });

    it('leaves that draft exactly where it is when the move fails, and moves it on a retry — one context', async () => {
      const old = draftWith();
      await create({ unfiled: { 'w1.m1': old }, offline: true });

      expect(text()).toContain('still on this device');
      expect(root().querySelector('#cp-pipeline-final-prompt')).toBeNull();
      expect(unfiled['w1.m1']).toBe(old);

      server.offline = false;
      await click('Try again');

      expect(server.creates.length).toBe(1);
      expect(url()).toBe(`${STUDIO}/context/ctx-1`);
      expect(await promptValue()).toBe(PROMPT);
    });

    it('keeps an edit on screen when the server cannot be reached, says so, and sends it on a retry', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      server.offline = true;

      await typeConcept('Typed on a train.');
      await saved();

      expect(await conceptValue()).toBe('Typed on a train.');
      expect(text()).toContain('not saved yet');

      server.offline = false;
      await click('Try again');

      expect(server.stored(SLUG, 'ctx-w1.m1')?.pictureBrief).toBe('Typed on a train.');
      expect(text()).not.toContain('not saved yet');
    });

    it('opens with the name the work was handed over under, so nothing is retyped', async () => {
      await create({
        url: `/${SLUG}/image-studio/context/ctx-shared`,
        setup: (fake) => fake.seed(SLUG, 'ctx-shared', { workingTitle: 'Fattoush Salad with Radishes' }),
      });

      // What the hand-off seeded. The studio opens knowing what the picture is of, which is what makes
      // "Plan some looks" available without the creator saying it again.
      expect(await subjectValue()).toBe('Fattoush Salad with Radishes');
    });

    it('shows the newer name after a reload, because the context owns it and this screen only renders it', async () => {
      await create({
        url: `/${SLUG}/image-studio/context/ctx-shared`,
        setup: (fake) => fake.seed(SLUG, 'ctx-shared', { workingTitle: 'Soda bread' }),
      });
      server.changeElsewhere(SLUG, 'ctx-shared', { workingTitle: 'Barmbrack' });

      // A clash on this very field is what offers the reload: renamed here, renamed there.
      await typeSubject('Fattoush salad');
      await saved();
      await click('Load the latest');

      expect(confirmCalls).toEqual(['Load the latest?']);
      expect(await subjectValue()).toBe('Barmbrack');
    });

    it('keeps the name typed here when the same field was changed somewhere else', async () => {
      await create({
        url: `/${SLUG}/image-studio/context/ctx-shared`,
        setup: (fake) => fake.seed(SLUG, 'ctx-shared', { workingTitle: 'Soda bread' }),
      });
      server.changeElsewhere(SLUG, 'ctx-shared', { workingTitle: 'Barmbrack' });

      await typeSubject('Fattoush salad');
      await saved();

      // Theirs until they say otherwise, exactly as the picture description is.
      expect(await subjectValue()).toBe('Fattoush salad');
      expect(text()).toContain('changed somewhere else');
    });

    it('keeps the creator’s edit and offers a reload when the same field was changed somewhere else', async () => {
      await create({ drafts: { 'w1.m1': draftWith() } });
      server.changeElsewhere(SLUG, 'ctx-w1.m1', { pictureBrief: 'A wide shot of the table.' });

      await typeConcept('A tight crop, soft light.');
      await saved();

      expect(await conceptValue()).toBe('A tight crop, soft light.');
      expect(text()).toContain('changed somewhere else');
      expect(server.stored(SLUG, 'ctx-w1.m1')?.pictureBrief).toBe('A wide shot of the table.');

      await click('Load the latest');

      expect(confirmCalls).toEqual(['Load the latest?']);
      expect(await conceptValue()).toBe('A wide shot of the table.');
      expect(await promptValue())
        .withContext('what is only on this device is not touched')
        .toBe(PROMPT);
    });
  });

  describe('saving a picture to the library (AF.4.2, FLU-005)', () => {
    /** Arrive on a context the server already holds, and make the pictures. */
    async function arrive(workingTitle: string | null = null): Promise<void> {
      await create({
        url: `/${SLUG}/image-studio/context/ctx-shared`,
        setup: (fake) => fake.seed(SLUG, 'ctx-shared', workingTitle === null ? {} : { workingTitle }),
      });
      await typePrompt(PROMPT);
      await generate();
    }

    /** Tick a picture and press Save on the page, under the work's own title. */
    async function saveFirst(): Promise<void> {
      await arrive('The first slice');

      tickBox(1)!.click();
      await settle();
      saveButton()!.click();
      await settle();
    }

    it('saves the ticked picture under the work’s own title, with no form to fill in', async () => {
      await arrive('Autumn soda bread');

      tickBox(2)!.click();
      await settle();
      expect(root().querySelector<HTMLInputElement>('input[id$="-save-title-page"]')?.value).toBe('Autumn soda bread');
      saveButton()!.click();
      await settle();

      expect(keepBodies.length).toBe(1);
      expect(keepBodies[0]['generatedImageId']).toBe('img-2');
      expect(keepBodies[0]['metadata']).toEqual({ title: 'Autumn soda bread' });
      // No dialog opened over the page: saving is a title and a button.
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it('asks for a title when the work has none, and sends nothing until there is one', async () => {
      await arrive();

      tickBox(1)!.click();
      await settle();
      saveButton()!.click();
      await settle();

      expect(keepBodies).toEqual([]);
      expect(text()).toContain('A picture needs a title.');

      typeTitle(root().querySelector<HTMLInputElement>('input[id$="-save-title-page"]')!, 'Soda bread, sliced');
      await settle();
      saveButton()!.click();
      await settle();

      expect(keepBodies[0]['metadata']).toEqual({ title: 'Soda bread, sliced' });
    });

    it('names the asset on the work’s creative context, pinned to the version that was saved', async () => {
      await saveFirst();

      expect(
        server
          .stored(SLUG, 'ctx-shared')
          ?.references.map((each) => [each.kind, each.mediaAssetId, each.mediaAssetVersionNumber]),
      ).toEqual([['DamAsset', 'asset-1', 1]]);
      expect(text()).toContain('In your library as “The first slice”.');
      expect(root().querySelector(`a[href="/${SLUG}/dam/asset-1"]`)).not.toBeNull();
    });

    it('says the picture is saved even when the work could not be made to point at it', async () => {
      await arrive('The first slice');
      server.refuseAddWith = 'limit';

      tickBox(1)!.click();
      await settle();
      saveButton()!.click();
      await settle();

      // Both halves of the truth: the picture is in the library, and this piece of work does not name it.
      expect(text()).toContain('is in your library, but this piece of work could not be made to point at it');
      expect(server.stored(SLUG, 'ctx-shared')?.references).toEqual([]);
      expect(text()).toContain('In your library as “The first slice”.');
    });

    it('offers no second save and no decline once a picture is in the library', async () => {
      await saveFirst();

      expect(tickBox(1)).toBeNull();
      expect(
        Array.from(root().querySelectorAll('button')).some(
          (each) => each.getAttribute('aria-label') === 'Delete picture 1 of 2',
        ),
      ).toBeFalse();
    });

    it('writes no keeper to the draft: a tick only chooses what to save', async () => {
      await saveFirst();

      // Nothing but the run id is kept about the pictures: saving is the whole decision, and a tick is not written.
      expect(writes.every((write) => Object.keys(write.draft.images).length === 1)).toBeTrue();
    });

    it('offers no save at all to a workspace this creator may only read', async () => {
      await create({ role: 'Viewer' });

      expect(saveButton()).toBeNull();
      expect(text()).toContain('view-only access');
    });
  });

  describe('a linked recipe', () => {
    async function linkSodaBread(): Promise<void> {
      await showWayFor('#cp-studio-recipe-search', 'A recipe');
      const box = root().querySelector<HTMLInputElement>('#cp-studio-recipe-search')!;
      box.focus();
      box.value = 'soda';
      box.dispatchEvent(new Event('input'));
      await delay(300);
      await settle();

      const option = root().querySelector<HTMLElement>('#cp-studio-recipe [role="option"]')!;
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      option.click();
      await settle();
    }

    it('is chosen in the brief and stored on the context, pinned to its current version', async () => {
      await create({ url: `/${SLUG}/image-studio/context/ctx-shared`, setup: (fake) => fake.seed(SLUG, 'ctx-shared') });

      await linkSodaBread();

      expect(
        server.stored(SLUG, 'ctx-shared')?.references.map((each) => [each.kind, each.recipeId, each.recipeVersionId]),
      ).toEqual([['Recipe', 'r-soda', 'v-soda-2']]);
      expect(text()).toContain('Version 2, as it was when you linked it.');
    });

    it('is named, with its pinned version, on the photography-concept request', async () => {
      await create({ url: `/${SLUG}/image-studio/context/ctx-shared`, setup: (fake) => fake.seed(SLUG, 'ctx-shared') });
      // The description is written first: once a recipe is linked it is the one way on screen, and what was
      // written is kept beside it.
      await typeConcept('A tight crop.');
      await linkSodaBread();

      await click('Plan some looks');

      expect(conceptAsks.length).toBe(1);
      expect(conceptAsks[0].recipeId).toBe('r-soda');
      expect(conceptAsks[0].recipeVersionId).toBe('v-soda-2');
    });

    it('is not named at all when nothing is linked', async () => {
      await create({ url: `/${SLUG}/image-studio/context/ctx-shared`, setup: (fake) => fake.seed(SLUG, 'ctx-shared') });
      await typeConcept('A tight crop.');

      await click('Plan some looks');

      expect(conceptAsks[0].recipeId).toBeNull();
      expect(conceptAsks[0].recipeVersionId).toBeNull();
    });

    it("never searches another workspace's recipes, and never offers one", async () => {
      await create({ url: `/${SLUG}/image-studio/context/ctx-shared`, setup: (fake) => fake.seed(SLUG, 'ctx-shared') });
      await linkSodaBread();

      expect(library.searches.every((search) => search.slug === SLUG)).toBeTrue();
      expect(text()).not.toContain('Their soda bread');
    });

    it('gives Start over something to throw away, and is unlinked from this screen by it', async () => {
      await create({ url: `/${SLUG}/image-studio/context/ctx-shared`, setup: (fake) => fake.seed(SLUG, 'ctx-shared') });
      await linkSodaBread();

      expect(button('Start over')!.disabled).toBeFalse();
      await click('Start over');

      expect(text()).not.toContain('Version 2, as it was when you linked it.');
      expect(root().querySelector('#cp-studio-recipe-search')).not.toBeNull();
    });
  });

  describe('two workspaces', () => {
    const cozy = draftWith({ images: { operationId: 'op-cozy' } });

    it("never shows one workspace's prompt in the other", async () => {
      await create({ drafts: { 'w1.m1': cozy } });

      await harness.navigateByUrl(`/${OTHER_SLUG}/image-studio`);
      await settle();

      expect(await promptValue()).toBe('');
      expect(text()).not.toContain(PROMPT);
    });

    it("never asks one workspace for the other's run", async () => {
      await create({ drafts: { 'w1.m1': cozy } });

      await harness.navigateByUrl(`/${OTHER_SLUG}/image-studio`);
      await settle();

      expect(watchedSlugs).toEqual([`${SLUG}|op-cozy`]);
    });

    it("never lets one workspace's late answer land on what the other is looking at", async () => {
      await create({ drafts: { 'w1.m1': cozy } });
      const late = watches[0];

      await harness.navigateByUrl(`/${OTHER_SLUG}/image-studio`);
      await settle();

      late.next({ status: 'found', operation: run('Succeeded', [picture(1), picture(2)]) });
      await settle();

      expect(late.observed).toBeFalse();
      expect(root().querySelectorAll('.sheet > li').length).toBe(0);
    });

    it("keeps what is typed in the second workspace under its own key, and leaves the first's alone", async () => {
      await create({ drafts: { 'w1.m1': cozy } });

      await harness.navigateByUrl(`/${OTHER_SLUG}/image-studio`);
      await settle();
      await typePrompt('A wide shot of the whole table.');

      expect(writes.every((write) => write.key === 'w2.m2')).toBeTrue();
      expect(stored['w1.m1']).toBe(cozy);
      expect(stored['w2.m2']?.prompt.finalPrompt).toBe('A wide shot of the whole table.');
    });

    it("sends the second workspace's ask to the second workspace", async () => {
      await create({ drafts: { 'w1.m1': cozy, 'w2.m2': draftWith() } });

      await harness.navigateByUrl(`/${OTHER_SLUG}/image-studio`);
      await settle();
      requestOutcome = accepted();
      await click('Make the pictures');

      expect(requests.map((request) => request.slug)).toEqual([OTHER_SLUG]);
    });

    it('shows nothing kept, and writes nothing, on the way to a workspace the creator is not in', async () => {
      await create({ drafts: { 'w1.m1': cozy } });
      const before = writes.length;

      await harness.navigateByUrl('/never-created/image-studio');
      await settle();

      expect(text()).toContain("We couldn't find this workspace");
      expect(text()).not.toContain(PROMPT);
      expect(writes.length).toBe(before);
    });

    it("never hands one member their colleague's draft in the same workspace", async () => {
      await create({ drafts: { 'w1.m1': cozy } });

      // The same browser and the same workspace, read by a different membership.
      membershipSignal.set({
        status: 'ready',
        memberships: [
          {
            workspaceId: 'w1',
            workspaceSlug: SLUG,
            workspaceName: 'Cozy Fall',
            membershipId: 'm-colleague',
            role: 'Editor',
            status: 'Active',
          },
        ],
      });
      await settle();

      expect(await promptValue()).toBe('');
      expect(text()).not.toContain(PROMPT);

      await typePrompt('Theirs.');

      expect(writes[writes.length - 1].key).toBe('w1.m-colleague');
      expect(stored['w1.m1']).toBe(cozy);
    });

    it('starts over in the workspace on screen only', async () => {
      await create({ drafts: { 'w1.m1': cozy, 'w2.m2': draftWith() } });

      await harness.navigateByUrl(`/${OTHER_SLUG}/image-studio`);
      await settle();
      await click('Start over');

      expect(cleared).toEqual(['w2.m2']);
      expect(stored['w1.m1']).toBe(cozy);
    });
  });

  describe('hosted in a guided step (13A.19)', () => {
    afterEach(() => (hostSetup = null));

    it('offers a brief and the run’s settings as extras for the shell’s card, on the first part only', async () => {
      await hosted((host) => (host.part = 'about'));

      const menu = hostedStudio().cardMenu();
      expect(menu?.label).toBe('More for this step');
      expect(menu?.items.map((item) => item.label)).toEqual(['A brief', 'Adjust for this run']);
      // The studio draws no corner menu of its own where the shell owns the card.
      expect(root().querySelector('cp-overflow-menu')).toBeNull();
      // And no button of the brand section's own: the menu is the one way in.
      expect(button('Adjust for this run')).toBeNull();

      menu!.chosen('run');
      await settle();
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('For this run only');
    });

    it('leaves no empty row, and so no blank gap, where there is no brand and nothing is unsaved', async () => {
      await hosted((host) => {
        host.part = 'about';
        host.brand.set({ status: 'none', channelKeys: [], pictureCount: null });
      });

      // Every part that takes a place in the page's grid has something in it: a part with nothing to say takes no
      // box, because a box with no height still brings a gap either side of it. A wrapper with no box of its own is
      // looked through, since its children are the grid's items — an empty drawer inside one was the blank band.
      const items = (el: Element): Element[] =>
        Array.from(el.children).flatMap((child) =>
          getComputedStyle(child).display === 'contents' ? items(child) : [child],
        );
      for (const grid of Array.from(root().querySelectorAll<HTMLElement>('.sections, .parts, .brief'))) {
        for (const row of items(grid)) {
          expect(row.getBoundingClientRect().height)
            .withContext(`${row.tagName.toLowerCase()} in ${grid.className}`)
            .toBeGreaterThan(0);
        }
      }
      expect(root().querySelector('cp-content-pipeline-brand-defaults cp-form-section')).toBeNull();
    });

    describe('the space under the last section', () => {
      // The specs load no global styles, so the two spacings that matter are set as the design system sets them.
      const TOKENS = { '--cp-space-3': '12px', '--cp-space-8': '32px' } as const;

      beforeEach(() =>
        Object.entries(TOKENS).forEach(([name, value]) => document.documentElement.style.setProperty(name, value)),
      );
      afterEach(() => Object.keys(TOKENS).forEach((name) => document.documentElement.style.removeProperty(name)));

      it('keeps the save line close under the last section, not a whole section away', async () => {
        await hosted((host) => {
          host.part = 'about';
          host.suggestedRecipeId = 'r-soda';
          host.brand.set({ status: 'none', channelKeys: [], pictureCount: null });
        });
        button('Use “Soda bread”')!.click();
        await settle();

        const parts = root().querySelector('.parts')!.getBoundingClientRect();
        const saved = root().querySelector('p.saved')!.getBoundingClientRect();

        expect(saved.top - parts.bottom).toBe(12);
      });

      it('still sets its sections a section’s width apart', async () => {
        await hosted((host) => {
          host.part = 'about';
          host.brand.set({ status: 'ready', channelKeys: [], pictureCount: null });
        });

        const sections = Array.from(root().querySelectorAll('.parts > .brief > cp-form-section'));
        expect(sections.length).toBeGreaterThan(0);
        const parts = root().querySelector('.parts')!;
        expect(getComputedStyle(parts).rowGap).toBe('32px');
        expect(getComputedStyle(root().querySelector('.sections')!).rowGap).toBe('12px');
      });
    });

    it('offers the reference picture from the shell’s card on the plan part, and nothing on the last', async () => {
      await hosted((host) => (host.part = 'plan'));
      expect(hostedStudio().cardMenu()?.items).toEqual([{ id: 'reference', label: 'A reference picture' }]);
      // An extra, so it is not a section the creator is asked to fill in.
      expect(root().querySelector('cp-content-pipeline-reference-panel')).toBeNull();

      await hosted((host) => (host.part = 'make'));
      expect(hostedStudio().cardMenu()).toBeNull();
    });

    it('shows only what the picture is for on the first part: the recipe and the brand’s look; a brief waits in the menu', async () => {
      await hosted((host) => {
        host.part = 'about';
        host.suggestedRecipeId = 'r-soda';
      });

      expect(root().querySelector('h1')).withContext('the run page owns the heading').toBeNull();
      expect(root().querySelector('cp-anchor-nav')).toBeNull();
      expect(root().querySelector('cp-content-pipeline-brand-defaults')).not.toBeNull();
      // In a drawer until it is asked for, so not on the page.
      expect(root().querySelector('cp-content-pipeline-document-picker')).toBeNull();
      expect(button('Use “Soda bread”')).withContext('the run’s recipe, offered').not.toBeNull();
      expect(root().querySelector('#cp-pipeline-final-prompt')).toBeNull();
      expect(button('Make the pictures')).toBeNull();
      expect(button('Start over')).withContext('the run has its own').toBeNull();
      expect(root().querySelector('.legend')).withContext('the step’s card carries the shell’s legend').toBeNull();
      expect(root().querySelector('cp-card')).withContext('no card inside the step’s card').toBeNull();
    });

    const ways = (): { recipe: boolean; name: boolean; describe: boolean } => ({
      recipe: root().querySelector('cp-recipe-picker') !== null,
      name: root().querySelector('#cp-pipeline-subject') !== null,
      describe: root().querySelector('#cp-pipeline-concept') !== null,
    });

    it('asks what the picture is of one way at a time, starting from a recipe', async () => {
      await hosted((host) => (host.part = 'about'));

      const segments = Array.from(root().querySelectorAll('cp-choice-group label')).map((each) =>
        each.textContent?.replace('✓', '').trim(),
      );
      expect(segments).toEqual(['A recipe', 'A dish name', 'A description']);
      expect(ways()).toEqual({ recipe: true, name: false, describe: false });

      await chooseWay('A dish name');
      expect(ways()).toEqual({ recipe: false, name: true, describe: false });

      await chooseWay('A description');
      expect(ways()).toEqual({ recipe: false, name: false, describe: true });

      await chooseWay('A recipe');
      expect(ways()).toEqual({ recipe: true, name: false, describe: false });
    });

    describe('in a journey about one subject', () => {
      // The first group on the page is the way: "Start from". The standalone page has others, for channels.
      const segments = (): (string | undefined)[] =>
        Array.from(root().querySelector('cp-choice-group')?.querySelectorAll('label') ?? []).map((each) =>
          each.textContent?.replace('✓', '').trim(),
        );
      const headings = (): (string | undefined)[] =>
        Array.from(root().querySelectorAll('.brief cp-form-section h2')).map((each) => each.textContent?.trim());

      it('"Create food images" offers a dish name or a description, and never a recipe', async () => {
        await hosted((host) => {
          host.part = 'about';
          host.subject = 'idea';
        });

        expect(segments()).toEqual(['A dish name', 'A description']);
        expect(ways()).withContext('opens on the first way offered, not on a recipe').toEqual({
          recipe: false,
          name: true,
          describe: false,
        });
        expect(root().querySelector('cp-recipe-picker')).toBeNull();
        expect(headings()).toContain('What is the picture of?');

        await chooseWay('A description');
        expect(ways()).toEqual({ recipe: false, name: false, describe: true });
        expect(root().querySelector('cp-recipe-picker')).toBeNull();
      });

      it('"Recipe food images" asks for a recipe and offers no other way', async () => {
        await hosted((host) => {
          host.part = 'about';
          host.subject = 'recipe';
          host.suggestedRecipeId = 'r-soda';
        });

        expect(root().querySelector('cp-choice-group')).toBeNull();
        expect(ways()).toEqual({ recipe: true, name: false, describe: false });
        expect(headings()).toContain('The recipe');
        expect(headings()).not.toContain('What is the picture of?');
        expect(button('Use “Soda bread”')).withContext('the run’s own recipe, offered').not.toBeNull();
      });

      it('the studio’s own page still offers all three', async () => {
        await create();

        expect(segments()).toEqual(['A recipe', 'A dish name', 'A description']);
      });
    });

    it('keeps what was written in a way the creator has left, and shows it again when they come back', async () => {
      await hosted((host) => (host.part = 'about'));

      await chooseWay('A dish name');
      const name = root().querySelector<HTMLInputElement>('#cp-pipeline-subject')!;
      name.value = 'Brown butter soda bread';
      name.dispatchEvent(new Event('input'));
      await settle();

      await chooseWay('A description');
      expect(ways().name).toBeFalse();

      await chooseWay('A dish name');
      expect(root().querySelector<HTMLInputElement>('#cp-pipeline-subject')!.value).toBe('Brown butter soda bread');
    });

    it('stays on the way being typed in when the field is cleared, rather than jumping to another', async () => {
      await hosted((host) => (host.part = 'about'));

      await chooseWay('A description');
      const concept = root().querySelector<HTMLTextAreaElement>('#cp-pipeline-concept')!;
      concept.value = 'Torn open, steam rising';
      concept.dispatchEvent(new Event('input'));
      await settle();
      concept.value = '';
      concept.dispatchEvent(new Event('input'));
      await settle();

      expect(ways()).toEqual({ recipe: false, name: false, describe: true });
    });

    it('remembers the way when the creator goes on and comes back', async () => {
      await create();

      await chooseWay('A description');
      showStep('plan');
      await settle();
      showStep('about');
      await settle();

      expect(ways()).toEqual({ recipe: false, name: false, describe: true });
    });

    it('says nothing is optional and puts no asterisk on a step that asks for nothing', async () => {
      await hosted((host) => (host.part = 'about'));

      expect(text()).not.toMatch(/optional/i);
      expect(root().querySelectorAll('[aria-required="true"]').length).toBe(0);
    });

    it('plans on the second part — ideas for the picture and a description of it — and makes nothing there', async () => {
      await hosted((host) => (host.part = 'plan'));

      expect(promptBox()).not.toBeNull();
      // The ideas are asked for in a drawer, so no panel is on the page itself.
      expect(root().querySelector('cp-content-pipeline-concept-panel')).toBeNull();
      expect(button('Get some ideas')).not.toBeNull();
      expect(root().querySelector('cp-recipe-picker')).toBeNull();
      expect(button('Make the pictures')).toBeNull();
    });

    describe('planning the picture, said plainly', () => {
      const headings = (): (string | undefined)[] =>
        Array.from(root().querySelectorAll('cp-form-section h2')).map((each) => each.textContent?.trim());

      it('asks for no post idea — a channel, a day, an occasion — which is the Content Pipeline’s question', async () => {
        await hosted((host) => (host.part = 'plan'));

        expect(root().querySelector('cp-content-pipeline-idea-step')).toBeNull();
        expect(text()).not.toContain('Plan a post about');
        expect(text()).not.toContain('Use an idea code');
        expect(text()).not.toContain('Photo style');
      });

      it('names the parts for what they do: ideas for the picture, and a description of it', async () => {
        await hosted((host) => (host.part = 'plan'));

        expect(headings()).toEqual(['Ideas for the picture', 'Describe the picture']);
        expect(text()).not.toMatch(/The look|The prompt/);
        // The panels speak in the same words: nothing here talks of looks, shots or a prompt.
        expect(button('Get some ideas')).not.toBeNull();
        expect(text()).toContain('Pick an idea above, and we can write the description of the picture for you.');
        expect(root().querySelector('label[for="cp-pipeline-final-prompt"]')?.textContent).toContain('The description');
        expect(text()).not.toMatch(/Plan some looks|No looks yet|Pick a look and a shot/);
      });

      it('leaves the studio’s own page saying looks, shots and a prompt, as the Content Pipeline does', async () => {
        await create({ drafts: { 'w1.m1': draftWith() } });
        showStep('plan');
        await settle();

        expect(headings()).toContain('The look');
        expect(headings()).toContain('The prompt');
        expect(button('Plan some looks')).not.toBeNull();
        expect(root().querySelector('cp-content-pipeline-idea-step'))
          .withContext('the studio’s page keeps it')
          .not.toBeNull();
      });
    });

    describe('ideas for the picture, in a drawer', () => {
      const THAI = (): ImageStudioDraft =>
        draftWith({
          config: { ...draftWith().config, concept: 'Develop a grilled Thai salad.' },
          prompt: emptyImageStudioDraft().prompt,
        });
      const open = async (draft: ImageStudioDraft = THAI()): Promise<void> => {
        server = new FakeCreativeContextService();
        await hosted(
          (host) => {
            host.part = 'plan';
            host.contextId = 'ctx-w1.m1';
          },
          { drafts: { 'w1.m1': draft } },
        );
      };
      const dialog = (): HTMLElement | null => document.querySelector('[role="dialog"]');

      it('holds a button on the page and asks for nothing until the creator presses it', async () => {
        await open();

        expect(button('Get some ideas')).not.toBeNull();
        expect(dialog()).toBeNull();
        expect(conceptAsks.length).toBe(0);
      });

      it('opens a drawer and asks in the same press, so there is not a second button to find', async () => {
        await open();

        await click('Get some ideas');

        expect(dialog()!.textContent).toContain('Ideas for the picture');
        expect(dialog()!.querySelector('cp-content-pipeline-concept-panel')).not.toBeNull();
        expect(conceptAsks.length).toBe(1);
        expect(conceptAsks[0].creatorConcept).toBe('Develop a grilled Thai salad.');
      });

      it('does not ask a second time when it is opened again, and says nothing is lost by closing it', async () => {
        await open();
        await click('Get some ideas');
        expect(confirmCalls).toEqual([]);

        Array.from(dialog()!.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Done')!
          .click();
        await settle();
        expect(dialog()).toBeNull();
        expect(confirmCalls).toEqual([]);

        await click('Get some ideas');

        expect(dialog()).not.toBeNull();
        expect(conceptAsks.length).withContext('the same request, still on its way').toBe(1);
      });

      it('asks for nothing when there is nothing to plan around, and says so in the drawer', async () => {
        await open(draftWith({ prompt: { ...draftWith().prompt, finalPrompt: '' } }));

        await click('Get some ideas');

        expect(conceptAsks.length).toBe(0);
        expect(dialog()!.textContent).toContain('There is nothing to suggest ideas for yet');
      });

      it('shows the idea picked on the page, with a way to change it', async () => {
        const shot = Object.keys(PHOTOGRAPHY_SHOT_KIND_LABELS)[0] as PhotographyShotKind;
        await open(
          draftWith({
            prompt: {
              ...draftWith().prompt,
              chosen: { conceptRequestId: 'c-1', conceptId: 'k-1', label: 'Window light', shotKind: shot },
            },
          }),
        );

        expect(text()).toContain('Idea you picked');
        expect(text()).toContain(`Window light — ${PHOTOGRAPHY_SHOT_KIND_LABELS[shot]}`);
        expect(button('Get some ideas')).toBeNull();
        expect(button('Change')).not.toBeNull();

        await click('Change');

        expect(dialog()).not.toBeNull();
        expect(conceptAsks.length).withContext('changing is not asking').toBe(0);
      });
    });

    describe('a reference picture, from the card’s menu', () => {
      const REFERENCE = { documentId: 'd9', title: 'Gran’s plate.jpg' };

      it('opens a drawer holding the same panel the studio’s own page shows', async () => {
        await hosted((host) => (host.part = 'plan'));

        hostedStudio().cardMenu()!.chosen('reference');
        await settle();

        const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
        expect(drawer.textContent).toContain('A reference picture');
        expect(drawer.querySelector('cp-content-pipeline-reference-panel')).not.toBeNull();

        Array.from(drawer.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Done')!
          .click();
        await settle();
        expect(document.querySelector('[role="dialog"]')).toBeNull();
      });

      it('shows one that is attached on the page, with a way to change it', async () => {
        await hosted(
          (host) => {
            host.part = 'plan';
            host.contextId = 'ctx-w1.m1';
          },
          { drafts: { 'w1.m1': draftWith({ prompt: { ...draftWith().prompt, reference: REFERENCE } }) } },
        );

        const section = Array.from(root().querySelectorAll('cp-form-section')).find(
          (each) => each.querySelector('h2')?.textContent?.trim() === 'A reference picture',
        )!;
        expect(section.textContent).toContain('Gran’s plate.jpg');
        expect(button('Change')).not.toBeNull();
      });
    });

    it('makes nothing on the last part until there is a prompt, and says where to write one', async () => {
      await hosted((host) => (host.part = 'make'));

      expect(text()).toContain('There is no prompt yet. Go back a step to write one');
      expect(button('Make the pictures')!.disabled).toBeTrue();
      expect(promptBox()).toBeNull();
    });

    it('sends the prompt the creator kept for this work, exactly, and asks for the brand’s number of pictures', async () => {
      server = new FakeCreativeContextService();
      await hosted(
        (host) => {
          host.part = 'make';
          host.contextId = 'ctx-w1.m1';
          host.brand.set({ status: 'ready', channelKeys: [], pictureCount: 3 });
        },
        { drafts: { 'w1.m1': draftWith() } },
      );

      expect(text()).toContain(PROMPT);
      // The count, and where to change it. The cost is the run's own quote beside it (AP.2.6); pictures do use
      // the AI allowance, and the sentence that said otherwise is gone.
      expect(text()).toContain('Asking for 3 pictures. To change how many, go back to the first step.');
      expect(text()).not.toContain('doesn’t use your AI allowance');
      requestOutcome = accepted();
      await click('Make the pictures');

      expect(requests[0].request).toEqual(jasmine.objectContaining({ promptText: PROMPT, variantCount: 3 }));
    });

    it('marks the pictures as generated, and does not name the service that made them', async () => {
      await hosted(
        (host) => {
          host.part = 'make';
          host.contextId = 'ctx-w1.m1';
        },
        { drafts: { 'w1.m1': draftWith() } },
      );
      await generate();

      // In the drawer the pictures arrive in, which opened when they were asked for.
      const label = document.querySelector('[role="dialog"] cp-generated-label')!;
      expect(label.querySelector('.words')?.textContent).toBe('Made by AI');
      expect(label.querySelector('.provenance')).toBeNull();
      expect(text()).not.toContain('Foundry');
    });

    describe('the pictures, in a drawer', () => {
      const dialog = (): HTMLElement | null => document.querySelector('[role="dialog"]');
      const open = async (): Promise<void> => {
        await hosted(
          (host) => {
            host.part = 'make';
            host.contextId = 'ctx-w1.m1';
          },
          { drafts: { 'w1.m1': draftWith() } },
        );
      };

      it('shows no pictures on the page before they are asked for, and opens no drawer', async () => {
        await open();

        expect(dialog()).toBeNull();
        expect(button('Review the pictures')).toBeNull();
        expect(root().querySelector('cp-content-pipeline-image-grid')).toBeNull();
      });

      it('opens on the pictures arriving when they are asked for, and holds the grid and the keeping in it', async () => {
        await open();

        await generate();

        expect(dialog()!.textContent).toContain('Save the ones worth keeping');
        expect(dialog()!.querySelector('cp-content-pipeline-image-grid')).not.toBeNull();
        expect(dialog()!.querySelector('input[type="checkbox"]')).not.toBeNull();
        // The page itself holds only where things stand and the way back in.
        expect(root().querySelector('cp-content-pipeline-image-grid')).toBeNull();
        expect(button('Review the pictures')).not.toBeNull();
      });

      it('saves what is ticked from the drawer, with no dialog, and from the page after it closes', async () => {
        await open();
        await generate();

        // Ticking in the drawer shows the title there, and the save is its footer's.
        dialog()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0].click();
        await settle();
        const drawerTitle = dialog()!.querySelector<HTMLInputElement>('input[id$="-save-title-drawer"]');
        expect(drawerTitle).not.toBeNull();
        // This piece of work has no title yet, so there is none to start from: it is asked for.
        expect(drawerTitle!.value).toBe('');
        typeTitle(drawerTitle!, 'Hero, overhead');
        await settle();
        const footerSave = Array.from(dialog()!.querySelectorAll('button')).find(
          (each) => each.textContent?.trim() === 'Save this picture to your library',
        )!;

        footerSave.click();
        await settle();

        expect(keepBodies.map((body) => body['generatedImageId'])).toEqual(['img-1']);
        expect(keepBodies[0]['metadata']).toEqual({ title: 'Hero, overhead' });
        // Nothing opened over the drawer, and it stayed where it was: the pictures, now one of them saved.
        expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
        expect(dialog()!.querySelector('cp-content-pipeline-image-grid')).not.toBeNull();

        // And the page behind says where things stand, with the same save for the ones ticked from there.
        Array.from(dialog()!.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Done')!
          .click();
        await settle();
        expect(text()).toContain('One picture is in your library.');
      });

      it('puts the title and the save in the page too, so a tick made in the drawer can be saved from outside it', async () => {
        await open();
        await generate();

        dialog()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].click();
        await settle();
        Array.from(dialog()!.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Done')!
          .click();
        await settle();

        const pageTitle = root().querySelector<HTMLInputElement>('input[id$="-save-title-page"]');
        expect(pageTitle).not.toBeNull();
        typeTitle(pageTitle!, 'Second slice');
        await settle();
        const pageSave = Array.from(root().querySelectorAll('button')).find(
          (each) => each.textContent?.trim() === 'Save this picture to your library',
        )!;
        pageSave.click();
        await settle();

        expect(keepBodies.map((body) => body['generatedImageId'])).toEqual(['img-2']);
        expect(text()).toContain('One picture is in your library.');
      });

      it('does the same for the larger view of a picture', async () => {
        await open();
        await generate();

        Array.from(dialog()!.querySelectorAll('button'))
          .find((each) => (each.getAttribute('aria-label') ?? '').startsWith('View larger'))!
          .click();
        await settle();

        const larger = document.querySelector<HTMLElement>('[role="dialog"]')!;
        expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
        expect(larger.closest('[inert]')).withContext('the larger view can be used').toBeNull();
      });

      it('closes with Done without asking, and opens again from the page on the same pictures', async () => {
        await open();
        await generate();
        expect(confirmCalls).toEqual([]);

        Array.from(dialog()!.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Done')!
          .click();
        await settle();

        expect(dialog()).toBeNull();
        expect(confirmCalls).toEqual([]);
        expect(text()).toContain('Nothing saved to your library yet.');

        await click('Review the pictures');

        expect(dialog()!.querySelector('cp-content-pipeline-image-grid')).not.toBeNull();
        expect(requests.length).withContext('looking again asks for nothing').toBe(1);
      });
    });

    it('files new work on its first answer for the run, and leaves the studio’s own draft and address alone', async () => {
      await hosted((host) => (host.part = 'about'), { drafts: {} });
      const url = TestBed.inject(Router).url;

      await typeSubject('Plum galette');
      await hostedSession().flush();
      await settle();

      expect(hostedFilings.length).withContext('the run is told, once').toBe(1);
      expect(hostedStudio().workContext()?.id).toBe(hostedFilings[0]);
      expect(unfiled['w1.m1']).withContext('nothing kept as the studio’s unfiled work').toBeUndefined();
      expect(cleared).not.toContain('w1.m1');
      expect(TestBed.inject(Router).url).withContext('the address is the run’s').toBe(url);
    });

    it('opens the work the run holds, with what this device kept for it', async () => {
      await hosted(
        (host) => {
          host.part = 'plan';
          host.contextId = 'ctx-w1.m1';
        },
        { drafts: { 'w1.m1': draftWith() } },
      );

      expect(await promptValue()).toBe(PROMPT);
      expect(hostedStudio().workContext()?.id).toBe('ctx-w1.m1');
    });

    it('says a step’s work is kept before it moves on, and sends what is waiting first', async () => {
      await hosted(
        (host) => {
          host.part = 'about';
          host.contextId = 'ctx-w1.m1';
        },
        { drafts: { 'w1.m1': draftWith() } },
      );

      await typeSubject('Plum galette');
      expect(hostedStudio().sending()).toBeTrue();

      expect(await hostedStudio().flushWork()).toBeTrue();
      expect(hostedStudio().sending()).toBeFalse();
    });
  });

  describe('opened from a guided run (13A.19)', () => {
    it('says which workflow sent the creator here, with the way back', async () => {
      await create({ url: `/${SLUG}/image-studio?workflowRun=0f6f2a54-7c1e-4d4b-9a51-2f1b3c4d5e6f` });

      const notice = root().querySelector('cp-workflow-return-notice');
      expect(notice).not.toBeNull();
      expect(notice!.querySelector('a')?.getAttribute('href')).toBe(
        `/${SLUG}/workflows/runs/0f6f2a54-7c1e-4d4b-9a51-2f1b3c4d5e6f`,
      );
    });

    it('says nothing of a workflow on an ordinary visit', async () => {
      await create();

      expect(root().querySelector('cp-workflow-return-notice')).toBeNull();
    });
  });
});
