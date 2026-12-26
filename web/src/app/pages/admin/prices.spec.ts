import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import type { PriceTest } from '@/lib/priceTests';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { AdminPricesPage, type CatalogueProduct, type StaffPrices } from './prices';

const wait = () => new Promise((r) => setTimeout(r, 0));
const product = (code: string, band: number | null, name: string, words: string, more: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  code, band, name, kind: 'amount', limit: null, plannable: true, notice: 14, earliest: '2027-01-04', account: '4110',
  amount: 19, rate: null, lim: null, since: '2026-01-01', launch: true, words, ...more,
});
const prices = (more: Partial<StaffPrices> = {}): StaffPrices => ({
  today: '2026-12-20', members: 3,
  products: [
    product('auction.basic', 0, 'Basic auction listing, under $5,000', '$19'),
    product('extra.highlight', null, 'Highlight', '$9'),
    product('topup.fee', null, 'Top-up fee', '2.5% (at least $1)', { kind: 'rate', limit: 'min', amount: null, rate: 0.025, lim: 1, account: '4140' }),
    product('store.month', null, 'Store, each month', '$71.50', { plannable: false, notice: 30, account: '4120' }),
  ],
  planned: [],
  changed: [],
  check: { at: new Date(Date.now() - 5 * 60_000).toISOString(), value: { applied: 0, wrong: 0, products: [] } },
  ...more,
});
const rise = { id: 7, product: 'extra.highlight', band: null, name: 'Highlight', starts_on: '2027-01-04', words: '$12', why: 'Highlights cost more to show', rise: true,
  told_at: '2026-12-20T01:00:00Z', told: 3, planned_at: '2026-12-20T01:00:00Z' };

/** The page with GET /api/admin/prices' answers in turn, one price test's (GET /api/admin/prices/tests/<id>), and POSTs answered by action. */
async function open(reads: StaffPrices[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}, one: PriceTest | null = null) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: (path: string) => (path.startsWith('/api/admin/prices/tests/') ? of(one) : of(reads[Math.min(read++, reads.length - 1)])),
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
      },
    }],
  });
  const f = TestBed.createComponent(AdminPricesPage);
  f.detectChanges();
  await wait();
  await wait();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); f.detectChanges(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement | HTMLSelectElement; i.value = value; i.dispatchEvent(new Event(i instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); f.detectChanges(); };
  return { f, el, q, sent, settle, type, reads: () => read };
}

