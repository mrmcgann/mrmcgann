import { describe, expect, it } from 'vitest';
import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { QUEUE_PAGE } from '@/lib/queueWords';
import { Api } from '../../core/api';
import { AdminMessagesPage, type ContactMessage } from './messages';
import { AdminBalancesPage, type StaffBalances } from './balances';

const wait = () => new Promise((r) => setTimeout(r, 0));
const rows: ContactMessage[] = [
  { id: 'c0ffee00-0000-4000-8000-000000000001', name: 'Pat Example', email: 'pat@x.example', topic: 'Selling', message: 'How do I list a box trailer?', status: 'new', created_at: '2027-01-08T05:00:00Z' },
  { id: 'c0ffee00-0000-4000-8000-000000000002', name: 'Lee Example', email: 'lee@x.example', topic: 'Buying', message: 'Is pick-up only?', status: 'new', created_at: '2027-01-09T05:00:00Z' },
];
const balances: StaffBalances = {
  totals: {
    held: 1200, members: 3, in_debt: 0, topup_fees_30d: 4.5, withdrawal_fees_30d: 4.1,
    withdrawals_open: [
      { id: 12, user_id: 'u-dot', amount: 20, payout: 15.9, name: 'Dot Trader', bsb: '062000', account: '12345678', at: '2027-01-11T02:00:00Z' },
      { id: 13, user_id: 'u-lee', amount: 50, payout: 45.9, name: 'Lee Example', bsb: '062000', account: '87654321', at: '2027-01-11T03:00:00Z' },
    ],
    topups_waiting: [],
  },
  recent: [],
  people: {},
};

async function open<T>(page: Type<T>, answer: unknown) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(answer), post: () => of({}) } }] });
  const f = TestBed.createComponent(page);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, settle };
}

describe('a staff page opened from the queue (migration 97)', () => {
  it('shows just the one message, says so, and shows everything again', async () => {
    const { q, settle } = await open(AdminMessagesPage, { rows });
    expect(q('only-one')).toBeNull();
    expect(q(`message-${rows[1].id}`)).not.toBeNull();
    await TestBed.inject(Router).navigateByUrl(`/?id=${rows[0].id}`);
    await settle();
    expect(q('only-one')!.textContent).toContain(QUEUE_PAGE.onlyOne);
    expect(q(`message-${rows[0].id}`)).not.toBeNull();
    expect(q(`message-${rows[1].id}`)).toBeNull();
    expect(q('only-one-all')!.getAttribute('href')).toBe('/');
    await TestBed.inject(Router).navigateByUrl('/?id=c0ffee00-0000-4000-8000-000000000009');
    await settle();
    expect(q('only-one')!.textContent).toContain(QUEUE_PAGE.gone);
    expect(q('messages-table')).toBeNull();
  });

  it('shows just the one cash-out to pay', async () => {
    const { q, settle } = await open(AdminBalancesPage, balances);
    expect(q('balance-totals')).not.toBeNull();
    await TestBed.inject(Router).navigateByUrl('/?id=12');
    await settle();
    expect(q('only-one')!.textContent).toContain(QUEUE_PAGE.onlyOne);
    expect(q('withdrawal-12')).not.toBeNull();
    expect(q('withdrawal-13')).toBeNull();
    expect(q('balance-totals')).toBeNull();
  });
});
