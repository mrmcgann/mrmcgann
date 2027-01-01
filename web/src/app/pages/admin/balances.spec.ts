import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Observable, of } from 'rxjs';
import { CASHOUTS_SHUT } from '@/lib/alarmWords';
import { CASHOUT_WORDS } from '@/lib/patternWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminBalancesPage, type StaffBalances } from './balances';

const wait = () => new Promise((r) => setTimeout(r, 0));
const NELL = '9a9a0006-0000-4000-8000-000000000906';

const balances = (open: Partial<StaffBalances['totals']['withdrawals_open'][number]> = {}): StaffBalances => ({
  totals: {
    held: 1200, members: 14, in_debt: 0, topup_fees_30d: 41.5, withdrawal_fees_30d: 8.2, topups_waiting: [],
    withdrawals_open: [{ id: 9, user_id: NELL, amount: 30, payout: 25.9, name: 'J Other', bsb: '062000', account: '•••093', at: '2026-12-22T03:00:00Z',
      held_at: null, held_reason: null, risks: [{ key: 'card', amount: 50, count: 1 }, { key: 'name' }, { key: 'new' }], ...open }],
  },
  recent: [],
  people: { [NELL]: { first_name: 'Nell', last_name: 'Newman', email: 'nell@patterns.example' } },
});

async function open(reads: StaffBalances[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: () => of(reads[Math.min(read++, reads.length - 1)]),
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
      },
    }],
  });
  TestBed.inject(Staff).roles.set(['finance']);
  const f = TestBed.createComponent(AdminBalancesPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, sent, settle };
}

describe('Balances: a cash-out to look at first, and held (migration 99)', () => {
  it('says what to look at before paying it, and holds it saying why', async () => {
    const held = balances({ held_at: '2026-12-22T04:00:00Z', held_reason: "The account isn't in your name." });
    const r = await open([balances(), held], { 'balance-withdrawal': () => of({}) });
    const row = r.q('withdrawal-9')!;
    expect(row.textContent).toContain(CASHOUT_WORDS.look);
    expect(r.q('withdrawal-risk-card')!.textContent).toBe('Topped up $50.00 by card in the 30 days before');
    expect(r.q('withdrawal-risk-name')!.textContent).toBe("The bank account isn't in their name");
    expect(r.q('withdrawal-risk-new')!.textContent).toBe('Their account is under 30 days old');
    r.q('withdrawal-hold')!.click();
    await r.settle();
    const input = r.el.querySelector('[data-testid="withdrawal-hold-open"] input') as HTMLInputElement;
    input.value = "The account isn't in your name.";
    input.dispatchEvent(new Event('input'));
    (r.el.querySelector('[data-testid="withdrawal-hold-open"] button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/balance-withdrawal', body: { id: 9, decision: 'hold', note: "The account isn't in your name." } }]);
    expect(r.q('withdrawal-held')!.textContent).toContain("The account isn't in your name.");
    expect(r.q('withdrawal-hold')).toBeNull();
    expect(r.q('withdrawal-paid')).not.toBeNull();
  });

  it('shows the member\'s risk beside their cash-out while it\'s elevated or high (migration 100)', async () => {
    const r = await open([balances({ risk: { score: 65, level: 'high' } })]);
    expect(r.q('withdrawal-member-risk')!.textContent).toBe('High risk · 65');
    TestBed.resetTestingModule();
    const calm = await open([balances({ risk: null })]);
    expect(calm.q('withdrawal-member-risk')).toBeNull();
  });

  it("shows an account's last three digits until somebody asks for the rest, to pay it (migration 183)", async () => {
    const r = await open([balances()], { show: () => of({ value: '44172093' }) });
    expect(r.q('withdrawal-9')!.textContent).toContain('BSB 062-000 · Acct •••093');
    r.q('show-bank')!.click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/show', body: { about: NELL, what: 'bank', page: 'balances' } }]);
    expect(r.q('shown-bank')!.textContent).toBe('44172093');
  });

  it("can't be marked paid while it's waiting out a change to how they log in (migration 181)", async () => {
    const r = await open([balances({ wait_until: new Date(Date.now() + 86400e3).toISOString(), wait_why: 'email' })]);
    expect(r.q('withdrawal-waits')!.textContent).toMatch(/^Waits until \d+:\d\d[ap]m on .+: the email address on their account was changed\.$/);
    expect(r.q('withdrawal-paid')).toBeNull();
    expect(r.q('withdrawal-cancel')).not.toBeNull();
    TestBed.resetTestingModule();
    const over = await open([balances({ wait_until: null, wait_why: 'email' })]);
    expect(over.q('withdrawal-waits')).toBeNull();
    expect(over.q('withdrawal-paid')).not.toBeNull();
  });

  it('stops every cash-out with one press, and says while they are (migration 184)', async () => {
    const r = await open([balances(), { ...balances(), cashouts_shut: true }], { door: () => of({ note: "It's shut.", page: null }) });
    expect(r.q('cashouts-shut')).toBeNull();
    r.q('cashouts-stop')!.click();
    await r.settle();
    const box = r.q('cashouts-stop-open')!;
    expect(box.textContent).toContain(CASHOUTS_SHUT.ask);
    const input = box.querySelector('input')!;
    input.value = 'Somebody rang about one.';
    input.dispatchEvent(new Event('input'));
    await r.settle();
    box.querySelector<HTMLButtonElement>('button.btn')!.click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/door', body: { door: 'cashouts', open: false, why: 'Somebody rang about one.' } }]);
    expect(r.q('cashouts-shut')!.textContent).toBe(CASHOUTS_SHUT.shut);
    expect(r.q('cashouts-stop')).toBeNull();
  });
});
