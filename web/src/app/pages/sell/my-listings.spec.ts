import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { booking } from '../../../testing/courier';
import { MyListingsPage, type MyListing } from './my-listings';
import { quietLive } from '../../../testing/live';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = () => new Date(Date.now() + 86_400_000 * 6).toISOString();
/** A live auction as GET /api/seller/listings has it (tests/fixtures/api/seller-listings.json), with a promotion our team gave it (migration 83). */
const live = (given: MyListing['given']) => ({
  id: 10717, title: 'Toyota HiLux SR5 dual cab', status: 'live', method: 'auction', category: 'cars', kind: 'ute', make: 'Toyota', model: 'HiLux', year: 2019, state: 'NSW',
  suburb: 'Penrith', postcode: '2750', start_price: 15000, current_bid: 15000, bid_count: 1, has_reserve: true, reserve_met: false, ends_at: ends(), watchers: 1, views: 0,
  bids: [{ amount: 15000, is_auto: false, created_at: '2026-12-19T02:07:48Z', bidder_mask: 'Bneo Vmnmktuh' }], offers: null, sale: null, fee_paid: true,
  fees: [{ id: 1, raised: false, status: 'paid' }], feedback: null, relist: null, package: 'premium', extras: [], backdrop: 'tangerine', cover_url: null, asking_price: null,
  sold_via: null, was_price: null, subtitle: null, given,
}) as unknown as MyListing;

/** What the plan picker reads for a live Basic listing of a vehicle (GET /api/listing-fee). */
const PLAN = { lotId: 10717, status: 'live', state: 'NSW', band: 1, bandText: '$5,000 to $19,999', prices: {}, current: { package: 'basic', extras: [] }, paid: 39, hasPaid: true, runDays: 14, endHour: 19,
  subtitle: null, balance: 50, authenticated: true, background: { owing: true, pays: null, price: 6.6 } };

async function open(listings: MyListing[], tab = 'active', posted: unknown[] = [], query: Record<string, string> = {}, answer: (path: string) => unknown = () => ({}), store = false) {
  const told = quietLive(), read: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      told.provider,
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab, ...query }) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => null } },
      {
        provide: Api,
        useValue: {
          get: (path: string) => (read.push(path), of)(path === '/api/seller/listings' ? { listings, store } : path === '/api/seller/questions' ? { questions: [] } : path === '/api/listing-fee' ? PLAN : { prices: null }),
          post: (path: string, body: unknown) => { posted.push([path, body]); return of(answer(path)); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(MyListingsPage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return Object.assign(q, { told, read, settle: async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } } });
}

describe('My listings: bids as they come in (build 25)', () => {
  it("shows each one as it's made, under the ones before it, and reads who it went to once it's closed", async () => {
    const at = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
    const bid = (amount: number, n: number, bidder_mask = 'Bilohi Trkuoduo') => ({ amount, created_at: at(n), bidder_mask, is_auto: false });
    const before = Array.from({ length: 10 }, (_, i) => bid(1000 - i * 50, 10 + i));
    const q = await open([{ ...live([]), bids: before, rev: 12, bid_count: 10, current_bid: 1000, ends_at: new Date(Date.now() + 600_000).toISOString() } as unknown as MyListing]);
    expect(q.told.asked).toEqual(['/api/live?l=10717.12&h=1']);
    const rows = () => [...document.querySelectorAll('.bidlist b')].map((b) => b.textContent);
    expect(rows()).toHaveLength(10);
    q.told.tell({ id: 10717, rev: 13, status: 'live', quantity_sold: 0, current_bid: 1050, bid_count: 11, ends_at: new Date(Date.now() + 600_000).toISOString(), bids: [bid(1050, 0, 'Lusa Tino'), ...before.slice(0, 9)] });
    await q.settle();
    expect(document.body.textContent).toContain('$1,050');
    expect(rows()).toHaveLength(11);
    expect(rows()[0]).toBe('$1,050');
    expect(q.read.filter((p) => p === '/api/seller/listings')).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 520));
    q.told.tell({ id: 10717, rev: 14, status: 'sold', quantity_sold: 0, current_bid: 1050, bid_count: 11, sold_price: 1050, sold_via: 'auction', ends_at: at(0) });
    await new Promise((r) => setTimeout(r, 560));
    await q.settle();
    expect(q.read.filter((p) => p === '/api/seller/listings')).toHaveLength(2);
  });
});

