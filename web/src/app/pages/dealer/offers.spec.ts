import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { OFFERS_PAGE, type DealerOffers } from '@/lib/dealerWords';
import { DEALER_ADS_PAGE, PROMOTIONS_PAGE, type DealerAdsCampaign } from '@/lib/promotions';
import { Api } from '../../core/api';
import { DealerData } from './data';
import { DealerOffersPage } from './offers';

const wait = () => new Promise((r) => setTimeout(r, 0));
const page = (o: Partial<DealerOffers> = {}): DealerOffers => ({
  store: 'Stella Motors', plan: 'premium', live: true, role: 'owner', can: true, stopped: null,
  listings: [
    { id: 10835, title: '2019 Toyota HiLux SR5', asking_price: 41990, state: 'QLD', stock_ref: 'H123', cover_path: null, cover_url: null, watchers: 12, running: null, next_at: null },
    { id: 10836, title: '2018 Toyota HiLux Workmate', asking_price: 25990, state: 'QLD', stock_ref: null, cover_path: null, cover_url: null, watchers: 0, running: null, next_at: null },
  ],
  offers: [],
  ...o,
});
const sentOffer = page({
  listings: [{
    id: 10835, title: '2019 Toyota HiLux SR5', asking_price: 41990, state: 'QLD', stock_ref: 'H123', cover_path: null, cover_url: null, watchers: 12,
    running: { id: 7, kind: 'discount', amount: 2000, price: 39990, was: 41990, extra: null, last_day: '2026-12-23', ends_at: '2026-12-23T14:00:00Z', sent_to: 12 },
    next_at: '2026-12-27T06:13:00Z',
  }],
  offers: [{
    id: 7, lot_id: 10835, title: '2019 Toyota HiLux SR5', kind: 'discount', amount: 2000, price: 39990, was: 41990, extra: null, last_day: '2026-12-23',
    ends_at: '2026-12-23T14:00:00Z', state: 'QLD', sent_at: '2026-12-20T06:13:00Z', sent_to: 12, by: 'Sal Seller', status: 'running', emails: 2, calls: 1,
  }],
});

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown>, role = 'owner') {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: DealerData, useValue: { days: () => 30, access: () => ({ role }) } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerOffersPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  return { el, q, sent, settle, type, fixture };
}

