import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { AUTOBILLER_BALANCE } from '@/lib/autobiller';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { BalancePage, type MyBalance } from './balance';

const wait = () => new Promise((r) => setTimeout(r, 0));
const me = { profile: { first_name: 'Abe', last_name: 'Biller', authenticated: true }, config: { stripe: true, testMode: false, bank: null } };
const balance = (more: Partial<MyBalance> = {}): MyBalance => ({
  balance: 0, authenticated_at: '2026-12-01T00:00:00Z', settings: { min_topup: 10 }, entries: [], pending: [], withdrawals: [], ...more,
});

function open(b: MyBalance) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      { provide: Session, useValue: { me: signal(me), member: async () => me, load: async () => me } },
      { provide: Api, useValue: { get: (path: string) => of(path === '/api/balance' ? b : path === '/api/cards' ? { cards: [] } : []), post: () => of({}) } }],
  });
  const fixture = TestBed.createComponent(BalancePage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { q, settle };
}

describe('the balance with Autobiller (migration 133)', () => {
  it('offers to set it up while it is off', async () => {
    const { q, settle } = open(balance({ autobiller: { on: false, balance: 0, owe: 0 } }));
    await settle();
    expect(q('balance-autobiller')!.textContent).toContain(AUTOBILLER_BALANCE.off);
    expect(q('balance-autobiller-link')!.textContent).toContain(AUTOBILLER_BALANCE.setUp);
  });

  it("says when what's owed is charged, and to which card", async () => {
    const { q, settle } = open(balance({
      balance: -49,
      autobiller: { on: true, card: { id: 2, brand: 'visa', last4: '4242', name: 'Visa ending 4242', exp_month: 12, exp_year: 2030, state: 'ok' }, balance: -49, owe: 49,
        next_on: '2027-01-07', charge: { id: 7, due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, status: 'told', card: 'Visa ending 4242' } },
    }));
    await settle();
    expect(q('balance-amount')!.textContent).toBe('−$49');
    expect(q('balance-sub')!.textContent).toBe('Autobiller charges $50.23 on Thursday 7 January.');
    expect(q('balance-autobiller')!.textContent).toContain('Autobiller is on: each Thursday we charge your Visa ending 4242 what you owe in fees.');
    expect(q('balance-autobiller-link')!.textContent).toContain(AUTOBILLER_BALANCE.manage);
    expect((q('topup-amount') as HTMLInputElement).value).toBe('49');
  });
});
