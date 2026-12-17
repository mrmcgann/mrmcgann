import { ChangeDetectionStrategy, Component, ElementRef, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CAT } from '@/lib/vehicles';
import { isPartsCategory } from '@/lib/listItem';
import { cleanPhoto } from '@/lib/photoPrep';
import { LIST_WORDS } from '@/lib/sellWords';
import { Api } from '../core/api';
import { Site } from '../core/site';
import { errorText } from '../core/errors';

export type ListPhoto = { id: string; path: string; sort: number };

/**
 * A listing's photos while it's being set up or changed (migration 52): added from the phone or computer, each redrawn in
 * the browser first (cleanPhoto: only the picture, never where or when it was taken), the first one the cover, moved and
 * removed. Uploaded to the API (/api/listings/photos), which strips them again before they're stored.
 */
@Component({
  selector: 'tb-list-photos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="li-sec">
      <h2 class="d3">{{ w.photos }}</h2>
      <p class="muted" style="margin:0">{{ w.photosLine(max(), one(), parts()) }}</p>
      <div class="li-photos" data-testid="li-photos">
        @for (ph of photos(); track ph.id; let i = $index; let last = $last) {
          <figure class="li-photo">
            <img [src]="site.photo(ph.path)" [alt]="'Photo ' + (i + 1)" />
            @if (i === 0) { <span class="li-cover">{{ w.cover }}</span> }
            <span class="li-photo-acts">
              <button type="button" (click)="move(i, -1)" [disabled]="i === 0" aria-label="Move earlier">‹</button>
              <button type="button" (click)="move(i, 1)" [disabled]="last" aria-label="Move later">›</button>
              <button type="button" (click)="remove(ph)" aria-label="Remove" [attr.data-testid]="'li-photo-remove-' + i">✕</button>
            </span>
          </figure>
        }
        @if (photos().length < max()) {
          <button type="button" class="li-add" (click)="file.click()" [disabled]="busy() > 0" data-testid="li-add-photo">
            {{ busy() ? w.adding(busy()) : w.addPhotos }}
          </button>
        }
      </div>
      <input #file type="file" accept="image/*" multiple hidden (change)="add($any($event.target).files)" data-testid="li-photo-input" />
      @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      <span class="hint">{{ w.photosPrivacy }}</span>
    </div>
  `,
})
export class ListPhotos {
  private readonly api = inject(Api);
  readonly site = inject(Site);
  readonly lotId = input.required<number>();
  readonly initial = input<ListPhoto[]>([]);
  readonly max = input(10);
  readonly category = input('');
  readonly w = LIST_WORDS;
  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('file');
  readonly photos = linkedSignal(() => this.initial());
  readonly busy = signal(0);
  readonly err = signal('');

  one() { return CAT[this.category() as keyof typeof CAT]?.one || 'item'; }
  parts() { return isPartsCategory(this.category()); }

  async add(files: FileList | null) {
    if (!files?.length) return;
    this.err.set('');
    const list = Array.from(files).slice(0, Math.max(this.max() - this.photos().length, 0));
    if (!list.length) { this.err.set(this.w.photosMost(this.max())); return; }
    this.busy.set(list.length);
    for (const f of list) {
      try {
        const blob = await cleanPhoto(f);
        const body = new FormData();
        body.append('lotId', String(this.lotId()));
        body.append('file', blob, 'photo.jpg');
        const d = await firstValueFrom(this.api.post<{ photo: ListPhoto }>('/api/listings/photos', body));
        this.photos.update((x) => [...x, d.photo]);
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
      this.photos.update((x) => x.filter((y) => y.id !== ph.id));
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
    await firstValueFrom(this.api.request('PUT', '/api/listings/photos', { lotId: this.lotId(), order: next.map((x) => x.id) })).catch(() => undefined);
  }
}
