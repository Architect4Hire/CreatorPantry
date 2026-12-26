import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { ConfirmService } from '../../../core/confirm.service';
import { WorkspaceRole } from '../../../models/auth.models';
import { BrandSetupSession } from '../../../models/brand-setup.models';
import { BrandStyleGuideDetail, BrandStyleGuideVersionRow } from '../../../models/brand-style-guide.models';
import { WorkflowRun, decodeWorkflowRun } from '../../../models/workflow-run.models';
import { wireRun } from '../../../models/workflow-run.testing';
import { BrandSetupSessionService } from '../../../services/brand-setup-session.service';
import { BrandSourceDocumentService } from '../../../services/brand-source-document.service';
import { BrandStyleGuideService } from '../../../services/brand-style-guide.service';
import { WorkspaceMembershipService } from '../../../services/workspace-membership.service';
import { BrandSourceExtractionService } from '../../../services/brand-source-extraction.service';
import { AiUsageService } from '../../../services/ai-usage.service';
import { BrandStyleTestDriveService } from '../../../services/brand-style-test-drive.service';
import { workflowRunFrom, workflowRunLink, workflowRunQuery } from '../../../shared/workflow-shell/workflow-return';
import { WorkflowStepPort } from '../../../shared/workflow-shell/workflow-step-port';
import { BrandGuideActivateComponent } from '../../brand/brand-guide-activate.component';
import { BrandLibraryUploadComponent } from '../../brand/brand-library-upload.component';
import { BrandVoiceExamplesStepComponent } from './brand-voice-examples-step.component';
import { BrandVoiceGuideStepComponent } from './brand-voice-guide-step.component';
import { BrandVoiceSetupStepComponent } from './brand-voice-setup-step.component';
import { BrandVoiceSwitchOnStepComponent } from './brand-voice-switch-on-step.component';

const SLUG = 'sams-kitchen';
const RUN_ID = '0f6f2a54-7c1e-4d4b-9a51-2f1b3c4d5e6f';

function session(overrides: Partial<BrandSetupSession> = {}): BrandSetupSession {
  return {
    status: 'inProgress',
    currentStep: 'examples',
    furthestStep: 'examples',
    completedSteps: ['goals', 'style'],
    skippedSteps: [],
    draftJson: '{}',
    createdUtc: '2026-10-15T09:00:00Z',
    updatedUtc: '2026-10-15T09:42:00Z',
    completedUtc: null,
    rowVersion: 'rv-1',
    ...overrides,
  };
}

function finished(finish: Record<string, unknown>): BrandSetupSession {
  return session({
    status: 'completed',
    currentStep: 'finish',
    completedUtc: '2026-10-15T10:00:00Z',
    draftJson: JSON.stringify({ finish }),
  });
}

function guide(overrides: Partial<BrandStyleGuideDetail> = {}): BrandStyleGuideDetail {
  return {
    id: 'guide-1',
    displayName: 'Sam’s kitchen voice',
    purpose: null,
    isArchived: false,
    concurrencyToken: 'AAAAAAAAB9E=',
    workingVersion: {
      id: 'gv-2',
      versionNumber: 2,
      changeReason: null,
      createdAt: '2026-10-15T10:00:00Z',
      isApproved: true,
      sections: [],
      rules: [],
    },
    activeVersionId: null,
    activeVersionNumber: null,
    ...overrides,
  } as BrandStyleGuideDetail;
}

function versionRow(
  versionNumber: number,
  status: 'Draft' | 'Approved',
  overrides: Partial<BrandStyleGuideVersionRow> = {},
): BrandStyleGuideVersionRow {
  return {
    id: `gv-${versionNumber}`,
    versionNumber,
    status,
    sourceCount: 2,
    staleSourceCount: 0,
    changeReason: null,
    createdAt: '2026-10-15T10:00:00Z',
    isActive: false,
    ...overrides,
  };
}

/** A "Create my brand voice" run, holding the guide unless it holds nothing. */
function voiceRun(options: { guide?: boolean } = {}): WorkflowRun {
  return decodeWorkflowRun(
    wireRun({
      id: RUN_ID,
      definitionKey: 'brand.voice',
      links: options.guide === false ? [] : [{ kind: 'BrandStyleGuide', resourceId: 'guide-1', stepKey: 'set-up' }],
    }),
  )!;
}

let port: WorkflowStepPort;
let focusStep: jasmine.Spy;
let role: WorkspaceRole;
let getSession: jasmine.Spy;
let listDocuments: jasmine.Spy;
let searchLibrary: jasmine.Spy;
let saveVersion: jasmine.Spy;
let getDocument: jasmine.Spy;
let getUsage: jasmine.Spy;
let getExtraction: jasmine.Spy;
let correctExtraction: jasmine.Spy;
let listDocumentVersions: jasmine.Spy;
let getDetail: jasmine.Spy;
let listVersions: jasmine.Spy;
let getActive: jasmine.Spy;
let approve: jasmine.Spy;
/** The memberships as read: ready by default, so a spec that needs them still on their way sets them so. */
let memberships: ReturnType<typeof signal<Record<string, unknown>>>;

