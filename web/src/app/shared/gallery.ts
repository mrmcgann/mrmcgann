import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, HostListener, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { SPIN_VIEW, type ListingSpin } from '@/lib/spins';
import { INSIDE_VIEW } from '@/lib/insides';
import { VIDEO_WORDS, youtubeEmbed, youtubeId, youtubeWatch } from '@/lib/listingVideo';
import { CarArt } from './car-art';
import { InsideView } from './inside-view';
import { overPage } from './over-page';
import { Photo } from './photo';
import { SpinView } from './spin-view';

export type GalleryPhoto = { url: string; angle?: string | null; credit?: string | null; credit_url?: string | null };
/** A photo, the listing's 360° spin (second, as the reference site places it: migration 88), or its YouTube video (after the spin:
 *  migration 124). */
type GalleryItem = { spin: boolean; url: string; angle?: string | null; video?: string };

/**
 * A listing's photos, as on the first website: one large photo with four smaller ones beside it (below it on phones),
 * "+N" on the last, and a full-screen viewer that moves with the arrows, the arrow keys and a swipe. Escape closes it
 * and focus goes back where it was. A listing's 360° spin (migration 88) comes second, pushing the second photo to
 * third, as the reference site places its dealers' spins: its first picture with the 360° tag, turned in the viewer (where
 * dragging and the arrow keys turn it rather than moving to another photo). Its YouTube video (migration 124) comes next,
 * a tile of its own with "Play video" beside "Show all": in the viewer it waits behind our own Play button, and YouTube's
 * privacy-enhanced player is loaded only once it's pressed (nothing from YouTube before), with "Watch on YouTube" too.
 * A spin with a 360° photo of the inside (migration 136) has Outside and Inside above it in the viewer, as the reference site's
 * 360° spins puts its interior spin with its exterior one: the inside is looked round there, the same way. Each has its
 * hotspots (migration 144), with the list of them under it, so the viewer leaves them room.
 */
