import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LotCard } from './lot-card';
import { DeliverTo } from '../core/deliver-to';
import { Api } from '../core/api';
import { fakeApi } from '../../testing/fake-api';
import { quietLive } from '../../testing/live';
import { of } from 'rxjs';

const lot = {
  id: 10716, title: '2018 Toyota HiLux SR5 dual cab', status: 'live', category: 'cars', kind: 'ute', vehicle_type: 'ute', backdrop: 'sky',
  suburb: 'Fortitude Valley', state: 'QLD', year: 2018, make: 'Toyota', odometer: 142000, start_price: 15000, current_bid: 20000, bid_count: 1,
  buy_now_price: 34000, has_reserve: true, reserve_met: false, ends_at: new Date(Date.now() + 86_400_000 * 6).toISOString(),
  fees: { pay_mode: 'direct' }, cover_path: null,
} as never;

describe('LotCard', () => {
  it("one that closes within the hour changes on the card as people bid, and says what it sold for; one that doesn't is left as it is (build 25)", async () => {
    const told = quietLive();
    TestBed.configureTestingModule({ providers: [provideRouter([]), told.provider, { provide: Api, useValue: fakeApi({ get: () => of({ lots: [] }) }) }] });
    const f = TestBed.createComponent(LotCard);
    const q = (id: string) => (f.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`);
    const settle = async () => { await new Promise((r) => setTimeout(r, 70)); f.detectChanges(); };
    f.componentRef.setInput('lot', { ...(lot as object), rev: 7 });
    f.detectChanges();
    await settle();
    expect(told.asked).toEqual([]);
    const ends_at = new Date(Date.now() + 20 * 60_000).toISOString();
    f.componentRef.setInput('lot', { ...(lot as object), id: 10717, rev: 7, ends_at });
    f.detectChanges();
    await settle();
    expect(told.asked).toEqual(['/api/live?l=10717.7&x=1']);
    told.tell({ id: 10717, rev: 8, status: 'live', current_bid: 21500, bid_count: 2, reserve_met: true, buy_now_price: null, ends_at });
    await settle();
    expect(q('card-price')!.textContent).toBe('$21,500');
    expect(q('card-reserve')!.textContent).toBe('Reserve met');
    expect(q('card-buynow')).toBeNull();
    // the list is read again, from a copy kept from before: nothing goes back
    f.componentRef.setInput('lot', { ...(lot as object), id: 10717, rev: 7, ends_at });
    f.detectChanges();
    expect(q('card-price')!.textContent).toBe('$21,500');
    await new Promise((r) => setTimeout(r, 480));
    told.tell({ id: 10717, rev: 9, status: 'sold', current_bid: 21500, sold_price: 21500, sold_via: 'auction', bid_count: 2, ends_at });
    await settle();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Sold for');
  });

  it('plus GST: the full price under it, drawn the same, on both cards; on application: no price at all (migration 164)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    const asking = { ...(lot as object), category: 'trucks', kind: 'tipper', vehicle_type: 'truck', method: 'classified', asking_price: 49500, start_price: 49500, current_bid: 0, bid_count: 0, buy_now_price: null };
    for (const wide of [false, true]) {
      f.componentRef.setInput('lot', { ...asking, price_type: 'plus_gst', near_offer: true });
      f.componentRef.setInput('wide', wide);
      await f.whenStable();
      const el = f.nativeElement as HTMLElement;
      const [before, full] = ['card-price', 'card-full'].map((id) => el.querySelector(`[data-testid="${id}"]`)!);
      expect([before.textContent, full.textContent]).toEqual(['$45,000 + GST', '$49,500']);
      // the same element in the same list, with nothing of its own: whatever draws one draws the other
      expect([before.tagName, before.className, before.getAttribute('style')]).toEqual([full.tagName, full.className, full.getAttribute('style')]);
      expect(before.parentElement!.parentElement).toBe(full.parentElement!.parentElement);
      expect(full.parentElement!.textContent).toBe('Including GST$49,500');
      f.componentRef.setInput('lot', { ...asking, price_type: 'poa', asking_price: null, start_price: 0 });
      await f.whenStable();
      expect(el.querySelector('[data-testid="card-asking"]')!.textContent!.trim()).toBe('Price on application');
      expect(el.querySelector('[data-testid="card-full"]')).toBeNull();
      expect(el.textContent).not.toContain('$');
    }
    f.componentRef.setInput('lot', { ...asking, price_type: 'asking' });
    await f.whenStable();
    expect((f.nativeElement as HTMLElement).querySelector('[data-testid="card-asking"]')!.textContent!.trim()).toBe('Asking price$49,500');
  });

  it('says Featured, and why, on what a seller paid to come before others: Premium, or a dealer\'s boost (migration 165)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    for (const wide of [false, true]) {
      for (const [o, featured] of [[{ package: 'premium' }, true], [{ package: 'basic', boosted: true }, true], [{ package: 'standard', boosted: false }, false], [{ package: 'premium', status: 'sold', sold_price: 9 }, false]] as const) {
        f.componentRef.setInput('lot', { ...(lot as object), ...o });
        f.componentRef.setInput('wide', wide);
        await f.whenStable();
        const tag = (f.nativeElement as HTMLElement).querySelector('.feat-tag');
        expect([JSON.stringify(o), tag?.textContent ?? null, tag?.getAttribute('title') ?? null]).toEqual([JSON.stringify(o), featured ? 'Featured' : null, featured ? 'The seller paid for this listing to come before others in the default order' : null]);
      }
    }
  });

  it("lays out a search result as the reference site's: who's selling, the facts with their icons, the prices", async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), fuel: 'Diesel', transmission: 'Auto', seller_type: 'business' });
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.rcard')).not.toBeNull();
    expect(el.querySelector('.rcard.big')).toBeNull();
    expect(el.querySelector('[data-testid="card-seller"]')?.textContent?.trim()).toBe('Business seller');
    expect(Array.from(el.querySelectorAll('.rc-fact')).map((x) => x.textContent?.trim())).toEqual(['Fortitude Valley QLD', '142,000 km', 'Diesel', 'Auto']);
    expect(el.querySelectorAll('.rc-fact svg').length).toBe(4);
    expect(el.textContent).toContain('$34,000');
  });
  it('says how far it is from the place searched near, after where it is, on both cards (migration 123)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), distance: 107 });
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.rc-fact')?.textContent?.trim()).toBe('Fortitude Valley QLD · 107 km away');
    f.componentRef.setInput('wide', false);
    f.componentRef.setInput('lot', { ...(lot as object), distance: 0 });
    await f.whenStable();
    expect(el.querySelector('[data-testid="card-away"]')?.textContent).toBe(' · Under 1 km away');
    f.componentRef.setInput('lot', lot);
    await f.whenStable();
    expect(el.querySelector('[data-testid="card-away"]')).toBeNull();
  });

  it('gives a live Premium listing the larger card with three photos, as the reference site does', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    const premium = { ...(lot as object), package: 'premium', cover_url: '/p/1.jpg', more: ['/p/2.jpg', '/p/3.jpg'] };
    f.componentRef.setInput('lot', premium);
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.rcard.big')).not.toBeNull();
    expect(Array.from(el.querySelectorAll('.rcard img')).map((i) => i.getAttribute('src'))).toEqual(['/p/1.jpg', '/p/2.jpg', '/p/3.jpg']);
    // one photo more isn't enough for the larger card, and a closed listing never gets it
    f.componentRef.setInput('lot', { ...premium, more: ['/p/2.jpg'] });
    await f.whenStable();
    expect(el.querySelector('.rcard.big')).toBeNull();
    f.componentRef.setInput('lot', { ...premium, status: 'sold', sold_price: 30000 });
    await f.whenStable();
    expect(el.querySelector('.rcard.big')).toBeNull();
  });
  it('carries the 360° tag on a listing with a spin, on both cards (migration 88)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), spin: true });
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="card-spin"]')?.textContent?.trim()).toBe('360°');
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    expect(el.querySelector('.rcard [data-testid="card-spin"]')?.textContent?.trim()).toBe('360°');
    f.componentRef.setInput('lot', { ...(lot as object), spin: false });
    await f.whenStable();
    expect(el.querySelector('[data-testid="card-spin"]')).toBeNull();
  });
  it("shows a business's logo and name under its listing while its store is on show, as the reference site's dealer logo, on both cards", async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), seller_type: 'business', store: { name: 'Westside Trucks', logo_url: '/media/store-images/w/logo.png' } });
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const row = () => el.querySelector('[data-testid="card-store"]');
    // inside the card's link, the logo beside the name (so it says nothing more to a screen reader)
    expect(row()?.closest('a.meta')).not.toBeNull();
    expect(row()?.textContent?.trim()).toBe('Westside Trucks');
    // at the size it's drawn (twice its 28 pixels, from the widths the edge keeps: photoSizes.ts)
    expect(row()?.querySelector('img')?.getAttribute('src')).toBe('/media/store-images/w/logo.png?width=160');
    expect(row()?.querySelector('img')?.getAttribute('sizes')).toBe('auto, 28px');
    expect(row()?.querySelector('img')?.getAttribute('alt')).toBe('');
    f.componentRef.setInput('wide', false);
    await f.whenStable();
    expect(row()?.textContent?.trim()).toBe('Westside Trucks');
    // a store without a logo: its name alone
    f.componentRef.setInput('lot', { ...(lot as object), store: { name: 'Westside Trucks', logo_url: null } });
    await f.whenStable();
    expect(row()?.querySelector('img')).toBeNull();
    expect(row()?.textContent?.trim()).toBe('Westside Trucks');
    // not where every card is the seller's own (its store, its member page, "More from"), nor without a store on show
    f.componentRef.setInput('brand', false);
    await f.whenStable();
    expect(row()).toBeNull();
    f.componentRef.setInput('brand', true);
    f.componentRef.setInput('lot', { ...(lot as object), store: null });
    await f.whenStable();
    expect(row()).toBeNull();
  });
  it('shows the price the buyer pays and Buy Now, with no all-in line', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', lot);
    await f.whenStable();
    const text = (f.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Current bid · 1 bid');
    expect(text).toContain('$20,000');
    expect(text).toContain('Buy Now');
    expect(text).toContain('$34,000');
    expect(text).not.toContain('All-in');
  });
  it('says No reserve on a listing without one', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), has_reserve: false });
    await f.whenStable();
    expect((f.nativeElement as HTMLElement).querySelector('[data-testid="card-reserve"]')?.textContent).toBe('No reserve');
  });
  it('shows an asking price and when it was listed, never bids, a reserve or a countdown (migration 64)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), method: 'classified', asking_price: 18500, near_offer: true, start_price: 18500, current_bid: 0, bid_count: 0,
      buy_now_price: null, has_reserve: false, starts_at: new Date(Date.now() - 86_400_000 * 3).toISOString(), ends_at: new Date(Date.now() + 86_400_000 * 87).toISOString() });
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="card-asking"]')?.textContent).toContain('Asking price, or near offer');
    expect(el.querySelector('[data-testid="card-asking"]')?.textContent).toContain('$18,500');
    expect(el.querySelector('[data-testid="card-listed"]')?.textContent).toMatch(/^Listed (\d days ago|yesterday)$/);
    expect(el.querySelector('[data-testid="card-reserve"]')).toBeNull();
    expect(el.textContent).not.toContain('Buy Now');
    expect(el.querySelector('tb-countdown')).toBeNull();
  });
  it('shows a Buy Now only listing\'s price and how many are left, never a reserve or bids; sold out once they\'ve all sold (migration 89)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    const part = { ...(lot as object), category: 'car-parts', kind: 'electrical', condition: 'used', method: 'buynow', start_price: 35, buy_now_price: 35, current_bid: 0, bid_count: 0,
      has_reserve: false, reserve_met: true, quantity: 12, quantity_sold: 4 };
    f.componentRef.setInput('lot', part);
    await f.whenStable();
    let el = f.nativeElement as HTMLElement;
    const prices = el.querySelector('[data-testid="card-buy"]')!;
    expect(prices.textContent).toContain('Buy Now · 8 available');
    expect(prices.textContent).toContain('$35');
    expect(el.querySelector('[data-testid="card-buynow"]')).toBeNull();
    expect(el.querySelector('[data-testid="card-reserve"]')).toBeNull();
    f.componentRef.setInput('lot', { ...part, status: 'sold', quantity_sold: 12 });
    await f.whenStable();
    el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Sold out');
  });
  it("shows a store's sale: how much off on the photo, and the price it was (migration 67)", async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    const asking = { ...(lot as object), method: 'classified', asking_price: 9000, start_price: 9000, current_bid: 0, bid_count: 0, buy_now_price: null, has_reserve: false,
      starts_at: new Date(Date.now() - 86_400_000 * 40).toISOString(), ends_at: new Date(Date.now() + 86_400_000 * 50).toISOString() };
    f.componentRef.setInput('lot', { ...asking, was_price: 10000, sale_ends_at: new Date(Date.now() + 86_400_000 * 5).toISOString() });
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="card-sale"]')?.textContent).toBe('10% off');
    expect(el.querySelector('[data-testid="card-was"]')?.textContent).toBe('Was $10,000');
    expect(el.querySelector('[data-testid="card-asking"]')?.textContent).toContain('$9,000');
    // a sale that has ended shows nothing of it
    f.componentRef.setInput('lot', { ...asking, was_price: 10000, sale_ends_at: new Date(Date.now() - 60_000).toISOString() });
    await f.whenStable();
    expect(el.querySelector('[data-testid="card-sale"]')).toBeNull();
    expect(el.querySelector('[data-testid="card-was"]')).toBeNull();
  });
  it("shows a part's shipping for where the buyer's delivering to, as the reference site's cards do (migration 94)", async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    const part = { ...(lot as object), category: 'car-parts', kind: 'engine', method: 'buynow', buy_now_price: 35, start_price: 35, quantity: 5, quantity_sold: 0, pickup: 'allowed',
      shipping: [{ label: 'Courier', cost: 15, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }], ship_handling: 2, ship_times: ['2-5', '1-2'] };
    f.componentRef.setInput('lot', part);
    f.componentRef.setInput('wide', true);
    const to = TestBed.inject(DeliverTo);
    to.start();
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const say = () => [el.querySelector('[data-testid="card-ship"], [data-testid="card-free-ship"]')?.textContent?.trim() ?? null,
      el.querySelector('[data-testid="card-eta"]')?.textContent?.trim() ?? null];
    // not knowing where: from the cheapest
    expect(say()).toEqual(['Shipping from $8', null]);
    to.set('NSW');
    await f.whenStable();
    expect(say()).toEqual(['$15 shipping Australia-wide', 'Expected delivery in 4–7 business days']);
    to.set('QLD');
    await f.whenStable();
    expect(say()).toEqual(['$8 shipping to Queensland', 'Expected delivery in 3–4 business days']);
    f.componentRef.setInput('lot', { ...part, shipping: [], ship_free: true, ship_times: ['1-3'] });
    await f.whenStable();
    expect(say()).toEqual(['Free shipping', 'Expected delivery in 3–5 business days']);
    // a car keeps just "Free shipping"
    f.componentRef.setInput('lot', { ...(lot as object), ship_free: true, pickup: 'allowed', ship_handling: 2, ship_times: ['1-3'] });
    await f.whenStable();
    expect(say()).toEqual(['Free shipping', null]);
    to.set(null);
  });
});

describe('LotCard: an auction sold by an offer (migration 150)', () => {
  it('says the seller accepted an offer, never for how much', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    f.componentRef.setInput('lot', { ...(lot as object), status: 'sold', sold_price: null, sold_via: 'offer' });
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Offer accepted');
    expect(el.textContent).toContain('Sold');
    expect(el.textContent).not.toContain('$');
    f.componentRef.setInput('lot', { ...(lot as object), status: 'sold', sold_price: 21000 });
    await f.whenStable();
    expect(el.textContent).toContain('Sold for');
    expect(el.textContent).toContain('$21,000');
  });
});