describe('AdminPricesPage', () => {
  it('shows every price, since when, what is planned beside it, and that the settings hold them', async () => {
    const { q, el } = await open([prices({ planned: [rise] })]);
    expect(q('price-auction.basic-0')!.textContent).toContain('Basic auction listing, under $5,000');
    expect(q('price-auction.basic-0')!.textContent).toContain('$19');
    expect(q('price-auction.basic-0')!.textContent).toContain('Launch');
    expect(q('price-extra.highlight')!.textContent).toContain('$12 from 4 January 2027');
    expect(q('price-store.month')!.textContent).toContain('Changes with billing');
    expect(q('planned-7')!.textContent).toContain('Highlight: $12 from 4 January 2027');
    expect(q('planned-7')!.textContent).toContain('A rise: emailed to 3 members on 20 December 2026.');
    expect(q('planned-7')!.textContent).toContain('Why: Highlights cost more to show');
    expect(q('prices-check')!.textContent).toContain('Every price members are charged is the one here. Checked 5 minutes ago.');
    expect(el.textContent).toContain("can't start for 14 full days");
    // a store's price changes with billing: it isn't offered here
    expect([...(q('plan-product') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'auction.basic|0', 'extra.highlight|', 'topup.fee|']);
  });

  it('checks a change first, shows exactly what members will be told, then plans it as it was checked', async () => {
    const checked = { dry: true, rise: true, earliest: '2027-01-04', members: 3, was: '$9', price: '$12', title: 'Our fees are changing on 4 January 2027',
      body: "From Monday 4 January 2027, a Highlight costs $12, up from $9. Anything you've already paid for stays as it is. If you don't accept the change, you can close your account before then." };
    const r = await open([prices(), prices({ planned: [rise] })], {
      'price-plan': (b) => of(b['dry'] ? { ok: true, plan: checked } : { ok: true, plan: { id: 7, rise: true, told: 3, price: '$12' } }),
    });
    // nothing chosen says so
    (r.q('plan-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.q('plan-form')!.textContent).toContain('Choose the price to change first.');
    r.type('plan-product', 'extra.highlight|');
    expect(r.q('plan-form')!.textContent).toContain('A rise can start from 4 January 2027; a cut from tomorrow.');
    expect((r.q('plan-starts') as HTMLInputElement).min).toBe('2026-12-21');
    r.type('plan-amount', '12');
    r.type('plan-starts', '2027-01-04');
    r.type('plan-why', 'Highlights cost more to show');
    (r.q('plan-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.sent[0]).toEqual({ path: '/api/admin/price-plan', body: { product: 'extra.highlight', band: null, starts: '2027-01-04', why: 'Highlights cost more to show', amount: '12', dry: true } });
    expect(r.q('plan-preview')!.textContent).toContain("It's a rise, so all 3 members will be emailed this now:");
    expect(r.q('plan-email')!.textContent).toContain('Our fees are changing on 4 January 2027');
    expect(r.q('plan-email')!.textContent).toContain('a Highlight costs $12, up from $9.');
    expect(r.q('plan-preview')!.textContent).toContain('$9 becomes $12.');
    expect(r.q('plan-confirm')!.textContent).toContain('Plan it and email 3 members');
    // changing it goes back to the form as it was
    r.q('plan-edit')!.click();
    r.f.detectChanges();
    expect((r.q('plan-amount') as HTMLInputElement).value).toBe('12');
    (r.q('plan-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    r.q('plan-confirm')!.click();
    await r.settle();
    expect(r.sent[2]).toEqual({ path: '/api/admin/price-plan', body: { product: 'extra.highlight', band: null, starts: '2027-01-04', why: 'Highlights cost more to show', amount: '12' } });
    expect(r.q('prices-notice')!.textContent).toBe('Planned, and emailed to 3 members.');
    expect(r.q('planned-7')).not.toBeNull();
    expect(r.q('plan-preview')).toBeNull();
  });

  it("sends a rate as a share, and shows the API's refusal in its words", async () => {
    const r = await open([prices()], {
      'price-plan': () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Members are told at least 14 days before a price rises, so the earliest this can start is Monday 4 January 2027.' } })),
    });
    r.type('plan-product', 'topup.fee|');
    expect(r.q('plan-form')!.textContent).toContain('At least ($)');
    r.type('plan-rate', '3');
    r.type('plan-lim', '1');
    r.type('plan-starts', '2027-01-01');
    r.type('plan-why', 'Card fees went up');
    (r.q('plan-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.sent[0].body).toEqual({ product: 'topup.fee', band: null, starts: '2027-01-01', why: 'Card fees went up', rate: 0.03, lim: '1', dry: true });
    expect(r.q('plan-form')!.textContent).toContain('the earliest this can start is Monday 4 January 2027.');
    expect(r.q('plan-preview')).toBeNull();
  });

  it('cancels a planned change, and puts the prices back when the settings were changed any other way', async () => {
    const wrong = { at: new Date(Date.now() - 60_000).toISOString(), value: { wrong: 1, products: [{ product: 'extra.highlight', band: null, name: 'Highlight', settings: '$12', catalogue: '$9' }] } };
    const r = await open([prices({ planned: [rise], check: wrong }), prices({ check: wrong }), prices()], {
      'price-cancel': () => of({ ok: true, cancelled: { id: 7, told: 3 } }),
      'prices-restore': () => of({ ok: true, check: { restored: 1, wrong: 0 } }),
    });
    const check = r.q('prices-check')!.textContent!;
    expect(check).toContain("1 price in the settings isn't the one here, so members are charged a price they weren't told about:");
    expect(check).toContain('Highlight: $12 in the settings, $9 here.');
    r.q('cancel-7')!.click();
    r.f.detectChanges();
    expect(r.q('cancel-7-open')!.textContent).toContain("Cancel it? Everyone emailed is told it won't go ahead.");
    (r.q('cancel-7-open')!.querySelector('button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent[0]).toEqual({ path: '/api/admin/price-cancel', body: { id: 7 } });
    expect(r.q('prices-notice')!.textContent).toBe("Cancelled, and 3 members told it won't go ahead.");
    expect(r.q('planned-7')).toBeNull();
    expect(r.q('prices-planned')!.textContent).toContain('Nothing planned.');
    r.q('prices-restore')!.click();
    r.f.detectChanges();
    (r.q('prices-restore-open')!.querySelector('button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent[1]).toEqual({ path: '/api/admin/prices-restore', body: {} });
    expect(r.q('prices-notice')!.textContent).toBe('1 price put back.');
    expect(r.q('prices-check')!.textContent).toContain('Every price members are charged is the one here.');
  });
});

const running: PriceTest = {
  id: 3, name: 'Standard for less', why: 'Does a lower price sell more Standard listings?', state: 'running', starts_on: '2026-12-20', ends_on: '2027-01-02', share: 10,
  rise: false, categories: null, told: 0, told_at: null, planned_at: '2026-12-19T00:00:00Z', planned_by: 'Pia Price', stopped_at: null, stop_why: null, stopped_by: null,
  items: [{ product: 'auction.basic', band: 0, name: 'Basic auction listing, under $5,000', amount: 9, words: '$9', usual: 19, usualWords: '$19' }], seen: { test: 120, control: 1080 },
};

describe('AdminPricesPage, price tests (migration 145)', () => {
  it('lists each test with where it is up to, and stops one saying why', async () => {
    const stopped = { ...running, state: 'stopped' as const, stopped_at: '2026-12-21T01:00:00Z', stop_why: 'Enough to go on', stopped_by: 'Pia Price' };
    const r = await open([prices({ tests: [running], categories: ['cars', 'boats'] }), prices({ tests: [stopped], categories: ['cars', 'boats'] })], {
      'price-test-stop': () => of({ ok: true, test: { ...stopped, stoppedTold: 0 } }),
    });
    const t = r.q('test-3')!.textContent!;
    expect(t).toContain('Standard for less');
    expect(r.q('test-state-3')!.textContent).toBe('Running');
    expect(t).toContain('Basic auction listing, under $5,000: $9 (usually $19)');
    expect(t).toContain('20 December 2026 to 2 January 2027. 10% of members in its test group. In every category its prices are for.');
    expect(t).toContain('Seen by 120 in its test group and 1,080 others.');
    expect(r.q('test-open-3')!.getAttribute('href')).toBe('/?test=3');
    r.q('test-stop-3')!.click();
    r.f.detectChanges();
    expect(r.q('test-stop-3-open')!.textContent).toContain('Stop it now? Everyone pays the usual prices straight away.');
    const why = r.q('test-stop-3-open')!.querySelector('input') as HTMLInputElement;
    why.value = 'Enough to go on';
    why.dispatchEvent(new Event('input'));
    r.f.detectChanges();
    (r.q('test-stop-3-open')!.querySelectorAll('button')[0] as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent[0]).toEqual({ path: '/api/admin/price-test-stop', body: { id: 3, why: 'Enough to go on' } });
    expect(r.q('tests-notice')!.textContent).toBe('Done.');
    expect(r.q('test-state-3')!.textContent).toBe('Stopped early');
    expect(r.q('test-3')!.textContent).toContain('Stopped on 21 December 2026 by Pia Price: Enough to go on');
  });

  it('checks a test here first, then with the database, then plans it as it was checked', async () => {
    const checked = { dry: true, rise: false, earliest: '2026-12-21', members: 1200, group: 118, title: null, body: null,
      items: [{ product: 'auction.basic', band: 0, name: 'Basic auction listing, under $5,000', amount: 9, words: '$9', usual: 19, usualWords: '$19', rise: false }] };
    const r = await open([prices({ tests: [], categories: ['cars', 'boats'] }), prices({ tests: [running], categories: ['cars', 'boats'] })], {
      'price-test-plan': (b) => of(b['dry'] ? { ok: true, test: checked } : { ok: true, test: running }),
    });
    expect(r.q('price-tests')!.textContent).toContain('No price tests yet.');
    // only a listing's packages and promotions (never a top-up fee or a store)
    expect([...(r.q('test-product-0') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'auction.basic|0', 'extra.highlight|']);
    expect((r.q('test-starts') as HTMLInputElement).value).toBe('2026-12-21');
    expect((r.q('test-ends') as HTMLInputElement).value).toBe('2027-01-03');
    (r.q('test-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.q('test-error')!.textContent).toBe('Give the test a name of 3 to 60 characters.');
    expect(r.sent).toEqual([]);
    r.type('test-name', 'Basic for less');
    r.type('test-why', 'Does a lower price sell more?');
    r.type('test-product-0', 'auction.basic|0');
    r.type('test-amount-0', '9');
    r.q('test-some')!.click();
    r.f.detectChanges();
    r.q('test-cat-boats')!.click();
    r.f.detectChanges();
    (r.q('test-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.sent[0]).toEqual({ path: '/api/admin/price-test-plan', body: { dry: true, test: { name: 'Basic for less', why: 'Does a lower price sell more?', share: 10,
      starts_on: '2026-12-21', ends_on: '2027-01-03', categories: ['boats'], items: [{ product: 'auction.basic', band: 0, amount: 9 }] } } });
    expect(r.q('test-preview')!.textContent).toContain('Basic auction listing, under $5,000: $9 (usually $19)');
    expect(r.q('test-preview')!.textContent).toContain('Lower prices only, so nobody is emailed. About 118 of 1,200 members are in its test group.');
    expect(r.q('test-email')).toBeNull();
    expect(r.q('test-confirm')!.textContent).toContain('Plan it');
    r.q('test-confirm')!.click();
    await r.settle();
    expect(r.sent[1].body).toEqual({ test: (r.sent[0].body as { test: unknown }).test });
    expect(r.q('tests-notice')!.textContent).toBe('Planned.');
    expect(r.q('test-3')).not.toBeNull();
  });

  it('shows a higher price emailed to its test group before it is planned', async () => {
    const checked = { dry: true, rise: true, earliest: '2027-01-05', members: 1200, group: 118, title: "A price we're trying with you from 5 January 2027",
      body: "We're trying some different prices with members chosen at random, and you're one of them.",
      items: [{ product: 'extra.highlight', band: null, name: 'Highlight', amount: 12, words: '$12', usual: 9, usualWords: '$9', rise: true }] };
    const r = await open([prices({ tests: [], categories: ['cars'] })], { 'price-test-plan': () => of({ ok: true, test: checked }) });
    r.type('test-name', 'Highlight for more');
    r.type('test-why', 'Is a Highlight worth more?');
    r.type('test-product-0', 'extra.highlight|');
    r.type('test-amount-0', '12');
    r.type('test-starts', '2027-01-05');
    r.type('test-ends', '2027-01-18');
    (r.q('test-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.q('test-preview')!.textContent).toContain('It costs some members more, so the 118 members in its test group will be emailed this now:');
    expect(r.q('test-email')!.textContent).toContain("A price we're trying with you from 5 January 2027");
    expect(r.q('test-confirm')!.textContent).toContain('Plan it and email 118 members');
  });

  it('opens one test with what came of it: too early to tell, then each group side by side', async () => {
    const early = { ...running, results: { least: 100, test: { n: 40, listed: 6, money: 114, moneySq: 1500 }, control: { n: 400, listed: 40, money: 1520, moneySq: 40000 },
      items: [{ product: 'auction.basic', band: 0, test: 5, control: 30 }] } };
    const r = await open([prices({ tests: [running], categories: ['cars'] })], {}, early);
    await TestBed.inject(Router).navigateByUrl('/?test=3');
    await r.settle();
    expect(r.q('test-one')!.textContent).toContain('Standard for less');
    expect(r.q('test-early')!.textContent).toBe("Too early to tell: each group needs at least 100 members who've seen their prices (the test group has 40, everyone else 400).");
    const table = r.q('test-results')!.textContent!;
    expect(table).toContain('Saw their prices');
    expect(table).toContain('6 (15.0%)');
    expect(table).toContain('Chose Basic auction listing, under $5,000');
    expect(r.q('test-listed')).toBeNull();
    expect(r.q('test-back')!.getAttribute('href')).toBe('/');
  });
});