function configure(): void {
  port = new WorkflowStepPort();
  focusStep = jasmine.createSpy('focusStep');
  port.connect(() => Promise.resolve(true), focusStep);
  role = 'Owner';
  getSession = jasmine.createSpy('getSession').and.resolveTo({ status: 'none' });
  listDocuments = jasmine.createSpy('list').and.resolveTo({ status: 'ok', page: { items: [], nextCursor: null } });
  saveVersion = jasmine.createSpy('saveVersion').and.resolveTo({ status: 'saved', result: {} });
  searchLibrary = jasmine
    .createSpy('searchLibrary')
    .and.returnValue(of({ status: 'ok', page: { items: [], nextCursor: null } }));
  getDocument = jasmine.createSpy('get').and.resolveTo({ status: 'not_found' });
  listDocumentVersions = jasmine
    .createSpy('listDocumentVersions')
    .and.resolveTo({ status: 'ok', page: { items: [], nextCursor: null } });
  getExtraction = jasmine.createSpy('getExtraction').and.resolveTo({ status: 'unavailable' });
  correctExtraction = jasmine.createSpy('correct').and.resolveTo({ status: 'failed', reason: 'unavailable' });
  getUsage = jasmine.createSpy('usage').and.resolveTo({
    status: 'ok',
    usage: { documentId: 'd1', versionCount: 1, storedBytes: 10, isHeld: false, holds: [] },
  });
  getDetail = jasmine.createSpy('getDetail').and.resolveTo({ status: 'ok', guide: guide() });
  getActive = jasmine.createSpy('getActive').and.resolveTo({ status: 'none' });
  approve = jasmine.createSpy('approve').and.resolveTo({ status: 'approved', approval: {} });
  listVersions = jasmine.createSpy('listVersions').and.resolveTo({
    status: 'ok',
    page: { items: [versionRow(2, 'Approved'), versionRow(1, 'Approved')], nextCursor: null },
  });
  memberships = signal<Record<string, unknown>>({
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
  });

  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: WorkflowStepPort, useValue: port },
      { provide: BrandSetupSessionService, useValue: { getSession } },
      {
        provide: BrandSourceDocumentService,
        useValue: {
          list: listDocuments,
          upload: jasmine.createSpy('upload'),
          searchLibrary,
          get: getDocument,
          listVersions: listDocumentVersions,
          usage: getUsage,
          versionDownloadUrl: (_slug: string, id: string, n: number) => `/download/${id}/${n}`,
        },
      },
      {
        provide: BrandStyleGuideService,
        useValue: { getDetail, getActive, listVersions, approve, saveVersion, activate: jasmine.createSpy('activate') },
      },
      { provide: ConfirmService, useValue: { confirm: jasmine.createSpy('confirm').and.resolveTo(true) } },
      // "Try it out" opens the test-drive page in a drawer; it asks nothing until the creator asks for samples.
      { provide: BrandStyleTestDriveService, useValue: {} },
      { provide: BrandSourceExtractionService, useValue: { get: getExtraction, correct: correctExtraction } },
      { provide: AiUsageService, useValue: { allowance: signal({ kind: 'unknown' }) } },
      {
        provide: WorkspaceMembershipService,
        useValue: {
          state: memberships,
          ensureLoaded: () => Promise.resolve(),
        },
      },
    ],
  });
}

async function render<T>(type: Type<T>, inputs: Record<string, unknown>): Promise<ComponentFixture<T>> {
  const fixture = TestBed.createComponent(type);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  for (let i = 0; i < 3; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }
  return fixture;
}

function buttonNamed<T>(fixture: ComponentFixture<T>, name: string): HTMLButtonElement | undefined {
  return Array.from(root(fixture).querySelectorAll('button')).find((each) => each.textContent?.trim() === name);
}

function root<T>(fixture: ComponentFixture<T>): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function text<T>(fixture: ComponentFixture<T>): string {
  return root(fixture).textContent?.replace(/\s+/g, ' ') ?? '';
}

function linkNamed<T>(fixture: ComponentFixture<T>, name: string): HTMLAnchorElement | undefined {
  return Array.from(root(fixture).querySelectorAll('a')).find((anchor) => anchor.textContent?.trim() === name);
}

