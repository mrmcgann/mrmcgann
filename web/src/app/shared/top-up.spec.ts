import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PAY_CARD } from '@/lib/savedCards';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { TopUp } from './top-up';

const bank = { name: 'Tyrebiter Pty Ltd', bsb: '064-000', account: '12345678', payId: 'pay@tyrebiter.com.au' };

async function topUp(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(TopUp);
  f.componentRef.setInput('back', '/account/balance');
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  await f.whenStable();
  return f.nativeElement as HTMLElement;
}

describe('TopUp', () => {
  it('shows the fee before paying: 2.5%, at least $1', async () => {
    const el = await topUp({ settings: { min_topup: 10, topup_fee_rate: 0.025, topup_fee_min: 1 }, suggested: 100 });
    expect(el.querySelector('[data-testid="topup-total"]')?.textContent).toBe('$102.50');
    expect(el.textContent).toContain('A top-up fee of 2.5% (at least $1)');
  });

  it('offers a bank transfer and PayID only when our account is set up', async () => {
    let el = await topUp({ bank: null });
    expect(el.querySelector('[data-testid="topup-card"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="topup-bank"]')).toBeNull();
    TestBed.resetTestingModule();
    el = await topUp({ bank, cardOn: false });
    expect(el.querySelector('[data-testid="topup-card"]')).toBeNull();
    expect(el.querySelector('[data-testid="topup-bank"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="topup-payid"]')).not.toBeNull();
  });

  it("in debt, what's owed can be paid exactly, below the usual least (migration 133)", async () => {
    const el = await topUp({ settings: { min_topup: 10, topup_fee_rate: 0.025, topup_fee_min: 1 }, balance: -7.5 });
    expect((el.querySelector('[data-testid="topup-amount"]') as HTMLInputElement).value).toBe('7.5');
    expect(el.querySelector('[data-testid="topup-total"]')?.textContent).toBe('$8.50');
    expect(el.querySelector('.chips button')?.textContent).toBe('$7.50');
    expect((el.querySelector('[data-testid="topup-go"]') as HTMLButtonElement).disabled).toBe(false);
    TestBed.resetTestingModule();
    const owesMore = await topUp({ settings: { min_topup: 10 }, balance: -49 });
    expect((owesMore.querySelector('[data-testid="topup-amount"]') as HTMLInputElement).value).toBe('49');
  });

  it("while cards can't be taken, says so and starts with a way that works (build 24)", async () => {
    TestBed.configureTestingModule({ providers: [{ provide: Session, useValue: { cardsDown: () => "Card payments aren't working just now.", noticed: () => undefined } }] });
    let el = await topUp({ bank });
    expect(el.querySelector('[data-testid="cards-down"]')?.textContent?.trim()).toBe("Card payments aren't working just now.");
    expect(el.querySelector('[data-testid="topup-payid"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-testid="topup-card"]')?.getAttribute('aria-pressed')).toBe('false');
    TestBed.resetTestingModule();
    el = await topUp({ bank });
    expect(el.querySelector('[data-testid="cards-down"]')).toBeNull();
    expect(el.querySelector('[data-testid="topup-card"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it("says so when there's no way to top up", async () => {
    const el = await topUp({ bank: null, cardOn: false });
    expect(el.textContent).toContain("Topping up isn't available right now");
    expect((el.querySelector('[data-testid="topup-go"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('pays with a saved card, the one used last unless they choose another (migration 132)', async () => {
    const year = new Date().getFullYear();
    const cards = [
      { id: 5, brand: 'visa', last4: '4242', name: 'Visa ending 4242', exp_month: 12, exp_year: year + 2, funding: 'credit', added_at: '', used_at: '', state: 'ok' },
      { id: 4, brand: 'mastercard', last4: '4444', name: 'Mastercard ending 4444', exp_month: 1, exp_year: year - 1, funding: 'debit', added_at: '', used_at: '', state: 'expired' },
      { id: 3, brand: 'amex', last4: '0005', name: 'American Express ending 0005', exp_month: 6, exp_year: year + 3, funding: 'credit', added_at: '', used_at: '', state: 'ok' },
    ];
    const sent: Record<string, unknown>[] = [];
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({ cards }), post: (_: string, b: Record<string, unknown>) => { sent.push(b); return of({ processing: true, said: 'Your bank is still checking it.' }); } } }],
    });
    const f = TestBed.createComponent(TopUp);
    f.componentRef.setInput('back', '/account/balance');
    f.componentRef.setInput('suggested', 50);
    f.detectChanges();
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 0)); f.detectChanges(); }
    const el = f.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    expect(q('topup-cards')!.textContent).toContain('Visa ending 4242');
    expect(q('topup-card-4')).toBeNull();
    expect((q('topup-card-5') as HTMLInputElement).checked).toBe(true);
    expect(q('topup-card-new')!.closest('label')!.textContent).toContain(PAY_CARD.newWeb);
    expect(q('topup-manage')!.textContent).toBe(PAY_CARD.manage);
    (q('topup-card-3') as HTMLInputElement).click();
    f.detectChanges();
    (q('topup-go') as HTMLButtonElement).click();
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 0)); f.detectChanges(); }
    expect(sent[0]).toMatchObject({ op: 'topup', amount: 50, method: 'card', card: 3 });
    expect(el.textContent).toContain('Your bank is still checking it.');
  });
});