describe('watchlist offers', () => {
  it('one with its price on application takes something extra only (migration 164)', async () => {
    const listing = { id: 10837, title: '2027 Isuzu FRR tipper', asking_price: null, price_type: 'poa', state: 'QLD', stock_ref: 'T7', cover_path: null, cover_url: null, watchers: 4, running: null, next_at: null };
    const { q, sent, settle, type, fixture } = open(() => of(page({ listings: [listing] })), () => of({ dry: true, watchers: 4, title: 'x', body: 'y', what: '"A free first service"' }));
    await settle();
    expect(q('wo-row-10837')!.textContent).toContain('Price on application');
    expect(q('wo-row-10837')!.textContent).not.toContain('$');
    (q('wo-start-10837') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(q('wo-extra-only')!.textContent).toBe(OFFERS_PAGE.extraOnly);
    expect([q('wo-kind-discount'), q('wo-amount')]).toEqual([null, null]);
    type('wo-extra', 'A free first service');
    (q('wo-check') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ lotId: 10837, kind: 'extra', extra: 'A free first service', dry: true });
  });

  it('checks an offer first, shows the email as it goes, then sends it to the members watching', async () => {
    let gets = 0;
    const body = 'Stella Motors is offering it to you for $39,990, $2,000 off its asking price of $41,990, until the end of Wednesday 23 December (Brisbane time).';
    const { q, sent, settle, type, fixture } = open(() => of(gets++ ? sentOffer : page()),
      (b) => of(b['dry'] ? { dry: true, watchers: 12, title: "An offer on the 2019 Toyota HiLux SR5 you're watching", body, what: '$2,000 off' } : { ok: true, sent: 12 }));
    await settle();
    expect(q('wo-rules')!.textContent).toContain('Honour it');
    expect(q('wo-row-10835')!.textContent).toContain('Listing 10835, stock number H123, asking $41,990');
    expect(q('wo-row-10835')!.textContent).toContain(OFFERS_PAGE.watching(12));
    // nobody's watching the other, so there's nothing to send
    expect(q('wo-row-10836')!.textContent).toContain(OFFERS_PAGE.nobody);
    expect(q('wo-start-10836')).toBeNull();
    expect(q('wo-sent-none')!.textContent).toContain(OFFERS_PAGE.sentNone);
    (q('wo-start-10835') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect((q('wo-days') as HTMLSelectElement).value).toBe('3');
    type('wo-amount', '$2,000');
    (q('wo-check') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 10835, kind: 'discount', amount: 2000, days: 3, dry: true });
    expect(q('wo-preview')!.textContent).toContain(body);
    expect(q('wo-form')!.textContent).toContain(OFFERS_PAGE.final);
    // a change asks for it to be checked again
    type('wo-amount', '2500');
    expect(q('wo-preview')).toBeNull();
    expect(q('wo-send')).toBeNull();
    type('wo-amount', '2000');
    (q('wo-check') as HTMLButtonElement).click();
    await settle();
    expect(q('wo-send')!.textContent).toContain(OFFERS_PAGE.sendGo(12));
    (q('wo-send') as HTMLButtonElement).click();
    await settle();
    expect(sent[2]).toEqual({ lotId: 10835, kind: 'discount', amount: 2000, days: 3, dry: false });
    expect(q('wo-said')!.textContent).toBe(OFFERS_PAGE.sent(12));
    expect(q('wo-form')).toBeNull();
    // the offer running, when the next can go, and the offer in the list
    expect(q('wo-running-10835')!.textContent).toContain('Offer running: $2,000 off, until the end of Wednesday 23 December.');
    expect(q('wo-next-10835')!.textContent).toContain('The next offer can go from Sunday 27 December at 4:13 pm (Brisbane time).');
    expect(q('wo-start-10835')).toBeNull();
    const row = q('wo-sent-7')!.textContent!;
    expect(row).toContain('$2,000 off');
    expect(row).toContain('20 December 2026 by Sal Seller');
    expect(row).toContain('12 members');
    expect(row).toContain('2 emails, 1 call');
    expect(row).toContain('Running');
    expect(row).toContain('Until the end of Wednesday 23 December');
  });

  it('sends something extra, and shows a refusal in words', async () => {
    const { q, sent, settle, type, fixture } = open(() => of(page()),
      () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: "Say what's included in 3 to 50 characters, with no phone numbers, emails, websites or quote marks." } })));
    await settle();
    (q('wo-start-10835') as HTMLButtonElement).click();
    fixture.detectChanges();
    (q('wo-kind-extra') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(q('wo-amount')).toBeNull();
    type('wo-extra', 'Call 0412 345 678');
    const days = q('wo-days') as HTMLSelectElement;
    days.value = '7';
    days.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    (q('wo-check') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 10835, kind: 'extra', extra: 'Call 0412 345 678', days: 7, dry: true });
    expect(q('wo-error')!.textContent).toContain('no phone numbers');
  });

  it('says when the package doesn\'t include them, with the way to change it for the owner only', async () => {
    let r = open(() => of(page({ can: false, plan: 'standard' })), () => of({}));
    await r.settle();
    expect(r.q('wo-no-package')!.textContent).toContain(OFFERS_PAGE.noPackage);
    expect(r.q('wo-package-link')!.getAttribute('href')).toBe('/account/store');
    expect(r.q('wo-start-10835')).toBeNull();
    TestBed.resetTestingModule();
    r = open(() => of(page({ can: false, plan: 'standard', role: 'sales' })), () => of({}), 'sales');
    await r.settle();
    expect(r.q('wo-no-package')).not.toBeNull();
    expect(r.q('wo-package-link')).toBeNull();
    TestBed.resetTestingModule();
    r = open(() => of(page({ can: false, live: false })), () => of({}));
    await r.settle();
    expect(r.q('wo-not-live')!.textContent).toContain(OFFERS_PAGE.notLive);
  });

  it('says when our team has stopped its offers, why, and that what it sent runs on, with nothing to send', async () => {
    const { q, settle } = open(() => of(page({ can: false, stopped: { at: '2026-12-22T03:00:00Z', why: 'Offers that misled about the price.' } })), () => of({}));
    await settle();
    expect(q('wo-stopped')!.textContent).toContain(OFFERS_PAGE.stopped('Offers that misled about the price.'));
    expect(OFFERS_PAGE.stopped('Offers that misled about the price. ')).toBe(
      "Our team has stopped your business sending watchlist offers: Offers that misled about the price. Offers you've already sent run to their end, so honour them for any member who takes one up.");
    expect(q('wo-contact')!.getAttribute('href')).toBe('/contact');
    expect(q('wo-no-package')).toBeNull();
    expect(q('wo-start-10835')).toBeNull();
  });

  it("shows the package's other promotions: how many of each went out, never to whom, and that we run them", async () => {
    const { q, settle } = open(() => of(page({ promotions: { on: true, plan: 'premium', levels: ['premium', 'ultimate'], days: 30, first: 14, discover: 1 } })), () => of({}));
    await settle();
    expect(q('wo-promotions')!.textContent).toContain(PROMOTIONS_PAGE.title);
    expect(q('wo-promotions')!.textContent).toContain(PROMOTIONS_PAGE.lede);
    expect(q('wo-promo-first')!.textContent).toContain('14 weekly emails of listings members might like had one of your listings first, in the last 30 days.');
    expect(q('wo-promo-first')!.textContent).toContain(PROMOTIONS_PAGE.firstHow);
    expect(q('wo-promo-discover')!.textContent).toContain('1 member who watched one of your listings or kept looking at it got an email about your business, in the last 30 days.');
    expect(q('wo-promo-discover')!.textContent).toContain(PROMOTIONS_PAGE.discoverHow);
  });

  it("says the promotions come with Premium or Ultimate when its package doesn't include them, with nothing counted", async () => {
    const { q, settle } = open(() => of(page({ plan: 'enhanced', can: false, promotions: { on: false, plan: 'enhanced', levels: ['premium', 'ultimate'], days: 30, first: 0, discover: 0 } })), () => of({}));
    await settle();
    expect(q('wo-promotions')!.textContent).toContain(PROMOTIONS_PAGE.off);
    expect(q('wo-promo-first')!.textContent).not.toContain('weekly emails of listings members might like had');
    expect(q('wo-promo-discover')!.textContent).not.toContain('got an email about your business');
    // an older answer without them shows nothing
    TestBed.resetTestingModule();
    const r = open(() => of(page()), () => of({}));
    await r.settle();
    expect(r.q('wo-promotions')).toBeNull();
  });

  it('offers to try again when it doesn\'t load', async () => {
    let fail = true;
    const { q, settle } = open(() => (fail ? throwError(() => new HttpErrorResponse({ status: 500 })) : of(page())), () => of({}));
    await settle();
    expect(q('wo-failed')!.textContent).toContain(OFFERS_PAGE.failed);
    fail = false;
    (q('wo-failed')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(q('wo-row-10835')).not.toBeNull();
  });
  it("shows Dealer Ads: what it is and its price, those booked for it with how far along each is, and booking one with us (migration 149)", async () => {
    const dealer_ads = { least: 1230, monthly: 410 };
    const dealer_ads_campaigns = [
      { id: 41, ref: 'AD-00041', spot: 'search', status: 'booked', starts_on: '2026-12-20', ends_on: '2027-01-18', views: 100000, shown: 12340, postcodes: 2, remarket: true },
      { id: 30, ref: 'AD-00030', spot: 'home', status: 'cancelled', starts_on: '2026-11-01', ends_on: '2026-11-30', views: 95000, shown: 300, postcodes: 0, remarket: true },
    ] as DealerAdsCampaign[];
    let r = open(() => of(page({ promotions: { on: false, plan: 'store', levels: ['premium', 'ultimate'], days: 30, first: 0, discover: 0, dealer_ads, dealer_ads_campaigns } })), () => of({}));
    await r.settle();
    expect(r.q('wo-dealer-ads')!.textContent).toContain(DEALER_ADS_PAGE.lede('$1,230', '$410'));
    expect(r.q('wo-dealer-ads-41')!.textContent).toContain('AD-00041 · 20 December 2026 to 18 January 2027');
    expect(r.q('wo-dealer-ads-41')!.textContent).toContain('12,340 of 100,000 views · 2 postcodes, and members who looked at your listings, or listings like them');
    expect(r.q('wo-dealer-ads-30')!.textContent).toContain('Cancelled');
    expect(r.q('wo-dealer-ads')!.textContent).toContain(DEALER_ADS_PAGE.reportNote);
    expect(r.q('wo-dealer-ads-book')!.getAttribute('href')).toBe('/advertise#book');
    TestBed.resetTestingModule();
    r = open(() => of(page({ promotions: { on: true, plan: 'premium', levels: ['premium', 'ultimate'], days: 30, first: 0, discover: 0, dealer_ads, dealer_ads_campaigns: [] } })), () => of({}));
    await r.settle();
    expect(r.q('wo-dealer-ads-none')!.textContent).toBe(DEALER_ADS_PAGE.none);
  });
});
