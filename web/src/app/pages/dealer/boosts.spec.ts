import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { BOOSTS_PAGE, BOOST_ERRORS, type Boost, type BoostOffer, type DealerBoosts } from '@/lib/boosts';
import type { ServiceSale } from '@/lib/services';
import { Api } from '../../core/api';
import { DealerBoostsPage } from './boosts';

const wait = () => new Promise((r) => setTimeout(r, 0));
const sale = (o: Partial<ServiceSale> = {}): ServiceSale => ({ id: 17, ref: 'VS-00017', kind: 'boost', name: '7-day boost', what: '3 listings', lot: null, amount: 49.5, gst: 4.5, status: 'paid', at: '2026-12-29T06:00:00Z', how: 'balance', ...o });
const boost = (o: Partial<Boost> = {}): Boost => ({
  id: 4, ref: 'BO-00004', status: 'running', listings: 3, cars: false, starts_at: '2026-12-29T06:00:00Z', ends_at: '2027-01-05T06:00:00Z',
  starts: 'Tuesday 29 December, 4:00 pm (Queensland time)', ends: 'Tuesday 5 January, 4:00 pm (Queensland time)', results: null, sale: sale(), ...o,
});
const offer = (o: Partial<BoostOffer> = {}): BoostOffer => ({ days: 7, each: 16.5, cars: false, cars_up: 2, listings: 3, price: 49.5, why: null, ...o });
const page = (o: Partial<DealerBoosts> = {}): DealerBoosts => ({
  store: 'Boxthorn Trucks', plan: 'premium', live: true, levels: ['premium', 'ultimate'], owner: true,
  again: { on: true, days: 14, listings: 5, next: [{ id: 10719, title: '2019 Isuzu FRR tipper', on: 'Friday 2 January' }] },
  offer: offer(), running: null, waiting: null, past: [], ...o,
});

async function open(o: { get?: () => Observable<unknown>; post?: (path: string, body: Record<string, unknown>) => Observable<unknown>; query?: Record<string, string> } = {}) {
  const sent: [string, Record<string, unknown>][] = [];
  let gets = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(o.query ?? {}) } } },
      { provide: Api, useValue: {
        get: (path: string) => { if (path === '/api/services') return of({ balance: 200, ready: true, cards: [] }); gets++; return (o.get ?? (() => of(page())))(); },
        post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return (o.post ?? (() => of({ ok: true, paid: true, sale: sale(), boosts: page({ running: boost() }) })))(path, body); },
      } }],
  });
  const f = TestBed.createComponent(DealerBoostsPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { f.detectChanges(); await wait(); } f.detectChanges(); };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, sent, settle, gets: () => gets };
}

