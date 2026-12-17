import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TopUp } from './top-up';

const bank = { name: 'Tyrebiter Pty Ltd', bsb: '064-000', account: '12345678', payId: 'pay@tyrebiter.com.au' };

async function topUp(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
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

  it("says so when there's no way to top up", async () => {
    const el = await topUp({ bank: null, cardOn: false });
    expect(el.textContent).toContain("Topping up isn't available right now");
    expect((el.querySelector('[data-testid="topup-go"]') as HTMLButtonElement).disabled).toBe(true);
  });
});
