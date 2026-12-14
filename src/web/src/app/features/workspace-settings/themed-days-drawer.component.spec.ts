import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ConfirmRequest, ConfirmService } from '../../core/confirm.service';
import { WeeklyTheme } from '../../models/weekly-theme.models';
import { WeeklyThemesService } from '../../services/weekly-themes.service';
import { WorkspaceSettingsService } from '../../services/workspace-settings.service';
import { ThemedDaysDrawerComponent } from './themed-days-drawer.component';

const MONDAY: WeeklyTheme = {
  day: 'Monday',
  key: 'meat-free-monday',
  displayName: 'Meat-free Monday',
  description: 'No meat.',
  standingNotes: null,
  retiredAt: null,
  revision: 1,
};

@Component({
  imports: [ThemedDaysDrawerComponent],
  template: `<cp-themed-days-drawer
    workspaceSlug="sams-kitchen"
    [open]="open()"
    (closed)="closes = closes + 1; open.set(false)"
  />`,
})
class HostComponent {
  readonly open = signal(true);
  closes = 0;
}

describe('ThemedDaysDrawerComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let asked: ConfirmRequest[];
  let answer: boolean;
  let slugsRead: string[];

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function mount(open = true): Promise<void> {
    fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.open.set(open);
    await settle();
  }

  const nameField = (): HTMLInputElement => document.querySelector<HTMLInputElement>('#themed-day-monday-displayName')!;
  const done = (): HTMLButtonElement =>
    Array.from(document.querySelectorAll('button')).find((each) => each.textContent?.trim() === 'Done')!;

  beforeEach(() => {
    asked = [];
    answer = true;
    slugsRead = [];

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: WeeklyThemesService,
          useValue: {
            getWeek: (slug: string) => {
              slugsRead.push(slug);
              return Promise.resolve({ status: 'found', themes: [MONDAY] });
            },
          },
        },
        {
          provide: WorkspaceSettingsService,
          useValue: {
            get: () =>
              Promise.resolve({
                status: 'found',
                workspace: { workspaceId: 'w1', name: "Sam's Kitchen", slug: 'sams-kitchen', role: 'Owner' },
              }),
          },
        },
        {
          provide: ConfirmService,
          useValue: {
            confirm: (request: ConfirmRequest) => {
              asked.push(request);
              return Promise.resolve(answer);
            },
          },
        },
      ],
    });
  });

  afterEach(() => fixture.destroy());

  it('reads the week of the workspace it was given, with no route to take it from, and draws the form alone', async () => {
    await mount();

    expect(slugsRead).toEqual(['sams-kitchen']);
    expect(document.body.textContent).toContain('Themed days');
    // The drawer has the heading and the way back, so the page's head, its h1 and its back link are not drawn twice.
    expect(document.querySelector('cp-themed-days cp-page-head')).toBeNull();
    expect(document.querySelector('cp-themed-days h1')).toBeNull();
    expect(nameField().value).toBe('Meat-free Monday');
  });

  it('reads nothing while closed', async () => {
    await mount(false);

    expect(slugsRead).toEqual([]);
    expect(document.querySelector('cp-themed-days')).toBeNull();
  });

  it('closes at once from Done when nothing was edited, and asks nothing', async () => {
    await mount();

    done().click();
    await settle();

    expect(fixture.componentInstance.closes).toBe(1);
    expect(asked).toEqual([]);
  });

  it('confirms before closing over unsaved edits, and stays open and keeps them when the creator says keep editing', async () => {
    await mount();
    nameField().value = 'Soup Monday';
    nameField().dispatchEvent(new Event('input'));
    await settle();

    answer = false;
    done().click();
    await settle();

    expect(asked.length).toBe(1);
    expect(fixture.componentInstance.closes).toBe(0);
    expect(nameField().value).toBe('Soup Monday');

    answer = true;
    done().click();
    await settle();

    expect(fixture.componentInstance.closes).toBe(1);
  });
});
