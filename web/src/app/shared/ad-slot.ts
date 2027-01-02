import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, PLATFORM_ID, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AD_ASK, AD_LABEL, AD_SIZES, adChosen, adFor, adFreePath, adHref, adSeenBody, boxFor, type AdContext, type AdSpot } from '@/lib/ads';
import { AD_OPTIONS } from '@/lib/adOptions';
import { Ads } from '../core/ads';
import { Site } from '../core/site';
import { AdAbout } from './ad-about';
import { CarArt } from './car-art';

// (a native ad among the listings is NativeAd's, never a banner spot's)
// (the large banner or video in the first place among the listings is LargeAd's: migration 146)
const SHAPE: Record<AdSpot, string> = { home: 'ad ad-wide ad-bill', search: 'ad ad-wide', rail: 'ad ad-tall', lot: 'ad ad-wide', watch: 'ad ad-wide', native: 'ad ad-wide', large: 'ad ad-wide' };
// desk: the rail beside search results, a skyscraper from 1,200 px and a half page from 1,440 (migration 146)
const MEDIA = { phone: '(max-width: 599px)', wide: '(min-width: 600px)', desk: '(min-width: 1200px)', xwide: '(min-width: 1440px)' } as const;
export type AdScreen = keyof typeof MEDIA;

/** The browser asked not to be tracked: its views aren't counted at all. */
const optedOut = () => {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1';
};

/**
 * One of our ad spots (src/lib/ads.ts; the first website's AdSlot): a paid banner (a campaign that has the spot to
 * itself, else one bought by the thousand views that's aimed at this page, `ctx`, picked by how far behind it is), else
 * one of our own, else (where staff have chosen it) the "Ad space" card that links to /advertise; else nothing. The
 * page tells it only what it's about (its category, state and price range), never anything about the person looking.
 * The space is set by CSS before anything
 * loads (container queries on .ad), so nothing on the page moves when the banner arrives. The picture is chosen in the
 * browser, from the space the spot actually has; a view is counted once half of it has been on screen for a second
 * (totals only: /api/ads/seen), and a click goes through /go/ad/[id], which counts it and sends people on. Both are
 * counted by the size it was shown at and what the page is about (migration 119: the advertiser's report has both).
 * Every banner has its options beside its label, as in the apps (migration 121): "About this ad" says why it's there
 * and takes a report (AdAbout).
 */