describe('Boosts for dealers (migration 165)', () => {
  it('what comes with the package, and what 7 days lift and cost', async () => {
    const { q } = await open();
    expect(q('bo-package')!.textContent).toContain('goes back to the top of the Premium listings');
    expect(q('bo-covered')!.textContent).toBe('5 listings have it.');
    expect(q('bo-next')!.textContent).toContain('2019 Isuzu FRR tipperFriday 2 January');
    expect(q('bo-total')!.textContent).toBe('3 listings: $45 + GST ($49.50)');
    expect(q('bo-buy')!.textContent).toContain(BOOSTS_PAGE.lifts(false));
    expect(q('bo-cars')!.textContent!.trim()).toBe(BOOSTS_PAGE.carsStay(2));
    expect(q('bo-buy')!.textContent).toContain("We can't promise more views or a sale.");
    expect([q('bo-pay'), q('bo-running'), q('bo-waiting'), q('bo-why')]).toEqual([null, null, null, null]);
    expect(q('bo-past')!.textContent).toContain(BOOSTS_PAGE.pastNone);
  });

  it('its owner buys one at the price shown, and it starts', async () => {
    const { q, sent, settle } = await open();
    expect(q('bo-go')!.textContent).toBe('Boost my 3 listings');
    q('bo-go')!.click();
    await settle();
    expect(q('bo-pay')!.textContent).toContain(BOOSTS_PAGE.startsNow);
    expect(q('service-pay')!.textContent!.trim()).toBe('Pay $49.50');
    q('service-pay')!.click();
    await settle();
    expect(sent).toEqual([['/api/services', { kind: 'boost', listings: 3, method: 'balance' }]]);
    expect(q('bo-said')!.textContent).toBe(BOOSTS_PAGE.started);
    expect(q('bo-running')!.textContent).toContain('Until Tuesday 5 January, 4:00 pm (Queensland time).');
    expect(q('bo-running')!.textContent).toContain(BOOSTS_PAGE.tooSoon);
    expect(q('bo-pay')).toBeNull();
    // and the next can be lined up behind it
    q('bo-go')!.click();
    await settle();
    expect(q('bo-pay')!.textContent).toContain('It starts when this one ends, Tuesday 5 January, 4:00 pm (Queensland time).');
  });

  it("anyone else on the team sees it, and can't buy", async () => {
    const { q } = await open({ get: () => of(page({ owner: false })) });
    expect(q('bo-total')).not.toBeNull();
    expect(q('bo-owner-only')!.textContent).toBe(BOOSTS_PAGE.ownerOnly);
    expect(q('bo-go')).toBeNull();
  });

  it("says why one can't be bought, and where to put it right", async () => {
    const none = await open({ get: () => of(page({ plan: 'standard', again: { on: false, days: 14, listings: 0, next: [] }, offer: offer({ why: 'package' }) })) });
    expect(none.q('bo-no-package')!.textContent).toBe(BOOSTS_PAGE.packageOff);
    expect(none.q('bo-why')!.textContent).toContain(BOOST_ERRORS.package);
    expect(none.q('bo-why')!.querySelector('a')!.getAttribute('href')).toBe('/account/store');
    expect([none.q('bo-total'), none.q('bo-go')]).toEqual([null, null]);
    TestBed.resetTestingModule();
    const ahead = await open({ get: () => of(page({ running: boost(), waiting: boost({ id: 5, status: 'waiting', starts: 'Tuesday 5 January, 4:00 pm (Queensland time)' }), offer: offer({ why: 'ahead' }) })) });
    expect(ahead.q('bo-past')!.textContent).toContain(BOOSTS_PAGE.pastRunning);
    expect(ahead.q('bo-waiting')!.textContent).toContain('Starts Tuesday 5 January, 4:00 pm (Queensland time).');
    expect(ahead.q('bo-why')!.textContent).toBe(BOOST_ERRORS.ahead);
    expect(ahead.q('bo-why')!.querySelector('a')).toBeNull();
  });

  it('what each one did, beside the days before it, with its tax invoice', async () => {
    const results = { days: 5, during: { views: 1200, leads: 4 }, before: { views: 60, leads: 1 } };
    const past = [boost({ id: 3, status: 'ended', results }), boost({ id: 2, status: 'stopped', sale: sale({ id: 9, how: 'account', status: 'refunded' }) })];
    const { q } = await open({ get: () => of(page({ past })) });
    expect(q('bo-past-3')!.textContent).toContain('Tuesday 29 December, 4:00 pm to Tuesday 5 January, 4:00 pm (Queensland time)');
    expect(q('bo-past-3')!.textContent).toContain('$49.50');
    expect(q('bo-past-3')!.textContent).toContain('In its 5 full days your listings had 1,200 views and 4 leads, against 60 views and 1 lead in the 5 days before.');
    expect(q('bo-past-3')!.querySelector('a')!.getAttribute('href')).toBe('/api/services/17/invoice');
    expect(q('bo-past-2')!.textContent).toContain(BOOSTS_PAGE.stopped);
    expect(q('bo-past-2')!.textContent).toContain(BOOSTS_PAGE.short);
    expect(q('bo-past-2')!.textContent).toContain(BOOSTS_PAGE.onAccount);
    expect(q('bo-past-2')!.textContent).toContain(BOOSTS_PAGE.refunded);
    expect(q('bo-past')!.textContent).toContain(BOOSTS_PAGE.pastLede);
  });

  it("back from Stripe's page or the bank's: confirmed once, lined up, given back or said why not", async () => {
    const waiting = boost({ id: 6, status: 'waiting', sale: sale({ id: 18 }) });
    const x = await open({ query: { service: '18', session: 'cs_boost_1' }, post: () => of({ ok: true, paid: true, sale: sale({ id: 18 }), boosts: page({ running: boost(), waiting }) }) });
    expect(x.sent).toEqual([['/api/services/confirm', { sessionId: 'cs_boost_1' }]]);
    expect(x.q('bo-said')!.textContent).toBe(BOOSTS_PAGE.linedUp);
    expect(x.gets()).toBe(0);
    TestBed.resetTestingModule();
    const back = await open({ query: { service: '18', payment_intent: 'pi_9' }, post: () => of({ ok: true, paid: true, sale: sale({ id: 18, status: 'refunded' }), boosts: page() }) });
    expect(back.sent).toEqual([['/api/services/confirm', { intentId: 'pi_9' }]]);
    expect(back.q('bo-said')!.textContent).toBe(BOOSTS_PAGE.gaveBack);
    TestBed.resetTestingModule();
    const no = await open({ query: { service: '18', session: 'cs_boost_2' }, post: () => throwError(() => new HttpErrorResponse({ status: 409, error: { error: "That payment hasn't gone through. Your card hasn't been charged." } })) });
    expect(no.q('bo-error')!.textContent).toContain("hasn't gone through");
    expect(no.gets()).toBe(1);
    expect(no.q('bo-total')).not.toBeNull();
  });

  it('a page that didn’t load can be asked for again', async () => {
    let n = 0;
    const { q, settle } = await open({ get: () => (n++ ? of(page()) : throwError(() => new HttpErrorResponse({ status: 503 }))) });
    expect(q('bo-failed')!.textContent).toContain(BOOSTS_PAGE.failed);
    q('bo-failed')!.querySelector('button')!.click();
    await settle();
    expect(q('bo-total')).not.toBeNull();
  });
});
