import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Observable, of } from 'rxjs';

import { MyWorkspaceMembership, WorkspaceRole } from '../../models/auth.models';
import { AiProposalStatus } from '../../models/ai-proposal.models';
import { RequestRecipeReviewRequest } from '../../models/recipe-review.models';
import { RecipeReviewService, RequestReviewOutcome, WatchReviewOutcome } from '../../services/recipe-review.service';
import { AiAllowanceState, AiUsageService, AllowanceFigures } from '../../services/ai-usage.service';
import { MyMembershipsState, WorkspaceMembershipService } from '../../services/workspace-membership.service';
import { RequestRecipeRevisionRequest } from '../../models/recipe-revision.models';
import { RecipeRevisionService, RequestRevisionOutcome } from '../../services/recipe-revision.service';
import { RecipeReviewRequestComponent, goalFromFindings } from './recipe-review-request.component';

const REQUEST_ID = 'op-review-1';
const VERSION_ID = 'v-1';

function operation(
  proposal: AiProposalStatus['proposal'] = null,
  status: AiProposalStatus['status'] = 'Requested',
): AiProposalStatus {
  return {
    aiProposalRequestId: REQUEST_ID,
    status,
    taskType: 'RecipeReview',
    scope: 'Advisory',
    sourceVersionId: VERSION_ID,
    requestedAt: '2026-09-28T14:02:00Z',
    statusChangedAt: '2026-09-28T14:02:00Z',
    failureCategory: null,
    proposal,
  };
}

function membership(role: WorkspaceRole): MyWorkspaceMembership {
  return {
    workspaceId: 'w1',
    workspaceSlug: 'cozy-fall',
    workspaceName: 'Cozy Fall',
    membershipId: 'm1',
    role,
    status: 'Active',
  };
}

class StubMembershipService {
  readonly state = signal<MyMembershipsState>({ status: 'ready', memberships: [membership('Contributor')] });
  ensureLoaded(): Promise<void> {
    return Promise.resolve();
  }
}

class StubReviewService {
  outcome: RequestReviewOutcome = { status: 'accepted', operation: operation(), replayed: false };
  watchOutcome: WatchReviewOutcome = { status: 'found', operation: operation(null, 'Proposed') };
  calls: { request: RequestRecipeReviewRequest; key: string }[] = [];

  requestReview(
    _slug: string,
    _recipeId: string,
    request: RequestRecipeReviewRequest,
    key: string,
  ): Promise<RequestReviewOutcome> {
    this.calls.push({ request, key });
    return Promise.resolve(this.outcome);
  }

  watchStatus(): Observable<WatchReviewOutcome> {
    return of(this.watchOutcome);
  }
}

class StubRevisionService {
  outcome: RequestRevisionOutcome = { status: 'task_not_enabled' };
  calls: { request: RequestRecipeRevisionRequest; key: string }[] = [];

  requestRevision(
    _slug: string,
    _recipeId: string,
    request: RequestRecipeRevisionRequest,
    key: string,
  ): Promise<RequestRevisionOutcome> {
    this.calls.push({ request, key });
    return Promise.resolve(this.outcome);
  }
}

function finding(id: string, summary: string): NonNullable<AiProposalStatus['proposal']>['changes'][number] {
  return {
    changeId: 'c-' + id,
    changeKind: 'Add',
    targetKind: 'RecipeReviewFinding',
    targetId: id,
    fieldName: null,
    beforeValue: null,
    afterValue: summary,
    proposedPosition: 0,
    disposition: 'Pending',
  };
}

function reviewed(...changes: NonNullable<AiProposalStatus['proposal']>['changes']): AiProposalStatus {
  return operation(
    {
      proposalId: 'p1',
      outputSchemaVersion: 'recipe.review.v1',
      promptTemplateId: 'recipe.review',
      promptTemplateVersion: '1.1.0',
      promptTemplateBodyChecksum: 'sha256:abc',
      providerName: 'test-provider',
      modelName: 'test-model',
      createdAt: '2026-09-28T14:02:00Z',
      changes,
      warnings: [],
    },
    'Proposed',
  );
}

/** Stands in for the real allowance read so a screen's at-limit behaviour is driven, not mocked out. */
class StubUsageService {
  readonly allowance = signal<AiAllowanceState>({ kind: 'unknown' });
  refreshes = 0;

  refresh(): Promise<void> {
    this.refreshes += 1;
    return Promise.resolve();
  }

  ensureLoaded(): Promise<void> {
    return Promise.resolve();
  }
}