@Component({
  selector: 'tb-ad-slot',
  imports: [RouterLink, CarArt, AdAbout],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  // its options beside its label: the row stays the label's height, so nothing on the page moves
  styles: `
    .ad-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
    .ad-more{flex:none;width:28px;height:28px;margin:-8px -6px -8px 0;padding:0;border:0;border-radius:14px;background:transparent;color:var(--muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s ease,color .15s ease}
    .ad-more svg{display:block;fill:currentColor}
    .ad-more:hover{background:var(--panel);color:var(--ink)}
    .ad-more:focus-visible{outline:3px solid var(--blue);outline-offset:1px}
    @media (prefers-reduced-motion:reduce){.ad-more{transition:none}}
  `,
  template: `
    @if (pick(); as p) {
      <div #box role="group" [class]="shape()" [attr.data-spot]="spot()" [attr.aria-label]="label()">
        <div class="ad-fig">
          <div class="ad-head">
            <span class="ad-tag">{{ label() }}</span>
            @if (p.show === 'banner') {
              <button #more type="button" class="ad-more" [attr.aria-label]="opts.button + ': ' + p.banner.alt" [title]="opts.button + ': ' + p.banner.alt" aria-haspopup="dialog"
                (click)="about.set(true)" [attr.data-testid]="'ad-about-' + spot()">
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="3" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="13" cy="8" r="1.5" /></svg>
              </button>
            }
          </div>
          @if (p.show === 'ask') {
            <a [class]="'ad-box ad-ask ask-' + spot()" routerLink="/advertise" [attr.data-testid]="'ad-' + spot()">
              <span class="ad-ask-tape" aria-hidden="true"></span>
              <span class="ad-ask-copy">
                <b class="ad-ask-h">{{ ask.heading }} <span class="serif">{{ ask.headingSerif }}</span></b>
                <span class="ad-ask-p">{{ ask.lede }}</span>
                <span class="ad-ask-list">@for (x of ask.points; track x) { <span>{{ x }}</span> }</span>
              </span>
              <span class="ad-ask-go">{{ ask.go }}</span>
              <span class="ad-ask-art" aria-hidden="true"><tb-car-art type="truck" /></span>
            </a>
          } @else {
            @let b = p.banner;
            <a #banner class="ad-box ad-banner" [href]="href()" [attr.target]="b.external ? '_blank' : null"
              [attr.rel]="b.external ? 'sponsored noopener' : 'sponsored'" [attr.data-testid]="'ad-' + spot()">
              @if (image(); as img) {
                <img [src]="img.src" [alt]="b.alt" [width]="img.w" [height]="img.h" loading="lazy" decoding="async" />
              } @else {
                <span class="sr-only">{{ b.alt }}</span>
              }
            </a>
          }
        </div>
      </div>
      @if (about() && p.show === 'banner') {
        <tb-ad-about [banner]="p.banner" [spot]="spot()" [chosen]="chosen()" (closed)="shut()" />
      }
    }
  `,
})
export class AdSlot {
  readonly spot = input.required<AdSpot>();
  /** which of a spot's banners, so two spots on one page can differ */
  readonly n = input(0);
  /** shown on this kind of screen and no other (the feed's spot after the 3rd listing on a phone, the 6th on anything wider) */
  readonly screen = input<AdScreen | null>(null);
  /** a class of the page's own (the home page's band) */
  readonly extra = input('');
  /** what the page is about, as a campaign can be aimed at it (searchContext(), listingContext()); none: every page */
  readonly ctx = input<AdContext | null>(null);
  private readonly ads = inject(Ads);
  private readonly site = inject(Site);
  private readonly path = inject(Router).url.split(/[?#]/)[0];
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly ask = AD_ASK;
  readonly opts = AD_OPTIONS;
  /** its options are open ("About this ad") */
  readonly about = signal(false);
  private readonly more = viewChild<ElementRef<HTMLButtonElement>>('more');
  /** in the browser, once the page has hydrated: the clock, the screen and the space are known */
  private readonly live = signal(false);
  private readonly roll = signal(0);
  private readonly fits = signal(true);
  private readonly width = signal(0);
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  private readonly bannerLink = viewChild<ElementRef<HTMLAnchorElement>>('banner');

  readonly pick = computed(() => {
    const d = this.ads.data();
    if (!d || adFreePath(this.path) || !this.fits()) return null;
    return adFor(this.spot(), d.settings, d.banners, this.live() ? Date.now() : null, this.n() + this.roll(), this.ctx() ?? {}, this.ads.mine());
  });
  /** why a business's Dealer Ads are this person's (migration 149), for its options */
  readonly chosen = computed(() => { const p = this.pick(); return p && p.show === 'banner' ? adChosen(p.banner, this.ctx() ?? {}, this.ads.mine()) : null; });
  readonly label = computed(() => { const p = this.pick(); return !p ? '' : p.show === 'ask' ? AD_LABEL.ask : AD_LABEL[p.banner.kind]; });
  readonly shape = computed(() => `${SHAPE[this.spot()]}${this.screen() ? ` ad-only-${this.screen()}` : ''}${this.extra() ? ` ${this.extra()}` : ''}`);
  /** the size it's shown at, once the space is known */
  readonly size = computed(() => (this.live() && this.width() > 0 ? boxFor(this.spot(), this.width()) : null));
  readonly image = computed(() => {
    const p = this.pick(), size = this.size();
    if (!p || p.show !== 'banner' || !size) return null;
    const src = p.banner.images[size];
    return src ? { src: this.site.adImage(src), w: AD_SIZES[size].w, h: AD_SIZES[size].h } : null;
  });
  /** its link: counted by the size it's shown at and what the page is about */
  readonly href = computed(() => { const p = this.pick(); return p && p.show === 'banner' ? adHref(p.banner.id, this.spot(), this.size(), this.ctx()) : null; });

  /** Its options closed: the keyboard goes back to the button that opened them. */
  shut() {
    this.about.set(false);
    this.more()?.nativeElement.focus();
  }

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      this.live.set(true);
      this.roll.set(Math.floor(Math.random() * 1000));
      const screen = this.screen();
      if (screen) {
        const mq = window.matchMedia(MEDIA[screen]);
        const on = () => this.fits.set(mq.matches);
        on();
        mq.addEventListener('change', on);
        destroy.onDestroy(() => mq.removeEventListener('change', on));
      }
    });
    // the space the spot has, as it changes
    effect((onCleanup) => {
      const el = this.box()?.nativeElement;
      if (!this.browser || !el || typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(([e]) => this.width.set(Math.round(e.contentRect.width)));
      ro.observe(el);
      onCleanup(() => ro.disconnect());
    });
    // a view: half the banner on screen for a second, once per page
    effect((onCleanup) => {
      const el = this.bannerLink()?.nativeElement;
      const p = this.pick();
      if (!this.browser || !el || !p || p.show !== 'banner' || typeof IntersectionObserver === 'undefined' || optedOut()) return;
      const id = p.banner.id, spot = this.spot();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const io = new IntersectionObserver(([e]) => {
        if (e.intersectionRatio >= 0.5) {
          timer ??= setTimeout(() => {
            io.disconnect();
            const body = adSeenBody(id, spot, untracked(() => this.size()), untracked(() => this.ctx()));
            try { if (navigator.sendBeacon?.('/api/ads/seen', new Blob([body], { type: 'text/plain' }))) return; } catch { /* fall through */ }
            fetch('/api/ads/seen', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => undefined);
          }, 1000);
        } else if (timer) { clearTimeout(timer); timer = null; }
      }, { threshold: [0, 0.5, 1] });
      io.observe(el);
      onCleanup(() => { io.disconnect(); if (timer) clearTimeout(timer); });
    });
  }
}
