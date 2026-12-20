import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ACCOUNT_PAY } from '@/lib/billing';
import { planPrice } from '@/lib/listingPlans';
import { PLAN_WORDS } from '@/lib/sellWords';
import { Api } from '../core/api';
import { PlanPicker, type PlanView } from './plan-picker';

const wait = () => new Promise((r) => setTimeout(r, 0));
const view = (more: Partial<PlanView> = {}): PlanView => ({
  lotId: 7, status: 'draft', state: 'QLD', band: 1, bandText: '$5,000 to $9,999', prices: {}, current: { package: 'basic', extras: [] }, paid: 0, hasPaid: false,
  runDays: null, endHour: null, subtitle: null, balance: 0, authenticated: true, ...more,
});
const due = planPrice({ package: 'basic', extras: [] }, 1, {});

async function open(v: PlanView) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(v), post: (_: string, body: Record<string, unknown>) => { sent.push(body); return of({ live: true }); } } }],
  });
  const f = TestBed.createComponent(PlanPicker);
  f.componentRef.setInput('lotId', 7);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { q, sent, settle };
}

describe('PlanPicker, for a business invoiced monthly (migration 82)', () => {
  it('puts it on the account unless they choose otherwise', async () => {
    const { q, sent, settle } = await open(view({ account: { hold: false, room: 2000 } }));
    expect(q('plan-on-account')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('plan-account-note')!.textContent).toBe(ACCOUNT_PAY.note);
    expect(q('pay-listing-7')!.textContent!.trim()).toBe(ACCOUNT_PAY.go(due, false));
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ lotId: 7, method: 'account' });
  });

  it('can still pay by card instead', async () => {
    const { q, sent, settle } = await open(view({ account: { hold: false, room: 2000 } }));
    (q('plan-by-card') as HTMLButtonElement).click();
    await settle();
    expect(q('plan-on-account')!.getAttribute('aria-pressed')).toBe('false');
    expect(q('pay-listing-7')!.textContent!.trim()).toBe(PLAN_WORDS.go(due, false, false));
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ method: 'card' });
  });

  it('says when the account is on hold, and pays another way', async () => {
    const { q } = await open(view({ account: { hold: true, room: 2000 }, balance: 500 }));
    expect((q('plan-on-account') as HTMLButtonElement).disabled).toBe(true);
    expect(q('plan-account-note')!.textContent).toBe(ACCOUNT_PAY.held);
    expect(q('plan-from-balance')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('says when it would take the account over its limit', async () => {
    const { q } = await open(view({ account: { hold: false, room: 5 } }));
    expect((q('plan-on-account') as HTMLButtonElement).disabled).toBe(true);
    expect(q('plan-account-note')!.textContent).toBe(ACCOUNT_PAY.full(5));
    expect(q('plan-by-card')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('offers nothing new to a seller without monthly invoicing', async () => {
    const { q } = await open(view());
    expect(q('plan-on-account')).toBeNull();
    expect(q('plan-account-note')).toBeNull();
  });
});
