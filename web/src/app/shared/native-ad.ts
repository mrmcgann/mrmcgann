import { ChangeDetectionStrategy, Component, ElementRef, PLATFORM_ID, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { AD_LABEL, NATIVE_LOGO, NATIVE_SIZE, adChosen, adFor, adFreePath, adHref, adSeenBody, type AdContext, type Banner, type NativeCopy } from '@/lib/ads';
import { AD_OPTIONS } from '@/lib/adOptions';
import { Ads } from '../core/ads';
import { Site } from '../core/site';
import { AdAbout } from './ad-about';

/** What a native ad's card shows: its words, its picture and logo (addresses), and its link. */
export interface NativeShown { kind: 'paid' | 'ours'; copy: NativeCopy; picture: string | null; logo: string | null; href: string | null; external: boolean; id: number | null }

/** The browser asked not to be tracked: its views aren't counted at all. */
const optedOut = () => {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1';
};

/**
 * A native ad among the listings (migration 120; register section 68), the way the reference site's are: laid out like a search
 * result in the site's own type, its words built in (a headline, a line, a button and the advertiser's name with their
 * logo) and its picture cropped from the middle as a listing's photo is, and marked "Advertisement" at the top ("From
 * Tyrebiter" for ours), so it's plainly an ad (AANA Code of Ethics cl 2.7). No price, bids, time left, watch or compare:
 * nothing a listing has that would pass it off as one. Picked as AdSlot picks (a campaign bought by the thousand views
 * aimed at the page, by how far behind it is, else one of ours; never the "Ad space" card); a view is counted once half
 * of it has been on screen for a second, and a click goes through /go/ad/[id], both by its size and what the page is
 * about. Its options sit in its corner, outside its link, as in the apps (migration 121): "About this ad" says why it's
 * there and takes a report (AdAbout). `preview` draws it for staff as it will look, with nothing counted and no options.
 */
@Component({
  selector: 'tb-native-ad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .nat-ad{grid-column:1/-1;display:block;min-width:0;position:relative}
    .nat-more{position:absolute;top:16px;right:10px;z-index:1;width:28px;height:28px;padding:0;border:0;border-radius:14px;background:transparent;color:var(--muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
    .nat-more svg{display:block;fill:currentColor}
    .nat-more:hover{background:#FFFFFF;color:var(--ink)}
    .nat-more:focus-visible{outline:3px solid var(--blue);outline-offset:1px}
    .nat{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:20px;align-items:start;padding:14px;border-radius:30px;background:var(--panel);color:var(--ink);text-decoration:none;transition:box-shadow .2s ease}
    a.nat:hover{box-shadow:0 14px 34px rgba(29,29,31,.12)}
    a.nat:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
    .nat-pic{display:block;aspect-ratio:4/3;border-radius:22px;overflow:hidden;background:var(--panel2)}
    .nat-pic img{display:block;width:100%;height:100%;object-fit:cover;object-position:center}
    .nat-body{display:flex;flex-direction:column;align-items:flex-start;gap:9px;min-width:0;padding:4px 4px 0}
    .nat-tag{font-size:12px;font-weight:700;line-height:1;padding:6px 10px;border-radius:10px;background:#FFFFFF;color:var(--ink);box-shadow:inset 0 0 0 1px var(--line)}
    .nat-from{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;color:var(--ink2);min-width:0}
    .nat-from img{width:28px;height:28px;border-radius:8px;object-fit:cover;flex:none;background:#FFFFFF}
    .nat-from span{overflow-wrap:anywhere}
    .nat-h{font-size:21px;font-weight:800;letter-spacing:-0.025em;line-height:1.15;text-wrap:balance;overflow-wrap:anywhere}
    .nat-p{font-size:15px;line-height:1.45;color:var(--ink2);overflow-wrap:anywhere}
    .nat-cta{margin-top:4px;min-height:38px;padding:0 16px;border-radius:19px;background:var(--ink);color:#FFFFFF;font-size:14px;font-weight:700;display:inline-flex;align-items:center}
    @media (max-width:599px){
      .nat{grid-template-columns:minmax(0,42%) minmax(0,1fr);gap:12px;padding:10px;border-radius:22px}
      .nat-pic{aspect-ratio:1;border-radius:16px}
      .nat-body{gap:7px;padding:2px 0 0}
      .nat-h{font-size:17px}
      .nat-p{font-size:14px}
      .nat-cta{min-height:34px;font-size:13px;padding:0 13px}
      .nat-more{top:10px;right:6px}
    }
    @media (prefers-reduced-motion:reduce){.nat{transition:none}}
  `,
  template: `
    @if (shown(); as s) {
      <div class="nat-ad" role="group" data-spot="native" [attr.aria-label]="label()">
        @if (s.href) {
          <a #link class="nat" [href]="s.href" [attr.target]="s.external ? '_blank' : null" [attr.rel]="s.external ? 'sponsored noopener' : 'sponsored'" data-testid="ad-native">
            <ng-container *ngTemplateOutlet="card; context: { $implicit: s }" />
          </a>
          <button #more type="button" class="nat-more" [attr.aria-label]="opts.button" [title]="opts.button" aria-haspopup="dialog"
            (click)="about.set(true)" data-testid="ad-about-native">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="3" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="13" cy="8" r="1.5" /></svg>
          </button>
        } @else {
          <div class="nat" data-testid="ad-native-preview"><ng-container *ngTemplateOutlet="card; context: { $implicit: s }" /></div>
        }
      </div>
      @if (about() && picked(); as b) {
        <tb-ad-about [banner]="b" spot="native" [chosen]="chosen(b)" (closed)="shut()" />
      }
    }
    <ng-template #card let-s>
      <span class="nat-pic">@if (s.picture) {<img [src]="s.picture" alt="" [width]="size.w" [height]="size.h" loading="lazy" decoding="async" />}</span>
      <span class="nat-body">
        <span class="nat-tag" data-testid="ad-native-tag">{{ label() }}</span>
        <span class="nat-from">@if (s.logo) {<img [src]="s.logo" alt="" width="28" height="28" loading="lazy" decoding="async" />}<span data-testid="ad-native-name">{{ s.copy.name }}</span></span>
        <span class="nat-h" data-testid="ad-native-headline">{{ s.copy.headline }}</span>
        <span class="nat-p" data-testid="ad-native-body">{{ s.copy.body }}</span>
        <span class="nat-cta" data-testid="ad-native-cta">{{ s.copy.cta }}</span>
      </span>
    </ng-template>
  `,
  imports: [NgTemplateOutlet, AdAbout],
})
export class NativeAd {
  /** what the page is about (the search, the category page), as a campaign can be aimed at it; nothing about the person */
  readonly ctx = input<AdContext | null>(null);
  /** why a business's Dealer Ads are this person's (migration 149), for its options */
  readonly chosen = (b: Banner) => adChosen(b, this.ctx() ?? {}, this.ads.mine());
  /** which of the ads it can show, so two native spots on one page can differ */
  readonly n = input(0);
  /** staff's preview: drawn as it will look, never counted or linked */
  readonly preview = input<Omit<NativeShown, 'href' | 'external' | 'id'> | null>(null);
  private readonly ads = inject(Ads);
  private readonly site = inject(Site);
  private readonly path = inject(Router).url.split(/[?#]/)[0];
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly size = { w: 702, h: 367 };
  readonly opts = AD_OPTIONS;
  /** its options are open ("About this ad") */
  readonly about = signal(false);
  /** in the browser, once the page has hydrated: the clock is known */
  private readonly live = signal(false);
  private readonly roll = signal(0);
  private readonly link = viewChild<ElementRef<HTMLAnchorElement>>('link');
  private readonly more = viewChild<ElementRef<HTMLButtonElement>>('more');

  /** the native ad it shows (never in staff's preview) */
  readonly picked = computed<Banner | null>(() => {
    const d = this.ads.data();
    if (this.preview() || !d || adFreePath(this.path)) return null;
    const pick = adFor('native', d.settings, d.banners, this.live() ? Date.now() : null, this.n() + this.roll(), this.ctx() ?? {}, this.ads.mine());
    return pick && pick.show === 'banner' && pick.banner.native ? pick.banner : null;
  });

  readonly shown = computed<NativeShown | null>(() => {
    const p = this.preview();
    if (p) return { ...p, href: null, external: false, id: null };
    const b = this.picked();
    if (!b) return null;
    const pic = b.images[NATIVE_SIZE], logo = b.images[NATIVE_LOGO];
    return {
      kind: b.kind, copy: b.native!, picture: pic ? this.site.adImage(pic) : null, logo: logo ? this.site.adImage(logo) : null,
      href: adHref(b.id, 'native', NATIVE_SIZE, this.ctx()), external: b.external, id: b.id,
    };
  });
  readonly label = computed(() => { const s = this.shown(); return s ? AD_LABEL[s.kind] : ''; });

  /** Its options closed: the keyboard goes back to the button that opened them. */
  shut() {
    this.about.set(false);
    this.more()?.nativeElement.focus();
  }

  constructor() {
    afterNextRender(() => {
      this.live.set(true);
      this.roll.set(Math.floor(Math.random() * 1000));
    });
    // a view: half of it on screen for a second, once per page
    effect((onCleanup) => {
      const el = this.link()?.nativeElement;
      const s = this.shown();
      if (!this.browser || !el || !s || s.id === null || typeof IntersectionObserver === 'undefined' || optedOut()) return;
      const id = s.id;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const io = new IntersectionObserver(([e]) => {
        if (e.intersectionRatio >= 0.5) {
          timer ??= setTimeout(() => {
            io.disconnect();
            const body = adSeenBody(id, 'native', NATIVE_SIZE, untracked(() => this.ctx()));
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
