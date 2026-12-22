import { Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';

import { DamCreatedAsset } from '../../models/dam-asset.models';
import {
  DamAssetService,
  DamAssetUploadDetails,
  DamAssetUploadEvent,
  DamAssetUploadFailure,
} from '../../services/dam-asset.service';
import { DamAssetUploadComponent } from './dam-asset-upload.component';

function created(id = 'a1'): DamCreatedAsset {
  return {
    id,
    title: 'Plum tart',
    currentVersionNumber: 1,
    mediaType: 'image/png',
    width: 800,
    height: 600,
    sizeBytes: 1234,
    sourceGeneratedImageId: null,
    promptRecordId: null,
    recipeId: null,
    createdAt: '2026-10-10T12:00:00+00:00',
  } as DamCreatedAsset;
}

@Component({
  standalone: true,
  imports: [DamAssetUploadComponent],
  template: `
    <cp-dam-asset-upload
      [open]="open()"
      workspaceSlug="cozy-fall"
      (uploaded)="uploaded.push($event)"
      (cancelled)="cancels = cancels + 1"
      (closed)="onClosed()"
    />
  `,
})
class HostComponent {
  readonly open = signal(true);
  readonly uploaded: DamCreatedAsset[] = [];
  cancels = 0;
  closes = 0;

  onClosed(): void {
    this.closes += 1;
    this.open.set(false);
  }
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('DamAssetUploadComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let spy: jasmine.Spy<
    (slug: string, file: File, details: DamAssetUploadDetails, key: string) => Observable<DamAssetUploadEvent>
  >;
  let uploads: Subject<DamAssetUploadEvent>[];

  function root(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function text(): string {
    return root().textContent ?? '';
  }

  function button(label: string): HTMLButtonElement {
    const match = Array.from(root().querySelectorAll('button')).find((each) =>
      each.textContent?.trim().startsWith(label),
    );
    if (!match) throw new Error(`no button labelled "${label}"`);
    return match;
  }

  function fileOf(name: string, size = 9): File {
    const file = new File(['x'], name, { type: 'image/png' });
    // A real 33 MB buffer is not needed to exercise a size check: the component reads `size`.
    Object.defineProperty(file, 'size', { value: size });

    return file;
  }

  function chooseFile(file: File): void {
    const input = root().querySelector('input[type="file"]') as HTMLInputElement;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  }

  function type(selector: string, value: string): void {
    const field = root().querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      await delay(0);
      fixture.detectChanges();
    }
  }

  async function fill(title = 'Plum tart', altText = ''): Promise<File> {
    const file = fileOf('IMG_0042.png');
    chooseFile(file);
    type('#cp-dam-upload-title-field', title);
    if (altText !== '') type('#cp-dam-upload-alt-field', altText);
    await settle();

    return file;
  }

  async function finishWith(event: DamAssetUploadEvent): Promise<void> {
    uploads[uploads.length - 1].next(event);
    await settle();
  }

  function failed(reason: DamAssetUploadFailure, fieldErrors: Record<string, string[]> = {}): DamAssetUploadEvent {
    return { kind: 'done', outcome: { status: 'failed', reason, fieldErrors } };
  }

  beforeEach(async () => {
    uploads = [];
    spy = jasmine.createSpy('upload').and.callFake(() => {
      const upload = new Subject<DamAssetUploadEvent>();
      uploads.push(upload);

      return upload;
    });

    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [{ provide: DamAssetService, useValue: { upload: spy } }],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await settle();
  });

  it('sends the file with the creator’s own title and alt text, to the workspace it was given', async () => {
    const file = await fill('  Plum tart  ', 'A tart on a blue plate.');

    button('Add to the library').click();
    await settle();

    expect(spy).toHaveBeenCalledTimes(1);
    const [slug, sent, details, key] = spy.calls.mostRecent().args;
    expect(slug).toBe('cozy-fall');
    expect(sent).toBe(file);
    expect(details).toEqual({ title: 'Plum tart', altText: 'A tart on a blue plate.' });
    expect(key.length).toBeGreaterThan(0);
  });

  /** A filename is untrusted display text; the library is scanned by titles a creator chose. */
  it('never borrows the filename as a title, and says what is missing instead of uploading', async () => {
    chooseFile(fileOf('IMG_0042.png'));
    await settle();

    button('Add to the library').click();
    await settle();

    expect(spy).not.toHaveBeenCalled();
    expect((root().querySelector('#cp-dam-upload-title-field') as HTMLInputElement).value).toBe('');
    expect(text()).toContain('Give the picture a title');
  });

  it('asks for a picture when only a title was given', async () => {
    type('#cp-dam-upload-title-field', 'Plum tart');
    await settle();

    button('Add to the library').click();
    await settle();

    expect(spy).not.toHaveBeenCalled();
    expect(text()).toContain('Choose the picture to add');
  });

  it('refuses a file over the ceiling before any transfer', async () => {
    chooseFile(fileOf('huge.png', 33 * 1024 * 1024));
    await settle();

    expect(text()).toContain('larger than 32 MB');
    expect(spy).not.toHaveBeenCalled();
  });

  it('hands back the created asset and closes', async () => {
    await fill();
    button('Add to the library').click();
    await settle();

    await finishWith({ kind: 'done', outcome: { status: 'created', asset: created('a9') } });

    expect(host.uploaded.map((asset) => asset.id)).toEqual(['a9']);
    expect(host.closes).toBe(1);
  });

  it('cannot be closed while an upload runs', async () => {
    await fill();
    button('Add to the library').click();
    await settle();
    await finishWith({ kind: 'progress', percent: 40 });

    expect(button('Close').disabled).toBeTrue();
    expect(button('Uploading').disabled).toBeTrue();
    expect(host.closes).toBe(0);
  });

  it('keeps the file and details after a failure, and retries under the same key', async () => {
    await fill('Plum tart', 'A tart.');
    button('Add to the library').click();
    await settle();
    const firstKey = spy.calls.mostRecent().args[3];

    await finishWith(failed('unavailable'));

    expect(text()).toContain('could not be stored just now');
    expect((root().querySelector('#cp-dam-upload-title-field') as HTMLInputElement).value).toBe('Plum tart');

    button('Add to the library').click();
    await settle();

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.calls.mostRecent().args[3]).toBe(firstKey);
  });

  it('puts a server field error beside the field it is about', async () => {
    await fill();
    button('Add to the library').click();
    await settle();

    await finishWith(failed('invalid', { title: ['A title may be at most 200 characters.'] }));

    expect(text()).toContain('A title may be at most 200 characters.');
  });

  it('says a picture the library does not take was not stored', async () => {
    await fill();
    button('Add to the library').click();
    await settle();

    await finishWith(failed('unsupported'));

    expect(text()).toContain('not a picture the library takes');
    expect(host.uploaded).toEqual([]);
  });
});

