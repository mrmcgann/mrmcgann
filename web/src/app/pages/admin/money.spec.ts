import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Observable, of } from 'rxjs';
import { Api } from '../../core/api';
import { AdminMoneyPage, type LedgerAccount, type StaffMoney } from './money';

const wait = () => new Promise((r) => setTimeout(r, 0));
const acct = (code: string, name: string, kind: LedgerAccount['kind'], closing: number, more: Partial<LedgerAccount> = {}): LedgerAccount =>
  ({ code, name, kind, gst: kind === 'income', xero: code, about: `About ${name}`, opening: 0, debit: 0, credit: 0, closing, ...more });
const books = (more: Partial<StaffMoney> = {}): StaffMoney => ({
  month: '2026-12', from: '2026-12-01', to: '2026-12-31', ended: false, first: '2026-11', journals: 12, xero_lines: 9, xero_first_half: 4,
  accounts: [
    acct('1110', 'Card payments (Stripe)', 'asset', 100.25, { debit: 100.25 }),
    acct('1120', 'PayID and bank transfers', 'asset', 35.15, { debit: 51.25, credit: 16.1 }),
    acct('2110', "Members' balances", 'liability', -80.5, { debit: 20, credit: 100.5 }),
    acct('2120', 'Withdrawals to pay', 'liability', 0, { debit: 20, credit: 20 }),
    acct('2200', 'GST', 'liability', -4.9, { credit: 4.9, xero: '820' }),
    acct('4110', 'Listing fees and promotions', 'income', -44.55, { credit: 44.55 }),
    acct('4140', 'Top-up fees', 'income', -1.14, { credit: 1.14 }),
    acct('4150', 'Withdrawal fees', 'income', -3.73, { credit: 3.73 }),
    acct('6110', 'Balance adjustments', 'expense', 0),
    acct('6190', 'Rounding', 'expense', 0, { xero: '860' }),
  ],
  check: { at: new Date(Date.now() - 3 * 60_000).toISOString(), value: { total: 0, unbalanced: 0, unposted: 0, members_off: 0, members_gap: 0, journals: 12 } },
  ...more,
});

