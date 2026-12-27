import { ApplicationRef, ChangeDetectionStrategy, Component, ComponentRef, DestroyRef, ElementRef, EnvironmentInjector, Injector, createComponent, inject, output, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { cleanPhoto } from '@/lib/photoPrep';
import { PHOTO_LIMITS, PHOTO_SAID, PHOTO_SEARCH } from '@/lib/photoSearchWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Modal } from './modal';

/** What the API answers (POST /api/lots/search/photo): the search the photo became. */
export interface PhotoAnswer { ok: boolean; f: Record<string, string>; href: string; parts: string[]; heading: string; total: number; widened: string | null }

/** What the results page shows of the photo search that brought it there (the router's state, never the address). */
export interface PhotoNote { thumb: string; parts: string[]; widened: string | null }

/** A small copy of the photo for the results page's line (a data address, so it lasts as long as the page). */
async function thumbOf(blob: Blob): Promise<string> {
  try {
    const bmp = await createImageBitmap(blob);
    const side = 112, scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return canvas.toDataURL('image/jpeg', 0.75);
  } catch {
    return '';
  }
}

/**
 * Search with a photo (register section 82), the way the reference site's app's search by photo works: the photo becomes an
 * ordinary search. Opened from the camera in the search box: what it does and that the photo goes to Claude and isn't
 * kept (before anything is chosen), "Take a photo" on a phone or "Choose a photo"; the photo is redrawn here first
 * (cleanPhoto: only the picture, never where or when it was taken, at most PHOTO_LIMITS.side), sent once, and the results
 * open with a line saying what was searched for (PhotoNote). What went wrong, in the API's words, with another try.
 * Loaded on first use, so no page's first download carries it.
 */
@Component({
  selector: 'tb-photo-search',
  imports: [Modal, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tb-modal [title]="w.title" described="ps-lede" (closed)="close()">
      <div class="ps" data-testid="photo-search">
        @if (looking(); as thumb) {
          <div class="ps-looking" role="status">
            @if (thumb !== 'none') { <img [src]="thumb" alt="" class="ps-thumb" /> }
            <b>{{ w.looking }}</b>
          </div>
        } @else {
          <p id="ps-lede" class="ps-lede">{{ w.lede }}</p>
          @if (said(); as s) { <div class="notice bad" role="alert" data-testid="photo-search-said">{{ s }}</div> }
          <div class="ps-buttons">
            @if (camera) {
              <button type="button" class="btn btn-blue" (click)="pick(true)" data-testid="photo-take">{{ w.take }}</button>
              <button type="button" class="btn btn-soft" (click)="pick(false)" data-testid="photo-choose">{{ w.choose }}</button>
            } @else {
              <button type="button" class="btn btn-blue" (click)="pick(false)" data-testid="photo-choose">{{ said() ? w.another : w.choose }}</button>
            }
            <button type="button" class="btn btn-soft" (click)="close()">{{ w.close }}</button>
          </div>
          <p class="ps-small">{{ w.tips }}</p>
          <p class="ps-small">{{ w.privacy }} <a routerLink="/privacy" class="blue" (click)="close()">{{ w.privacyLink }}</a></p>
        }
        <input #shot type="file" accept="image/*" capture="environment" hidden (change)="chosen($any($event.target))" />
        <input #file type="file" accept="image/*" hidden (change)="chosen($any($event.target))" />
      </div>
    </tb-modal>
  `,
  styles: `
    .ps{display:flex;flex-direction:column;gap:16px;margin-top:12px}
    .ps-lede{margin:0;font-size:17px;line-height:1.5;color:var(--ink2)}
    .ps-buttons{display:flex;flex-wrap:wrap;gap:10px}
    .ps-small{margin:0;font-size:14px;line-height:1.5;color:var(--muted)}
    .ps-looking{display:flex;flex-direction:column;align-items:center;gap:14px;padding:12px 0}
    .ps-thumb{width:112px;height:112px;object-fit:cover;border-radius:18px;background:var(--panel)}
  `,
})
export class PhotoSearchPanel {
  /** the photo redrawn as it's sent, and its small copy (the browser's own drawing; the specs give their own) */
  static prepare = (file: File): Promise<Blob> => cleanPhoto(file, PHOTO_LIMITS.side);
  static thumb = thumbOf;
  readonly w = PHOTO_SEARCH;
  readonly closed = output<void>();
  /** the photo's small copy while it's being looked at ("none": no copy could be made) */
  readonly looking = signal<string | null>(null);
  readonly said = signal('');
  /** a phone or tablet: its camera is offered as well as its photos */
  readonly camera = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly shot = viewChild<ElementRef<HTMLInputElement>>('shot');
  private readonly file = viewChild<ElementRef<HTMLInputElement>>('file');
  /** closed while Claude was looking: what it found isn't opened */
  private gone = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
  }

  pick(camera: boolean) {
    this.said.set('');
    (camera ? this.shot() : this.file())?.nativeElement.click();
  }

  async chosen(input: HTMLInputElement) {
    const picked = input.files?.[0];
    input.value = '';
    if (!picked) return;
    let blob: Blob;
    try {
      blob = await PhotoSearchPanel.prepare(picked);
    } catch {
      this.said.set(PHOTO_SAID.notImage);
      return;
    }
    const thumb = await PhotoSearchPanel.thumb(blob);
    this.looking.set(thumb || 'none');
    const form = new FormData();
    form.append('photo', blob, 'photo.jpg');
    try {
      const a = await firstValueFrom(this.api.post<PhotoAnswer>('/api/lots/search/photo', form));
      if (this.gone) return;
      const note: PhotoNote = { thumb, parts: a.parts, widened: a.widened };
      await this.router.navigateByUrl(a.href, { state: { photo: note } });
      if (!this.gone) this.closed.emit();
    } catch (e) {
      if (this.gone) return;
      this.looking.set(null);
      this.said.set(errorText(e, PHOTO_SAID.failed));
    }
  }

  close() { this.closed.emit(); }
}

/**
 * Opens the panel over the page (on the document's body, so no sticky header around the button holds it), until it's
 * closed; then the keyboard is back where it was (the camera, or "Try another photo").
 */
export function openPhotoSearch(injector: Injector): ComponentRef<PhotoSearchPanel> {
  const app = injector.get(ApplicationRef);
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ref = createComponent(PhotoSearchPanel, { environmentInjector: injector.get(EnvironmentInjector), elementInjector: injector });
  app.attachView(ref.hostView);
  document.body.appendChild(ref.location.nativeElement);
  ref.instance.closed.subscribe(() => {
    app.detachView(ref.hostView);
    ref.destroy();
    if (back?.isConnected) back.focus();
  });
  return ref;
}