@Component({
  standalone: true,
  imports: [DamAssetUploadComponent],
  template: `<cp-dam-asset-upload [inline]="true" workspaceSlug="cozy-fall" (uploaded)="uploaded.push($event)" />`,
})
class InlineHostComponent {
  readonly form = viewChild.required(DamAssetUploadComponent);
  readonly uploaded: DamCreatedAsset[] = [];
}

describe('DamAssetUploadComponent, inline', () => {
  let fixture: ComponentFixture<InlineHostComponent>;
  let uploads: Subject<DamAssetUploadEvent>[];
  let spy: jasmine.Spy;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const form = (): DamAssetUploadComponent => fixture.componentInstance.form();
  const buttons = (): (string | undefined)[] =>
    Array.from(root().querySelectorAll('button')).map((each) => each.textContent?.trim());

  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      await delay(0);
      fixture.detectChanges();
    }
  }

  function chooseFile(): void {
    const input = root().querySelector('input[type="file"]') as HTMLInputElement;
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'IMG_0042.png', { type: 'image/png' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  }

  function typeTitle(value: string): void {
    const field = root().querySelector('#cp-dam-upload-title-field') as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  }

  beforeEach(async () => {
    uploads = [];
    spy = jasmine.createSpy('upload').and.callFake(() => {
      const subject = new Subject<DamAssetUploadEvent>();
      uploads.push(subject);

      return subject;
    });

    await TestBed.configureTestingModule({
      imports: [InlineHostComponent],
      providers: [{ provide: DamAssetService, useValue: { upload: spy } }],
    }).compileComponents();

    fixture = TestBed.createComponent(InlineHostComponent);
    await settle();
  });

  it('opens as a drop zone and nothing else: no dialog, no button of its own, no fields yet', () => {
    expect(root().querySelector('input[type="file"]')).not.toBeNull();
    expect(root().querySelector('cp-dialog')).toBeNull();
    expect(root().querySelector('#cp-dam-upload-title-field')).toBeNull();
    expect(buttons()).toEqual(['Browse files']);
    expect(form().dirty()).toBeFalse();
  });

  it('shows the chosen file with its preview and asks for the title then, taking focus to it', async () => {
    chooseFile();
    await settle();

    expect(root().querySelector('input[type="file"]')).toBeNull();
    expect(root().querySelector('.chosen-name')?.textContent).toContain('IMG_0042.png');
    expect(root().querySelector('img.thumb')).not.toBeNull();
    expect(root().querySelector('#cp-dam-upload-title-field')).not.toBeNull();
    expect(document.activeElement).toBe(root().querySelector('#cp-dam-upload-title-field'));
    expect(buttons()).toEqual(['Remove']);
    expect(form().hasFile()).toBeTrue();
    expect(form().dirty()).toBeTrue();
    expect(form().readyToAdd()).withContext('a file is not enough, it needs its title').toBeFalse();
  });

  it('goes back to the drop zone when the file is removed', async () => {
    chooseFile();
    await settle();

    (root().querySelector('.chosen button') as HTMLButtonElement).click();
    await settle();

    expect(root().querySelector('input[type="file"]')).not.toBeNull();
    expect(form().dirty()).toBeFalse();
  });

  it('adds nothing for a step until there is a file and a title', async () => {
    expect(await form().submitForStep()).toBeFalse();

    chooseFile();
    await settle();
    expect(await form().submitForStep()).toBeFalse();
    expect(spy).not.toHaveBeenCalled();
  });

  it('goes to what is missing without saying it a second time beside the field', async () => {
    form().revealMissing();
    await settle();
    expect(root().textContent).not.toContain('Choose the picture to add');
    expect(document.activeElement).toBe(root().querySelector('cp-uploader button'));

    chooseFile();
    await settle();
    form().revealMissing();
    await settle();
    expect(root().textContent).not.toContain('Give the picture a title');
    expect(document.activeElement).toBe(root().querySelector('#cp-dam-upload-title-field'));
  });

  it('adds the picture for a step, answering true once it is in the library and clearing itself', async () => {
    chooseFile();
    await settle();
    typeTitle('  Plum tart  ');
    await settle();

    const added = form().submitForStep();
    await settle();
    expect(spy.calls.mostRecent().args[2]).toEqual({ title: 'Plum tart', altText: '' });
    expect(form().isUploading()).toBeTrue();

    uploads[0].next({ kind: 'done', outcome: { status: 'created', asset: created('a9') } });

    expect(await added).toBeTrue();
    expect(fixture.componentInstance.uploaded.map((each) => each.id)).toEqual(['a9']);
    expect(form().dirty()).toBeFalse();
  });

  it('answers false, with the reason on screen and the file still chosen, when the server refuses it', async () => {
    chooseFile();
    await settle();
    typeTitle('Plum tart');
    await settle();

    const added = form().submitForStep();
    await settle();
    uploads[0].next({
      kind: 'done',
      outcome: { status: 'failed', reason: 'unsupported', fieldErrors: {} },
    });

    expect(await added).toBeFalse();
    await settle();
    expect(root().textContent).toContain('not a picture the library takes');
    expect(form().hasFile()).toBeTrue();
  });

  it('answers false when the upload is cancelled', async () => {
    chooseFile();
    await settle();
    typeTitle('Plum tart');
    await settle();

    const added = form().submitForStep();
    await settle();
    (root().querySelector('.chosen button') as HTMLButtonElement).click();

    expect(await added).toBeFalse();
  });
});
