import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ACCOUNT_PAY } from '@/lib/billing';
import { planPrice } from '@/lib/listingPlans';
import { PLAN_WORDS } from '@/lib/sellWords';
import { PAY_AUTOPAY } from '@/lib/autopay';
import type { SavedCard } from '@/lib/savedCards';
import { PRICE_TEST_WORDS } from '@/lib/priceTests';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { PlanPicker, type PlanView } from './plan-picker';

const wait = () => new Promise((r) => setTimeout(r, 0));
const view = (more: Partial<PlanView> = {}): PlanView => ({
  lotId: 7, status: 'draft', state: 'QLD', band: 1, bandText: '$5,000 to $9,999', prices: {}, current: { package: 'basic', extras: [] }, paid: 0, hasPaid: false,
  runDays: null, endHour: null, subtitle: null, balance: 0, authenticated: true, ...more,
});
const due = planPrice({ package: 'basic', extras: [] }, 1, {});

async function open(v: PlanView, answer: Record<string, unknown> = { live: true }, cardsDown: string | null = null) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Session, useValue: { cardsDown: () => cardsDown, noticed: () => undefined } }, { provide: Api, useValue: { get: () => of(v), post: (_: string, body: Record<string, unknown>) => { sent.push(body); return of(answer); } } }],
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

describe('PlanPicker, with saved cards (migration 132)', () => {
  const year = new Date().getFullYear();
  const cards: SavedCard[] = [
    { id: 9, brand: 'visa', last4: '4242', name: 'Visa ending 4242', exp_month: 12, exp_year: year + 2, funding: 'credit', added_at: '', used_at: '', state: 'ok' },
    { id: 8, brand: 'mastercard', last4: '4444', name: 'Mastercard ending 4444', exp_month: 1, exp_year: year - 1, funding: 'debit', added_at: '', used_at: '', state: 'expired' },
  ];

  it('pays by card with the one used last, unless they choose a new card', async () => {
    const { q, sent, settle } = await open(view({ cards }));
    expect(q('plan-by-card')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('plan-cards')!.textContent).toContain('Visa ending 4242');
    expect(q('plan-card-8')).toBeNull();
    expect((q('plan-card-9') as HTMLInputElement).checked).toBe(true);
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ method: 'card', card: 9 });
  });

  it("while cards can't be taken, says so beside them, with where to top up another way (build 24)", async () => {
    const { q } = await open(view({ cards }), { live: true }, "Card payments aren't working just now.");
    expect(q('cards-down')!.textContent).toContain("Card payments aren't working just now.");
    expect(q('cards-down')!.querySelector('a')!.getAttribute('href')).toContain('/account/balance');
  });

  it("goes to Stripe's page for a new card", async () => {
    const { q, sent, settle } = await open(view({ cards }));
    (q('plan-card-new') as HTMLInputElement).click();
    await settle();
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ method: 'card' });
    expect(sent[0]['card']).toBeUndefined();
  });

  it('says so when the bank\'s still taking the payment, never as a mistake', async () => {
    const said = "Your bank is still processing the payment. We'll let you know once it's through.";
    const { q, settle } = await open(view({ cards }), { processing: true, said });
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(q('plan-said')!.textContent).toBe(said);
    expect(q('plan-error')).toBeNull();
  });

  it('shows no saved cards when paying from the balance', async () => {
    const { q } = await open(view({ cards, balance: 500 }));
    expect(q('plan-from-balance')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('plan-cards')).toBeNull();
  });
});

describe('PlanPicker, with AutoPay on (migration 133)', () => {
  it('pays from the balance below zero, up to its room, and says so', async () => {
    const { q, sent, settle } = await open(view({ balance: 0, autopay: { on: true, room: 500 } }));
    expect((q('plan-from-balance') as HTMLButtonElement).disabled).toBe(false);
    expect(q('plan-from-balance')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('plan-autopay')!.textContent).toBe(PAY_AUTOPAY.covers);
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ lotId: 7, method: 'balance' });
  });

  it('pays by card when what is due is past its room', async () => {
    const { q } = await open(view({ balance: -499, autopay: { on: true, room: 500 } }));
    expect((q('plan-from-balance') as HTMLButtonElement).disabled).toBe(true);
    expect(q('plan-by-card')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('plan-autopay')).toBeNull();
  });
});