describe('the way back to a run (13A.17)', () => {
  it('takes only a well-formed run id', () => {
    expect(workflowRunFrom(RUN_ID)).toBe(RUN_ID);
    expect(workflowRunFrom('../settings')).toBeNull();
    expect(workflowRunFrom('')).toBeNull();
    expect(workflowRunFrom(null)).toBeNull();
    expect(workflowRunLink(SLUG, RUN_ID)).toEqual(['/', SLUG, 'workflows', 'runs', RUN_ID]);
    expect(workflowRunQuery(null)).toEqual({});
  });
});

describe('"Create my brand voice" step screens (13A.17)', () => {
  beforeEach(() => configure());

  describe('Tell us how you sound', () => {
    function setUp(run = voiceRun({ guide: false })) {
      return render(BrandVoiceSetupStepComponent, { run, workspaceSlug: SLUG });
    }

    it('starts the setup from its first step, carrying the way back', async () => {
      const fixture = await setUp();

      const start = linkNamed(fixture, 'Start the setup')!;
      expect(start.getAttribute('href')).toBe(`/${SLUG}/brand/setup/goals?workflowRun=${RUN_ID}`);
      expect(port.registration()!.ready!()).toBeFalse();
      expect(port.registration()!.results!()).toEqual([]);
    });

    it('says where a setup part-way through has got to, and carries on there', async () => {
      getSession.and.resolveTo({ status: 'found', session: session() });
      const fixture = await setUp();

      expect(text(fixture)).toContain('You’re on step 3 of 7: Your examples.');
      expect(linkNamed(fixture, 'Carry on with the setup')!.getAttribute('href')).toBe(
        `/${SLUG}/brand/setup/examples?workflowRun=${RUN_ID}`,
      );
    });

    it('names the guide a finished setup kept as the step’s result', async () => {
      getSession.and.resolveTo({
        status: 'found',
        session: finished({ name: 'Sam’s kitchen voice', guideId: 'guide-1', versionNumber: 2 }),
      });
      const fixture = await setUp();

      expect(text(fixture)).toContain('Your guide “Sam’s kitchen voice” is built.');
      expect(port.registration()!.results!()).toEqual([{ kind: 'BrandStyleGuide', id: 'guide-1' }]);
      expect(port.registration()!.ready!()).toBeTrue();
    });

    it('says when the setup already switched the voice on, so the rest can be skipped', async () => {
      getSession.and.resolveTo({
        status: 'found',
        session: finished({
          name: 'Sam’s kitchen voice',
          guideId: 'guide-1',
          versionNumber: 2,
          approved: true,
          activated: true,
        }),
      });
      const fixture = await setUp();

      expect(text(fixture)).toContain('It’s already switched on, so you can skip the next steps');
    });

    it('offers to start again when the setup finished without keeping a guide', async () => {
      getSession.and.resolveTo({ status: 'found', session: finished({ name: 'Mine' }) });
      const fixture = await setUp();

      expect(text(fixture)).toContain('finished without keeping a guide');
      expect(linkNamed(fixture, 'Start the setup again')).toBeDefined();
      expect(port.registration()!.ready!()).toBeFalse();
    });

    it('offers Try again when the setup cannot be read', async () => {
      getSession.and.resolveTo({ status: 'unavailable' });
      const fixture = await setUp();

      expect(text(fixture)).toContain('couldn’t be read just now');
    });
  });

  describe('Add writing you’re proud of', () => {
    const summary = (id: string, title: string) => ({
      id,
      title,
      documentType: 'WritingSample',
      purpose: 'WritingStyle',
      status: 'Active',
      fileName: id + '.md',
      sizeBytes: 10,
      mediaType: 'text/markdown',
    });

    it('lists the newest examples, says which ones the guide uses, and keeps the rest for “See all”', async () => {
      const items = ['a', 'b', 'c', 'd'].map((id) => summary(id, 'Piece ' + id));
      listDocuments.and.resolveTo({ status: 'ok', page: { items, nextCursor: null } });
      getDetail.and.resolveTo({
        status: 'ok',
        guide: guide({
          workingVersion: { ...guide().workingVersion, sources: [{ documentId: 'b', versionNumber: 1 }] },
        }),
      });
      const fixture = await render(BrandVoiceExamplesStepComponent, { run: voiceRun(), workspaceSlug: SLUG });

      const rows = Array.from(root(fixture).querySelectorAll('li'));
      expect(rows.length).toBe(3);
      expect(rows[0].textContent).toContain('Piece a');
      expect(rows[0].textContent).toContain('Writing sample, writing style');
      expect(text(fixture)).not.toContain('Piece d');
      expect(text(fixture)).toContain('You have 4 examples.');
      expect(text(fixture)).toContain('Your guide uses one of them.');
      expect(rows[1].textContent).toContain('Used in your guide');
      expect(rows[0].textContent).not.toContain('Used in your guide');
    });

    it('opens the drawer straight on the example whose Read was pressed', async () => {
      listDocuments.and.resolveTo({ status: 'ok', page: { items: [summary('a', 'Piece a')], nextCursor: null } });
      getDocument.and.resolveTo({ status: 'not_found' });
      const fixture = await render(BrandVoiceExamplesStepComponent, { run: voiceRun(), workspaceSlug: SLUG });

      root(fixture).querySelector<HTMLButtonElement>('button[aria-label="Read Piece a"]')!.click();
      for (let i = 0; i < 3; i++) {
        fixture.detectChanges();
        await fixture.whenStable();
      }

      expect(getDocument).toHaveBeenCalledWith(SLUG, 'a');
      expect(document.body.querySelector('cp-brand-example-preview')).not.toBeNull();
      fixture.destroy();
    });

    it('says how many examples there are, and adds one in the library’s own drawer', async () => {
      const fixture = await render(BrandVoiceExamplesStepComponent, { run: voiceRun(), workspaceSlug: SLUG });

      expect(text(fixture)).toContain('You haven’t added any examples yet.');
      const upload = fixture.debugElement.query((node) => node.componentInstance instanceof BrandLibraryUploadComponent)
        .componentInstance as BrandLibraryUploadComponent;
      expect(upload.open()).toBeFalse();

      Array.from(root(fixture).querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Add an example')!
        .click();
      fixture.detectChanges();
      expect(upload.open()).toBeTrue();

      listDocuments.and.resolveTo({
        status: 'ok',
        page: {
          items: [
            {
              id: 'd1',
              title: 'Spring post',
              documentType: 'WritingSample',
              purpose: 'WritingStyle',
              status: 'Ready',
              fileName: 'a.md',
              sizeBytes: 10,
              mediaType: 'text/markdown',
            },
          ],
          nextCursor: null,
        },
      });
      upload.uploaded.emit({ id: 'd1' } as never);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(text(fixture)).toContain('You have one example.');
    });

    describe('See all your examples', () => {
      const row = {
        id: 'd1',
        title: 'Spring post',
        documentType: 'WritingSample',
        purpose: 'WritingStyle',
        status: 'Active',
        fileName: 'spring.md',
        sizeBytes: 1200,
        mediaType: 'text/markdown',
        channelKey: null,
        audience: null,
        tags: [],
        versionNumber: 1,
        extraction: { state: 'Succeeded' },
        createdAt: '2026-10-01T09:00:00Z',
        updatedAt: '2026-10-02T09:00:00Z',
      };
      const drawerText = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';
      const titleLink = () =>
        Array.from(document.body.querySelectorAll<HTMLAnchorElement>('cp-brand-library .title a')).find(
          (anchor) => anchor.textContent?.trim() === 'Spring post',
        );

      async function open() {
        searchLibrary.and.returnValue(of({ status: 'ok', page: { items: [row], nextCursor: null } }));
        const fixture = await render(BrandVoiceExamplesStepComponent, { run: voiceRun(), workspaceSlug: SLUG });
        buttonNamed(fixture, 'See all your examples')!.click();
        for (let i = 0; i < 3; i++) {
          fixture.detectChanges();
          await fixture.whenStable();
        }
        return fixture;
      }

      it('opens the brand library in a drawer, and leaves the workflow where it is', async () => {
        const fixture = await open();

        expect(linkNamed(fixture, 'See all your examples')).toBeUndefined();
        expect(drawerText()).toContain('Your examples');
        expect(titleLink()).toBeDefined();
        // The library's own page head and upload belong to its page, not to a drawer beside a step.
        expect(document.body.querySelector('cp-brand-library cp-page-head')).toBeNull();
        // The search leads, the status pills sit under it, and the narrower filters are behind one line.
        const filters = document.body.querySelector('cp-brand-library .drawer-filters')!;
        const search = filters.querySelector('cp-search-field')!;
        const pills = filters.querySelector('[cpchipgroup], .drawer-status')!;
        expect(search.compareDocumentPosition(pills) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(filters.querySelectorAll('[role="combobox"]').length).toBe(0);
        const more = document.body.querySelector<HTMLDetailsElement>('cp-brand-library details.more-filters')!;
        // Kind, evidence and text state; the channel filter joins them once the channels have loaded.
        expect(more.querySelectorAll('[role="combobox"]').length).toBe(3);
        expect(more.open).toBeFalse();
        expect(TestBed.inject(Router).url).toBe('/');
        // Read for the workspace the step was given, not for whichever route the drawer happens to sit on.
        expect(searchLibrary.calls.mostRecent().args[0]).toBe(SLUG);
        fixture.destroy();
      });

      it('reads the chosen example in the drawer, and comes back to the list', async () => {
        getDocument.and.resolveTo({
          status: 'ok',
          document: { ...row, concurrencyToken: 't', contentChecksum: 'c', archivedAt: null },
        });
        const fixture = await open();

        // A visible button on the card as well as the title, since a card is not itself a link.
        Array.from(document.body.querySelectorAll<HTMLButtonElement>('cp-brand-library button'))
          .find((button) => button.textContent?.includes('Read this example'))!
          .click();
        await fixture.whenStable();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(getDocument).toHaveBeenCalledWith(SLUG, 'd1');
        expect(drawerText()).toContain('spring.md');
        expect(TestBed.inject(Router).url).toBe('/');

        Array.from(document.body.querySelectorAll('button'))
          .find((button) => button.textContent?.includes('All your examples'))!
          .click();
        fixture.detectChanges();
        expect(document.body.querySelector('cp-brand-example-preview')).toBeNull();
        expect(document.body.querySelector<HTMLElement>('cp-brand-library')!.parentElement!.hidden).toBeFalse();
        fixture.destroy();
      });

      /** Opens the drawer on one example, read in full, and waits for it to settle. */
      async function readExample(extractionState = 'Succeeded') {
        getDocument.and.resolveTo({
          status: 'ok',
          document: {
            ...row,
            extraction: { state: extractionState },
            concurrencyToken: 't',
            contentChecksum: 'c',
            archivedAt: null,
          },
        });
        const fixture = await open();
        Array.from(document.body.querySelectorAll<HTMLButtonElement>('cp-brand-library button'))
          .find((button) => button.textContent?.includes('Read this example'))!
          .click();
        await settle(fixture);
        return fixture;
      }
      async function settle(fixture: ComponentFixture<unknown>) {
        for (let i = 0; i < 3; i++) {
          await fixture.whenStable();
          await new Promise((resolve) => setTimeout(resolve, 0));
          fixture.detectChanges();
        }
      }
      const useButton = () =>
        Array.from(document.body.querySelectorAll<HTMLButtonElement>('cp-brand-example-preview button')).find(
          (button) => button.textContent?.includes('Use in my guide'),
        );

      it('shows its versions and what points at it in the drawer, and offers no page to leave for', async () => {
        listDocumentVersions.and.resolveTo({
          status: 'ok',
          page: {
            items: [
              {
                id: 'v1',
                versionNumber: 1,
                mediaType: 'text/markdown',
                sizeBytes: 120,
                originalFileName: 'spring.md',
                contentChecksum: 'c',
                createdAt: '2026-12-01T10:00:00Z',
                isCurrent: true,
                extraction: { state: 'Succeeded' },
              },
            ],
            nextCursor: null,
          },
        });
        getUsage.and.resolveTo({
          status: 'ok',
          usage: {
            documentId: 'd1',
            versionCount: 1,
            storedBytes: 120,
            isHeld: true,
            holds: [
              {
                kind: 'StyleGuide',
                holderId: 'g1',
                holderName: 'Spring voice',
                holderVersionNumber: 2,
                sourceVersionNumber: 1,
                isApproved: true,
              },
            ],
          },
        });
        const fixture = await readExample();
        const preview = document.body.querySelector('cp-brand-example-preview')!;

        expect(preview.textContent).toContain('Version 1');
        expect(preview.textContent).toContain('Current');
        expect(preview.querySelector<HTMLAnchorElement>('a[download]')!.getAttribute('href')).toBe('/download/d1/1');
        expect(preview.textContent).toContain('Spring voice (v2) cites version 1');
        // Nothing sends the creator to another page, and nothing else opens on top of the drawer.
        expect(preview.querySelector('a[target="_blank"]')).toBeNull();
        expect(preview.textContent).not.toContain('Open its page');
        fixture.destroy();
      });

      it('uses the example in the run’s guide by citing it, and changes nothing else in it', async () => {
        const fixture = await readExample();

        useButton()!.click();
        await settle(fixture);

        expect(saveVersion).toHaveBeenCalledOnceWith(
          SLUG,
          'guide-1',
          { expectedWorkingVersionNumber: 2, sourceDocuments: { cite: [{ documentId: 'd1', versionNumber: 1 }] } },
          jasmine.any(String),
        );
        fixture.destroy();
      });

      it('says in words when the guide cannot use it, and changes nothing', async () => {
        saveVersion.and.resolveTo({ status: 'unusable_sources', sources: [] });
        const fixture = await readExample();

        useButton()!.click();
        await settle(fixture);

        expect(drawerText()).toContain('has no text we can read yet');
        fixture.destroy();
      });

      it('lets the creator type the text in for a picture, which then becomes usable', async () => {
        const extraction = (state: string, text: string | null) => ({
          versionNumber: 1,
          state,
          id: 'x1',
          ordinal: 1,
          origin: null,
          text,
          reason: text ? null : 'This is a picture, so there is no text to read.',
          isReading: false,
        });
        getExtraction.and.resolveTo({ status: 'ok', extraction: extraction('Unsupported', null) });
        correctExtraction.and.resolveTo({
          status: 'ok',
          extraction: extraction('Succeeded', 'Spring pasta, the way I make it.'),
        });
        const fixture = await readExample('Unsupported');
        expect(useButton()).toBeUndefined();

        // The way forward is on the card, not a trip to another page.
        const open = Array.from(
          document.body.querySelectorAll<HTMLButtonElement>('cp-brand-example-preview button'),
        ).find((button) => button.textContent?.includes('Type the text in yourself'))!;
        open.click();
        await settle(fixture);

        const area = document.body.querySelector<HTMLTextAreaElement>('#example-typed-text')!;
        area.value = 'Spring pasta, the way I make it.';
        area.dispatchEvent(new Event('input'));
        // Once the text is saved, the example is read again and is a text the guide can use.
        getDocument.and.resolveTo({
          status: 'ok',
          document: {
            ...row,
            extraction: { state: 'Succeeded' },
            concurrencyToken: 't',
            contentChecksum: 'c',
            archivedAt: null,
          },
        });
        Array.from(document.body.querySelectorAll<HTMLButtonElement>('cp-brand-example-preview button'))
          .find((button) => button.textContent?.includes('Save the text'))!
          .click();
        await settle(fixture);

        expect(correctExtraction).toHaveBeenCalledWith(
          SLUG,
          'd1',
          1,
          { expectedExtractionId: 'x1', text: 'Spring pasta, the way I make it.', reason: jasmine.any(String) },
          jasmine.any(String),
        );
        expect(useButton()).toBeDefined();
        fixture.destroy();
      });

      it('offers no button for an example with no text to read yet', async () => {
        const fixture = await readExample('Unsupported');

        expect(useButton()).toBeUndefined();
        expect(drawerText()).toContain('once it has text');
        fixture.destroy();
      });
    });
  });

  describe('Read your guide, and try it', () => {
    it('opens the guide editor in a drawer, without leaving the step', async () => {
      const fixture = await render(BrandVoiceGuideStepComponent, {
        run: voiceRun(),
        workspaceSlug: SLUG,
        mode: 'review',
      });

      expect(text(fixture)).toContain('Sam’s kitchen voice, version 2.');
      expect(linkNamed(fixture, 'Open your guide')).toBeUndefined();
      const button = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.includes('Open your guide'))!;
      expect(document.body.querySelector('cp-brand-guide-editor')).toBeNull();

      button.click();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(document.body.querySelector('cp-brand-guide-editor')).not.toBeNull();
      // Embedded: the drawer names the guide, so the editor draws no page head of its own.
      expect(document.body.querySelector('cp-brand-guide-editor cp-page-head')).toBeNull();
      expect(TestBed.inject(Router).url).toBe('/');
      fixture.destroy();
    });

    it('opens Test my style on the guide’s current version in a drawer, without leaving the step', async () => {
      const fixture = await render(BrandVoiceGuideStepComponent, { run: voiceRun(), workspaceSlug: SLUG, mode: 'try' });

      expect(linkNamed(fixture, 'Try it out')).toBeUndefined();
      const button = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.includes('Try it out'))!;
      expect(document.body.querySelector('cp-brand-style-test-drive')).toBeNull();

      button.click();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const drive = document.body.querySelector('cp-brand-style-test-drive')!;
      expect(drive).not.toBeNull();
      // The drawer names the page and says which version, so the page draws no head of its own and offers no way off.
      expect(drive.querySelector('cp-page-head')).toBeNull();
      expect(document.body.textContent).toContain('See what version 2 of your guide does to writing');
      expect(drive.querySelector('a[href]')).toBeNull();
      expect(TestBed.inject(Router).url).toBe('/');
      fixture.destroy();
    });

    it('says there is no guide yet when the run holds none', async () => {
      const fixture = await render(BrandVoiceGuideStepComponent, {
        run: voiceRun({ guide: false }),
        workspaceSlug: SLUG,
        mode: 'review',
      });

      expect(text(fixture)).toContain('There’s no guide yet.');
    });
  });

  describe('Switch it on', () => {
    function switchOn() {
      return render(BrandVoiceSwitchOnStepComponent, { run: voiceRun(), workspaceSlug: SLUG });
    }

    it('offers the Owner the newest approved version, and switches on only through its own confirmation', async () => {
      const fixture = await switchOn();

      expect(text(fixture)).toContain('makes version 2 of “Sam’s kitchen voice” this workspace’s voice');
      // What changes, side by side, before the button: nothing is written with now, and this will be.
      expect(text(fixture)).toContain('Not switched on yet');
      expect(text(fixture)).toContain('Writes with now');
      expect(text(fixture)).toContain('No voice yet');
      expect(text(fixture)).toContain('After switching on');
      expect(
        fixture.debugElement.query((node) => node.componentInstance instanceof BrandGuideActivateComponent),
      ).toBeNull();
      expect(port.registration()!.ready!()).toBeFalse();

      Array.from(root(fixture).querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Switch it on')!
        .click();
      fixture.detectChanges();

      const dialog = fixture.debugElement.query((node) => node.componentInstance instanceof BrandGuideActivateComponent)
        .componentInstance as BrandGuideActivateComponent;
      expect(dialog.version().versionNumber).toBe(2);
      // Nothing else holds the voice, and the request says so.
      expect(dialog.expectedActiveVersionId()).toBeNull();
    });

    it('says which voice it replaces, and quotes it on the request, when another guide holds the voice', async () => {
      getActive.and.resolveTo({
        status: 'found',
        voice: { guideId: 'guide-0', displayName: 'Old house voice', versionId: 'gv-old', versionNumber: 4 },
      });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('It replaces “Old house voice”');
      expect(text(fixture)).toContain('Writes with nowOld house voice');
      Array.from(root(fixture).querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Switch it on')!
        .click();
      fixture.detectChanges();

      const dialog = fixture.debugElement.query((node) => node.componentInstance instanceof BrandGuideActivateComponent)
        .componentInstance as BrandGuideActivateComponent;
      expect(dialog.expectedActiveVersionId()).toBe('gv-old');
      expect(dialog.expectedActiveVersionNumber()).toBe(4);
    });

    it('offers nothing for an archived guide', async () => {
      getDetail.and.resolveTo({ status: 'ok', guide: guide({ isArchived: true }) });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('is archived, so it can’t be switched on');
      expect(
        Array.from(root(fixture).querySelectorAll('button')).some(
          (button) => button.textContent?.trim() === 'Switch it on',
        ),
      ).toBeFalse();
    });

    it('finds an approved version past the first page of the history', async () => {
      listVersions.and.returnValues(
        Promise.resolve({ status: 'ok', page: { items: [versionRow(3, 'Draft')], nextCursor: 'next' } }),
        Promise.resolve({ status: 'ok', page: { items: [versionRow(2, 'Approved')], nextCursor: null } }),
      );
      const fixture = await switchOn();

      expect(text(fixture)).toContain('makes version 2 of');
    });

    it('says the guide could not be read, rather than calling it unapproved, when its history cannot be', async () => {
      listVersions.and.resolveTo({ status: 'unavailable' });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('couldn’t be read just now');
      expect(text(fixture)).not.toContain('hasn’t been approved');
    });

    it('is done only when the server reads the guide as switched on', async () => {
      const fixture = await switchOn();
      Array.from(root(fixture).querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Switch it on')!
        .click();
      fixture.detectChanges();
      const dialog = fixture.debugElement.query((node) => node.componentInstance instanceof BrandGuideActivateComponent)
        .componentInstance as BrandGuideActivateComponent;

      getDetail.and.resolveTo({ status: 'ok', guide: guide({ activeVersionId: 'gv-2', activeVersionNumber: 2 }) });
      dialog.activated.emit({} as never);
      for (let i = 0; i < 3; i++) {
        await fixture.whenStable();
        fixture.detectChanges();
      }

      expect(port.registration()!.ready!()).toBeTrue();
      expect(text(fixture)).toContain('is switched on');
      expect(text(fixture)).toContain('Switched on');
      expect(text(fixture)).toContain('This workspace writes with');
      expect(focusStep).toHaveBeenCalled();
    });

    it('tells anyone but the Owner who switches a voice on, and offers them nothing to press', async () => {
      role = 'Editor';
      const fixture = await switchOn();

      expect(text(fixture)).toContain('The workspace Owner switches a voice on.');
      expect(
        Array.from(root(fixture).querySelectorAll('button')).some(
          (button) => button.textContent?.trim() === 'Switch it on',
        ),
      ).toBeFalse();
    });

    it('says plainly when no version is approved, and offers nothing to switch on yet', async () => {
      listVersions.and.resolveTo({ status: 'ok', page: { items: [versionRow(1, 'Draft')], nextCursor: null } });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('hasn’t been approved yet');
      expect(buttonNamed(fixture, 'Switch it on')).toBeUndefined();
    });

    it('offers one button that approves the newest version and switches it on, and approves nothing before it is confirmed', async () => {
      listVersions.and.resolveTo({ status: 'ok', page: { items: [versionRow(1, 'Draft')], nextCursor: null } });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('hasn’t been approved yet. Switching on approves it');
      expect(buttonNamed(fixture, 'Switch it on')).toBeUndefined();
      expect(buttonNamed(fixture, 'Approve version 1')).toBeUndefined();

      buttonNamed(fixture, 'Approve and switch on')!.click();
      fixture.detectChanges();

      // The one confirmation, for the draft version. Nothing is written until it is pressed.
      const dialog = fixture.debugElement.query((node) => node.componentInstance instanceof BrandGuideActivateComponent)
        .componentInstance as BrandGuideActivateComponent;
      expect(dialog.version().versionNumber).toBe(1);
      expect(dialog.willApprove()).toBeTrue();
      expect(approve).not.toHaveBeenCalled();
    });

    it('does not offer to approve a version whose examples have since changed', async () => {
      listVersions.and.resolveTo({
        status: 'ok',
        page: { items: [versionRow(1, 'Draft', { staleSourceCount: 1 })], nextCursor: null },
      });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('hasn’t been approved yet');
      expect(buttonNamed(fixture, 'Approve and switch on')).toBeUndefined();
    });

    it('does not offer anyone but the Owner the approval', async () => {
      role = 'Editor';
      listVersions.and.resolveTo({ status: 'ok', page: { items: [versionRow(1, 'Draft')], nextCursor: null } });
      const fixture = await switchOn();

      expect(buttonNamed(fixture, 'Approve and switch on')).toBeUndefined();
    });

    it('never offers a version whose examples have since changed', async () => {
      listVersions.and.resolveTo({
        status: 'ok',
        page: {
          items: [versionRow(2, 'Approved', { staleSourceCount: 1 }), versionRow(1, 'Approved')],
          nextCursor: null,
        },
      });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('makes version 1 of');
    });

    it('says the voice is on, with nothing to do, when it already is', async () => {
      getDetail.and.resolveTo({ status: 'ok', guide: guide({ activeVersionId: 'gv-2', activeVersionNumber: 2 }) });
      const fixture = await switchOn();

      expect(text(fixture)).toContain('is switched on. Continue to finish.');
      expect(port.registration()!.ready!()).toBeTrue();
    });
  });

  // AU.7: what is on its way is drawn as lines and said once, from a status that is always there.
  describe('while something is read', () => {
    const never = () => new Promise<never>(() => undefined);
    const statuses = <T>(fixture: ComponentFixture<T>) =>
      Array.from(root(fixture).querySelectorAll('p.cp-sr-only[role="status"]')).map((each) => each.textContent!.trim());
    const shown = <T>(fixture: ComponentFixture<T>, sentence: string) =>
      Array.from(root(fixture).querySelectorAll('p:not(.cp-sr-only)')).some((each) =>
        each.textContent?.includes(sentence),
      );
    const busy = <T>(fixture: ComponentFixture<T>) => root(fixture).querySelector('[aria-busy="true"] cp-skeleton');

    const cases: readonly [string, () => void, () => Promise<ComponentFixture<unknown>>, string][] = [
      [
        'finding the setup',
        () => getSession.and.returnValue(never()),
        () => render(BrandVoiceSetupStepComponent, { run: voiceRun({ guide: false }), workspaceSlug: SLUG }),
        'Finding your setup…',
      ],
      [
        'counting the examples',
        () => listDocuments.and.returnValue(never()),
        () => render(BrandVoiceExamplesStepComponent, { run: voiceRun(), workspaceSlug: SLUG }),
        'Counting your examples…',
      ],
      [
        'reading the guide to review',
        () => getDetail.and.returnValue(never()),
        () => render(BrandVoiceGuideStepComponent, { run: voiceRun(), workspaceSlug: SLUG, mode: 'review' }),
        'Reading your guide…',
      ],
      [
        'reading the guide to switch on',
        () => getDetail.and.returnValue(never()),
        () => render(BrandVoiceSwitchOnStepComponent, { run: voiceRun(), workspaceSlug: SLUG }),
        'Reading your guide…',
      ],
    ];

    for (const [what, hold, mount, sentence] of cases) {
      it(`draws lines while ${what}, says it once, and empties the status once it is read`, async () => {
        hold();
        const held = await mount();
        // The step's own status; the library's upload dialog the examples step holds may keep one of its own.
        expect(statuses(held)).toContain(sentence);
        expect(busy(held)).not.toBeNull();
        expect(shown(held, sentence)).toBeFalse();
        held.destroy();

        TestBed.resetTestingModule();
        configure();
        const read = await mount();
        expect(statuses(read).every((each) => each === '')).toBeTrue();
        expect(busy(read)).toBeNull();
      });
    }

    it('draws a line where the switch will be while who the creator is here is read, said by the step’s one status', async () => {
      memberships.set({ status: 'loading' });
      const fixture = await render(BrandVoiceSwitchOnStepComponent, { run: voiceRun(), workspaceSlug: SLUG });

      expect(statuses(fixture)).toEqual(['Checking who can switch it on…']);
      expect(busy(fixture)).not.toBeNull();
      expect(shown(fixture, 'Checking who can switch it on…')).toBeFalse();
    });
  });
});
