import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, HostListener, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { CarArt } from './car-art';

export type GalleryPhoto = { url: string; angle?: string | null; credit?: string | null; credit_url?: string | null };

/**
 * A listing's photos, as on the first website: one large photo with four smaller ones beside it (below it on phones),
 * "+N" on the last, and a full-screen viewer that moves with the arrows, the arrow keys and a swipe. Escape closes it
 * and focus goes back where it was.
 */
@Component({
  selector: 'tb-gallery',
  imports: [CarArt],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="gallery" style="padding-top:40px" data-testid="gallery">
      @if (!photos().length) {
        <div [class]="'stage bg-' + backdrop()"><tb-car-art [type]="type()" /><span class="ph">Photos to come</span></div>
      } @else {
        <div [class]="'mosaic n' + tiles().length" [attr.aria-label]="photos().length + (photos().length === 1 ? ' photo' : ' photos') + ' of the ' + title()">
          @for (p of tiles(); track $index; let k = $index) {
            <button [class]="'tile t' + k" (click)="show(k)" [attr.aria-label]="'View ' + label(k) + (k === 4 && photos().length > 5 ? ' and ' + (photos().length - 5) + ' more' : '')">
              <img [src]="p.url" [alt]="k === 0 ? title() : label(k)" [attr.loading]="k === 0 ? 'eager' : 'lazy'" [attr.fetchpriority]="k === 0 ? 'high' : 'auto'" />
              @if (k === 4 && photos().length > 5) { <span class="more">+{{ photos().length - 5 }}</span> }
            </button>
          }
          <div class="mosaic-actions"><span></span><button (click)="show(0)">Show all {{ photos().length }} photos</button></div>
        </div>
        @if (credits().length) {
          <p class="hint" style="margin-top:10px;text-align:right">Photos: @for (c of credits(); track c.name; let k = $index) {@if (k) {<span> · </span>}@if (c.url) {<a class="blue" [href]="c.url" target="_blank" rel="noopener noreferrer">{{ c.name }}</a>} @else {<span>{{ c.name }}</span>}}</p>
        }
      }
      @if (open()) {
        <div class="lightbox" role="dialog" aria-modal="true" aria-label="Photo viewer" #dialog (touchstart)="touchX = $any($event).touches[0].clientX" (touchend)="swipe($any($event).changedTouches[0].clientX)">
          <div class="lb-top"><span>{{ label(i()) }} · {{ i() + 1 }} of {{ photos().length }}</span><button (click)="close()" aria-label="Close">✕</button></div>
          <div class="lb-stage" style="cursor:default"><img [src]="photos()[i()].url" [alt]="label(i())" /></div>
          @if (photos().length > 1) {
            <button class="lb-arrow l" (click)="go(-1)" aria-label="Previous">‹</button>
            <button class="lb-arrow r" (click)="go(1)" aria-label="Next">›</button>
            <div class="lb-strip" role="group" aria-label="All photos">
              @for (p of photos(); track $index; let k = $index) {
                <button [class.on]="k === i()" [attr.aria-pressed]="k === i()" [attr.aria-label]="label(k)" (click)="i.set(k)"><img [src]="p.url" alt="" loading="lazy" /></button>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class Gallery {
  readonly photos = input<GalleryPhoto[]>([]);
  readonly backdrop = input('sky');
  readonly type = input<string | null | undefined>('car');
  readonly title = input('');
  readonly i = signal(0);
  readonly open = signal(false);
  readonly tiles = computed(() => this.photos().slice(0, 5));
  readonly credits = computed(() => {
    const seen = new Map<string, string | null>();
    for (const p of this.photos()) if (p.credit && !seen.has(p.credit)) seen.set(p.credit, p.credit_url || null);
    return [...seen].map(([name, url]) => ({ name, url }));
  });
  private readonly doc = inject(DOCUMENT);
  private readonly dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  private opener: HTMLElement | null = null;
  touchX: number | null = null;

  constructor() {
    effect(() => {
      const d = this.dialog();
      if (this.open() && d) d.nativeElement.querySelector<HTMLElement>('.lb-top button')?.focus();
    });
  }

  label(k: number) { const p = this.photos()[k]; return p?.angle || `Photo ${k + 1}`; }
  show(k: number) { this.opener = this.doc.activeElement as HTMLElement | null; this.i.set(k); this.open.set(true); this.doc.body.style.overflow = 'hidden'; }
  close() { this.open.set(false); this.doc.body.style.overflow = ''; this.opener?.focus?.(); }
  go(d: number) { const n = this.photos().length; this.i.set((this.i() + d + n) % n); }
  swipe(x: number) { if (this.touchX != null && Math.abs(x - this.touchX) > 40) this.go(x < this.touchX ? 1 : -1); this.touchX = null; }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (!this.open()) return;
    if (e.key === 'Escape') this.close();
    if (e.key === 'ArrowRight') this.go(1);
    if (e.key === 'ArrowLeft') this.go(-1);
  }
}
