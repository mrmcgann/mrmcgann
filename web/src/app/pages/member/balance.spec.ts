import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { AUTOPAY_BALANCE } from '@/lib/autopay';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { BalancePage, type MyBalance } from './balance';
import { fakeApi } from '../../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const me = { profile: { first_name: 'Abe', last_name: 'Biller', authenticated: true }, config: { stripe: true, testMode: false, bank: null } };
const balance = (more: Partial<MyBalance> = {}): MyBalance => ({
  balance: 0, authenticated_at: '2026-12-01T00:00:00Z', settings: { min_topup: 10 }, entries: [], pending: [], withdrawals: [], ...more,
});

function open(b: MyBalance, refunds: unknown[] = []) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      { provide: Session, useValue: { me: signal(me), member: async () => me, load: async () => me, cardsDown: () => null } },
      { provide: Api, useValue: fakeApi({ get: (path: string) => of(path === '/api/balance' ? b : path === '/api/cards' ? { cards: [] } : path === '/api/refunds' ? { refunds } : []), post: () => of({}) }) }],
  });
  const fixture = TestBed.createComponent(BalancePage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { q, settle };
}

describe('the balance with AutoPay (migration 133)', () => {
  it('offers to set it up while it is off', async () => {
    const { q, settle } = open(balance({ autopay: { on: false, balance: 0, owe: 0 } }));
    await settle();
    expect(q('balance-autopay')!.textContent).toContain(AUTOPAY_BALANCE.off);
    expect(q('balance-autopay-link')!.textContent).toContain(AUTOPAY_BALANCE.setUp);
  });

  it("says when what's owed is charged, and to which card", async () => {
    const { q, settle } = open(balance({
      balance: -49,
      autopay: { on: true, card: { id: 2, brand: 'visa', last4: '4242', name: 'Visa ending 4242', exp_month: 12, exp_year: 2030, state: 'ok' }, balance: -49, owe: 49,
        next_on: '2027-01-07', charge: { id: 7, due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, status: 'told', card: 'Visa ending 4242' } },
    }));
    await settle();
    expect(q('balance-amount')!.textContent).toBe('−$49');
    expect(q('balance-sub')!.textContent).toBe('AutoPay charges $50.23 on Thursday 7 January.');
    expect(q('balance-autopay')!.textContent).toContain('AutoPay is on: each Thursday we charge your Visa ending 4242 what you owe in fees.');
    expect(q('balance-autopay-link')!.textContent).toContain(AUTOPAY_BALANCE.manage);
    expect((q('topup-amount') as HTMLInputElement).value).toBe('49');
  });
});

describe('the balance: refunds of our fees (migration 142)', () => {
  it('lists each, where it went, why, and its adjustment note or GST receipt', async () => {
    const { q, settle } = open(balance(), [
      { id: 18, kind: 'listing_fee', fee: 41, what: 'Listing fee: 2018 Mazda CX-5 Maxx (#10842)', ref: 'LF-00041', amount: 10, gst: 0.91, to: 'card', why: "The Home page spot didn't show",
        status: 'done', at: '2026-12-21T01:00:00Z', lot: 10842, note: 'AN-00018', receipt: null, invoice: null },
      { id: 19, kind: 'topup_fee', fee: 7, what: 'Top-up fee: TU0000007', ref: 'TU0000007', amount: 1.25, gst: 0.11, to: 'balance', why: 'Our mistake.',
        status: 'done', at: '2026-12-22T01:00:00Z', lot: null, note: null, receipt: '2026-12', invoice: null },
      { id: 20, kind: 'store', fee: 3, what: 'Westside Trucks: December', ref: 'ST-00003', amount: 20, gst: 1.82, to: 'card', why: 'Fixed',
        status: 'pending', at: '2026-12-23T01:00:00Z', lot: null, note: null, receipt: null, invoice: null },
    ]);
    await settle();
    expect(q('balance-refunds')!.textContent).toContain('Refunds of our fees.');
    expect(q('refund-where-18')!.textContent).toContain('Back to your card');
    expect(q('refund-18')!.textContent).toContain("Why: The Home page spot didn't show.");
    expect(q('refund-note-18')!.getAttribute('href')).toBe('/api/refunds/18/note');
    expect(q('refund-note-18')!.textContent).toContain('Adjustment note AN-00018');
    expect(q('refund-19')!.textContent).toContain('On your GST receipt for December 2026');
    expect(q('refund-where-20')!.textContent).toContain('On its way to your card');
  });

  it('says nothing when there are none', async () => {
    const { q, settle } = open(balance());
    await settle();
    expect(q('balance-refunds')).toBeNull();
  });
});
