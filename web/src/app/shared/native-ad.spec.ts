import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AD_OPTIONS, adWhy } from '@/lib/adOptions';
import { NativeAd } from './native-ad';

const words = { headline: 'Summer sale on trailer boats', body: 'Ready to tow away from our Brisbane yard.', cta: 'Get a quote', name: 'Bayside Boats' };
const images = { '702x367': 'banners/n-702.jpg', '200x200': 'banners/n-200.png' };
const boats = { id: 9, kind: 'paid', alt: 'Summer sale: boats', spots: ['native'], images, external: true, starts_at: '2026-01-01T00:00:00Z', ends_at: null,
  buy: 'views', weight: 300, aim: { cats: ['boats'], states: ['QLD'], min: null, max: null }, native: words };
const ours = { ...boats, id: 8, kind: 'ours', external: false, buy: undefined, weight: undefined, aim: undefined, native: { ...words, headline: 'Sell it here', name: 'Tyrebiter' } };
const settings = { spots: { native: true }, placeholder: { native: true } };

async function native(answer: object, ctx: object | null = null, preview: object | null = null) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(NativeAd);
  f.componentRef.setInput('ctx', ctx);
  f.componentRef.setInput('preview', preview);
  TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/api/ads')).flush(answer);
  await f.whenStable();
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}
const text = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent?.trim();

describe('NativeAd (migration 120)', () => {
  it('sits among the listings laid out like one, marked "Advertisement", its words its own, its click counted by the page', async () => {
    const el = await native({ settings, banners: [ours, boats] }, { cat: 'boats', state: 'QLD', min: 20000, max: 60000 });
    expect(text(el, 'ad-native-tag')).toBe('Advertisement');
    expect(el.querySelector('.ad,.nat-ad')?.getAttribute('aria-label')).toBe('Advertisement');
    expect(text(el, 'ad-native-name')).toBe('Bayside Boats');
    expect(text(el, 'ad-native-headline')).toBe('Summer sale on trailer boats');
    expect(text(el, 'ad-native-body')).toBe('Ready to tow away from our Brisbane yard.');
    expect(text(el, 'ad-native-cta')).toBe('Get a quote');
    const a = el.querySelector('[data-testid="ad-native"]') as HTMLAnchorElement;
    // counted at its picture's size and by what the page is about, never the price or the person
    expect(a.getAttribute('href')).toBe('/go/ad/9?s=native&z=702x367&c=boats&st=QLD');
    expect(a.getAttribute('rel')).toBe('sponsored noopener');
    expect(a.getAttribute('target')).toBe('_blank');
    const pics = [...el.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(pics.some((s) => s?.includes('n-702.jpg'))).toBe(true);
    expect(pics.some((s) => s?.includes('n-200.png'))).toBe(true);
    // nothing a listing has that would pass it off as one
    expect(el.textContent).not.toMatch(/Buy Now|Current bid|Starting price|Reserve|Watch/);
  });

  it('one of ours where no campaign is aimed at the search, marked as ours', async () => {
    const el = await native({ settings, banners: [ours, boats] }, { cat: 'cars', state: 'VIC' });
    expect(text(el, 'ad-native-tag')).toBe('From Tyrebiter');
    expect(text(el, 'ad-native-headline')).toBe('Sell it here');
    expect(el.querySelector('[data-testid="ad-native"]')?.getAttribute('rel')).toBe('sponsored');
  });

  it('never the "Ad space" card among the listings, and nothing when the spot is off', async () => {
    let el = await native({ settings, banners: [boats] }, { cat: 'cars' });
    expect(el.querySelector('.ad,.nat-ad')).toBeNull();
    TestBed.resetTestingModule();
    el = await native({ settings: { spots: { native: false } }, banners: [boats] }, { cat: 'boats', state: 'QLD' });
    expect(el.querySelector('.ad,.nat-ad')).toBeNull();
  });

  it("draws staff's preview as it will look, with no link and nothing counted", async () => {
    const el = await native({ settings, banners: [] }, null, { kind: 'paid', copy: words, picture: null, logo: null });
    expect(el.querySelector('[data-testid="ad-native"]')).toBeNull();
    expect(el.querySelector('[data-testid="ad-native-preview"]')).not.toBeNull();
    expect(text(el, 'ad-native-tag')).toBe('Advertisement');
    expect(text(el, 'ad-native-cta')).toBe('Get a quote');
    // nothing to report on a preview
    expect(el.querySelector('[data-testid="ad-about-native"]')).toBeNull();
  });

  it('has its options in its corner, outside its link: About this ad, and a report sent as the native spot (migration 121)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(NativeAd);
    f.componentRef.setInput('ctx', { cat: 'boats', state: 'QLD' });
    const http = TestBed.inject(HttpTestingController);
    http.expectOne((r) => r.url.endsWith('/api/ads')).flush({ settings, banners: [ours, boats] });
    const again = async () => { await f.whenStable(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    await again();
    const el = f.nativeElement as HTMLElement;
    const more = el.querySelector('[data-testid="ad-about-native"]') as HTMLButtonElement;
    expect(more.getAttribute('aria-label')).toBe('About this ad');
    expect(more.closest('a')).toBeNull();
    more.click();
    await again();
    expect(el.querySelector('[role="dialog"] h2')?.textContent).toBe('About this ad');
    expect(text(el, 'ad-about-why')).toBe(adWhy(boats as never));
    (el.querySelector('[data-testid="ad-about-reason-age"] input') as HTMLInputElement).click();
    await again();
    (el.querySelector('[data-testid="ad-about-send"]') as HTMLButtonElement).click();
    const sent = http.expectOne((r) => r.url.endsWith('/api/ads/report'));
    expect(sent.request.body).toEqual({ id: 9, s: 'native', reason: 'age' });
    sent.flush({ ok: true });
    await again();
    expect(text(el, 'ad-about-sent')).toBe(AD_OPTIONS.sent);
  });
});
