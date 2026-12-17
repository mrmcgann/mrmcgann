import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AdSlot } from './ad-slot';

const banner = { id: 7, kind: 'paid', alt: 'Tyre sale', spots: ['lot'], images: { '300x250': 'b/7-300.png', '728x90': 'b/7-728.png' }, external: true, starts_at: '2026-01-01T00:00:00Z', ends_at: null };

async function slot(spot: string, answer: object) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(AdSlot);
  f.componentRef.setInput('spot', spot);
  TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/api/ads')).flush(answer);
  await f.whenStable();
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}

describe('AdSlot', () => {
  it('shows a paid banner, labelled, through /go so the click is counted', async () => {
    const el = await slot('lot', { settings: { spots: { lot: true }, placeholder: { lot: true } }, banners: [banner] });
    expect(el.querySelector('.ad-tag')?.textContent).toBe('Advertisement');
    const a = el.querySelector('[data-testid="ad-lot"]') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/go/ad/7?s=lot');
    expect(a.getAttribute('rel')).toBe('sponsored noopener');
    expect(a.textContent).toContain('Tyre sale');
  });

  it('with nothing booked, the "Ad space" card where staff chose it, in the marketplace\'s words; nothing where they didn\'t', async () => {
    let el = await slot('home', { settings: { spots: { home: true }, placeholder: { home: true } }, banners: [] });
    expect(el.querySelector('.ad-tag')?.textContent).toBe('Ad space');
    expect(el.querySelector('[data-testid="ad-home"]')?.getAttribute('href')).toBe('/advertise');
    expect(el.textContent).toContain('The home page, search and listing pages');
    expect(el.textContent).not.toContain('truck pages');
    TestBed.resetTestingModule();
    el = await slot('watch', { settings: { spots: { watch: true }, placeholder: { watch: false } }, banners: [] });
    expect(el.querySelector('aside')).toBeNull();
    TestBed.resetTestingModule();
    el = await slot('lot', { settings: { spots: { lot: false } }, banners: [banner] });
    expect(el.querySelector('aside')).toBeNull();
  });
});
