import { describe, expect, it } from 'vitest';
import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import type { DealerDashboard, DealerMarket, StockRow } from '@/lib/dealerWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { DealerData } from './data';
import { DealerHomePage } from './dashboard';
import { DealerStockPage } from './stock';
import { DealerAgedPage, DealerAudiencePage, DealerLeadsPage, DealerPopularPage, DealerTimeToSellPage, DealerWantPage } from './reports';
import { DealerShell } from './shell';

const wait = () => new Promise((r) => setTimeout(r, 0));
const zero = { views: 0, watchers: 0, emails: 0, chats: 0, calls: 0, questions: 0, bidders: 0, offers: 0, listed: 0, sold: 0, sold_value: 0, store_views: 0 };
const days = Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(21 + i).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01'), views: i === 29 ? 5 : 2, watchers: 0, emails: i === 29 ? 1 : 0, chats: 0, calls: 0, questions: 0, bidders: 0, offers: 0 }));
const dash: DealerDashboard = {
  period: { days: 30, from: '2026-11-21', to: '2026-12-20' }, before: { from: '2026-10-22', to: '2026-11-20' },
  store: { name: 'Dash Floats', slug: 'dash-floats', live: true, plan: 'premium', limit: 20, used: 3, next_plan: null, next_limit: null, next_from: null, paid_until: null },
  totals: { ...zero, views: 63, emails: 2, calls: 1, questions: 1, watchers: 4, sold: 1, sold_value: 15000, listed: 2, store_views: 9 },
  was: { ...zero, views: 42, emails: 2, watchers: 4, store_views: 3 },
  daily: days,
  stock: { live: 3, drafts: 1, aged: 1, soon: 1, aged_days: 60, soon_days: 45 },
  audience: { views: 10, visitors: 7, regions: { QLD: 6, NSW: 3, overseas: 1 }, devices: { mobile: 8, desktop: 2 }, sources: { google: 5, direct: 5 }, since: '2026-11-21' },
};
const row = (o: Partial<StockRow>): StockRow => ({
  id: 1, title: '2018 Bloomfield Statesman', category: 'horse-floats', make: 'Bloomfield', model: 'Statesman', year: 2018, status: 'live', method: 'classified',
  package: 'premium', covered: true, tier: 'premium', price: 15000, was_price: null, bid_count: 0, cover_url: null, published_at: '2026-12-10T00:00:00Z', ends_at: null,
  age: 10, aged: null, views: 20, views_total: 40, watchers: 1, emails: 0, chats: 0, calls: 0, questions: 0, bidders: 0, offers: 0, photos: 12, words: 80, ended: null,
  rating: { is: 'about', mine: 2, similar: 2, listings: 9, photos: 12, words: 80 }, ...o,
});
const stock: StockRow[] = [
  row({ id: 11, title: 'Busy float', views: 60, emails: 2, calls: 1, rating: { is: 'above', mine: 6, similar: 2, listings: 9, photos: 12, words: 80 } }),
  row({ id: 12, title: 'Quiet float', views: 3, photos: 4, words: 20, rating: { is: 'below', mine: 0.3, similar: 2, listings: 9, photos: 12, words: 80 },
    market: { now: true, month: '2026-12-01', day: '2026-12-25', similar: 15, asking: 13500, sold: 9, days: 19.4, price: 13222, supply: 107 } }),
  row({ id: 13, title: 'Old boat', category: 'boats', age: 70, aged: 'aged', views: 5, rating: { is: null, why: 'few' } }),
  row({ id: 14, title: 'Nearly old float', age: 50, aged: 'soon', views: 4 }),
  row({ id: 15, title: 'A draft', status: 'draft', published_at: null, age: null, views: 0, rating: null }),
  row({ id: 16, title: 'Sold float', status: 'cancelled', ended: 'sold', views: 8, rating: null }),
];
const market: DealerMarket = {
  period: { days: 30, from: '2026-11-21', to: '2026-12-20' }, categories: ['boats', 'horse-floats'], bench_day: '2026-12-19',
  sell: { sold: 1, days: 12, rows: [{ category: 'horse-floats', band: 2, range: { lo: 10000, hi: 19999 }, sold: 1, days: 12, market_sold: 6, market_days: 20 }] },
  searches: [{ term: 'Horse floats in Queensland', n: 4 }],
  makes: [{ category: 'horse-floats', make: 'Bloomfield', model: 'Statesman', views: 19, watches: 2 }],
  bands: [{ category: 'horse-floats', band: 2, range: { lo: 10000, hi: 19999 }, views: 19, watches: 0 }],
};

/** A dealer page with the period's numbers already in hand. */
const OWNER = { store: 7, slug: 'dash-floats', name: 'Dash Floats', owner: 'o', role: 'owner', rights: ['reports', 'leads', 'stock', 'settings', 'team', 'store'], team: null };

function open<T>(page: Type<T>, inbox: { new: number; questions: number } | null = null, access: Record<string, unknown> = OWNER) {
  const data = { days: signal(30), dash: signal(dash), stock: signal(stock), market: signal(market), failed: signal(false), noStore: signal(false), load: async () => undefined,
    inbox: signal(inbox), loadInbox: async () => undefined, access: signal(access) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: DealerData, useValue: data }] });
  const fixture = TestBed.createComponent(page);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { fixture, el, q, data };
}

