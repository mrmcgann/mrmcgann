import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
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

/** The page with GET /api/admin/prices' answers in turn, and POSTs answered by action. */
async function open(reads: StaffPrices[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [{
      provide: Api,
      useValue: {
        get: () => of(reads[Math.min(read++, reads.length - 1)]),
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
