import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { VIDEO_AD } from '@/lib/ads';
import { AD_OPTIONS } from '@/lib/adOptions';
import { LargeAd } from './large-ad';

const video = { url: 'https://media.example.com/ad-banners/videos/1b0e7c52-4a7e-4a37-9d8a-0f6f6e0c1a11.mp4', seconds: 20, width: 1280, height: 720, audio: true };
const boats = {
  id: 9, kind: 'paid', alt: 'Summer sale: boats', spots: ['large'], images: { '640x360': 'banners/9-640.jpg' }, external: true,
  starts_at: '2026-01-01T00:00:00Z', ends_at: null, buy: 'views', weight: 300, aim: { cats: ['boats'], states: ['QLD'], min: null, max: null }, video,
};
const between = { id: 4, kind: 'ours', alt: 'Sell yours here', spots: ['search'], images: { '728x90': 'banners/4-728.png', '300x250': 'banners/4-300.png' }, external: false, starts_at: '2026-01-01T00:00:00Z', ends_at: null };
const settings = { spots: { search: true, large: true }, placeholder: { search: true, large: false } };
const page = { cat: 'boats', state: 'QLD', min: 20000, max: 60000 };

/** IntersectionObserver as the browser runs it, moved by the test: every observer sees the ratio given. */
class Seeing {
  static all: Seeing[] = [];
  constructor(private readonly fn: (e: { isIntersecting: boolean; intersectionRatio: number }[]) => void) { Seeing.all.push(this); }
  observe() { /* nothing */ }
  disconnect() { Seeing.all = Seeing.all.filter((x) => x !== this); }
  static see(ratio: number) { for (const o of [...Seeing.all]) o.fn([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]); }
}

/** What went out as beacons, as sent. */
let beacons: Blob[] = [];
const sent = async () => Promise.all(beacons.map(async (b) => JSON.parse(await b.text()) as Record<string, unknown>));
let plays = 0;
let pauses = 0;

beforeEach(() => {
  beacons = [];
  plays = 0;
  pauses = 0;
  Seeing.all = [];
  vi.stubGlobal('IntersectionObserver', Seeing);
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: (_url: string, blob: Blob) => { beacons.push(blob); return true; } });
  Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: null });
  // the browser plays when asked, and says so as it does (jsdom has no media)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    plays++;
    Object.defineProperty(this, 'paused', { configurable: true, value: false });
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    pauses++;
    Object.defineProperty(this, 'paused', { configurable: true, value: true });
    this.dispatchEvent(new Event('pause'));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