function figures(remaining: number): AllowanceFigures {
  return {
    unit: 'Credits',
    allowance: 1000,
    remaining,
    consumed: 1000 - remaining,
    carriedOver: 0,
    periodLength: 'Monthly',
    resetsAt: '2026-04-01T00:00:00+01:00',
    timeZoneId: 'Europe/London',
    usedPercent: Math.round(((1000 - remaining) / 1000) * 100),
    packRemaining: 0,
  };
}

describe('RecipeReviewRequestComponent', () => {
  let service: StubReviewService;
  let memberships: StubMembershipService;
  let usage: StubUsageService;
  let revisions: StubRevisionService;
  let fixture: ComponentFixture<RecipeReviewRequestComponent>;

  beforeEach(() => {
    service = new StubReviewService();
    memberships = new StubMembershipService();
    usage = new StubUsageService();
    revisions = new StubRevisionService();
  });

  function render(role: WorkspaceRole = 'Contributor', inputs: Record<string, unknown> = {}): HTMLElement {
    memberships.state.set({ status: 'ready', memberships: [membership(role)] });

    TestBed.configureTestingModule({
      providers: [
        { provide: RecipeReviewService, useValue: service },
        { provide: WorkspaceMembershipService, useValue: memberships },
        { provide: AiUsageService, useValue: usage },
        { provide: RecipeRevisionService, useValue: revisions },
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    fixture = TestBed.createComponent(RecipeReviewRequestComponent);
    fixture.componentRef.setInput('workspaceSlug', 'cozy-fall');
    fixture.componentRef.setInput('recipeId', 'r1');
    fixture.componentRef.setInput('currentVersionId', VERSION_ID);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    settle();

    return fixture.nativeElement as HTMLElement;
  }

  function settle(): void {
    tick(0);
    fixture.detectChanges();
  }

  function element(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function buttonWith(label: string): HTMLButtonElement {
    const match = Array.from(element().querySelectorAll('button')).find((button) =>
      (button.textContent ?? '').includes(label),
    );
    if (!match) throw new Error(`no button containing "${label}"`);
    return match as HTMLButtonElement;
  }

  // aria-disabled rather than the native attribute, so a disabled button never drops focus mid-press.
  function isDisabled(label: string): boolean {
    return buttonWith(label).getAttribute('aria-disabled') === 'true';
  }

  // ---- the one control ---------------------------------------------------------------------------------

  it('offers nothing to choose — one control, and it asks', fakeAsync(() => {
    render();

    expect(element().querySelectorAll('input, select, textarea').length).toBe(0);
    expect(isDisabled('Review this recipe')).toBe(false);
  }));

  it('never says anything has been changed', fakeAsync(() => {
    render();

    expect(element().textContent).not.toContain('has been changed');
    expect(element().textContent).not.toContain('has been updated');
  }));

  it('sends the pinned version and an idempotency key', fakeAsync(() => {
    render();

    buttonWith('Review this recipe').click();
    settle();

    expect(service.calls.length).toBe(1);
    expect(service.calls[0].request.sourceVersionId).toBe(VERSION_ID);
    expect(service.calls[0].key).toBeTruthy();
  }));

  // ---- handing over to the advisory results ------------------------------------------------------------

  it('hands the accepted request to the advisory results, read-only', fakeAsync(() => {
    service.watchOutcome = {
      status: 'found',
      operation: operation(
        {
          proposalId: 'p1',
          outputSchemaVersion: 'recipe.review.v1',
          promptTemplateId: 'recipe.review',
          promptTemplateVersion: '1.0.0',
          promptTemplateBodyChecksum: 'sha256:abc',
          providerName: 'test-provider',
          modelName: 'test-model',
          createdAt: '2026-09-28T14:02:00Z',
          changes: [
            {
              changeId: 'a1',
              changeKind: 'Add',
              targetKind: 'RecipeReviewFinding',
              targetId: 't1',
              fieldName: null,
              beforeValue: null,
              afterValue: 'No yield is stated.',
              proposedPosition: 0,
              disposition: 'Pending',
            },
          ],
          warnings: [],
        },
        'Proposed',
      ),
    };
    render();

    buttonWith('Review this recipe').click();
    settle();

    expect(fixture.componentInstance.requestId()).toBe(REQUEST_ID);
    expect(fixture.componentInstance.state()).toBe('watching');
    expect(element().querySelector('cp-ai-advisory-results')).not.toBeNull();
    expect(element().querySelector('input[type="checkbox"]')).toBeNull();
  }));

  it('can be reset to review again', fakeAsync(() => {
    render();
    buttonWith('Review this recipe').click();
    settle();

    buttonWith('Review again').click();
    settle();

    expect(fixture.componentInstance.requestId()).toBeNull();
    expect(fixture.componentInstance.state()).toBe('idle');
  }));

  // ---- refusals -----------------------------------------------------------------------------------------

  it('explains a stale version in terms of what to do about it', fakeAsync(() => {
    service.outcome = { status: 'source_version_invalid' };
    render();

    buttonWith('Review this recipe').click();
    settle();

    expect(element().querySelector('[role="alert"]')?.textContent).toContain('Reload it and ask again');
  }));

  it('explains a task nobody switched on', fakeAsync(() => {
    service.outcome = { status: 'task_not_enabled' };
    render();

    buttonWith('Review this recipe').click();
    settle();

    expect(element().querySelector('[role="alert"]')?.textContent).toContain('not switched on');
  }));

  it('reports a server it could not reach', fakeAsync(() => {
    service.outcome = { status: 'unavailable' };
    render();

    buttonWith('Review this recipe').click();
    settle();

    expect(element().querySelector('[role="alert"]')?.textContent).toContain("Couldn't reach the server");
  }));

  // ---- role -----------------------------------------------------------------------------------------------

  it('refuses a viewer before they can ask', fakeAsync(() => {
    render('Viewer');

    expect(fixture.componentInstance.state()).toBe('forbidden');
    expect(element().querySelector('.review-blocked[role="status"]')?.textContent).toContain('cannot ask for a review');
    expect(service.calls.length).toBe(0);
  }));

  // ---- the version this reads ------------------------------------------------------------------------

  it('says nothing about unsaved edits when the editor has none', fakeAsync(() => {
    render();

    expect(element().querySelector('.review-caveat')).toBeNull();
  }));

  it('says the request works from the last saved version while the editor is dirty', fakeAsync(() => {
    render();

    fixture.componentRef.setInput('editorIsDirty', true);
    settle();

    const caveat = element().querySelector('.review-caveat');
    expect(caveat).not.toBeNull();
    expect(caveat?.textContent).toContain("Unsaved edits aren't included");
    expect(caveat?.querySelector('cp-status-pill')).not.toBeNull();
  }));

  // ---- the allowance ------------------------------------------------------------------------------------

  it('warns before the limit without taking the action away', fakeAsync(() => {
    usage.allowance.set({ kind: 'nearly-spent', period: figures(120) });
    render();

    expect(element().querySelector('cp-ai-allowance-notice')?.textContent).toContain('nearly spent');
    expect(isDisabled('Review this recipe')).toBe(false);
  }));

  /**
   * At the limit: the action goes, and the reason goes with it. A disabled button on its own tells a creator
   * nothing about why or what to do next.
   */
  it('withdraws the action when the allowance is spent, and says why', fakeAsync(() => {
    usage.allowance.set({ kind: 'exhausted', period: figures(0) });
    render();

    const notice = element().querySelector('cp-ai-allowance-notice');
    expect(isDisabled('Review this recipe')).toBe(true);
    expect(notice?.textContent).toContain('spent');
    expect(notice?.textContent).toContain('April');
  }));

  it('withdraws the action for a suspended account, and promises no reset', fakeAsync(() => {
    usage.allowance.set({ kind: 'suspended', period: figures(900) });
    render();

    const notice = element().querySelector('cp-ai-allowance-notice');
    expect(isDisabled('Review this recipe')).toBe(true);
    expect(notice?.textContent).toContain('switched off');
    expect(notice?.textContent).not.toContain('April');
  }));

  /**
   * <strong>Never disabled on ignorance.</strong> A first read still in flight, or figures we are no longer
   * sure of, must not lock a creator out of AI — the server is the authority and refuses properly on its own.
   */
  it('leaves the action available when the allowance is unknown or stale', fakeAsync(() => {
    usage.allowance.set({ kind: 'unknown' });
    render();
    expect(isDisabled('Review this recipe')).toBe(false);
    expect(element().querySelector('cp-ai-allowance-notice')?.textContent?.trim()).toBe('');

    usage.allowance.set({ kind: 'degraded', period: figures(0) });
    settle();
    expect(isDisabled('Review this recipe')).toBe(false);
  }));

  /**
   * The failure this prompt exists to end: before now the outcome fell through the switch, the button
   * re-enabled, and the creator was told nothing at all.
   */
  it('states a refusal rather than failing the submit in silence', fakeAsync(() => {
    service.outcome = {
      status: 'quota_exhausted',
      unit: 'Credits',
      allowance: 1000,
      remaining: 5,
      required: 20,
      resetsAt: '2026-04-01T00:00:00+01:00',
    };
    render();

    buttonWith('Review this recipe').click();
    settle();

    const notice = element().querySelector('cp-ai-allowance-notice');
    expect(notice?.textContent).toContain('20 AI credits');
    expect(notice?.querySelector('[role="alert"]')).not.toBeNull();

    // And the balance is re-read, because a refusal is the most current thing anyone has said about it.
    expect(usage.refreshes).toBe(1);
  }));

  it('states a refusal for a suspended account in its own words', fakeAsync(() => {
    service.outcome = { status: 'account_suspended', unit: 'Credits' };
    render();

    buttonWith('Review this recipe').click();
    settle();

    expect(element().querySelector('cp-ai-allowance-notice')?.textContent).toContain('switched off');
  }));

  /** A refused request leaves the screen exactly as it was, so nothing has to be set up again. */
  it('keeps the request intact after a refusal', fakeAsync(() => {
    service.outcome = { status: 'account_suspended', unit: 'Credits' };
    render();

    buttonWith('Review this recipe').click();
    settle();

    // The control is still there, still asking the same thing, with no results claimed.
    expect(buttonWith('Review this recipe')).not.toBeNull();
    expect(element().querySelector('cp-ai-advisory-results')).toBeNull();
    expect(service.calls.length).toBe(1);
    expect(service.calls[0].request.sourceVersionId).toBe(VERSION_ID);
  }));

  // ---- from findings to suggested changes (13A.15) --------------------------------------------------------

  it('offers no picking on the recipe page, where a review stays advice', fakeAsync(() => {
    service.watchOutcome = { status: 'found', operation: reviewed(finding('t1', 'No yield is stated.')) };
    render();
    buttonWith('Review this recipe').click();
    settle();

    expect(element().querySelector('cp-checkbox')).toBeNull();
    expect(element().textContent).not.toContain('Suggest changes for');
  }));

  it('lets findings be picked, and asks for one whole-recipe revision naming only those', fakeAsync(() => {
    service.watchOutcome = {
      status: 'found',
      operation: reviewed(finding('t1', 'No yield is stated.'), finding('t2', 'Step 2 has no cue for doneness.')),
    };
    render('Contributor', { offerFixes: true });
    buttonWith('Review this recipe').click();
    settle();

    const boxes = element().querySelectorAll<HTMLInputElement>('cp-checkbox input[type="checkbox"]');
    expect(boxes.length).toBe(2);
    expect(buttonWith('Suggest changes for').getAttribute('aria-disabled')).toBe('true');

    boxes[1].click();
    settle();
    expect(element().textContent).toContain('1 of 2 picked.');

    buttonWith('Suggest changes for this finding').click();
    settle();
    settle();

    expect(revisions.calls.length).toBe(1);
    expect(revisions.calls[0].request.scope).toBe('WholeRecipe');
    expect(revisions.calls[0].request.sourceVersionId).toBe(VERSION_ID);
    expect(revisions.calls[0].request.goal).toContain('Step 2 has no cue for doneness.');
    expect(revisions.calls[0].request.goal).not.toContain('No yield is stated.');
    expect(element().querySelector('cp-recipe-revision-request')).not.toBeNull();
    expect(element().querySelector('cp-checkbox')).toBeNull();
  }));

  it('goes back to picking without asking again', fakeAsync(() => {
    service.watchOutcome = { status: 'found', operation: reviewed(finding('t1', 'No yield is stated.')) };
    render('Contributor', { offerFixes: true });
    buttonWith('Review this recipe').click();
    settle();
    buttonWith('Pick all').click();
    settle();
    buttonWith('Suggest changes for this finding').click();
    settle();

    buttonWith('Pick different findings').click();
    settle();

    expect(element().querySelector('cp-recipe-revision-request')).toBeNull();
    expect(element().querySelectorAll('cp-checkbox').length).toBe(1);
    expect(revisions.calls.length).toBe(1);
  }));

  // ---- the findings in a drawer (the workflow's "Check it over") -----------------------------------------------

  describe('with the findings in a drawer', () => {
    const TWO = (): AiProposalStatus =>
      reviewed(finding('t1', 'No yield is stated.'), finding('t2', 'Step 2 has no cue for doneness.'));

    /** An open drawer moves its content to <body>, so what is in it is found from the document. */
    function inDrawer(selector: string): NodeListOf<HTMLElement> {
      return document.body.querySelectorAll<HTMLElement>(selector);
    }

    function drawerButton(label: string): HTMLButtonElement {
      const match = Array.from(document.body.querySelectorAll('button')).find((button) =>
        (button.textContent ?? '').includes(label),
      );
      if (!match) throw new Error(`no button containing "${label}"`);
      return match as HTMLButtonElement;
    }

    function asked(): void {
      service.watchOutcome = { status: 'found', operation: TWO() };
      render('Contributor', { offerFixes: true, findingsInDrawer: true });
      buttonWith('Review this recipe').click();
      settle();
    }

    it('opens the findings in a drawer as soon as the review is accepted, and keeps them off the page', fakeAsync(() => {
      asked();

      expect(inDrawer('cp-checkbox').length).toBe(2);
      expect(element().querySelector('cp-checkbox')).toBeNull();
      expect(document.body.textContent).toContain('0 of 2 picked.');
      expect(drawerButton('Suggest changes for').getAttribute('aria-disabled')).toBe('true');
    }));

    it('asks for the fixes on the page: the drawer closes and the suggestions come back under the review', fakeAsync(() => {
      asked();

      inDrawer('cp-checkbox input[type="checkbox"]')[1].click();
      settle();
      drawerButton('Suggest changes for this finding').click();
      settle();
      settle();

      expect(inDrawer('cp-checkbox').length).toBe(0);
      expect(element().querySelector('cp-recipe-revision-request')).not.toBeNull();
      expect(revisions.calls.length).toBe(1);
      expect(revisions.calls[0].request.goal).toContain('Step 2 has no cue for doneness.');
      expect(revisions.calls[0].request.goal).not.toContain('No yield is stated.');
      // Focus goes to the suggestions' heading, not to a button the drawer took with it.
      expect(document.activeElement?.id).toBe('cp-revision-heading');
    }));

    it('says where the review is when the drawer is closed, and opens again from that line', fakeAsync(() => {
      asked();

      document.body.querySelector<HTMLButtonElement>('[aria-label="Close findings"]')!.click();
      settle();

      expect(inDrawer('cp-checkbox').length).toBe(0);
      const line = element().querySelector('.review-findings-line');
      expect(line?.textContent).toContain('2 findings are ready to read.');

      buttonWith('Show findings').click();
      settle();
      expect(inDrawer('cp-checkbox').length).toBe(2);
    }));

    it('opens the findings again to pick different ones', fakeAsync(() => {
      asked();
      drawerButton('Pick all').click();
      settle();
      drawerButton('Suggest changes for these 2 findings').click();
      settle();
      settle();

      buttonWith('Pick different findings').click();
      settle();

      expect(element().querySelector('cp-recipe-revision-request')).toBeNull();
      expect(inDrawer('cp-checkbox').length).toBe(2);
    }));

    it('clears the review from the drawer, and puts the creator back on the button that asks', fakeAsync(() => {
      asked();

      drawerButton('Review again').click();
      settle();

      expect(inDrawer('cp-checkbox').length).toBe(0);
      expect(buttonWith('Review this recipe')).toBeTruthy();
      expect(document.activeElement).toBe(buttonWith('Review this recipe'));
    }));

    it('never opens for a request that was refused', fakeAsync(() => {
      service.outcome = { status: 'task_not_enabled' };
      render('Contributor', { offerFixes: true, findingsInDrawer: true });

      buttonWith('Review this recipe').click();
      settle();

      expect(inDrawer('cp-drawer').length).toBe(0);
      expect(element().textContent).toContain('not switched on');
    }));

    it('leaves the recipe page alone: with the drawer off the findings stay inline', fakeAsync(() => {
      service.watchOutcome = { status: 'found', operation: TWO() };
      render('Contributor', { offerFixes: true });
      buttonWith('Review this recipe').click();
      settle();

      expect(element().querySelectorAll('cp-checkbox').length).toBe(2);
      expect(element().querySelector('.review-findings-line')).toBeNull();
    }));
  });
});

describe('goalFromFindings', () => {
  it('lists each picked finding on its own line under one instruction', () => {
    const made = goalFromFindings([
      { targetId: 'a', summary: 'No yield is stated.' },
      { targetId: 'b', summary: ' Step 2 is vague. ' },
    ]);

    expect(made.goal).toContain('\n- No yield is stated.\n- Step 2 is vague.');
    expect(made.included).toBe(2);
    expect(made.leftOut).toBe(0);
  });

  it('leaves out whole findings that would not fit, and counts them, rather than cutting one short', () => {
    const long = 'x'.repeat(120);
    const made = goalFromFindings(
      [1, 2, 3, 4, 5].map((n) => ({ targetId: String(n), summary: long })),
      400,
    );

    expect(made.goal.length).toBeLessThanOrEqual(400);
    expect(made.included).toBe(2);
    expect(made.leftOut).toBe(3);
    expect(made.goal.endsWith(long)).toBeTrue();
  });
});