describe('the dealer dashboard', () => {
  it('shows the period against the days before, the package, the stock and the most viewed', () => {
    const { q } = open(DealerHomePage);
    expect(q('tile-views')!.textContent).toContain('63');
    expect(q('tile-views')!.textContent).toContain('Up 50% on the 30 days before');
    expect(q('tile-leads')!.textContent).toContain('4');
    expect(q('tile-leads')!.textContent).toContain('Up 100% on the 30 days before');
    expect(q('tile-watchers')!.textContent).toContain('The same as the 30 days before');
    expect(q('tile-sold')!.textContent).toContain('None in the 30 days before');
    expect(q('tile-store')!.textContent).toContain('Up 200%');
    expect(q('dealer-package')!.textContent).toContain('Premium dealer package: 3 of 20 listings covered.');
    expect(q('dealer-stock-card')!.textContent).toContain('Aged');
    expect(q('dealer-top')!.textContent).toContain('Busy float');
    expect(q('dealer-nothing-yet')).toBeNull();
  });

  it('lists the stock by tab, found by title or number, with each listing against similar ones', () => {
    const { q, fixture, el } = open(DealerStockPage);
    expect(q('stock-tab-live')!.textContent).toContain('Live (4)');
    expect(q('stock-tab-drafts')!.textContent).toContain('Drafts (1)');
    expect(q('stock-tab-ended')!.textContent).toContain('Ended (1)');
    expect(el.querySelectorAll('[data-testid^="stock-row-"]').length).toBe(4);
    expect(q('stock-row-11')!.textContent).toContain('More views than similar listings');
    expect(q('stock-more-12')!.textContent).toContain('Similar listings have about 12 photos; this one has 4.');
    expect(q('stock-row-11')!.textContent).toContain('Covered by your package');
    // each listing's market (MyListings): its price against similar listings for sale, how many and the days supply, how quickly similar ones sold
    expect(q('market-12')!.textContent).toContain('11% above similar listings ($13,500 on average)');
    expect(q('market-12')!.textContent).toContain('15 similar for sale, 107 days supply');
    expect(q('market-12')!.textContent).toContain('Similar ones sold in 19.4 days on average, for $13,222');
    // its market's line says how its price sits, so the tips don't say it again
    expect(q('stock-more-12')!.textContent).not.toContain("It's 11% above");
    expect(q('stock-row-12')!.textContent).toContain('Fewer views than similar listings');
    expect(q('stock-row-12')!.textContent).not.toContain('Similar listings have about');
    expect(q('market-11')!.textContent).toContain('No market figures yet');
    const find = q('stock-find') as HTMLInputElement;
    find.value = 'quiet';
    find.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-testid^="stock-row-"]').length).toBe(1);
    find.value = '13';
    find.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(q('stock-row-13')).not.toBeNull();
  });

  it('shows leads by kind and by listing, aged stock, popular listings and the market', () => {
    let page: { el: HTMLElement; q: (id: string) => HTMLElement | null } = open(DealerLeadsPage);
    expect(page.q('lead-emails')!.textContent).toContain('2');
    expect(page.q('leads-table')!.textContent).toContain('Busy float');
    TestBed.resetTestingModule();
    page = open(DealerAgedPage);
    expect(page.q('aged-aged')!.textContent).toContain('Old boat');
    expect(page.q('aged-soon')!.textContent).toContain('Nearly old float');
    expect(page.el.textContent).toContain("Aged stock is a listing that's been up for 60 days or more");
    TestBed.resetTestingModule();
    page = open(DealerPopularPage);
    expect(page.q('popular-top')!.textContent).toContain('Busy float');
    expect(page.q('popular-attention')!.textContent!.indexOf('Quiet float')).toBeGreaterThan(-1);
    // what might help says how its price sits against similar listings for sale, where the market's line isn't beside it
    expect(page.q('popular-attention')!.textContent).toContain("It's 11% above the $13,500 similar listings for sale ask on average.");
    TestBed.resetTestingModule();
    page = open(DealerTimeToSellPage);
    expect(page.q('sell-yours')!.textContent).toContain('Your listings took 12.0 days to sell (the middle of your 1 sale).');
    expect(page.q('sell-table')!.textContent).toContain('$10,000 to $19,999');
    expect(page.q('sell-table')!.textContent).toContain('20.0 days');
    TestBed.resetTestingModule();
    page = open(DealerAudiencePage);
    expect(page.q('audience-visitors')!.textContent).toContain('7');
    expect(page.q('audience-regions')!.textContent).toContain('Queensland');
    expect(page.q('audience-regions')!.textContent).toContain('Overseas');
    TestBed.resetTestingModule();
    page = open(DealerWantPage);
    expect(page.q('want-searches')!.textContent).toContain('Horse floats in Queensland');
    expect(page.q('want-makes')!.textContent).toContain('Bloomfield Statesman (Horse floats)');
  });

  it('asks for the numbers once signed in, and sends a member without a store to set one up', async () => {
    const asked: string[] = [];
    TestBed.configureTestingModule({
      providers: [provideRouter([]),
        { provide: Session, useValue: { member: async () => ({ user: { id: 'u1', email: 'dan@example.com' } }) } },
        { provide: Api, useValue: { get: (path: string, params?: Record<string, string>) => { asked.push(params ? `${path}?days=${params['days']}` : path); return throwError(() => new HttpErrorResponse({ status: 404, error: { error: 'Set up your store first.' } })); } } }],
    });
    const fixture = TestBed.createComponent(DealerShell);
    fixture.detectChanges();
    await fixture.whenStable();
    await wait();
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    // who they are to a business first: with none, nothing more is asked
    expect(asked).toEqual(['/api/dealer/access']);
    expect(el.querySelector('[data-testid="dealer-no-store"]')!.textContent).toContain('Set up your store');
    expect(el.querySelector('[data-testid="dealer-invites-link"]')!.getAttribute('href')).toBe('/account/teams');
    expect(el.querySelector('[data-testid="dealer-days-90"]')).not.toBeNull();
  });
  it('puts the inbox in the menu with how many emails and questions are waiting', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]),
        { provide: Session, useValue: { member: async () => ({ user: { id: 'u1', email: 'dan@example.com' } }) } },
        { provide: Api, useValue: { get: (path: string) => of(path === '/api/dealer/access' ? OWNER : path === '/api/dealer/dashboard' ? dash : path === '/api/dealer/stock' ? { stock } : path === '/api/dealer/market' ? market : { new: 2, questions: 1 }) } }],
    });
    const fixture = TestBed.createComponent(DealerShell);
    fixture.detectChanges();
    await fixture.whenStable();
    await wait();
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const inbox = el.querySelector('[data-testid="dealer-nav-dealer-inbox"]') as HTMLAnchorElement;
    expect(inbox.textContent).toContain('Inbox');
    expect(el.querySelector('[data-testid="dealer-inbox-count"]')!.textContent).toContain('3 waiting');
    // the menu keeps the period, nothing else
    expect(inbox.getAttribute('href')).toBe('/dealer/inbox?days=30');
  });

  it('shows someone on the team the pages their role has, and the business they work for', async () => {
    const asked: string[] = [];
    const sales = { ...OWNER, role: 'sales', rights: ['reports', 'leads'], team: 12 };
    const stockRole = { ...OWNER, role: 'stock', rights: ['reports', 'stock'], team: 13 };
    for (const [access, shows, hides] of [[sales, ['inbox', 'team', 'stock'], ['enquiry-forms', 'upload', 'software']], [stockRole, ['upload', 'team'], ['inbox', 'enquiry-forms', 'software']]] as const) {
      asked.length = 0;
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideRouter([]),
          { provide: Session, useValue: { member: async () => ({ user: { id: 'u2', email: 'sue@example.com' } }) } },
          { provide: Api, useValue: { get: (path: string) => { asked.push(path); return of(path === '/api/dealer/access' ? access : path === '/api/dealer/dashboard' ? dash : path === '/api/dealer/stock' ? { stock } : path === '/api/dealer/market' ? market : { new: 2, questions: 1 }); } } }],
      });
      const fixture = TestBed.createComponent(DealerShell);
      fixture.detectChanges();
      await fixture.whenStable();
      await wait();
      await wait();
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      for (const n of shows) expect(el.querySelector(`[data-testid="dealer-nav-dealer-${n}"]`), n).not.toBeNull();
      for (const n of hides) expect(el.querySelector(`[data-testid="dealer-nav-dealer-${n}"]`), n).toBeNull();
      expect(el.querySelector('[data-testid="dealer-business"]')!.textContent!.trim()).toBe(`${dash.store.name} · ${access === sales ? 'Sales' : 'Stock'}`);
      // the inbox's count only for a role with the inbox
      expect(asked.includes('/api/dealer/inbox/counts')).toBe(access === sales);
    }
  });

  it('shows the package\'s link to its owner only', () => {
    let page = open(DealerHomePage);
    expect(page.q('dealer-package-link')!.getAttribute('href')).toBe('/account/store');
    TestBed.resetTestingModule();
    page = open(DealerHomePage, null, { ...OWNER, role: 'manager', rights: ['reports', 'leads', 'stock', 'settings', 'team'] });
    expect(page.q('dealer-package-link')).toBeNull();
    expect(page.q('dealer-package')!.textContent).toContain('Your package');
  });

  it('says what is waiting in the inbox at the top of the dashboard', async () => {
    let page = open(DealerHomePage);
    expect(page.q('dealer-inbox-notice')).toBeNull();
    TestBed.resetTestingModule();
    page = open(DealerHomePage, { new: 2, questions: 1 });
    expect(page.q('dealer-inbox-notice')!.textContent).toContain('2 new emails and 1 question waiting in your inbox.');
    expect(page.q('dealer-inbox-notice')!.getAttribute('href')).toBe('/dealer/inbox?days=30');
  });
});