async function mount(answer: object, ctx: object | null = page, screen: 'wide' | null = null) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(LargeAd);
  f.componentRef.setInput('ctx', ctx);
  f.componentRef.setInput('screen', screen);
  const http = TestBed.inject(HttpTestingController);
  http.expectOne((r) => r.url.endsWith('/api/ads')).flush(answer);
  await f.whenStable();
  f.detectChanges();
  const again = async () => { await f.whenStable(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
  await again();
  return { f, el: f.nativeElement as HTMLElement, http, again };
}
const q = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`);
const player = (el: HTMLElement) => el.querySelector('video') as HTMLVideoElement;
/** The video's clock moved on to `t` seconds, as the browser says while it plays. */
const at = (v: HTMLVideoElement, t: number, length = 20) => {
  Object.defineProperty(v, 'duration', { configurable: true, value: length });
  Object.defineProperty(v, 'currentTime', { configurable: true, writable: true, value: t });
  v.dispatchEvent(new Event('timeupdate'));
};
/** It plays from `from` to `to` seconds, the browser saying where it is every quarter of a second. */
const run = (v: HTMLVideoElement, from: number, to: number) => { for (let t = from; t <= to + 1e-9; t += 0.25) at(v, Math.round(t * 100) / 100); };

describe('LargeAd (migration 146)', () => {
  it('in the first ad place, a campaign aimed at the search: its banner first, its video muted and quiet until it\'s near, its click counted by the page', async () => {
    const { el } = await mount({ settings, banners: [between, boats] });
    const aside = el.querySelector('aside.ad-large') as HTMLElement;
    expect(aside.getAttribute('aria-label')).toBe('Advertisement');
    expect(aside.querySelector('.ad-tag')?.textContent).toBe('Advertisement');
    const a = q(el, 'ad-large') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/go/ad/9?s=large&z=640x360&c=boats&st=QLD');
    expect(a.getAttribute('rel')).toBe('sponsored noopener');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.textContent?.trim()).toBe('Summer sale: boats');
    const v = player(el);
    expect(v.muted).toBe(true);
    expect(v.hasAttribute('playsinline')).toBe(true);
    expect(v.getAttribute('preload')).toBe('none');
    expect(v.hasAttribute('loop')).toBe(false);
    expect(v.getAttribute('aria-hidden')).toBe('true');
    // its banner shows before it plays
    expect(v.getAttribute('poster')).toContain('9-640.jpg');
    expect(el.querySelector('.vid-pic')?.getAttribute('src')).toContain('9-640.jpg');
    // nothing loads until it's near the screen
    expect(v.getAttribute('src')).toBeNull();
    // the person's buttons: play or pause, and the sound (this one has sound)
    expect(q(el, 'ad-large-play')?.getAttribute('aria-label')).toBe(VIDEO_AD.play);
    expect(q(el, 'ad-large-sound')?.getAttribute('aria-label')).toBe(VIDEO_AD.soundOn);
    // a phone, or anything narrower than 640, gets the banner between results in its place
    expect(el.querySelector('.ad-first-else tb-ad-slot')).not.toBeNull();
  });

  it('half on screen, it plays muted, counted once each: a play, each quarter, the end and the seconds watched; never on a loop', async () => {
    const { el, again } = await mount({ settings, banners: [boats] });
    Seeing.see(0.2);
    await again();
    const v = player(el);
    expect(v.getAttribute('src')).toBe(video.url);
    expect(plays).toBe(0);
    Seeing.see(0.6);
    await again();
    expect(plays).toBe(1);
    expect(v.muted).toBe(true);
    expect(q(el, 'ad-large-play')?.getAttribute('aria-label')).toBe(VIDEO_AD.pause);
    run(v, 0.25, 20);
    // jumped on (someone dragged it, or the tab slept): not time it played
    at(v, 20);
    v.dispatchEvent(new Event('ended'));
    await again();
    // ended: "Watch again", never a loop
    expect(q(el, 'ad-large-again')?.textContent).toContain(VIDEO_AD.again);
    expect(q(el, 'ad-large-play')).toBeNull();
    const events = (await sent()).filter((b) => b['e']).map((b) => [b['e'], b['sec'] ?? null]);
    expect(events.map((x) => x[0])).toEqual(['play', 'q25', 'q50', 'q75', 'done', 'watched']);
    // only the time it really played, to a tenth of a second
    expect(events[5][1]).toBe(20);
    for (const b of await sent()) expect(b).toMatchObject({ id: 9, s: 'large', z: '640x360', c: 'boats', st: 'QLD' });
    // played again, it isn't counted as another play, or again at each quarter
    beacons = [];
    (q(el, 'ad-large-again') as HTMLButtonElement).click();
    await again();
    expect(plays).toBe(2);
    run(v, 0.25, 6);
    expect((await sent()).filter((b) => b['e'] !== 'watched')).toEqual([]);
  });

  it('a view when half of it has been on screen for a second, and only then', async () => {
    const { again } = await mount({ settings, banners: [boats] });
    vi.useFakeTimers();
    try {
      Seeing.see(0.6);
      await vi.advanceTimersByTimeAsync(500);
      Seeing.see(0.1);
      await vi.advanceTimersByTimeAsync(1500);
      expect((await sent()).filter((b) => !b['e'])).toEqual([]);
      Seeing.see(0.7);
      await vi.advanceTimersByTimeAsync(1100);
    } finally { vi.useRealTimers(); }
    await again();
    expect((await sent()).filter((b) => !b['e'])).toEqual([{ id: 9, s: 'large', z: '640x360', c: 'boats', st: 'QLD' }]);
  });

  it('out of sight it stops; the person pauses it and it stays paused; the sound is theirs to turn on', async () => {
    const { el, again } = await mount({ settings, banners: [boats] });
    Seeing.see(0.6);
    await again();
    const v = player(el);
    expect(plays).toBe(1);
    Seeing.see(0.2);
    await again();
    expect(pauses).toBe(1);
    Seeing.see(0.8);
    await again();
    expect(plays).toBe(2);
    (q(el, 'ad-large-play') as HTMLButtonElement).click();
    await again();
    expect(pauses).toBe(2);
    expect(q(el, 'ad-large-play')?.getAttribute('aria-label')).toBe(VIDEO_AD.play);
    // scrolled away and back, a video the person paused stays paused
    Seeing.see(0);
    Seeing.see(0.9);
    await again();
    expect(plays).toBe(2);
    // turning the sound on plays it, with the sound
    (q(el, 'ad-large-sound') as HTMLButtonElement).click();
    await again();
    expect(v.muted).toBe(false);
    expect(plays).toBe(3);
    expect(q(el, 'ad-large-sound')?.getAttribute('aria-label')).toBe(VIDEO_AD.soundOff);
  });

  it('asked for less motion, it waits for the person to press play; without sound, there is no sound button', async () => {
    (window as { matchMedia?: unknown }).matchMedia = (m: string) => ({ matches: m.includes('reduce'), media: m });
    const silent = { ...boats, video: { ...video, audio: false } };
    const { el, again } = await mount({ settings, banners: [silent] });
    Seeing.see(1);
    await again();
    expect(plays).toBe(0);
    expect(q(el, 'ad-large-sound')).toBeNull();
    (q(el, 'ad-large-play') as HTMLButtonElement).click();
    await again();
    expect(plays).toBe(1);
  });

  it('a browser asking not to be tracked: it still plays, and nothing is counted', async () => {
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '1' });
    const { el, again } = await mount({ settings, banners: [boats] });
    vi.useFakeTimers();
    try {
      Seeing.see(0.9);
      await vi.advanceTimersByTimeAsync(1500);
    } finally { vi.useRealTimers(); }
    await again();
    expect(plays).toBe(1);
    const v = player(el);
    run(v, 0.25, 12);
    v.dispatchEvent(new Event('ended'));
    await again();
    expect(beacons).toEqual([]);
  });

  it('a video that can\'t play: its banner shows in its place, and the click still goes through /go', async () => {
    const { el, again } = await mount({ settings, banners: [boats] });
    player(el).dispatchEvent(new Event('error'));
    await again();
    expect(el.querySelector('video')).toBeNull();
    const a = q(el, 'ad-large') as HTMLAnchorElement;
    expect(a.classList.contains('ad-banner')).toBe(true);
    expect(a.querySelector('img')?.getAttribute('alt')).toBe('Summer sale: boats');
    expect(a.getAttribute('href')).toBe('/go/ad/9?s=large&z=640x360&c=boats&st=QLD');
  });

  it('the place stays the banner between results when that spot is booked to one advertiser, or no large one is aimed at the page', async () => {
    const bank = { id: 11, kind: 'paid', alt: 'Bank', spots: ['search'], images: between.images, external: true, starts_at: '2026-01-01T00:00:00Z', ends_at: null, buy: 'day' };
    let { el } = await mount({ settings, banners: [boats, bank] });
    expect(el.querySelector('aside.ad-large')).toBeNull();
    expect(el.querySelector('tb-ad-slot')).not.toBeNull();
    TestBed.resetTestingModule();
    ({ el } = await mount({ settings, banners: [boats, between] }, { cat: 'cars', state: 'VIC' }));
    expect(el.querySelector('aside.ad-large')).toBeNull();
    expect(el.querySelector('tb-ad-slot')).not.toBeNull();
    TestBed.resetTestingModule();
    // switched off, the place is the banner between results, as before
    ({ el } = await mount({ settings: { ...settings, spots: { search: true, large: false } }, banners: [boats, between] }));
    expect(el.querySelector('aside.ad-large')).toBeNull();
  });

  it('one of ours takes the place only where no paid banner would show between the results', async () => {
    const ours = { ...boats, id: 8, kind: 'ours', external: false, buy: undefined, weight: undefined, aim: undefined, video: undefined };
    const paidBetween = { ...between, id: 12, kind: 'paid', buy: 'views', weight: 100, aim: null };
    let { el } = await mount({ settings, banners: [ours, between] });
    expect(el.querySelector('aside.ad-large .ad-tag')?.textContent).toBe('From Tyrebiter');
    // one of ours without a video is its banner alone
    expect(el.querySelector('video')).toBeNull();
    expect(q(el, 'ad-large')?.getAttribute('rel')).toBe('sponsored');
    TestBed.resetTestingModule();
    ({ el } = await mount({ settings, banners: [ours, paidBetween] }));
    expect(el.querySelector('aside.ad-large')).toBeNull();
  });

  it('its options sit beside its label, outside its link: About this ad, and a report about it names the large place', async () => {
    const { el, http, again } = await mount({ settings, banners: [boats] });
    const more = q(el, 'ad-about-large') as HTMLButtonElement;
    expect(more.getAttribute('aria-label')).toBe(AD_OPTIONS.button);
    expect(more.closest('a')).toBeNull();
    more.click();
    await again();
    expect(el.querySelector('[role="dialog"] h2')?.textContent).toBe('About this ad');
    (el.querySelector('[data-testid="ad-about-reason-misleading"] input') as HTMLInputElement).click();
    await again();
    (q(el, 'ad-about-send') as HTMLButtonElement).click();
    const sent = http.expectOne((r) => r.url.endsWith('/api/ads/report'));
    expect(sent.request.body).toEqual({ id: 9, s: 'large', reason: 'misleading' });
    sent.flush({ ok: true });
    await again();
    (q(el, 'ad-about-close') as HTMLButtonElement).click();
    await again();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });
});