describe('My listings: how an asking price shows (migration 164)', () => {
  const ask = (o: Record<string, unknown>) => ({ ...live([]), method: 'classified', category: 'trucks', has_reserve: false, bid_count: 0, current_bid: 0, bids: [], ...o }) as unknown as MyListing;
  const store = async (l: MyListing) => {
    const q = await open([l], 'active', [], {}, () => ({}), true);
    q('open-10717')?.click();
    await q.settle();
    return q;
  };

  it('plus GST says both prices, and it can still go on sale', async () => {
    const q = await store(ask({ price_type: 'plus_gst', asking_price: 49500, start_price: 49500 }));
    expect(q('mine-asking-10717')!.textContent).toBe('$45,000 + GST ($49,500 including GST)');
    expect(q('sale-10717') ?? q('sale-later-10717')).not.toBeNull();
  });

  it('on application says so, never $0, with nothing to put on sale', async () => {
    const q = await store(ask({ price_type: 'poa', asking_price: null, start_price: 0 }));
    expect(q('mine-asking-10717')!.textContent).toBe('Price on application');
    expect([q('sale-10717'), q('sale-later-10717')]).toEqual([null, null]);
  });
});

describe('My listings: a free promotion (migration 83)', () => {
  it('says what our team gave a listing, free, and why', async () => {
    const q = await open([live([{ name: 'Premium', why: "Sorry about Tuesday's outage." }, { name: 'Standard + Home page', why: '' }])]);
    expect(q('mine-10717')).not.toBeNull();
    expect(q('given-10717')!.textContent).toBe("Given by Tyrebiter: Premium, free (Sorry about Tuesday's outage).");
    expect(q('given-10717-1')!.textContent).toBe('Given by Tyrebiter: Standard + Home page, free.');
  });

  it('says nothing when there was none', async () => {
    const q = await open([live([])]);
    expect(q('mine-10717')).not.toBeNull();
    expect(q('given-10717')).toBeNull();
  });
});

/** A Buy Now only listing of parts (migration 89), with two purchases from it. */
const sale = (invoice: string, quantity: number, price: number, status = 'deposit_paid') => ({
  invoice, ref: `TB-${invoice}`, quantity, price, status, at: '2026-12-20T02:00:00Z', feedback: null,
  sale: { invoice, ref: `TB-${invoice}`, price, due_at: '2026-12-23T02:00:00Z', status, buyer_says_paid_at: null, problem: null, quantity, unit_price: price / quantity,
    buyer: { name: 'Bea Parts', company: null, mobile: '0491570082', email: 'bea@x.example' } },
});
const parts = (o: Record<string, unknown> = {}) => ({
  ...(live([]) as object), id: 10900, title: 'Bosch alternator 12V 90A', method: 'buynow', category: 'car-parts', kind: 'electrical', make: null, model: null, year: null,
  start_price: 35, buy_now_price: 35, current_bid: 0, bid_count: 0, has_reserve: false, reserve_met: true, quantity: 10, quantity_sold: 3, bids: null,
  sales: [sale('b2', 1, 35), sale('b1', 2, 70)], ...o,
}) as unknown as MyListing;

describe('My listings: Buy Now only, with a quantity (migration 89)', () => {
  it('shows how many have sold and every purchase, each with its buyer, and stays as it is once one has sold', async () => {
    const q = await open([parts()]);
    expect(q('mine-sold-10900')!.textContent).toBe('3 of 10 sold');
    expect(q('sales-10900')!.textContent).toContain('Sales (2)');
    expect(q('sale-b1')!.textContent).toContain('2 for $70');
    expect(q('sale-b1')!.textContent).toContain('2 sold for $70. Your buyer pays you directly');
    expect(q('sale-b1')!.textContent).toContain('Bea Parts');
    // nobody lodges a notice of disposal for an alternator
    expect(q('sale-steps')!.querySelectorAll('li')).toHaveLength(3);
    expect(q('sale-steps')!.textContent).not.toContain('notice of disposal');
    // and once it's paid there's nothing left on that list: what to do now is what the sale itself says
    TestBed.resetTestingModule();
    const p = await open([parts({ sales: [sale('b1', 2, 70, 'paid')] })]);
    expect(p('market-sale')!.textContent).toContain('Paid. Arrange the pickup with your buyer.');
    expect(p('sale-steps')).toBeNull();
    expect(q('edit-10900')).toBeNull();
    expect(q('edit-locked-10900')!.textContent).toContain('One has sold, so it stays as buyers saw it.');
  });

  it('relists what\'s left once it closes', async () => {
    const q = await open([parts({ status: 'sold', ends_at: '2026-12-20T09:00:00Z' })], 'sold');
    expect(q('list-again-10900')!.textContent).toBe('Relist the 7 left');
    expect(q('market-sale')).not.toBeNull();
  });

  it('says nobody bought it, and relists them all', async () => {
    const q = await open([parts({ status: 'passed', quantity_sold: 0, sales: [], ends_at: '2026-12-20T09:00:00Z' })], 'unsold');
    expect(q('relist-rest-10900')!.textContent).toContain('Nobody bought it this time.');
    expect(q('list-again-10900')!.textContent).toBe('Relist the 10 left');
  });
});

