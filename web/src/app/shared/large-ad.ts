import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, PLATFORM_ID, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { AD_LABEL, LARGE_SIZE, VIDEO_AD, adChosen, adFor, adFreePath, adHref, adSeenBody, adVideoBody, inSearchLarge, videoMarks, type AdContext, type AdVideoEvent, type Banner } from '@/lib/ads';
import { AD_OPTIONS } from '@/lib/adOptions';
import { Ads } from '../core/ads';
import { Site } from '../core/site';
import { AdAbout } from './ad-about';
import { AdSlot } from './ad-slot';

/** The browser asked not to be tracked: nothing about the ad is counted at all. */
const optedOut = () => {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1';
};

/** Someone asked their device for less motion, or to save data: a video waits for them to press play. */
const calm = () => {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true || nav.connection?.saveData === true;
};

/** Play, and when the browser won't (it can refuse even a muted video), hold it until the person presses play. */
const start = (el: HTMLVideoElement, held: () => void) => {
  const p = el.play() as Promise<void> | undefined;
  if (p && typeof p.catch === 'function') p.catch(held);
};

/** Send one count (a view, or one of a video's events), as the ad slots do: a beacon, else a fetch that outlives the page. */
const send = (body: string) => {
  try { if (navigator.sendBeacon?.('/api/ads/seen', new Blob([body], { type: 'text/plain' }))) return; } catch { /* fall through */ }
  fetch('/api/ads/seen', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => undefined);
};

/**
 * The first ad place in search results and on category pages (migration 146; register section 95), the way the reference site's
 * "640x360 in-search" banner and its "Video in-search" are: on a screen wide enough for 640 x 360 (desktops and
 * tablets), the large banner (inSearchLarge(): a campaign bought by the thousand views and aimed at the page, else one of
 * ours where nobody's paid for the place; never while the spot between results is booked to one advertiser by the day
 * or week), else the usual banner between results (AdSlot, spot "search"), which a phone always gets. Its video, if it
 * has one, plays muted once half of it is on screen and stops when it isn't; the sound and pausing are the person's,
 * it doesn't loop, and it waits for them to press play when they've asked their device for less motion or to save data.
 * Its banner shows before it plays and in its place whenever it can't. It's counted as the reference site reports its video: a view
 * when half of it has been on screen for a second, a play when it starts, each quarter it gets through, the end, and the
 * seconds watched (POST /api/ads/seen), by its size and what the page is about; totals only, never who. A click anywhere
 * on it but its buttons goes through /go/ad/[id]. Its options sit beside its label, as every ad's do (AdAbout).
 */
