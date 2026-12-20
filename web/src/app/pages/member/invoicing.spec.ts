import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { INVOICING_PAGE, type MyInvoicing } from '@/lib/billing';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { InvoicingPage } from './invoicing';

const wait = () => new Promise((r) => setTimeout(r, 0));
const base: MyInvoicing = {
  business: true, company_name: 'Billie Bizz Wreckers Pty Ltd', abn: '51824753556', authenticated: true, limit_default: 3000, due_day: 20, hold_days: 3,
  store: null, account: null, numbers: null, unbilled: [], invoices: [], payments: [],
  bank: { name: 'Commonwealth Bank', bsb: '064-000', account: '1234 5678', payid: null }, version: '2026-12-20', payments_on: true,
};
const saved: MyInvoicing = { ...base, account: { status: 'new', hold: null, limit: null, pay_by: 'direct_debit', brand: null, last4: '3456', mandate_url: 'https://stripe.example/mandates/1' } };
const on: MyInvoicing = {
  ...base,
  account: { status: 'open', hold: null, limit: 3000, pay_by: 'direct_debit', brand: null, last4: '3456', mandate_url: null },
  numbers: { invoiced: 69, paid: 0, pending: 0, unbilled: 81.4, owing: 69, due: 0, overdue: 0, exposure: 150.4, limit: 3000, room: 2849.6 },
  unbilled: [{ id: 3, kind: 'store', amount: 81.4, at: '2027-01-02T00:00:00Z', store: 'Billie Bizz Wreckers', plan: { plan: 'standard', limit: 1 }, start: '2027-01-02T00:00:00Z' }],
  invoices: [{ id: 12, number: 'INV-00012', month: '2026-12', issued_on: '2027-01-01', due_on: '2027-01-20', total: 69, gst: 6.27, status: 'open', owing: 69 }],
  payments: [],
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown>) {
  const sent: Record<string, unknown>[] = [];
  let reloaded = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => { reloaded++; return null; } } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(InvoicingPage);
  const left: string[] = [];
  vi.spyOn(fixture.componentInstance, 'leave').mockImplementation((url: string) => { left.push(url); });
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  return { q, el, sent, left, settle, reloads: () => reloaded };
}

describe('monthly invoicing', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks a member who isn\'t a business for their business details first', async () => {
    const { q, settle } = open(() => of({ ...base, business: false }), () => of({}));
    await settle();
    expect(q('invoicing-not-business')!.textContent).toContain(INVOICING_PAGE.notBusiness);
    expect(q('invoicing-method')).toBeNull();
  });

  it('says how it works, adds a way to pay on Stripe\'s page, then asks once the terms are ticked', async () => {
    const { q, sent, left, settle } = open(() => of(saved), (b) => of(b['op'] === 'method' ? { url: 'https://checkout.stripe.example/c/setup/1' } : { said: INVOICING_PAGE.asked, page: { ...saved, account: { ...saved.account!, status: 'asked' } } }));
    await settle();
    expect(q('invoicing-how')!.textContent).toContain('On the 1st we email you a tax invoice for the month before, due on the 20th.');
    expect(q('invoicing-pay-by')!.textContent).toBe('You pay with: Bank account ending 3456.');
    (q('invoicing-card') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'method', pay: 'card' });
    expect(left).toEqual(['https://checkout.stripe.example/c/setup/1']);
    expect((q('invoicing-ask-go') as HTMLButtonElement).disabled).toBe(true);
    (q('invoicing-agree') as HTMLInputElement).click();
    await settle();
    (q('invoicing-ask-go') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'ask', agree: true, version: '2026-12-20' });
    expect(q('invoicing-said')!.textContent).toBe(INVOICING_PAGE.asked);
    expect(q('invoicing-asked')).not.toBeNull();
    expect(q('invoicing-ask')).toBeNull();
  });

  it('shows the account once it\'s on: the month so far, the invoices with their PDFs, and Pay now', async () => {
    const { q, el, sent, settle } = open(() => of(on), () => of({ paid: true, said: INVOICING_PAGE.paid, page: { ...on, numbers: { ...on.numbers!, owing: 0 } } }));
    await settle();
    expect(q('invoicing-on')!.textContent).toBe(INVOICING_PAGE.on);
    expect(q('invoicing-limit')!.textContent).toBe(INVOICING_PAGE.limit(3000));
    expect(q('invoicing-unbilled')!.textContent).toContain('Standard dealer package, 1 listings');
    expect(q('invoicing-invoice-12')!.textContent).toContain('INV-00012, December 2026');
    expect(q('invoicing-invoice-12')!.textContent).toContain('due 20 January 2027');
    expect(el.querySelector('a[href="/api/account/invoicing/12"]')).not.toBeNull();
    expect(q('invoicing-bank')!.textContent).toContain('064-000');
    expect(q('invoicing-pay')!.textContent).toContain('Pay $69 now by card');
    (q('invoicing-pay') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'pay' });
    expect(q('invoicing-said')!.textContent).toBe(INVOICING_PAGE.paid);
    expect(q('invoicing-pay')).toBeNull();
  });

  it('says when the account is on hold', async () => {
    const { q, settle } = open(() => of({ ...on, account: { ...on.account!, hold: 'overdue' } }), () => of({}));
    await settle();
    expect(q('invoicing-held')!.textContent).toBe(INVOICING_PAGE.heldOverdue);
  });

  it('turns it off, asked on the page first', async () => {
    const { q, sent, settle } = open(() => of(on), () => of({ said: INVOICING_PAGE.closed, page: { ...on, account: { ...on.account!, status: 'closed' } } }));
    await settle();
    (q('invoicing-off') as HTMLButtonElement).click();
    await settle();
    expect(q('invoicing-off-ask')!.textContent).toContain(INVOICING_PAGE.turnOffNote);
    expect(sent.length).toBe(0);
    (q('invoicing-off-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'close' });
    expect(q('invoicing-closed')!.textContent).toBe(INVOICING_PAGE.closed);
  });

  it('shows a refusal in the API\'s words', async () => {
    const refusal = new HttpErrorResponse({ status: 400, error: { error: 'Add a way to pay first.' } });
    const { q, settle } = open(() => of(saved), () => throwError(() => refusal));
    await settle();
    (q('invoicing-agree') as HTMLInputElement).click();
    await settle();
    (q('invoicing-ask-go') as HTMLButtonElement).click();
    await settle();
    expect(q('invoicing-error')!.textContent).toBe('Add a way to pay first.');
  });
});