describe('My listings: what\'s still to send (migration 95)', () => {
  /** a purchase paid for and being sent, as sale_contacts() gives it, with where sending it is up to */
  const paid = (invoice: string, quantity: number, state: string, sendBy: string) => {
    const s = sale(invoice, quantity, 35 * quantity, 'paid');
    return { ...s, sale: { ...s.sale, delivery: { key: 'ship:0', kind: 'ship', label: 'Courier Australia-wide', cost: 15 }, shipping: 15,
      ship_to: { name: 'Bea Parts', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' }, send_by: sendBy, send_state: state } };
  };

  it('lists what\'s paid for and not yet sent, late first, and takes the seller to it', async () => {
    const q = await open([parts({ sales: [paid('c1', 1, 'due', '2026-12-30'), paid('c2', 2, 'late', '2026-12-21'), paid('c3', 1, 'sent', '2026-12-20')] }),
      live([])], 'active');
    const box = q('my-to-send')!;
    expect(box.textContent).toContain('To send (2)');
    expect(box.textContent).toContain('Your buyers have paid for these. Send each by its day, then mark it as sent.');
    const rows = Array.from(box.querySelectorAll('[data-testid^="to-send-line-"]')).map((x) => x.getAttribute('data-testid'));
    expect(rows).toEqual(['to-send-line-c2', 'to-send-line-c1']);
    expect(q('to-send-c2')!.textContent).toContain('2 × Bosch alternator 12V 90A');
    expect(q('to-send-line-c2')!.textContent).toBe("Late: it was due to be sent by Monday 21 December. Send it as soon as you can and mark it as sent, or tell your buyer what's holding it up.");
    expect(q('to-send-line-c1')!.textContent).toBe('Send it by Wednesday 30 December.');
    expect(q('to-send-c3')).toBeNull();
    q('to-send-show-c2')!.click();
    expect(q('mine-10900')!.id).toBe('mine-10900');
  });

  it('one a courier\'s coming for says when, isn\'t late while it\'s in hand, and can\'t be marked as sent by hand (migration 162)', async () => {
    const with_ = (invoice: string, state: string, o: object) => { const x = paid(invoice, 1, state, '2026-12-21'); return { ...x, sale: { ...x.sale, courier: booking({ invoice, ...o }), courier_can: null } }; };
    const q = await open([parts({ sales: [with_('k1', 'late', {}), paid('k2', 1, 'today', '2026-12-23')] })]);
    expect(Array.from(q('my-to-send')!.querySelectorAll('[data-testid^="to-send-line-"]')).map((x) => x.textContent)).toEqual(['Send it today, Wednesday 23 December.', 'Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.']);
    const sold = q('sale-k1')!;
    expect(sold.querySelector('[data-testid="sale-courier-line"]')!.textContent).toBe('Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.');
    expect(sold.querySelector('[data-testid="sale-courier-label"]')).not.toBeNull();
    expect(sold.querySelector('[data-testid="sale-mark"]')).toBeNull();
    expect(q('sale-k2')!.querySelector('[data-testid="sale-mark"]')).not.toBeNull();
  });

  it('a courier that didn\'t work out leaves it to send again', async () => {
    const x = paid('k3', 1, 'today', '2026-12-23');
    const q = await open([parts({ sales: [{ ...x, sale: { ...x.sale, courier: booking({ status: 'cancelled', title: 'Cancelled', line: 'You cancelled the courier. What you paid is going back the way you paid it.', tone: 'off', label: false }), courier_can: 'book' } }] })]);
    expect(q('to-send-line-k3')!.textContent).toBe('Send it today, Wednesday 23 December.');
    expect(q('sale-courier-book')!.textContent).toBe('Book another courier');
    expect(q('sale-mark')).not.toBeNull();
  });

  it('shows nothing when everything\'s sent or picked up', async () => {
    const q = await open([parts({ sales: [paid('c3', 1, 'sent', '2026-12-20')] })]);
    expect(q('my-to-send')).toBeNull();
  });
});

describe('My listings: a sale the buyer cancelled because it wasn\'t sent (migration 96)', () => {
  /** a purchase the buyer cancelled a week on, as sale_contacts() gives it: the refund owed and the day it was cancelled */
  const cancelled = (invoice: string, refunded: string | null) => {
    const s = sale(invoice, 1, 35, 'cancelled');
    return { ...s, sale: { ...s.sale, delivery: { key: 'ship:0', kind: 'ship', label: 'Courier Australia-wide', cost: 15 }, shipping: 15, total: 50,
      cancelled_by: 'buyer', cancelled_day: '2026-12-29', refund_due: 50, refunded_day: refunded, send_state: null,
      dispute: { id: 41, status: 'open', reason: 'no_refund', outcome: null, day: '2026-12-31', closed_day: null } } };
  };

  it('says what the seller owes, and takes their word that it\'s refunded', async () => {
    const q = await open([parts({ sales: [cancelled('d1', null), sale('b1', 2, 70)] })]);
    expect(q('sale-cancelled-line')!.textContent).toBe("Your buyer cancelled this sale on Tuesday 29 December: it wasn't marked as sent within a week of their payment.");
    expect(q('sale-refund')!.textContent).toBe('Refund them the full $50 straight away, only to the account it came from (never to a different one someone asks for), then tell them here that you have.');
    expect(q('sale-refunded')!.textContent).toBe("I've refunded them");
    expect(q('sale-dispute-line')!.textContent).toBe("Your buyer filed a dispute report on Thursday 31 December: they say they haven't been refunded for the sale that was cancelled. Give your side on the report within 2 business days.");
    expect(q('sale-dispute-see')!.getAttribute('href')).toBe('/account/disputes/41');
    expect(q('my-to-send')).toBeNull();
  });

  it('once they say it\'s refunded, says when', async () => {
    const q = await open([parts({ sales: [cancelled('d1', '2026-12-30')] })]);
    expect(q('sale-refund')!.textContent).toBe('You told your buyer you refunded them on Wednesday 30 December.');
    expect(q('sale-refunded')).toBeNull();
  });
});

describe('My listings: the sale has fallen through (migration 142, the reference site\'s way)', () => {
  /** an auction's sale waiting for payment, as seller_lot_sale() gives it: what can be told now (no answer from when) */
  const auction = (sale: Record<string, unknown>) => ({
    ...(live([]) as object), status: 'sold', ends_at: '2026-12-20T09:00:00Z',
    sale: { invoice: 'e1', ref: 'TB-e1', price: 15500, due_at: '2026-12-23T02:00:00Z', status: 'deposit_paid', buyer_says_paid_at: null, problem: null,
      buyer: { name: 'Cal Buyer', company: null, mobile: '0491570082', email: 'cal@x.example' }, ...sale },
  }) as unknown as MyListing;
  const options = { until: '2027-02-03T00:00:00Z', late: false, paid: false, reasons: [{ reason: 'no_contact', from: '2026-12-28T15:27:00Z' }, { reason: 'no_pay', from: '2026-12-23T02:00:00Z' },
    { reason: 'pulled_out', from: null }, { reason: 'agreed', from: null }, { reason: 'other', from: null }] };

  it('tells us why, with the reasons not open yet saying from when', async () => {
    const posted: unknown[] = [];
    const q = await open([auction({ fall_through: options })], 'sold', posted);
    q('report-problem')!.click();
    await wait();
    const form = q('report-form')!;
    expect(form.textContent).toContain("Tell us if your buyer hasn't answered you for 2 business days, hasn't paid by the day it was due, or you've both agreed to cancel.");
    expect((q('report-reason-no_contact') as HTMLInputElement).disabled).toBe(true);
    expect(form.textContent).toContain("The buyer hasn't answered me (From 1:27am on Tuesday 29 December)");
    expect((q('report-reason-pulled_out') as HTMLInputElement).checked).toBe(true);
    const note = q('report-note') as HTMLTextAreaElement;
    note.value = 'They found another one';
    note.dispatchEvent(new Event('input'));
    q('report-send')!.click();
    await wait();
    expect(posted).toContainEqual(['/api/seller/sale', { action: 'report', invoiceId: 'e1', reason: 'pulled_out', note: 'They found another one' }]);
  });

  it('once it\'s paid, only agreeing to cancel', async () => {
    const q = await open([auction({ status: 'paid', fall_through: { ...options, paid: true, reasons: [{ reason: 'agreed', from: null }] } })], 'sold');
    expect(q('confirm-paid')).toBeNull();
    q('report-problem')!.click();
    await wait();
    expect(q('report-form')!.textContent).toContain('Your buyer has paid, so the sale can only be cancelled if you\'ve both agreed to.');
    expect(q('report-reason-agreed')).not.toBeNull();
    expect(q('report-reason-no_pay')).toBeNull();
  });

  it('says where it\'s up to, and takes it back when it\'s going ahead after all', async () => {
    const posted: unknown[] = [];
    const q = await open([auction({ problem: { id: 7, reason: 'pulled_out', note: null, status: 'open', how: null, at: '2026-12-26T00:00:00Z', paid: false,
      auto_at: '2026-12-28T15:27:00Z', answer: null, answered_at: null, staff_at: null, decided_at: null, decision_note: null, relist: null }, fall_through: null })], 'sold', posted);
    expect(q('fell-through-line')!.textContent).toBe("We've asked your buyer to confirm. If they don't answer, the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time).");
    expect(q('report-problem')).toBeNull();
    expect(q('confirm-paid')).not.toBeNull();
    q('fell-through-withdraw')!.click();
    await wait();
    expect(posted).toContainEqual(['/api/seller/sale', { action: 'withdraw', problemId: 7 }]);
  });

  it('a cancelled one says how, with its free relist', async () => {
    const q = await open([auction({ status: 'cancelled', cancelled_by: 'seller', cancelled_day: '2026-12-29', cancel_reason: 'buyer_default', refund_due: null, fall_through: null,
      problem: { id: 7, reason: 'pulled_out', note: null, status: 'approved', how: 'agreed', at: '2026-12-26T00:00:00Z', paid: false, auto_at: '2026-12-28T15:27:00Z',
        answer: 'agreed', answered_at: '2026-12-27T00:00:00Z', staff_at: null, decided_at: '2026-12-27T00:00:00Z', decision_note: null, relist: 10950 } })], 'sold');
    expect(q('sale-cancelled-line')!.textContent).toBe("You told us the sale wasn't going ahead and your buyer agreed, so it was cancelled on Tuesday 29 December.");
    expect(q('sale-relisted')!.textContent).toContain("It's ready to list again with no listing fee");
    expect(q('sale-relist-open')!.getAttribute('href')).toBe('/sell/new?id=10950');
  });

  it('past the 45 days, tell us through Contact us', async () => {
    const q = await open([auction({ fall_through: { ...options, late: true, reasons: [] } })], 'sold');
    expect(q('report-problem')).toBeNull();
    expect(q('fell-through-late')!.textContent).toContain("It's more than 45 days since the sale.");
  });
});

/** A private seller's asking price with two offers on it (migration 150), as GET /api/seller/listings has them. */
const offered = (o: Record<string, unknown> = {}, offers: Record<string, unknown> | null = {}) => ({
  ...(live([]) as object), id: 10920, title: '2012 Mitsubishi Pajero GLX', method: 'classified', asking_price: 12000, start_price: 12000, current_bid: 0, bid_count: 0, has_reserve: false, bids: null, package: 'basic', state: 'QLD',
  price_offers: offers && { on: true, can: true, problem: null, max: 12000, earlier: [], open: [
    { id: 31, n: 1, amount: 11000, quantity: 1, delivery: { kind: 'pickup' }, shipping: 0, sent_at: '2026-12-27T00:00:00Z', ends_at: '2026-12-28T06:00:00Z', status: 'open', from: 'Ava150', feedback: null },
    { id: 32, n: 1, amount: 11500, quantity: 1, delivery: { kind: 'pickup' }, shipping: 0, sent_at: '2026-12-27T00:00:00Z', ends_at: '2026-12-28T00:00:00Z', status: 'open', from: null, feedback: null },
  ], ...offers }, ...o,
}) as unknown as MyListing;

describe('My listings: offers (migration 150)', () => {
  it('lists the ones to answer at the top, the soonest to run out first, and shows the listing they\'re on', async () => {
    const q = await open([offered()]);
    expect(q('my-offers')!.textContent).toContain('Offers to answer (2)');
    expect([...q('my-offers')!.querySelectorAll('[data-testid^="to-answer-"]:not([data-testid^="to-answer-show"])')].map((x) => x.getAttribute('data-testid'))).toEqual(['to-answer-32', 'to-answer-31']);
    expect(q('to-answer-31')!.textContent).toContain('$11,000 from Ava150. Answer by Mon 28th Dec, 4:00pm Brisbane time.');
    expect(q('to-answer-32')!.textContent).toContain('$11,500 from A member.');
    expect(q('offers-10920')!.textContent).toContain('Offers (2)');
  });

  it('says nothing about offers on a listing that never took any', async () => {
    const q = await open([offered({}, null)]);
    expect(q('my-offers')).toBeNull();
    expect(q('offers-10920')).toBeNull();
  });

  it('an asking price sold by an offer: what it sold for, and the sale the two arrange between them', async () => {
    const q = await open([offered({ status: 'sold', sold_via: 'offer', sold_price: null, ends_at: '2026-12-27T01:00:00Z',
      sale: { invoice: 'inv-9', ref: 'TB-9', price: 11500, due_at: '2026-12-31T00:00:00Z', status: 'deposit_paid', buyer_says_paid_at: '2026-12-28T00:00:00Z', problem: null, arrange: true,
        buyer: { name: 'Bea Buyer', company: null, mobile: '0491570082', email: 'bea@x.example' } } }, { on: true, can: false, problem: "it isn't listed now", open: [] })], 'sold');
    expect(q('mine-10920')!.textContent).toContain('Sold for');
    expect(q('mine-10920')!.textContent).toContain('$11,500');
    expect(q('sale-steps')!.textContent).toContain('Call or email your buyer to agree how they\'ll pay');
    expect(q('sale-steps')!.textContent).toContain('Lodge your notice of disposal');
    expect(q('market-sale')!.textContent).toContain("Your buyer says they've paid. Make sure you have the money before you confirm.");
    expect(q('confirm-paid')!.textContent).toBe("I've got the money");
  });

  it('an auction sold by an offer: what it sold for comes from the sale', async () => {
    const q = await open([offered({ method: 'auction', asking_price: null, status: 'sold', sold_via: 'offer', sold_price: null, bid_count: 1, current_bid: 9000, ends_at: '2026-12-27T01:00:00Z',
      sale: { invoice: 'inv-9', ref: 'TB-9', price: 11500, due_at: '2026-12-31T00:00:00Z', status: 'paid', buyer_says_paid_at: null, problem: null, buyer: null } }, null)], 'sold');
    expect(q('mine-10920')!.textContent).toContain('$11,500');
    expect(q('mine-10920')!.textContent).not.toContain('$9,000');
  });
});

describe('My listings: a vehicle\'s background check (migrations 157 and 159)', () => {
  it('shows its seller\'s side, and opens the plan picker with a money owing check chosen', async () => {
    const background = { state: 'done', at: '2026-12-28T00:10:00Z', stolen: false, written_off: 'none', registered: 'registered', rego_state: 'NSW', owing: null, owing_price: 3.3, open: true, check_price: 6.6 };
    const q = await open([{ ...live(undefined), background } as unknown as MyListing]);
    expect(q('mine-background-brief-10717')!.textContent).toBe('Nothing recorded, money owing not checked');
    q('background-add-10717')!.click();
    await q.settle();
    expect((q('extra-owing') as HTMLInputElement).checked).toBe(true);
    expect(q('plan-due')!.textContent).toBe('$3.30');
    TestBed.resetTestingModule();
    const none = await open([live(undefined)]);
    expect(none('mine-background-10717')).toBeNull();
  });

  it('back from paying for another check on Stripe\'s page: confirmed, and its own listing opened to say so', async () => {
    const background = { state: 'done', at: '2026-12-28T00:10:00Z', stolen: false, written_off: 'none', registered: 'registered', rego_state: 'NSW', owing: false, owing_at: '2026-12-28T00:10:00Z', open: true, check_price: null, checking: true };
    const posted: unknown[] = [];
    const q = await open([{ ...live(undefined), background } as unknown as MyListing], 'active', posted, { service: '41', session: 'cs_test_9' },
      (path) => (path === '/api/services/confirm' ? { ok: true, paid: true, sale: { id: 41, kind: 'check', lot: 10717 } } : {}));
    expect(posted[0]).toEqual(['/api/services/confirm', { sessionId: 'cs_test_9' }]);
    expect((q('mine-background-10717') as HTMLDetailsElement).open).toBe(true);
    expect(q('background-said-10717')!.textContent).toBe("Paid. We're checking it now: have another look in a minute.");
  });
});