/** The page with GET /api/admin/money's answers in turn, and POSTs answered by action. */
async function open(reads: StaffMoney[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const asked: { path: string; params?: Record<string, unknown> }[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: Api,
        useValue: {
          get: (path: string, params?: Record<string, unknown>) => { asked.push({ path, params }); return of(reads[Math.min(read++, reads.length - 1)]); },
          post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(AdminMoneyPage);
  f.detectChanges();
  await wait();
  await wait();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); f.detectChanges(); };
  return { f, el, q, asked, sent, settle };
}

describe('AdminMoneyPage', () => {
  it("shows the month's totals, the books in each balance's own direction, the BAS figures and that it all adds up", async () => {
    const { q, asked } = await open([books()]);
    expect(asked[0]).toEqual({ path: '/api/admin/money', params: {} });
    const totals = q('money-totals')!.textContent!;
    expect(totals).toContain('Held for members');
    expect(totals).toContain('$80.50');
    expect(totals).toContain('$49.42');
    expect(totals).toContain('$4.90');
    expect(q('account-2110')!.textContent).toContain('$80.50');
    expect(q('account-1120')!.textContent).toContain('$35.15');
    expect(q('account-6190')).toBeNull();
    expect(q('money-bas')!.textContent).toContain('$54.32');
    expect(q('money-check')!.textContent).toContain('Everything adds up.');
    expect(q('money-check')!.textContent).toContain('Checked 3 minutes ago');
    expect(q('money-earlier')!.getAttribute('href')).toBe('/admin/money?m=2026-11');
    expect(q('money-later')).toBeNull();
  });

  it("says what doesn't add up, the way Site health does", async () => {
    const { q } = await open([books({ check: { at: new Date().toISOString(), value: { total: 0, unbalanced: 0, unposted: 2, members_off: 1, members_gap: 10 } } })]);
    const text = q('money-check')!.textContent!;
    expect(text).toContain("Something doesn't add up.");
    expect(text).toContain("2 money rows aren't posted.");
    expect(text).toContain("1 member's ledger isn't their balance.");
    expect(text).toContain("Members' ledgers and their balances differ by $10.00 in all.");
  });

  it('runs the check now and shows the books again', async () => {
    const { q, sent, settle, asked } = await open([books({ check: null }), books()], { 'ledger-check': () => of({ ok: true, check: { journals: 12 } }) });
    expect(q('money-check')!.textContent).toContain('Not checked yet.');
    (q('ledger-check-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ path: '/api/admin/ledger-check', body: {} }]);
    expect(asked.length).toBe(2);
    expect(q('money-notice')!.textContent).toBe('Checked.');
    expect(q('money-check')!.textContent).toContain('Everything adds up.');
  });

  it("gives the month's file for Xero, in two when it's over Xero's 300 lines, and saves an account's Xero code", async () => {
    let r = await open([books()]);
    expect(r.q('xero-month')!.getAttribute('href')).toBe('/api/admin-export/ledger?from=2026-12-01&to=2026-12-31');
    expect(r.q('xero-month')!.textContent).toBe('Download December 2026 for Xero (9 lines)');
    expect(r.q('money-codes')!.textContent).not.toContain('GST');
    TestBed.resetTestingModule();
    r = await open([books({ xero_lines: 320, ended: true })], { 'ledger-account': () => of({ ok: true, account: { code: '4110', xero: '200' } }) });
    expect(r.q('xero-month')).toBeNull();
    expect(r.q('xero-first')!.getAttribute('href')).toBe('/api/admin-export/ledger?from=2026-12-01&to=2026-12-15');
    expect(r.q('xero-second')!.getAttribute('href')).toBe('/api/admin-export/ledger?from=2026-12-16&to=2026-12-31');
    expect(r.q('xero-second')!.textContent).toBe('16 to 31 December');
    expect(r.q('money-later')!.getAttribute('href')).toBe('/admin/money?m=2027-01');
    const form = r.q('xero-4110')!;
    (form.querySelector('input') as HTMLInputElement).value = '200';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/ledger-account', body: { account: '4110', xero: '200' } }]);
    expect(form.textContent).toContain('Saved.');
  });

  it('matches with Stripe now, shows the lines left for a person and marks one dealt with, saying how', async () => {
    const mark = { at: new Date(Date.now() - 20 * 60_000).toISOString(), value: { problems: 1, healed: 1, read: 3, lines: 14 } };
    const line = { id: 'txn_sm_ghost', created: '2026-12-20T02:30:00Z', type: 'charge', amount: 30, description: 'A card payment', problem: "A card payment we haven't recorded", intent: 'pi_1' };
    const withStripe = (open: typeof line[]) => books({
      stripe: { mark, open },
      accounts: [...books().accounts, acct('1100', 'Bank account', 'asset', 200, { debit: 200 }), acct('2210', 'GST on our costs', 'liability', 0.35, { debit: 0.35, xero: '820' }),
        acct('6120', 'Stripe fees', 'expense', 3.5, { debit: 3.5, gst: true })],
    });
    let r = await open([books({ check: null })]);
    expect(r.q('money-stripe')!.textContent).toContain('Not matched yet.');
    TestBed.resetTestingModule();
    r = await open([withStripe([line]), withStripe([line]), withStripe([])], {
      'stripe-match': () => of({ ok: true, stripe: mark.value }),
      'stripe-resolve': () => of({ ok: true, line: { id: line.id } }),
    });
    const text = r.q('money-stripe')!.textContent!;
    expect(text).toContain('Matched 20 minutes ago, 14 lines from Stripe so far.');
    expect(text).toContain("Its webhook missed 1 card payment last time: it's recorded now, from Stripe's own record.");
    expect(text).toContain('1 line from Stripe needs a person.');
    expect(r.q('stripe-txn_sm_ghost')!.textContent).toContain("A card payment we haven't recorded");
    expect(r.q('stripe-txn_sm_ghost')!.textContent).toContain('$30.00');
    expect(r.q('money-bas')!.textContent).toContain('GST on purchases (1B): $0.35');
    expect(r.q('money-codes')!.textContent).not.toContain('Bank account');
    expect(r.q('money-codes')!.textContent).not.toContain('GST on our costs');
    expect(r.q('money-codes')!.textContent).toContain('Stripe fees');
    (r.q('stripe-match-open')!.querySelector('button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/stripe-match', body: {} }]);
    expect(r.q('money-notice')!.textContent).toBe('Matched with Stripe.');
    r.q('resolve-txn_sm_ghost')!.click();
    r.f.detectChanges();
    const box = r.q('resolve-txn_sm_ghost-open')!;
    const input = box.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('How was it put right?');
    input.value = 'A test payment, refunded on Stripe';
    input.dispatchEvent(new Event('input'));
    (box.querySelector('button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent[1]).toEqual({ path: '/api/admin/stripe-resolve', body: { id: 'txn_sm_ghost', note: 'A test payment, refunded on Stripe' } });
    expect(r.q('money-notice')!.textContent).toBe('Marked dealt with.');
    expect(r.q('stripe-open')).toBeNull();
    expect(r.q('money-stripe')!.textContent).toContain('Nothing needs a person.');
  });

  it("uploads the bank's statement, says what it did, and marks a line dealt with", async () => {
    const mark = { at: new Date(Date.now() - 2 * 3600_000).toISOString(), value: { problems: 1, lines: 14, file: 'CSVData.csv' } };
    const fee = { id: 7, day: '2026-12-18', amount: -2.5, description: 'MONTHLY ACCOUNT FEE', balance: 1289.6, problem: "A payment out we can't match to a cash-out" };
    const withBank = (open: typeof fee[]) => books({ bank: { mark, open } });
    let r = await open([books()]);
    expect(r.q('money-bank')!.textContent).toContain('No statement uploaded yet.');
    TestBed.resetTestingModule();
    r = await open([withBank([fee]), withBank([fee]), withBank([])], {
      'bank-statement': () => of({ ok: true, bank: { read: 14, added: 14, recorded: 2, matched_now: 3, problems: 1 } }),
      'bank-resolve': () => of({ ok: true, line: { id: 7 } }),
    });
    const text = r.q('money-bank')!.textContent!;
    expect(text).toContain('Last uploaded 2 hours ago (CSVData.csv), 14 lines kept so far.');
    expect(text).toContain('1 line on the statement needs a person.');
    expect(r.q('bank-7')!.textContent).toContain('MONTHLY ACCOUNT FEE');
    expect(r.q('bank-7')!.textContent).toContain('18 Dec');
    expect(r.q('bank-7')!.textContent).toContain('\u2212$2.50');
    // nothing chosen says so; a file chosen is read here and sent as it is
    const form = r.q('bank-upload') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(form.textContent).toContain('Choose the statement\u2019s CSV file first.'.replace('\u2019', "'"));
    const input = r.q('bank-file') as HTMLInputElement;
    const csv = '18/12/2026,-2.50,MONTHLY ACCOUNT FEE\n';
    Object.defineProperty(input, 'files', { value: [new File([csv], 'CSVData.csv', { type: 'text/csv' })] });
    input.dispatchEvent(new Event('change'));
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/bank-statement', body: { name: 'CSVData.csv', statementText: csv } }]);
    expect(r.q('money-notice')!.textContent).toBe('Read 14 lines, 14 new: 2 top-ups recorded, 3 matched. 1 line needs a person.');
    // dealt with, saying how
    r.q('bank-resolve-7')!.click();
    r.f.detectChanges();
    const box = r.q('bank-resolve-7-open')!;
    const note = box.querySelector('input') as HTMLInputElement;
    note.value = "The bank's account fee";
    note.dispatchEvent(new Event('input'));
    (box.querySelector('button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent[1]).toEqual({ path: '/api/admin/bank-resolve', body: { id: 7, note: "The bank's account fee" } });
    expect(r.q('money-notice')!.textContent).toBe('Marked dealt with.');
    expect(r.q('money-bank')!.textContent).toContain('Nothing needs a person.');
  });
});
