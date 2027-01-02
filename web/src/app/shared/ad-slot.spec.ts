import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AD_OPTIONS, adWhy } from '@/lib/adOptions';
import { Session } from '../core/session';
import { AdSlot } from './ad-slot';

const banner = { id: 7, kind: 'paid', alt: 'Tyre sale', spots: ['lot'], images: { '300x250': 'b/7-300.png', '728x90': 'b/7-728.png' }, external: true, starts_at: '2026-01-01T00:00:00Z', ends_at: null };

async function slot(spot: string, answer: object, ctx: object | null = null) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(AdSlot);
  f.componentRef.setInput('spot', spot);
  f.componentRef.setInput('ctx', ctx);
  TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/api/ads')).flush(answer);
  await f.whenStable();
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}

/** The spot with its fixture, so a test can click and look again. */
async function mount(spot: string, answer: object, ctx: object | null = null) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(AdSlot);
  f.componentRef.setInput('spot', spot);
  f.componentRef.setInput('ctx', ctx);
  const http = TestBed.inject(HttpTestingController);
  http.expectOne((r) => r.url.endsWith('/api/ads')).flush(answer);
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const again = async () => { await f.whenStable(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
  return { f, el, http, again };
}
const text = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent?.trim();

const ours = { ...banner, id: 8, kind: 'ours', alt: 'List your boat', external: false };
const boats = { ...banner, id: 9, alt: 'Boats on sale', buy: 'views', weight: 300, aim: { cats: ['boats'], states: ['QLD'], min: null, max: null } };
const settings = { spots: { lot: true }, placeholder: { lot: true } };

describe('AdSlot', () => {
  it('a campaign bought by the thousand views shows on a page it is aimed at, never on one it is not (migration 118)', async () => {
    let el = await slot('lot', { settings, banners: [ours, boats] }, { cat: 'boats', state: 'QLD', min: 32000, max: 32000 });
    expect(el.querySelector('.ad-tag')?.textContent).toBe('Advertisement');
    // its click counted by what the page is about (migration 119), never the price
    expect(el.querySelector('[data-testid="ad-lot"]')?.getAttribute('href')).toBe('/go/ad/9?s=lot&c=boats&st=QLD');
    TestBed.resetTestingModule();
    el = await slot('lot', { settings, banners: [ours, boats] }, { cat: 'cars', state: 'VIC', min: 9000, max: 9000 });
    expect(el.querySelector('.ad-tag')?.textContent).toBe('From Tyrebiter');
    expect(el.querySelector('[data-testid="ad-lot"]')?.getAttribute('href')).toBe('/go/ad/8?s=lot&c=cars&st=VIC');
    TestBed.resetTestingModule();
    // a page that says nothing about itself shows only campaigns aimed at every page
    el = await slot('lot', { settings, banners: [ours, boats] });
    expect(el.querySelector('[data-testid="ad-lot"]')?.getAttribute('href')).toBe('/go/ad/8?s=lot');
  });

  it('a spot bought by the day is the advertiser\'s alone', async () => {
    const day = { ...banner, id: 10, alt: 'Bank', buy: 'day' };
    const el = await slot('lot', { settings, banners: [ours, boats, day] }, { cat: 'boats', state: 'QLD' });
    expect(el.querySelector('[data-testid="ad-lot"]')?.getAttribute('href')).toBe('/go/ad/10?s=lot&c=boats&st=QLD');
  });

  it('shows a paid banner, labelled, through /go so the click is counted', async () => {
    const el = await slot('lot', { settings: { spots: { lot: true }, placeholder: { lot: true } }, banners: [banner] });
    expect(el.querySelector('.ad-tag')?.textContent).toBe('Advertisement');
    const a = el.querySelector('[data-testid="ad-lot"]') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/go/ad/7?s=lot');
    expect(a.getAttribute('rel')).toBe('sponsored noopener');
    expect(a.textContent).toContain('Tyre sale');
  });

  it('every banner has its options, as in the apps: About this ad says why it is there and takes a report (migration 121)', async () => {
    const { el, http, again } = await mount('lot', { settings, banners: [ours, boats] }, { cat: 'boats', state: 'QLD', min: 32000, max: 32000 });
    const more = el.querySelector('[data-testid="ad-about-lot"]') as HTMLButtonElement;
    // beside its label, never inside the ad's own link
    expect(more.getAttribute('aria-label')).toBe('About this ad: Boats on sale'); // (which ad, as there can be two)
    expect(more.closest('a')).toBeNull();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    more.click();
    await again();
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.querySelector('h2')?.textContent).toBe('About this ad');
    // why it's there, in the apps' words (what the campaign was aimed at), read out with the title
    expect(text(el, 'ad-about-why')).toBe(adWhy(boats as never));
    expect(text(el, 'ad-about-why')).toContain('Queensland');
    expect(text(el, 'ad-about-never')).toBe(AD_OPTIONS.never);
    expect(dialog.getAttribute('aria-describedby')).toBe(el.querySelector('[data-testid="ad-about-why"]')?.parentElement?.id);
    // a report needs what's wrong with it
    (el.querySelector('[data-testid="ad-about-send"]') as HTMLButtonElement).click();
    await again();
    expect(text(el, 'ad-about-error')).toBe("Choose what's wrong with it.");
    http.expectNone((r) => r.url.endsWith('/api/ads/report'));
    (el.querySelector('[data-testid="ad-about-reason-misleading"] input') as HTMLInputElement).click();
    const note = el.querySelector('[data-testid="ad-about-note"]') as HTMLTextAreaElement;
    expect(note.getAttribute('maxlength')).toBe('500');
    note.value = '  Asks for a deposit by gift card  ';
    note.dispatchEvent(new Event('input'));
    await again();
    expect(el.querySelector('[data-testid="ad-about-error"]')).toBeNull();
    (el.querySelector('[data-testid="ad-about-send"]') as HTMLButtonElement).click();
    const sent = http.expectOne((r) => r.url.endsWith('/api/ads/report'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual({ id: 9, s: 'lot', reason: 'misleading', note: 'Asks for a deposit by gift card' });
    sent.flush({ ok: true });
    await again();
    expect(text(el, 'ad-about-sent')).toBe(AD_OPTIONS.sent);
    expect(el.querySelector('[data-testid="ad-about-form"]')).toBeNull();
    // closed: the keyboard goes back to the button that opened it
    (el.querySelector('[data-testid="ad-about-close"]') as HTMLButtonElement).click();
    await again();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement === more || !document.body.contains(more)).toBe(true);
  });

  it("a report the API turns down says why, in its words; one of ours says it's ours", async () => {
    const { el, http, again } = await mount('lot', { settings, banners: [ours] });
    (el.querySelector('[data-testid="ad-about-lot"]') as HTMLButtonElement).click();
    await again();
    expect(text(el, 'ad-about-why')).toBe(AD_OPTIONS.ours);
    (el.querySelector('[data-testid="ad-about-reason-other"] input') as HTMLInputElement).click();
    await again();
    (el.querySelector('[data-testid="ad-about-send"]') as HTMLButtonElement).click();
    const sent = http.expectOne((r) => r.url.endsWith('/api/ads/report'));
    // nothing written: no note sent
    expect(sent.request.body).toEqual({ id: 8, s: 'lot', reason: 'other' });
    sent.flush({ error: "You've sent a few reports already. Try again in an hour." }, { status: 429, statusText: 'Too Many Requests' });
    await again();
    expect(text(el, 'ad-about-error')).toBe("You've sent a few reports already. Try again in an hour.");
    expect(el.querySelector('[data-testid="ad-about-form"]')).not.toBeNull();
  });

  it('with nothing booked, the "Ad space" card where staff chose it, in the marketplace\'s words; nothing where they didn\'t', async () => {
    let el = await slot('home', { settings: { spots: { home: true }, placeholder: { home: true } }, banners: [] });
    expect(el.querySelector('.ad-tag')?.textContent).toBe('Ad space');
    expect(el.querySelector('[data-testid="ad-home"]')?.getAttribute('href')).toBe('/advertise');
    expect(el.textContent).toContain('The home page, search and listing pages');
    expect(el.textContent).not.toContain('truck pages');
    // our own card about booking a spot has no options to report
    expect(el.querySelector('.ad-more')).toBeNull();
    TestBed.resetTestingModule();
    el = await slot('watch', { settings: { spots: { watch: true }, placeholder: { watch: false } }, banners: [] });
    expect(el.querySelector('.ad,.nat-ad')).toBeNull();
    TestBed.resetTestingModule();
    el = await slot('lot', { settings: { spots: { lot: false } }, banners: [banner] });
    expect(el.querySelector('.ad,.nat-ad')).toBeNull();
  });
  it("a business's Dealer Ads show only to its audience: a search near one of its postcodes, or a member's own, who are told why (migration 149)", async () => {
    const boost = { ...banner, id: 41, spots: ['search'], buy: 'views', weight: 900, campaign: 41, aim: { cats: [], states: [], min: null, max: null, who: true, pcs: ['4350'] } };
    const between = { ...ours, spots: ['search'] };
    const answer = { settings: { spots: { search: true }, placeholder: { search: false } }, banners: [between, boost] };
    // nobody's audience: only the page's own ads
    let el = await slot('search', answer, { cat: 'cars' });
    expect(el.querySelector('[data-testid="ad-search"]')?.getAttribute('href')).toBe('/go/ad/8?s=search&c=cars');
    TestBed.resetTestingModule();
    // a search near one of its postcodes, whoever is looking
    el = await slot('search', answer, { cat: 'cars', pc: '4350' });
    expect(el.querySelector('[data-testid="ad-search"]')?.getAttribute('href')).toBe('/go/ad/41?s=search&c=cars');
    TestBed.resetTestingModule();
    // a member in it: their own browser asks, once, only while they're logged in
    document.cookie = 'tb_in=1; path=/';
    try {
      TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
      TestBed.inject(Session).signedIn.set(true);
      const f = TestBed.createComponent(AdSlot);
      f.componentRef.setInput('spot', 'search');
      f.componentRef.setInput('ctx', { cat: 'cars' });
      const http = TestBed.inject(HttpTestingController);
      http.expectOne((r) => r.url.endsWith('/api/ads')).flush(answer);
      await f.whenStable();
      http.expectOne((r) => r.url.endsWith('/api/ads/mine')).flush({ on: true, place: [], looked: [41] });
      await f.whenStable();
      f.detectChanges();
      el = f.nativeElement as HTMLElement;
      expect(el.querySelector('[data-testid="ad-search"]')?.getAttribute('href')).toBe('/go/ad/41?s=search&c=cars');
      // its options say why it's theirs, what advertisers never learn, and where to turn it off
      (el.querySelector('[data-testid="ad-about-search"]') as HTMLButtonElement).click();
      f.detectChanges();
      expect(text(el, 'ad-about-why')).toBe(`${AD_OPTIONS.shared} ${AD_OPTIONS.looked}`);
      expect(text(el, 'ad-about-never')).toBe(AD_OPTIONS.never);
      expect(el.querySelector('[data-testid="ad-about-switch"]')?.getAttribute('href')).toBe('/account/recently-viewed#ads');
      http.verify();
    } finally {
      document.cookie = 'tb_in=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    }
  });
});