describe('PlanPicker, in a price test (migration 145)', () => {
  // the member's own prices: Standard $10 less and the home page spot $10 less in band 1; the usual prices beside them
  const usual = { packages: { basic: [19, 39, 49], standard: [39, 69, 89], premium: [69, 109, 149] }, extras: { subtitle: 5, highlight: 9, feature: 29 } };
  const mine = { packages: { basic: [19, 39, 49], standard: [39, 59, 89], premium: [69, 109, 149] }, extras: { subtitle: 5, highlight: 9, feature: 19 } };
  const lower = { lower: true, higher: false, until: null, untilWords: null, told: null, toldWords: null };

  it('shows their own price with the usual one beside it, and says why', async () => {
    const { q } = await open(view({ prices: mine, usualPrices: usual, test: lower }));
    expect(q('package-standard')!.textContent).toContain('$59');
    expect(q('usual-standard')!.textContent).toBe('Usually $69');
    expect(q('usual-basic')).toBeNull();
    expect(q('usual-premium')).toBeNull();
    expect(q('usual-extra-feature')!.textContent).toBe('Usually $29');
    expect(q('usual-extra-highlight')).toBeNull();
    expect(q('plan-price-test')!.textContent).toContain(PRICE_TEST_WORDS.lower);
    expect(q('plan-price-test')!.querySelector('a')!.getAttribute('href')).toBe('/help#h-selling');
  });

  it('charges what it shows: their own price', async () => {
    const { q, sent, settle } = await open(view({ prices: mine, usualPrices: usual, test: lower, balance: 500 }));
    (q('package-standard') as HTMLButtonElement).click();
    await settle();
    expect(q('plan-due')!.textContent).toBe('$59');
    (q('pay-listing-7') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ plan: { package: 'standard', extras: [] }, method: 'balance' });
  });

  it('says a higher price was emailed to them, and until when', async () => {
    const higher = { lower: false, higher: true, until: '2027-01-09', untilWords: 'Saturday 9 January 2027', told: '2026-12-26', toldWords: 'Saturday 26 December 2026' };
    const { q } = await open(view({ prices: { ...mine, packages: { ...mine.packages, standard: [39, 79, 89] } }, usualPrices: usual, test: higher }));
    expect(q('usual-standard')!.textContent).toBe('Usually $69');
    expect(q('plan-price-test')!.textContent).toContain('Some of your prices are higher than usual until Saturday 9 January 2027, as we emailed you on Saturday 26 December 2026');
  });

  it('says nothing for everyone else', async () => {
    const { q } = await open(view({ prices: usual }));
    expect(q('plan-price-test')).toBeNull();
    expect(q('usual-standard')).toBeNull();
  });
});

describe('PlanPicker, on a road vehicle while background checks are on (migrations 157 and 159)', () => {
  it('says what each package\'s check covers, and adds a money owing check to a Basic one', async () => {
    let x = await open(view());
    expect(x.q('extra-owing')).toBeNull();
    expect(x.q('package-basic')!.textContent).not.toContain('background check');
    expect(x.q('plan-check')).toBeNull();
    TestBed.resetTestingModule();
    x = await open(view({ background: { owing: true, pays: true, price: 6.6 }, balance: 200 }));
    expect(x.q('plan-check')!.textContent).toBe("Its background check is built into the price: one as it's listed, and another if you accept an offer.");
    expect(x.q('package-basic')!.textContent).toContain('A background check for buyers: stolen, written off and registered');
    expect(x.q('package-standard')!.textContent).toContain('A background check for buyers, with money owing');
    (x.q('extra-owing') as HTMLInputElement).click();
    await x.settle();
    expect(x.q('plan-due')!.textContent).toBe('$' + (due + 3.3).toFixed(2));
    x.q('pay-listing-7')!.click();
    await x.settle();
    expect(x.sent[0]).toMatchObject({ plan: { package: 'basic', extras: ['owing'] } });
    x.q('package-standard')!.click();
    await x.settle();
    expect((x.q('extra-owing') as HTMLInputElement).disabled).toBe(true);
  });

  it('without the PPSR there\'s no money owing to add, and every package\'s covers the same', async () => {
    const { q } = await open(view({ background: { owing: false, pays: null, price: 6.6 } }));
    // one that's listed already: its price has been paid, so nothing's said about it
    expect(q('plan-check')).toBeNull();
    expect(q('extra-owing')).toBeNull();
    expect(q('package-premium')!.textContent).toContain('A background check for buyers: stolen, written off and registered');
  });

  it('a listing that costs nothing to list again never gets a free one: it keeps its last, or says it has none', async () => {
    let x = await open(view({ background: { owing: true, pays: false, at: '2026-12-01T00:10:00Z', price: 6.6 } }));
    expect(x.q('plan-check')!.textContent).toBe('Listing it again is free, so it keeps its last background check, from 1 December 2026. Another one is $6.60, on My listings.');
    TestBed.resetTestingModule();
    x = await open(view({ background: { owing: true, pays: false, at: null, price: 6.6 } }));
    expect(x.q('plan-check')!.textContent).toBe("Listing it again is free, so it doesn't come with a background check. Buyers see that it has none, and you can buy one for $6.60 on My listings.");
  });
});
