import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LotCard } from './lot-card';

const lot = {
  id: 10716, title: '2018 Toyota HiLux SR5 dual cab', status: 'live', category: 'cars', kind: 'ute', vehicle_type: 'ute', backdrop: 'sky',
  suburb: 'Fortitude Valley', state: 'QLD', year: 2018, make: 'Toyota', odometer: 142000, start_price: 15000, current_bid: 20000, bid_count: 1,
  buy_now_price: 34000, has_reserve: true, reserve_met: false, ends_at: new Date(Date.now() + 86_400_000 * 6).toISOString(),
  fees: { pay_mode: 'direct' }, cover_path: null,
} as never;

describe('LotCard', () => {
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
});
