import { ChangeDetectionStrategy, Component, ElementRef, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CAT } from '@/lib/vehicles';
import { isPartsCategory } from '@/lib/listItem';
import { cleanPhoto } from '@/lib/photoPrep';
import { LIST_WORDS } from '@/lib/sellWords';
import { VIDEO_WORDS, videoOpen, youtubeId, youtubeWatch } from '@/lib/listingVideo';
import { Api } from '../core/api';
import { Site } from '../core/site';
import { errorText } from '../core/errors';
import { Photo } from './photo';

export type ListPhoto = { id: string; path: string; sort: number };

/**
 * A listing's photos while it's being set up or changed (migration 52): added from the phone or computer, each redrawn in
 * the browser first (cleanPhoto: only the picture, never where or when it was taken), the first one the cover, moved and
 * removed. Uploaded to the API (/api/listings/photos), which strips them again before they're stored. Its YouTube video
 * (migration 124) below them, the reference site's Photos & video: a link pasted, read here first (youtubeId), then saved straight
 * away by the API (/api/listings/video), which asks YouTube whether it plays on other sites; it counts as one of them.
 */
@Component({
  selector: 'tb-list-photos',
  imports: [Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="li-sec">
      <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ w.photos }}</h2>
      <p class="muted" style="margin:0">{{ w.photosLine(max(), one(), parts()) }}</p>
      <div class="li-photos" data-testid="li-photos">
        @for (ph of photos(); track ph.id; let i = $index; let last = $last) {
          <figure class="li-photo">
            <img [tbPhoto]="site.photo(ph.path)" photoSizes="(max-width: 640px) 50vw, 240px" [alt]="'Photo ' + (i + 1)" />
            @if (i === 0) { <span class="li-cover">{{ w.cover }}</span> }
            <span class="li-photo-acts">
              <button type="button" (click)="move(i, -1)" [disabled]="i === 0" [attr.aria-label]="'Move photo ' + (i + 1) + ' earlier'">‹</button>
              <button type="button" (click)="move(i, 1)" [disabled]="last" [attr.aria-label]="'Move photo ' + (i + 1) + ' later'">›</button>
              <button type="button" (click)="remove(ph)" [attr.aria-label]="'Remove photo ' + (i + 1)" [attr.data-testid]="'li-photo-remove-' + i">✕</button>
            </span>
          </figure>
        }
        @if (photos().length < photoMax()) {
          <button type="button" class="li-add" (click)="file.click()" [disabled]="busy() > 0" data-testid="li-add-photo">
            {{ busy() ? w.adding(busy()) : w.addPhotos }}
          </button>
        }
      </div>
      <input #file type="file" accept="image/*" multiple hidden (change)="add($any($event.target).files)" data-testid="li-photo-input" />
      @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      <span class="sr-only" role="status" data-testid="li-photo-said">{{ said() }}</span>
      <span class="hint">{{ w.photosPrivacy }}</span>
    </div>
    <div class="li-sec" data-testid="li-video">
      <h2 class="d3">{{ v.title }}</h2>
      <p class="muted" style="margin:0">{{ v.lede }}</p>
      @if (videoId(); as id) {
        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center" data-testid="li-video-on">
          <a class="blue" [href]="watch(id)" target="_blank" rel="noopener noreferrer" style="font-weight:700">▶&nbsp;{{ v.open }}</a>
          <button type="button" class="btn btn-soft" (click)="removeVideo()" [disabled]="!!videoBusy()" data-testid="li-video-remove">{{ videoBusy() === 'remove' ? v.removing : v.remove }}</button>
        </div>
      } @else if (!videoOk()) {
        <span class="hint" data-testid="li-video-parts">{{ v.parts }}</span>
      } @else if (photos().length >= max()) {
        <span class="hint" data-testid="li-video-full">{{ v.noRoom(max()) }}</span>
      } @else {
        <label class="field"><span>{{ v.field }}</span>
          <span style="display:flex;gap:10px;flex-wrap:wrap">
            <input class="input" type="url" inputmode="url" autocomplete="off" [placeholder]="v.placeholder" [value]="videoText()" (input)="videoText.set($any($event.target).value)"
              (keydown.enter)="$event.preventDefault(); addVideo()" style="flex:1 1 240px;min-width:0" data-testid="li-video-link" />
            <button type="button" class="btn btn-dark" (click)="addVideo()" [disabled]="!videoText().trim() || !!videoBusy()" data-testid="li-video-add">{{ videoBusy() === 'add' ? v.adding : v.add }}</button>
          </span>
          <span class="hint">{{ v.hint }}</span>
        </label>
        <span class="hint">{{ v.rules }}</span>
      }
      @if (videoErr()) { <div class="notice bad" role="alert" data-testid="li-video-error">{{ videoErr() }}</div> }
      @if (videoSaid()) { <div class="notice ok" role="status" data-testid="li-video-said">{{ videoSaid() }}</div> }
    </div>
  `,
})
export class ListPhotos {
  private readonly api = inject(Api);
  readonly site = inject(Site);
  readonly lotId = input.required<number>();
  readonly initial = input<ListPhoto[]>([]);
  readonly max = input(10);
  /** what's just been done to the photos, for somebody who can't see them change */
  readonly said = signal('');
  /** which step this is, for somebody who can't see them */
  readonly where = input('');
  readonly category = input('');
  /** its YouTube video's id, and whether this seller has a store on show (a part's video is a store's) */
  readonly video = input<string | null | undefined>(null);
  readonly videoStore = input(false);
  readonly w = LIST_WORDS;
  readonly v = VIDEO_WORDS;
  readonly videoId = linkedSignal(() => this.video() || null);
  readonly videoText = signal('');
  readonly videoBusy = signal<'add' | 'remove' | null>(null);
  readonly videoErr = signal('');
  readonly videoSaid = signal('');
  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('file');
  readonly photos = linkedSignal(() => this.initial());
  readonly busy = signal(0);
  readonly err = signal('');

  one() { return CAT[this.category() as keyof typeof CAT]?.one || 'item'; }
  parts() { return isPartsCategory(this.category()); }
  /** the photos it has room for: its photos and video together are the listing's most */
  photoMax() { return Math.max(this.max() - (this.videoId() ? 1 : 0), 0); }
  videoOk() { return videoOpen(this.parts(), this.videoStore()); }
  watch(id: string) { return youtubeWatch(id); }

  /** The link pasted: read here first (only YouTube's), then the API asks YouTube and the database keeps it. */
  async addVideo() {
    this.videoErr.set('');
    this.videoSaid.set('');
    if (!youtubeId(this.videoText())) { this.videoErr.set(this.v.notYouTube); return; }
    this.videoBusy.set('add');
    try {
      const d = await firstValueFrom(this.api.post<{ video: string | null; said: string }>('/api/listings/video', { lotId: this.lotId(), video: this.videoText().trim() }));
      this.videoId.set(d.video);
      this.videoText.set('');
      this.videoSaid.set(d.said);
    } catch (x) {
      this.videoErr.set(errorText(x));
    } finally {
      this.videoBusy.set(null);
    }
  }

  async removeVideo() {
    this.videoErr.set('');
    this.videoSaid.set('');
    this.videoBusy.set('remove');
    try {
      const d = await firstValueFrom(this.api.post<{ video: string | null; said: string }>('/api/listings/video', { lotId: this.lotId(), video: '' }));
      this.videoId.set(d.video);
      this.videoSaid.set(d.said);
    } catch (x) {
      this.videoErr.set(errorText(x));
    } finally {
      this.videoBusy.set(null);
    }
  }

  async add(files: FileList | null) {
    if (!files?.length) return;
    this.err.set('');
    const list = Array.from(files).slice(0, Math.max(this.photoMax() - this.photos().length, 0));
    if (!list.length) { this.err.set(this.videoId() ? this.v.noRoom(this.max()) : this.w.photosMost(this.max())); return; }
    this.busy.set(list.length);
    for (const f of list) {
      try {
        const blob = await cleanPhoto(f);
        const body = new FormData();
        body.append('lotId', String(this.lotId()));
        body.append('file', blob, 'photo.jpg');
        const d = await firstValueFrom(this.api.post<{ photo: ListPhoto }>('/api/listings/photos', body));
        this.photos.update((x) => [...x, d.photo]);
        this.said.set(`Photo ${this.photos().length} added.`);
      } catch (x) {
        this.err.set(x instanceof Error && !('status' in x) ? x.message || this.w.photoUnreadable : errorText(x, this.w.photoFailed));
        break;
      } finally {
        this.busy.update((n) => Math.max(n - 1, 0));
      }
    }
    this.busy.set(0);
    const el = this.fileInput()?.nativeElement;
    if (el) el.value = '';
  }

  async remove(ph: ListPhoto) {
    try {
      await firstValueFrom(this.api.request('DELETE', '/api/listings/photos', { lotId: this.lotId(), id: ph.id }));
      const n = this.photos().indexOf(ph) + 1;
      this.photos.update((x) => x.filter((y) => y.id !== ph.id));
      this.said.set(`Photo ${n} removed. ${this.photos().length ? `${this.photos().length} left` : 'None left'}.`);
    } catch (x) {
      this.err.set(errorText(x));
    }
  }

  async move(i: number, by: number) {
    const j = i + by;
    const next = [...this.photos()];
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    this.photos.set(next);
    this.said.set(`Photo ${i + 1} is photo ${j + 1} now${j ? '' : ', the cover'}.`);
    await firstValueFrom(this.api.request('PUT', '/api/listings/photos', { lotId: this.lotId(), order: next.map((x) => x.id) })).catch(() => undefined);
  }
}
