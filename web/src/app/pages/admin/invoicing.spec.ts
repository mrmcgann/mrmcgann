import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { INVOICING_ADMIN } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminInvoicingPage, type StaffBillingAccount, type StaffBillingRow } from './invoicing';

const wait = () => new Promise((r) => setTimeout(r, 0));
const numbers = { invoiced: 69, paid: 0, pending: 0, unbilled: 81.4, owing: 69, due: 69, overdue: 0, exposure: 150.4, limit: null, room: null };
const row: StaffBillingRow = {
  id: 4, status: 'asked', hold: null, limit: null, pay_by: 'direct_debit', last4: '3456', brand: null, asked_at: '2026-12-20T01:00:00Z', opened_at: null,
  member: 'billiebizz', name: 'Billie Bizz', company_name: 'Billie Bizz Wreckers Pty Ltd', abn: '51824753556', email: 'billie@example.com', user_id: 'u1', numbers,
};
const account = (more: Partial<StaffBillingAccount['account']> = {}): StaffBillingAccount => ({
  account: { id: 4, status: 'asked', hold: null, hold_why: null, credit_limit: null, pay_by: 'direct_debit', method_brand: null, method_last4: '3456',
    asked_at: '2026-12-20T01:00:00Z', opened_at: null, declined_why: null, closed_why: null, ...more },
  member: { id: 'u1', member_name: 'billiebizz', first_name: 'Billie', last_name: 'Bizz', email: 'billie@example.com', company_name: 'Billie Bizz Wreckers Pty Ltd',
    abn: '51824753556', authenticated: true, suspended: false, balance: 0 },
  numbers,
  invoices: [{ id: 12, number: 'INV-00012', month: '2026-12', issued_on: '2027-01-01', due_on: '2027-01-20', total: 69, gst: 6.27, status: 'open', owing: 69 }],
  unbilled: [{ id: 3, kind: 'success_fee', amount: 12.38, at: '2027-01-02T00:00:00Z', lot_id: 9, title: 'Four alloy wheels' }],
  payments: [{ id: 2, amount: 20, method: 'transfer', status: 'paid', at: '2027-01-05T00:00:00Z', note: 'Cheque 001234' }],
  store: { id: 8, name: 'Billie Bizz Wreckers', slug: 'billie', billing: 'card', paid_until: '2027-01-15T00:00:00Z', stopping: false, card: true },
});

/** The page with the API's answers: the list, one account (in turn), and POSTs answered by action. */
async function open(one: StaffBillingAccount[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: (path: string) => (path === '/api/admin/invoicing' ? of([row]) : of(one[Math.min(read++, one.length - 1)])),
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
      },
    }],
  });
  const f = TestBed.createComponent(AdminInvoicingPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); f.detectChanges(); };
  const openAccount = async () => { await TestBed.inject(Router).navigateByUrl('/?a=4'); await settle(); };
  return { el, q, sent, settle, type, openAccount, reads: () => read };
}

describe('AdminInvoicingPage', () => {
  it('lists the businesses, the ones to decide first', async () => {
    const { q } = await open([account()]);
    const r = q('invoicing-row-4')!.textContent!;
    expect(r).toContain('Billie Bizz Wreckers Pty Ltd');
    expect(r).toContain(INVOICING_ADMIN.status['asked']);
    expect(r).toContain('Bank account ending 3456');
    expect(r).toContain(INVOICING_ADMIN.noLimit);
    expect(r).toContain('$69');
  });

  it('opens one, and approves it with a limit', async () => {
    const { q, sent, settle, type, openAccount } = await open([account(), account({ status: 'open', credit_limit: 3000 })], { billing: () => of({ account: { status: 'open' } }) });
    await openAccount();
    const card = q('invoicing-account-4')!.textContent!;
    expect(card).toContain('billiebizz ·\u00a0billie@example.com');
    expect(card).toContain('ABN 51 824 753 556');
    expect(card).toContain(INVOICING_ADMIN.storeCard('Billie Bizz Wreckers'));
    expect(q('invoicing-unbilled')!.textContent).toContain('Success fee: Four alloy wheels (Listing #9)');
    expect(q('invoicing-invoices')!.textContent).toContain('INV-00012, December 2026');
    expect(q('invoicing-invoices')!.textContent).toContain(INVOICING_ADMIN.owingDue('$69', '20 January 2027'));
    expect(q('invoicing-payments')!.textContent).toContain('Cheque 001234');
    (q('invoicing-approve') as HTMLButtonElement).click();
    await settle();
    type(q('invoicing-approve-open')!.querySelector('input')!, '3000');
    (Array.from(q('invoicing-approve-open')!.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/billing', body: { id: 4, do: 'approve', limit: '3000' } });
    expect(q('invoicing-notice')!.textContent).toBe(INVOICING_ADMIN.done['approve']);
    expect(q('invoicing-account-4')!.textContent).toContain(INVOICING_ADMIN.status['open']);
    expect(q('invoicing-limit')).not.toBeNull();
  });

  it('records a payment that came another way, and says a refusal in the API\'s words', async () => {
    const refusal = new HttpErrorResponse({ status: 400, error: { error: 'Say how it came, for the record.' } });
    let n = 0;
    const { q, sent, settle, type, openAccount } = await open([account({ status: 'open', credit_limit: 3000 })], {
      'billing-payment': () => (n++ ? of({ payment: 9 }) : throwError(() => refusal)),
    });
    await openAccount();
    const form = q('invoicing-record')!;
    type(q('invoicing-amount') as HTMLInputElement, '49');
    (q('invoicing-record-go') as HTMLButtonElement).click();
    await settle();
    expect(form.textContent).toContain('Say how it came, for the record.');
    type(q('invoicing-note') as HTMLInputElement, 'Cheque 001235');
    (q('invoicing-record-go') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/admin/billing-payment', body: { id: 4, amount: 49, note: 'Cheque 001235' } });
    expect(q('invoicing-notice')!.textContent).toBe(INVOICING_ADMIN.done['payment']);
  });

  it('tries the direct debit again on the business\'s word, and says what came of it', async () => {
    const { q, sent, settle, openAccount } = await open([account({ status: 'open', credit_limit: 3000 })], { 'billing-retry': () => of({ debit: 'processing' }) });
    await openAccount();
    (q('invoicing-retry') as HTMLButtonElement).click();
    await settle();
    expect(q('invoicing-retry-open')!.textContent).toContain(INVOICING_ADMIN.retryConfirm);
    (Array.from(q('invoicing-retry-open')!.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/billing-retry', body: { id: 4 } });
    expect(q('invoicing-notice')!.textContent).toBe(INVOICING_ADMIN.debit['processing']);
  });
});