@Component({
  selector: 'tb-gallery',
  imports: [CarArt, InsideView, Photo, SpinView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .mosaic .spin-tag{bottom:auto;top:12px;left:12px}
    @media (max-width:760px){.mosaic .tile:not(.t0) .spin-tag{top:6px;left:6px;height:22px;padding:0 7px;font-size:11px;border-radius:11px}}
    .lb-strip button.spin{position:relative}
    .lb-strip button.spin span{position:absolute;right:4px;bottom:4px;padding:1px 5px;border-radius:6px;background:var(--ink);color:#FFFFFF;font-size:10px;font-weight:800}
    .vid-tile{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:#1D1D1F;color:#FFFFFF;font-weight:800;font-size:15px}
    .vid-play,.vid-go b{display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:26px;background:#FFFFFF;color:#1D1D1F;font-size:19px;padding-left:4px;box-sizing:border-box}
    @media (max-width:760px){.mosaic .tile:not(.t0) .vid-play{width:34px;height:34px;font-size:13px}.mosaic .tile:not(.t0) .vid-tile{font-size:12px;gap:4px}}
    .vid-thumb{display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:#FFFFFF;font-size:17px}
    .vid-stage{flex:1;width:100%;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:0 16px;box-sizing:border-box}
    .vid-frame,.vid-facade{width:min(100%,calc((100dvh - 240px) * 16 / 9));aspect-ratio:16 / 9;min-height:200px;border:0;border-radius:16px;background:#000;box-sizing:border-box}
    .vid-facade{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;background:#1D1D1F}
    .vid-facade p{max-width:520px;margin:0;font-size:14px;line-height:1.45;opacity:.78}
    .vid-go{display:inline-flex;align-items:center;gap:12px;height:60px;padding:0 26px 0 4px;border:0;border-radius:30px;background:rgba(255,255,255,.14);color:#FFFFFF;font:inherit;font-size:17px;font-weight:800;cursor:pointer}
    .vid-go:hover{background:rgba(255,255,255,.22)}
    .vid-go:focus-visible,.vid-watch:focus-visible{outline:3px solid #FFFFFF;outline-offset:3px}
    .vid-watch{color:#FFFFFF;font-weight:700;font-size:14px;opacity:.85}
    .spin-stage{flex:1;width:100%;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:0 16px;box-sizing:border-box}
    .spin-switch{display:flex;gap:4px;padding:4px;border-radius:22px;background:rgba(255,255,255,.14)}
    .spin-switch button{height:36px;padding:0 18px;border:0;border-radius:18px;background:transparent;color:#FFFFFF;font:inherit;font-size:15px;font-weight:800;cursor:pointer}
    .spin-switch button[aria-pressed='true']{background:#FFFFFF;color:#1D1D1F}
    .spin-switch button:focus-visible{outline:3px solid #FFFFFF;outline-offset:2px}
    .inside-box{width:min(100%, calc((100dvh - 250px) * 16 / 9))}
    .inside-box.with-spots{width:min(100%, calc((100dvh - 300px) * 16 / 9))}
    @media (max-width:600px) and (orientation:portrait){.inside-box{width:min(100%, calc((100dvh - 250px) * 4 / 5))}.inside-box.with-spots{width:min(100%, calc((100dvh - 300px) * 4 / 5))}}
  `,
  template: `
    <div class="gallery" style="padding-top:40px" data-testid="gallery">
      @if (!items().length) {
        <div [class]="'stage bg-' + backdrop()"><tb-car-art [type]="type()" /><span class="ph">Photos to come</span></div>
      } @else {
        <div [class]="'mosaic n' + tiles().length" [attr.aria-label]="photos().length + (photos().length === 1 ? ' photo' : ' photos') + ' of the ' + title()">
          @for (p of tiles(); track $index; let k = $index) {
            <button [class]="'tile t' + k" (click)="show(k)" [attr.aria-label]="(p.video ? vw.playLabel(title()) : 'View ' + label(k)) + (k === 4 && items().length > 5 ? ' and ' + (items().length - 5) + ' more' : '')"
              [attr.data-testid]="p.spin ? 'gallery-spin' : p.video ? 'gallery-video' : null">
              @if (p.video) {
                <span class="vid-tile"><span class="vid-play" aria-hidden="true">▶</span><span>{{ vw.tag }}</span></span>
              } @else {
                <img [tbPhoto]="p.url" [photoSizes]="tileSizes(k)" [alt]="k === 0 ? title() : label(k)" [attr.loading]="k === 0 ? 'eager' : 'lazy'" [attr.fetchpriority]="k === 0 ? 'high' : 'auto'" />
              }
              @if (p.spin) { <span class="spin-tag">{{ tag }}</span> }
              @if (k === 4 && items().length > 5) { <span class="more">+{{ items().length - 5 }}</span> }
            </button>
          }
          <div class="mosaic-actions"><span>@if (videoAt() > 0) {<button (click)="show(videoAt())" data-testid="gallery-play-video">▶&nbsp;{{ vw.play }}</button>}</span><button (click)="show(0)">{{ photos().length ? 'Show all ' + photos().length + ' photos' : spin()?.urls?.length ? spinWord : vw.play }}</button></div>
        </div>
        @if (credits().length) {
          <p class="hint" style="margin-top:10px;text-align:right">Photos: @for (c of credits(); track c.name; let k = $index) {@if (k) {<span> · </span>}@if (c.url) {<a class="blue" [href]="c.url" target="_blank" rel="noopener noreferrer">{{ c.name }}</a>} @else {<span>{{ c.name }}</span>}}</p>
        }
      }
      @if (open()) {
        <div class="lightbox" role="dialog" aria-modal="true" aria-label="Photo viewer" #dialog (touchstart)="touchX = $any($event).touches[0].clientX" (touchend)="swipe($any($event).changedTouches[0].clientX)">
          <div class="lb-top"><span aria-live="polite">{{ label(i()) }} · {{ i() + 1 }} of {{ items().length }}</span><button (click)="close()" aria-label="Close">✕</button></div>
          <div class="lb-stage" style="cursor:default">
            @if (items()[i()]?.video && videoId(); as v) {
              <div class="vid-stage" data-testid="gallery-video-stage">
                @if (playing() && embedUrl(); as src) {
                  <iframe class="vid-frame" [src]="src" [title]="vw.playLabel(title())" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
                    referrerpolicy="strict-origin-when-cross-origin" data-testid="gallery-video-player"></iframe>
                } @else {
                  <div class="vid-facade">
                    <button type="button" class="vid-go" (click)="playing.set(true)" [attr.aria-label]="vw.playLabel(title())" data-testid="gallery-video-go"><b aria-hidden="true">▶</b>{{ vw.play }}</button>
                    <p>{{ vw.from }}</p>
                  </div>
                }
                <a class="vid-watch" [href]="watch(v)" target="_blank" rel="noopener noreferrer" data-testid="gallery-video-watch">{{ vw.watch }} ›</a>
              </div>
            } @else if (items()[i()]?.spin && spin(); as s) {
              @if (s.inside; as inside) {
                <div class="spin-stage">
                  <div class="spin-switch" role="group" [attr.aria-label]="iw.views">
                    <button type="button" [attr.aria-pressed]="!insideOn()" (click)="insideOn.set(false)" data-testid="gallery-outside">{{ iw.outside }}</button>
                    <button type="button" [attr.aria-pressed]="insideOn()" (click)="insideOn.set(true)" data-testid="gallery-inside">{{ iw.inside }}</button>
                  </div>
                  @if (insideOn()) {
                    <tb-inside-view class="inside-box" [class.with-spots]="!!inside.spots?.length" [large]="inside.url" [small]="inside.small" [heading]="inside.heading" [title]="title()" [spots]="inside.spots ?? []" ratio="fit" />
                  } @else {
                    <tb-spin-view [urls]="s.urls" [reverse]="s.reverse" [title]="title()" [width]="s.width" [height]="s.height" [spots]="s.spots ?? []"
                      [style.width]="'min(100%, calc((100dvh - ' + (s.spots?.length ? 300 : 250) + 'px) * ' + s.width + ' / ' + s.height + '))'" />
                  }
                </div>
              } @else {
                <tb-spin-view [urls]="s.urls" [reverse]="s.reverse" [title]="title()" [width]="s.width" [height]="s.height" [spots]="s.spots ?? []"
                  [style.width]="'min(100%, calc((100dvh - ' + (s.spots?.length ? 240 : 190) + 'px) * ' + s.width + ' / ' + s.height + '))'" />
              }
            } @else {
              <img [tbPhoto]="items()[i()]?.url" [alt]="label(i())" />
            }
          </div>
          @if (items().length > 1) {
            <button class="lb-arrow l" (click)="go(-1)" aria-label="Previous photo">‹</button>
            <button class="lb-arrow r" (click)="go(1)" aria-label="Next photo">›</button>
            <div class="lb-strip" role="group" aria-label="All photos">
              @for (p of items(); track $index; let k = $index) {
                <button [class.on]="k === i()" [class.spin]="p.spin" [attr.aria-pressed]="k === i()" [attr.aria-label]="label(k)" (click)="i.set(k)">@if (p.video) {<span class="vid-thumb" aria-hidden="true">▶</span>} @else {<img [tbPhoto]="p.url" photoSizes="auto, 72px" alt="" loading="lazy" />}@if (p.spin) {<span aria-hidden="true">{{ tag }}</span>}</button>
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
  /** the listing's YouTube video, its id (the listing's `youtube`: migration 124) */
  readonly video = input<string | null | undefined>(null);
  readonly backdrop = input('sky');
  readonly type = input<string | null | undefined>('car');
  readonly title = input('');
  readonly i = signal(0);
  readonly open = signal(false);
  readonly tag = SPIN_VIEW.tag;
  readonly spinWord = SPIN_VIEW.thumb;
  readonly vw = VIDEO_WORDS;
  readonly iw = INSIDE_VIEW;
  /** the spin's inside chosen in the viewer, rather than its outside (back to the outside on another photo) */
  readonly insideOn = signal(false);
  /** the video's id, only as YouTube's ids are written (the database keeps nothing else) */
  readonly videoId = computed(() => youtubeId(this.video()));
  /** the photos, with the spin second (first when there's no photo) and the video after it */
  readonly items = computed<GalleryItem[]>(() => {
    const photos: GalleryItem[] = this.photos().map((p) => ({ spin: false, url: p.url, angle: p.angle }));
    const s = this.spin();
    const v = this.videoId();
    const after: GalleryItem[] = [...(s?.urls?.length ? [{ spin: true, url: s.urls[0] }] : []), ...(v ? [{ spin: false, url: '', video: v }] : [])];
    return [...photos.slice(0, 1), ...after, ...photos.slice(1)];
  });
  readonly videoAt = computed(() => this.items().findIndex((x) => !!x.video));
  /** YouTube's player, loaded only once a buyer presses Play, and stopped as they move on or close */
  readonly playing = signal(false);
  private readonly sanitizer = inject(DomSanitizer);
  /** the player's address, made once from the checked id (a new one each time would load it again) */
  readonly embedUrl = computed(() => { const v = this.videoId(); return v ? this.sanitizer.bypassSecurityTrustResourceUrl(youtubeEmbed(v)) : null; });
  readonly tiles = computed(() => this.items().slice(0, 5));

  /** How wide a tile's photo is drawn (it fills its tile, so a tile taller than the photo needs a wider photo), for the
   *  size the browser downloads (photo.ts): the first beside the rest on a computer, every tile in four columns under
   *  the first on a phone (the first across it, the rest square). */
  tileSizes(k: number): string {
    const n = this.tiles().length;
    if (k === 0) return `(max-width: 760px) 100vw, ${n === 1 ? 'min(1320px, 100vw)' : n === 2 ? 'min(880px, 61vw)' : 'min(820px, 56vw)'}`;
    const drawn = n === 2 ? 'min(800px, 56vw)' : n === 3 ? 'min(440px, 31vw)' : n === 4 && k === 1 ? 'min(660px, 46vw)' : 'min(400px, 28vw)';
    return `auto, (max-width: 760px) 34vw, ${drawn}`;
  }
  readonly credits = computed(() => {
    const seen = new Map<string, string | null>();
    for (const p of this.photos()) if (p.credit && !seen.has(p.credit)) seen.set(p.credit, p.credit_url || null);
    return [...seen].map(([name, url]) => ({ name, url }));
  });
  private readonly doc = inject(DOCUMENT);
  private readonly dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  touchX: number | null = null;

  constructor() {
    effect((gone) => {
      const d = this.dialog();
      if (!this.open() || !d) return;
      const back = overPage(d.nativeElement);
      d.nativeElement.querySelector<HTMLElement>('.lb-top button')?.focus();
      gone(back);
    });
    // another photo, or the viewer closed: the video stops (its player goes), and the spin is back on its outside
    effect(() => {
      this.i();
      this.open();
      untracked(() => { this.playing.set(false); this.insideOn.set(false); });
    });
  }

  watch(id: string) { return youtubeWatch(id); }

  /** A photo's angle, else its number among the photos; the spin is the spin. */
  label(k: number) {
    const p = this.items()[k];
    if (p?.spin) return SPIN_VIEW.thumb;
    if (p?.video) return VIDEO_WORDS.tag;
    const n = this.items().slice(0, k + 1).filter((x) => !x.spin && !x.video).length;
    return (p && !p.spin && p.angle) || `Photo ${n}`;
  }
  show(k: number) { this.i.set(k); this.open.set(true); this.doc.body.style.overflow = 'hidden'; }
  close() { this.open.set(false); this.doc.body.style.overflow = ''; }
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
