import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { financeView, offerSums, specialView, type FinanceOffer as Loan, type OfferContext } from '@/lib/listingOffers';
import { COMPARISON_WARNING } from '@/lib/finance';
import { FinanceOffer, SpecialOffer } from './listing-offer';

const context: OfferContext = { store: 'Westside Utes', state: 'QLD', ask: true, on: 'asking' };
const special = specialView({ title: 'Free towbar, fitted', subtitle: 'On every ute this month', body: 'We fit a towbar.\n\nAsk for it when you pay.', link: 'https://westside.example.com.au/towbar', last_day: '2027-01-28', picture: 'https://photos.example/towbar.jpg' }, context);
const loan: Omit<Loan, 'sums'> = {
  title: 'Low-rate finance on late models', subtitle: null, link: 'https://westside.example.com.au/apply', last_day: '2027-01-28', conditions: 'Approved applicants only.', business_only: false,
  rate: 7.99, comparison: 9.25, basis: 30000, secured: true, deposit: 10, term: 60, balloon: 30, setup: 395, monthly: 10, lender: { name: 'Saltbush Motor Finance', licence: '123456', how: 'exempt', own_no: null },
};
const finance = financeView({ ...loan, sums: offerSums(loan, 52990) }, context);

function open<T>(type: new () => T, inputs: Record<string, unknown>) {
  const f = TestBed.createComponent(type);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  const asked: unknown[] = [];
  (f.componentInstance as unknown as { asked: { subscribe(fn: (x: unknown) => void): void } }).asked.subscribe((x) => asked.push(x));
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const press = (id: string) => { q(id)!.click(); f.detectChanges(); };
  return { el, q, press, asked };
}

describe('a special offer on a listing', () => {
  it('says what it is, and opens for the rest: what buyers get, its last day and who has to honour it', () => {
    const { q, press, el, asked } = open(SpecialOffer, { offer: special, ask: true });
    expect(q('special-offer')!.textContent).toContain('Free towbar, fitted');
    expect(q('special-offer-body')).toBeNull();
    press('special-offer');
    expect(el.querySelector('#mtitle')!.textContent).toBe('Free towbar, fitted');
    expect(q('special-offer-body')!.textContent).toBe(special.body);
    expect(q('special-offer-until')!.textContent).toBe('On until the end of Thursday 28 January (Brisbane time).');
    expect(el.textContent).toContain('Offered by Westside Utes, which has to honour it');
    expect(q('special-offer-picture')!.getAttribute('src')).toBe('https://photos.example/towbar.jpg');
    expect(q('special-offer-link')!.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    press('special-offer-ask');
    expect(asked).toEqual([special.ask!.text]);
    expect(q('special-offer-body')).toBeNull();
  });

  it("nothing to ask with for its own seller, and nothing goes anywhere from the dealer's preview", () => {
    const { q, press } = open(SpecialOffer, { offer: special, still: true });
    press('special-offer');
    expect(q('special-offer-ask')).toBeNull();
    expect(q('special-offer-link')).toBeNull();
    press('special-offer-close');
    expect(q('special-offer-body')).toBeNull();
  });
});

describe('a finance offer on a listing', () => {
  it('shows what it comes to with its rate and its comparison rate, and the note and warning straight under them', () => {
    const { q, press, asked, el } = open(FinanceOffer, { offer: finance, ask: true });
    const figures = q('finance-offer-figures')!;
    expect([...figures.querySelectorAll('dd')].map((x) => x.textContent)).toEqual(['$182 a week*', '7.99% p.a.', '9.25% p.a.*']);
    // one look for all three: no one of them can be made to stand out
    expect(new Set([...figures.children].map((x) => x.className)).size).toBe(1);
    expect(figures.nextElementSibling).toBe(q('finance-offer-note'));
    expect(q('finance-offer-note')!.textContent).toContain(COMPARISON_WARNING);
    press('finance-offer-about');
    expect([...q('finance-offer-rows')!.querySelectorAll('dt')].map((x) => x.textContent)).toEqual(['Price', 'Deposit', 'Set-up fee', 'Loan', 'For', 'Interest rate', 'Comparison rate', 'Monthly fee', 'Final payment', 'In all', 'Lender']);
    expect(q('finance-offer-conditions')!.textContent).toBe('Approved applicants only.');
    expect(el.textContent).toContain("Tyrebiter isn't the lender or a broker");
    expect(q('finance-offer-link')!.getAttribute('href')).toBe('https://westside.example.com.au/apply');
    press('finance-offer-ask-about');
    expect(asked.length).toBe(1);
    expect(q('finance-offer-rows')).toBeNull();
    press('finance-offer-ask');
    expect(asked.length).toBe(2);
  });

  it("nothing to ask with, and no link, in the dealer's preview", () => {
    const { q, press } = open(FinanceOffer, { offer: finance, still: true });
    expect(q('finance-offer-ask')).toBeNull();
    press('finance-offer-about');
    expect(q('finance-offer-link')).toBeNull();
    expect(q('finance-offer-ask-about')).toBeNull();
  });
});
