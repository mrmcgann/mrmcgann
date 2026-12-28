import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { LENDER_ERRORS, LISTING_OFFERS_PAGE as W, OFFER_ERRORS, type DealerLender, type DealerOffer, type ListingOffersData, type OfferListing } from '@/lib/listingOffers';
import { COMPARISON_WARNING } from '@/lib/finance';
import { Api } from '../../core/api';
import { ListingOffersPage } from './special-offers';

const wait = () => new Promise((r) => setTimeout(r, 0));
const today = '2026-12-29';
const towbar: DealerOffer = {
  id: 1, kind: 'special', name: 'Towbar', title: 'Free towbar, fitted', subtitle: 'On every ute this month', body: 'We fit a towbar rated to 3,500 kg before you pick it up.', link: null, picture: null, picture_url: null,
  last_day: '2027-01-28', auto: true, min_year: null, min_price: null, max_price: null, state: 'on', why: null, showing: 2, saved_at: '2026-12-29T00:00:00Z', by: 'Sally',
};
const service: DealerOffer = { ...towbar, id: 2, name: 'First service', title: 'First service on us', auto: false, state: 'off', why: 'The picture had a phone number on it', showing: 0 };
const loan: DealerOffer = {
  ...towbar, id: 3, kind: 'finance', name: 'Late models', title: 'Low-rate finance on late models', subtitle: null, body: null, last_day: '2026-12-20', state: 'ended', showing: 0, min_year: 2017, lender: 7, business_only: false,
  rate: 7.99, comparison: 9.25, basis: 30000, secured: true, deposit: 10, term: 60, balloon: 30, setup: 395, monthly: 10, conditions: 'Approved applicants only.',
};
const saltbush: DealerLender = { id: 7, name: 'Saltbush Motor Finance', licence: '123456', how: 'exempt', own_no: null, status: 'approved', why: null, ours: false, asked_at: '2026-12-20T00:00:00Z', checked_at: '2026-12-21T00:00:00Z', ended_at: null };
const boxer: DealerLender = { ...saltbush, id: 8, name: 'Boxer Business Loans', licence: null, how: 'business', status: 'asked', checked_at: null };
const gone: DealerLender = { ...saltbush, id: 9, name: 'Faraway Finance', status: 'declined', why: 'Its licence was cancelled', ours: true, ended_at: '2026-12-22T00:00:00Z' };
const ute = (id: number, title: string, year: number, price: number, o: Partial<OfferListing> = {}): OfferListing => ({ id, title, status: 'live', price, year, stock_ref: `A${id}`, cover_url: null, special: { pick: 'usual', shows: 1 }, finance: { pick: 'none', shows: null }, ...o });
const page: ListingOffersData = {
  store: { name: 'Westside Utes', slug: 'westside-utes', live: true, state: 'QLD', colour: '#2F5BFF' }, plan: 'premium', levels: ['premium', 'ultimate'], on: true, today, role: 'owner',
  offers: [towbar, service, loan], lenders: [saltbush, boxer, gone],
  listings: [ute(501, '2021 Ford Ranger Wildtrak', 2021, 52990), ute(502, '2019 Toyota HiLux SR5', 2019, 46990), ute(503, '2009 Holden Rodeo LX', 2009, 6990, { special: { pick: 'none', shows: null }, finance: { pick: 3, shows: null } })],
};
type Body = Record<string, unknown> & { op: string };
function open(d: ListingOffersData = page, post: (body: Body) => Observable<unknown> = () => of({ id: 4, state: 'on', page: d })) {
  const sent: Body[] = [];
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(d), post: (_: string, body: Body) => { sent.push(body); return post(body); } } }] });
  const fixture = TestBed.createComponent(ListingOffersPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  const press = async (id: string) => { q(id)!.click(); fixture.detectChanges(); await settle(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event(i.type === 'date' ? 'change' : 'input')); fixture.detectChanges(); };
  const pick = async (id: string, value: string) => { const s = q(id) as HTMLSelectElement; s.value = value; s.dispatchEvent(new Event('change')); fixture.detectChanges(); await settle(); };
  const submit = async (id: string) => { (q(id) as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  return { el, q, sent, settle, press, type, pick, submit };
}

describe('special and finance offers', () => {
  it("shows each offer and where it's up to: showing, taken off with our team's why, ended", async () => {
    const { q, settle } = open();
    await settle();
    expect(q('lo-state-1')!.textContent).toBe('Showing');
    expect(q('lo-line-1')!.textContent).toBe("On 2 listings · On every listing it's for · Until the end of Thursday 28 January");
    expect(q('lo-state-2')!.textContent).toBe('Taken off by our team');
    expect(q('lo-why-2')!.textContent).toBe('Our team took it off: The picture had a phone number on it. Put that right and save it, and it goes back on.');
    expect(q('lo-state-3')!.textContent).toBe('Ended');
    expect(q('lo-line-3')!.textContent).toBe("It ended on Sunday 20 December. Check it's still right, then choose a new last day.");
    expect(q('ln-status-7')!.textContent).toBe('Checked');
    expect(q('ln-status-8')!.textContent).toBe("We're checking it");
    expect(q('ln-why-9')!.textContent).toBe('Our team: Its licence was cancelled');
  });

  it("isn't on yet without a package that includes them, or a store on show", async () => {
    const { q, settle } = open({ ...page, plan: 'enhanced', on: false, offers: [towbar] });
    await settle();
    expect(q('lo-no-package')!.textContent).toContain(W.noPackage);
    expect(q('lo-package')!.getAttribute('href')).toBe('/account/store');
    expect(q('lo-state-1')!.textContent).toBe('Ready');
    TestBed.resetTestingModule();
    const manager = open({ ...page, plan: 'enhanced', on: false, role: 'manager' });
    await manager.settle();
    expect(manager.q('lo-package')).toBeNull();
    TestBed.resetTestingModule();
    const quiet = open({ ...page, on: false, store: { ...page.store, live: false } });
    await quiet.settle();
    expect(quiet.q('lo-not-live')!.textContent).toBe(W.notLive);
  });

  it('makes a special offer: checked here in the same words, seen as buyers would, and saved only once they say it is right', async () => {
    const { q, sent, settle, press, type, submit } = open({ ...page, offers: [] }, () => of({ id: 4, state: 'on', page }));
    await settle();
    await press('lo-add-special');
    expect(q('of-preview-none')!.textContent).toBe(W.previewFill);
    await submit('offer-form');
    expect(q('of-error')!.textContent).toBe(OFFER_ERRORS.name);
    type('of-name', 'Towbar'); type('of-title', 'Free towbar, fitted'); type('of-body', 'We fit a towbar, from $99 a week.');
    await submit('offer-form');
    expect(q('of-error')!.textContent).toBe(OFFER_ERRORS.finance);
    type('of-body', 'We fit a towbar rated to 3,500 kg before you pick it up.');
    expect(q('of-preview')!.textContent).toContain('Free towbar, fitted');
    await submit('offer-form');
    expect(q('of-error')!.textContent).toBe(OFFER_ERRORS.confirm);
    expect(sent).toEqual([]);
    q('of-confirm')!.click();
    await submit('offer-form');
    expect(sent[0]).toMatchObject({ op: 'save', offer: { kind: 'special', name: 'Towbar', title: 'Free towbar, fitted', auto: true, last_day: '2027-01-28', confirm: true } });
    expect(q('offer-form')).toBeNull();
    expect(q('lo-said')!.textContent).toBe(W.saved);
  });

  it("makes a finance offer: what the comparison rate comes to, and what buyers see with its rate, comparison rate and warning together", async () => {
    const { q, sent, settle, press, type, pick, submit } = open({ ...page, offers: [] }, () => of({ id: 5, state: 'waiting', page }));
    await settle();
    await press('lo-add-finance');
    type('of-name', 'Late models'); type('of-title', 'Low-rate finance'); type('of-rate', '7.99');
    expect(q('of-comparison-hint')!.textContent).toContain(W.comparisonBlank);
    type('of-setup', '395'); type('of-monthly', '10'); type('of-deposit', '10'); type('of-balloon', '30'); type('of-min-year', '2017');
    expect(q('of-comparison-hint')!.textContent).toContain('we make it about 9.25%');
    expect(q('of-preview')).toBeNull();
    type('of-comparison', '7.99');
    // on the middle one of the listings it's for
    expect(q('of-preview-on')!.textContent).toBe('On something priced $46,990');
    const see = q('of-preview')!;
    expect([...see.querySelectorAll('dl[data-testid="finance-offer-figures"] dt')].map((x) => x.textContent)).toEqual(['Repayments', 'Interest rate', 'Comparison rate']);
    expect(q('finance-offer-note')!.textContent).toContain(COMPARISON_WARNING);
    q('of-confirm')!.click();
    await submit('offer-form');
    expect(q('of-error')!.textContent).toBe(OFFER_ERRORS.comparisonLow('9.25', '$30,000 over 5 years'));
    type('of-comparison', '9.25');
    await submit('offer-form');
    expect(sent[0]).toMatchObject({ op: 'save', offer: { kind: 'finance', lender: 7, rate: '7.99', comparison: '9.25', basis: 30000, setup: '395', monthly: '10', deposit: '10', term: 60, balloon: '30', min_year: '2017' } });
    expect(q('lo-said')!.textContent).toBe(W.savedWaiting);
    // a lender to businesses only makes it for businesses, without a comparison rate to give
    await press('lo-edit-1');
    await press('of-cancel');
    await press('lo-add-finance');
    await pick('of-lender', '8');
    expect((q('of-business') as HTMLInputElement).checked).toBe(true);
    expect((q('of-business') as HTMLInputElement).disabled).toBe(true);
    expect(q('of-comparison')).toBeNull();
  });

  it('changes one: what it says now, its box never ticked for them, and a refusal in the words the API gives', async () => {
    const { q, settle, press, submit } = open(page, () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: OFFER_ERRORS.same } })));
    await settle();
    await press('lo-edit-2');
    expect((q('of-title') as HTMLInputElement).value).toBe('First service on us');
    expect((q('of-confirm') as HTMLInputElement).checked).toBe(false);
    q('of-confirm')!.click();
    await submit('offer-form');
    expect(q('of-error')!.textContent).toBe(OFFER_ERRORS.same);
    expect(q('offer-form')).not.toBeNull();
  });

  it('takes one away, asked on the page first', async () => {
    const { q, sent, settle, press } = open(page, () => of({ page: { ...page, offers: [service, loan] } }));
    await settle();
    await press('lo-remove-1');
    expect(q('lo-remove-ask-1')!.textContent).toContain(W.removeAsk);
    expect(sent).toEqual([]);
    await press('lo-remove-yes-1');
    expect(sent).toEqual([{ op: 'remove', id: 1 }]);
    expect(q('lo-offer-1')).toBeNull();
  });

  it('three of a kind at a time, and no finance offer without a lender', async () => {
    const { q, settle } = open({ ...page, offers: [towbar, service, { ...service, id: 4, name: 'Canopy' }], lenders: [gone] });
    await settle();
    expect(q('lo-add-special')).toBeNull();
    expect(q('lo-add-finance')).toBeNull();
    expect(q('lo-lender-first')!.textContent).toBe(W.financeFirst);
  });

  it('sends a lender to be checked, and takes one off', async () => {
    const { q, sent, settle, press, type, submit } = open({ ...page, lenders: [saltbush] }, () => of({ page }));
    await settle();
    await press('ln-add');
    await submit('ln-form');
    expect(q('ln-error')!.textContent).toBe(LENDER_ERRORS.name);
    type('ln-name', 'Boxer Business Loans');
    q('ln-how-rep')!.click();
    await settle();
    expect(q('ln-own')).not.toBeNull();
    q('ln-how-business')!.click();
    await settle();
    // one that only lends to businesses has no credit licence to give
    expect(q('ln-licence')).toBeNull();
    await submit('ln-form');
    expect(sent[0]).toMatchObject({ op: 'lender', name: 'Boxer Business Loans', how: 'business' });
    expect(q('ln-8')).not.toBeNull();
    await press('ln-off-7');
    expect(q('ln-off-ask-7')!.textContent).toContain(W.lenderOffAsk);
    await press('ln-off-yes-7');
    expect(sent[1]).toEqual({ op: 'lender-off', id: 7 });
  });

  it('chooses which listing shows which: saved as it is chosen, and why one shows none', async () => {
    let say: Observable<unknown> = of({ ok: true, lots: [501], shows: { 501: null } });
    const { q, sent, settle, pick } = open(page, () => say);
    await settle();
    const first = q('ol-special-501') as HTMLSelectElement;
    expect([...first.options].map((o) => o.text)).toEqual(['As usual (Towbar)', 'Towbar', 'First service', 'None']);
    expect(q('ol-unfit-finance-503')!.textContent).toBe(W.notFor);
    await pick('ol-special-501', 'none');
    expect(sent).toEqual([{ op: 'pick', lots: [501], kind: 'special', pick: 'none' }]);
    expect(q('lo-line-1')!.textContent).toContain('On 1 listing ·');
    // refused: it goes back to what it was, and says why
    say = throwError(() => new HttpErrorResponse({ status: 400, error: { error: OFFER_ERRORS.gone } }));
    await pick('ol-special-502', '2');
    expect(q('ol-problem')!.textContent).toBe(OFFER_ERRORS.gone);
    expect((q('ol-special-502') as HTMLSelectElement).value).toBe('usual');
  });

  it('says so and tries again when it does not load', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => throwError(() => new Error('down')) } }] });
    const f = TestBed.createComponent(ListingOffersPage);
    f.detectChanges();
    await wait(); f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('[data-testid="lo-failed"]')!.textContent).toContain(W.failed);
  });
});
