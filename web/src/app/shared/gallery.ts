import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, HostListener, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { SPIN_VIEW, type ListingSpin } from '@/lib/spins';
import { CarArt } from './car-art';
import { SpinView } from './spin-view';

export type GalleryPhoto = { url: string; angle?: string | null; credit?: string | null; credit_url?: string | null };
/** A photo, or the listing's 360° spin (second, as Trade Me places it: migration 88). */
type GalleryItem = { spin: false; url: string; angle?: string | null } | { spin: true; url: string };

/**
 * A listing's photos, as on the first website: one large photo with four smaller ones beside it (below it on phones),
 * "+N" on the last, and a full-screen viewer that moves with the arrows, the arrow keys and a swipe. Escape closes it
 * and focus goes back where it was. A listing's 360° spin (migration 88) comes second, pushing the second photo to
 * third, as Trade Me places its dealers' spins: its first picture with the 360° tag, turned in the viewer (where
 * dragging and the arrow keys turn it rather than moving to another photo).
 */
@Component({
  selector: 'tb-gallery',
  imports: [CarArt, SpinView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .mosaic .spin-tag{bottom:auto;top:12px;left:12px}
    @media (max-width:760px){.mosaic .tile:not(.t0) .spin-tag{top:6px;left:6px;height:22px;padding:0 7px;font-size:11px;border-radius:11px}}
    .lb-strip button.spin{position:relative}
    .lb-strip button.spin span{position:absolute;right:4px;bottom:4px;padding:1px 5px;border-radius:6px;background:var(--ink);color:#FFFFFF;font-size:10px;font-weight:800}
  `,
  template: `
    <div class="gallery" style="padding-top:40px" data-testid="gallery">
      @if (!items().length) {
        <div [class]="'stage bg-' + backdrop()"><tb-car-art [type]="type()" /><span class="ph">Photos to come</span></div>
      } @else {
        <div [class]="'mosaic n' + tiles().length" [attr.aria-label]="photos().length + (photos().length === 1 ? ' photo' : ' photos') + ' of the ' + title()">
          @for (p of tiles(); track $index; let k = $index) {
            <button [class]="'tile t' + k" (click)="show(k)" [attr.aria-label]="'View ' + label(k) + (k === 4 && items().length > 5 ? ' and ' + (items().length - 5) + ' more' : '')"
              [attr.data-testid]="p.spin ? 'gallery-spin' : null">
              <img [src]="p.url" [alt]="k === 0 ? title() : label(k)" [attr.loading]="k === 0 ? 'eager' : 'lazy'" [attr.fetchpriority]="k === 0 ? 'high' : 'auto'" />
              @if (p.spin) { <span class="spin-tag">{{ tag }}</span> }
              @if (k === 4 && items().length > 5) { <span class="more">+{{ items().length - 5 }}</span> }
            </button>
          }
          <div class="mosaic-actions"><span></span><button (click)="show(0)">{{ photos().length ? 'Show all ' + photos().length + ' photos' : spinWord }}</button></div>
        </div>
        @if (credits().length) {
          <p class="hint" style="margin-top:10px;text-align:right">Photos: @for (c of credits(); track c.name; let k = $index) {@if (k) {<span> · </span>}@if (c.url) {<a class="blue" [href]="c.url" target="_blank" rel="noopener noreferrer">{{ c.name }}</a>} @else {<span>{{ c.name }}</span>}}</p>
        }
      }
      @if (open()) {
        <div class="lightbox" role="dialog" aria-modal="true" aria-label="Photo viewer" #dialog (touchstart)="touchX = $any($event).touches[0].clientX" (touchend)="swipe($any($event).changedTouches[0].clientX)">
          <div class="lb-top"><span>{{ label(i()) }} · {{ i() + 1 }} of {{ items().length }}</span><button (click)="close()" aria-label="Close">✕</button></div>
          <div class="lb-stage" style="cursor:default">
            @if (items()[i()]?.spin && spin(); as s) {
              <tb-spin-view [urls]="s.urls" [reverse]="s.reverse" [title]="title()" [width]="s.width" [height]="s.height"
                [style.width]="'min(100%, calc((100dvh - 190px) * ' + s.width + ' / ' + s.height + '))'" />
            } @else {
              <img [src]="items()[i()]?.url" [alt]="label(i())" />
            }
          </div>
          @if (items().length > 1) {
            <button class="lb-arrow l" (click)="go(-1)" aria-label="Previous">‹</button>
            <button class="lb-arrow r" (click)="go(1)" aria-label="Next">›</button>
            <div class="lb-strip" role="group" aria-label="All photos">
              @for (p of items(); track $index; let k = $index) {
                <button [class.on]="k === i()" [class.spin]="p.spin" [attr.aria-pressed]="k === i()" [attr.aria-label]="label(k)" (click)="i.set(k)"><img [src]="p.url" alt="" loading="lazy" />@if (p.spin) {<span aria-hidden="true">{{ tag }}</span>}</button>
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
  /** the listing's 360° spin, while it shows one (the listing bundle's `spin`) */
  readonly spin = input<ListingSpin | null | undefined>(null);
  readonly backdrop = input('sky');
  readonly type = input<string | null | undefined>('car');
  readonly title = input('');
  readonly i = signal(0);
  readonly open = signal(false);
  readonly tag = SPIN_VIEW.tag;
  readonly spinWord = SPIN_VIEW.thumb;
  /** the photos, with the spin second (first when there's no photo) */
  readonly items = computed<GalleryItem[]>(() => {
    const photos: GalleryItem[] = this.photos().map((p) => ({ spin: false, url: p.url, angle: p.angle }));
    const s = this.spin();
    return s?.urls?.length ? [...photos.slice(0, 1), { spin: true, url: s.urls[0] }, ...photos.slice(1)] : photos;
  });
  readonly tiles = computed(() => this.items().slice(0, 5));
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

  /** A photo's angle, else its number among the photos; the spin is the spin. */
  label(k: number) {
    const p = this.items()[k];
    if (p?.spin) return SPIN_VIEW.thumb;
    const n = this.items().slice(0, k + 1).filter((x) => !x.spin).length;
    return (p && !p.spin && p.angle) || `Photo ${n}`;
  }
  show(k: number) { this.opener = this.doc.activeElement as HTMLElement | null; this.i.set(k); this.open.set(true); this.doc.body.style.overflow = 'hidden'; }
  close() { this.open.set(false); this.doc.body.style.overflow = ''; this.opener?.focus?.(); }
  go(d: number) { const n = this.items().length; this.i.set((this.i() + d + n) % n); }
  swipe(x: number) { if (this.touchX != null && Math.abs(x - this.touchX) > 40) this.go(x < this.touchX ? 1 : -1); this.touchX = null; }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (!this.open()) return;
    if (e.key === 'Escape') this.close();
    if (e.key === 'ArrowRight') this.go(1);
    if (e.key === 'ArrowLeft') this.go(-1);
  }
}