@Component({
  selector: 'tb-large-ad',
  imports: [AdAbout, AdSlot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ad-first{container-type:inline-size;container-name:adfirst;min-width:0;width:100%}
    @container adfirst (max-width:639.98px){.ad-first > .ad-large{display:none}}
    @container adfirst (min-width:640px){.ad-first-else{display:none}}
    .ad-large .ad-fig{width:640px}
    .ad-large .ad-box{aspect-ratio:640/360;border-radius:24px;background:var(--ink)}
    .ad-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
    .ad-more{flex:none;width:28px;height:28px;margin:-8px -6px -8px 0;padding:0;border:0;border-radius:14px;background:transparent;color:var(--muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s ease,color .15s ease}
    .ad-more svg{display:block;fill:currentColor}
    .ad-more:hover{background:var(--panel);color:var(--ink)}
    .ad-more:focus-visible,.vid-btn:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
    .vid-pic,.vid{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}
    .vid{background:transparent}
    .vid-link{position:absolute;inset:0;z-index:1;border-radius:inherit}
    .vid-link:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
    .vid-bar{position:absolute;left:12px;bottom:12px;z-index:2;display:flex;gap:8px}
    .vid-btn{width:40px;height:40px;padding:0;border:0;border-radius:20px;background:rgba(29,29,31,.72);color:#FFFFFF;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s ease}
    .vid-btn:hover{background:rgba(29,29,31,.9)}
    .vid-btn svg{display:block;fill:currentColor}
    .vid-again{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2;height:44px;padding:0 20px;border:0;border-radius:22px;background:#FFFFFF;color:var(--ink);font-weight:700;font-size:15px;display:inline-flex;align-items:center;gap:8px;cursor:pointer;box-shadow:0 10px 30px rgba(0,0,0,.25)}
    .vid-again svg{fill:currentColor}
    .vid-again:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
    @media (prefers-reduced-motion:reduce){.ad-more,.vid-btn{transition:none}}
  `,
  template: `
    @if (pick(); as b) {
      <div [class]="'ad-first' + (screen() ? ' ad-only-' + screen() : '')">
        <div #box role="group" class="ad ad-large" data-spot="large" [attr.aria-label]="label()">
          <div class="ad-fig">
            <div class="ad-head">
              <span class="ad-tag">{{ label() }}</span>
              <button #more type="button" class="ad-more" [attr.aria-label]="opts.button" [title]="opts.button" aria-haspopup="dialog" (click)="about.set(true)" data-testid="ad-about-large">
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="3" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="13" cy="8" r="1.5" /></svg>
              </button>
            </div>
            @if (video(); as v) {
              <div class="ad-box" data-testid="ad-large-video">
                @if (picture()) { <img class="vid-pic" [src]="picture()" alt="" width="640" height="360" loading="lazy" decoding="async" /> }
                <video #player class="vid" muted playsinline preload="none" aria-hidden="true" tabindex="-1" [attr.src]="near() ? v : null" [attr.poster]="picture()"
                  (playing)="onPlaying()" (pause)="playing.set(false)" (timeupdate)="onTime()" (ended)="onEnded()" (error)="failed.set(true)" (seeking)="mark()"></video>
                <a #link class="vid-link" [href]="href()" [attr.target]="b.external ? '_blank' : null" [attr.rel]="b.external ? 'sponsored noopener' : 'sponsored'" data-testid="ad-large">
                  <span class="sr-only">{{ b.alt }}</span>
                </a>
                @if (ended()) {
                  <button type="button" class="vid-again" (click)="again()" data-testid="ad-large-again">
                    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 2a6 6 0 1 1-5.66 4h1.6A4.5 4.5 0 1 0 8 3.5V6L4.5 3 8 0z" /></svg>{{ vw.again }}
                  </button>
                } @else {
                  <div class="vid-bar">
                    <button type="button" class="vid-btn" (click)="toggle()" [attr.aria-label]="playing() ? vw.pause : vw.play" [title]="playing() ? vw.pause : vw.play" data-testid="ad-large-play">
                      @if (playing()) {
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="3" y="2" width="3.5" height="12" rx="1" /><rect x="9.5" y="2" width="3.5" height="12" rx="1" /></svg>
                      } @else {
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 2.5v11a.8.8 0 0 0 1.2.7l9-5.5a.8.8 0 0 0 0-1.4l-9-5.5A.8.8 0 0 0 4 2.5z" /></svg>
                      }
                    </button>
                    @if (sound()) {
                      <button type="button" class="vid-btn" (click)="hear()" [attr.aria-label]="muted() ? vw.soundOn : vw.soundOff" [title]="muted() ? vw.soundOn : vw.soundOff" data-testid="ad-large-sound">
                        @if (muted()) {
                          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 6h2.5L8 3v10l-3.5-3H2z" /><path d="M10.5 6l4 4m0-4l-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none" /></svg>
                        } @else {
                          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 6h2.5L8 3v10l-3.5-3H2z" /><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6 6 0 0 1 0 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none" /></svg>
                        }
                      </button>
                    }
                  </div>
                }
              </div>
            } @else {
              <a #link class="ad-box ad-banner" [href]="href()" [attr.target]="b.external ? '_blank' : null" [attr.rel]="b.external ? 'sponsored noopener' : 'sponsored'" data-testid="ad-large">
                @if (picture()) { <img [src]="picture()" [alt]="b.alt" width="640" height="360" loading="lazy" decoding="async" /> } @else { <span class="sr-only">{{ b.alt }}</span> }
              </a>
            }
          </div>
        </div>
        <div class="ad-first-else"><tb-ad-slot spot="search" [ctx]="ctx()" /></div>
      </div>
      @if (about()) {
        <tb-ad-about [banner]="b" spot="large" [chosen]="chosen(b)" (closed)="shut()" />
      }
    } @else {
      <tb-ad-slot spot="search" [screen]="screen()" [ctx]="ctx()" />
    }
  `,
})
export class LargeAd {
  /** what the page is about (the search, the category page), as a campaign can be aimed at it; nothing about the person */
  readonly ctx = input<AdContext | null>(null);
  /** why a business's Dealer Ads are this person's (migration 149), for its options */
  readonly chosen = (b: Banner) => adChosen(b, this.ctx() ?? {}, this.ads.mine());
  /** shown on this kind of screen and no other (a category grid's place after the 6th card is "wide") */
  readonly screen = input<'wide' | null>(null);
  private readonly ads = inject(Ads);
  private readonly site = inject(Site);
  private readonly path = inject(Router).url.split(/[?#]/)[0];
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly opts = AD_OPTIONS;
  readonly vw = VIDEO_AD;
  /** its options are open ("About this ad") */
  readonly about = signal(false);
  /** in the browser, once the page has hydrated: the clock is known */
  private readonly live = signal(false);
  private readonly roll = signal(0);
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  private readonly link = viewChild<ElementRef<HTMLAnchorElement>>('link');
  private readonly more = viewChild<ElementRef<HTMLButtonElement>>('more');
  private readonly player = viewChild<ElementRef<HTMLVideoElement>>('player');
  /** near the screen: the video starts loading */
  readonly near = signal(false);
  /** half of it on screen */
  private readonly seen = signal(false);
  readonly playing = signal(false);
  readonly ended = signal(false);
  readonly muted = signal(true);
  /** the video couldn't play: the banner shows in its place */
  readonly failed = signal(false);
  /** the person paused it, or (asking for less motion or to save data) hasn't pressed play */
  private readonly held = signal(false);
  /** what's been counted on this page (once each), and the seconds watched not yet sent */
  private readonly counted = new Set<AdVideoEvent>();
  private watched = 0;
  private at = 0;

  /** the large banner to show here, when one can (else the search spot's banner, which a phone always gets) */
  readonly pick = computed<Banner | null>(() => {
    const d = this.ads.data();
    if (!d || adFreePath(this.path)) return null;
    const now = this.live() ? Date.now() : null, ctx = this.ctx() ?? {};
    if (!inSearchLarge(d.settings, d.banners, now, ctx, this.ads.mine())) return null;
    const p = adFor('large', d.settings, d.banners, now, this.roll(), ctx, this.ads.mine());
    return p && p.show === 'banner' ? p.banner : null;
  });
  readonly label = computed(() => { const b = this.pick(); return b ? AD_LABEL[b.kind] : ''; });
  readonly picture = computed(() => { const p = this.pick()?.images[LARGE_SIZE]; return p ? this.site.adImage(p) : null; });
  /** its video's address, until it can't play */
  readonly video = computed(() => (this.failed() ? null : this.pick()?.video?.url ?? null));
  /** a video with sound has the button that turns it on */
  readonly sound = computed(() => this.pick()?.video?.audio === true);
  readonly href = computed(() => { const b = this.pick(); return b ? adHref(b.id, 'large', LARGE_SIZE, this.ctx()) : null; });

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      this.live.set(true);
      this.roll.set(Math.floor(Math.random() * 1000));
      if (calm()) this.held.set(true);
      const away = () => { if (document.visibilityState === 'hidden') this.flush(); };
      document.addEventListener('visibilitychange', away);
      destroy.onDestroy(() => { document.removeEventListener('visibilitychange', away); this.flush(); });
    });
    // a different banner (a cached page caught up, or the turn moved on): nothing of the last one carries over
    effect(() => {
      this.pick();
      untracked(() => { this.flush(); this.counted.clear(); this.ended.set(false); this.failed.set(false); this.near.set(false); this.playing.set(false); });
    });
    // near the screen: load the video; half of it on screen for a second: a view
    effect((onCleanup) => {
      const el = this.box()?.nativeElement;
      const b = this.pick();
      if (!this.browser || !el || !b || typeof IntersectionObserver === 'undefined') return;
      const nearby = new IntersectionObserver(([e]) => { if (e.isIntersecting) { this.near.set(true); nearby.disconnect(); } }, { rootMargin: '300px 0px' });
      nearby.observe(el);
      let timer: ReturnType<typeof setTimeout> | null = null;
      const counting = !optedOut();
      const half = new IntersectionObserver(([e]) => {
        const on = e.intersectionRatio >= 0.5;
        this.seen.set(on);
        if (!counting) return;
        if (on) {
          timer ??= setTimeout(() => send(adSeenBody(b.id, 'large', LARGE_SIZE, untracked(() => this.ctx()))), 1000);
        } else if (timer) { clearTimeout(timer); timer = null; }
      }, { threshold: [0, 0.5, 1] });
      half.observe(el);
      onCleanup(() => { nearby.disconnect(); half.disconnect(); if (timer) clearTimeout(timer); });
    });
    // it plays while half of it is on screen, unless it's been paused, it's ended or it's waiting for play
    effect(() => {
      const el = this.player()?.nativeElement;
      const go = this.seen() && this.near() && !this.held() && !this.ended();
      if (!el) return;
      el.muted = this.muted();
      if (go && el.paused) start(el, () => this.held.set(true));
      else if (!go && !el.paused) el.pause();
    });
  }

  /** Count one of the video's events once (the seconds watched each time they're sent). */
  private count(e: AdVideoEvent, seconds: number | null = null): void {
    const b = this.pick();
    if (!b || !this.browser || optedOut() || (e !== 'watched' && this.counted.has(e))) return;
    this.counted.add(e);
    send(adVideoBody(b.id, e, this.ctx(), seconds));
  }

  /** The seconds watched since they were last sent. */
  private flush(): void {
    if (this.watched >= 0.5) this.count('watched', this.watched);
    this.watched = 0;
  }

  onPlaying(): void {
    this.playing.set(true);
    this.mark();
    this.count('play');
  }

  /** Where it is now, so only time it really plays is counted. */
  mark(): void { this.at = this.player()?.nativeElement.currentTime ?? 0; }

  onTime(): void {
    const el = this.player()?.nativeElement;
    if (!el) return;
    const t = el.currentTime, step = t - this.at;
    if (!el.paused && step > 0 && step < 1.5) this.watched += step;
    this.at = t;
    for (const m of videoMarks(t, el.duration)) this.count(m);
  }

  onEnded(): void {
    this.playing.set(false);
    this.ended.set(true);
    this.count('done');
    this.flush();
  }

  /** Play or pause, as the person chooses. */
  toggle(): void {
    const el = this.player()?.nativeElement;
    if (!el) return;
    if (this.playing()) {
      this.held.set(true);
      el.pause();
    } else {
      this.held.set(false);
      this.near.set(true);
      start(el, () => this.held.set(true));
    }
  }

  /** The sound on or off, as the person chooses: turning it on plays it. */
  hear(): void {
    const on = this.muted();
    this.muted.set(!on);
    const el = this.player()?.nativeElement;
    if (el) el.muted = !on;
    if (on && !this.playing()) this.toggle();
  }

  /** From the start again. */
  again(): void {
    const el = this.player()?.nativeElement;
    if (!el) return;
    el.currentTime = 0;
    this.at = 0;
    this.ended.set(false);
    this.held.set(false);
    start(el, () => this.held.set(true));
  }

  /** Its options closed: the keyboard goes back to the button that opened them. */
  shut(): void {
    this.about.set(false);
    this.more()?.nativeElement.focus();
  }
}
