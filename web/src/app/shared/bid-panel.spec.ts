import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import type { Lot } from '@/lib/types';
import { LATE_BID_LINE, RESERVE_BID } from '@/lib/buyWords';
import { fakeApi } from '../../testing/fake-api';
import { quietLive } from '../../testing/live';
import { Api } from '../core/api';
import { Session, type Me } from '../core/session';
import { TROUBLE } from '@/lib/steady';
import { BidPanel, type LotMe } from './bid-panel';

const wait = () => new Promise((r) => setTimeout(r, 0));
/** the names the member's own bids go by on it, and somebody else's */
const ME = 'Lusa Tino', OTHER = 'Bilohi Trkuoduo';
const ends = new Date(Date.now() + 5 * 86_400_000).toISOString();
const lot = (o: Partial<Lot> = {}) => ({
  id: 901, title: 'Ford diff', status: 'live', method: 'auction', start_price: 100, current_bid: 0, bid_count: 0, buy_now_price: 1500, has_reserve: true, reserve_met: false, reserve_near: false,
  ends_at: ends, state: 'QLD', category: 'car-parts', pay_methods: ['bank'], pickup: 'allowed', suburb: 'Eagle Farm', seller_type: 'private', gst_status: 'private', leader: null, winner: null,
  sold_price: null, sold_via: null, decision_by: null, ...o,
}) as unknown as Lot;
const member = { user: { id: 'u1' }, profile: { suspended: false, terms_current: true }, missing: [] } as unknown as Me;
const me = (o: Partial<LotMe> = {}) => ({ my_max: null, mask: ME, is_leader: false, is_seller: false, watched: false, remind_hours: null, favourite_seller: false, invoice_id: null,
  last_offer: null, questions: [], purchases: [], ...o }) as LotMe;

/** The bid box, its bid (or withdrawal) answered with [answer] and the listing as that left it ([live], its rev one more). What anybody else does to it, `told` says. */
async function open(o: { lot?: Partial<Lot>; me?: Partial<LotMe>; answer?: Record<string, unknown>; live?: Partial<Lot>; fails?: HttpErrorResponse } = {}) {
  const sent: [string, unknown][] = [];
  const told = quietLive();
  let l = lot({ rev: 5, ...o.lot });
  const after = (path: string, body: unknown) => {
    sent.push([path, body]);
    l = { ...l, ...o.live, rev: Number(l.rev) + 1 } as Lot;
    return of({ ...o.answer, mask: ME, live: { ...l, bids: [] } });
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      told.provider,
      { provide: Session, useValue: { me: () => member, load: async () => member, member: async () => member, hasCookie: () => true } },
      { provide: Api, useValue: fakeApi({
        get: () => of([]),
        post: (path: string, body: unknown) => (o.fails ? throwError(() => o.fails) : after(path, body)),
        request: (_: string, path: string, body: unknown) => after(path, body),
      }) },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = (() => Promise.resolve(true)) as Router['navigate'];
  const f = TestBed.createComponent(BidPanel);
  f.componentRef.setInput('lot', l);
  f.componentRef.setInput('me', me(o.me));
  f.componentRef.setInput('member', member);
  f.componentRef.setInput('history', []);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => (el.querySelector(`[data-testid="${id}"]`) ?? document.querySelector(`[data-testid="${id}"]`)) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const type = async (amount: number) => {
    const box = q('bid-amount') as HTMLInputElement;
    box.value = String(amount);
    box.dispatchEvent(new Event('input'));
    await settle();
  };
  /** the auto-bid switch, turned on or off */
  const auto = async (on: boolean) => {
    const box = q('bid-auto') as HTMLInputElement;
    box.checked = on;
    box.dispatchEvent(new Event('change'));
    await settle();
  };
  const review = async () => { q('bid-review')!.click(); await settle(); };
  const confirm = async () => {
    for (const id of ['confirm-ack', 'confirm-sure']) {
      const box = q(id) as HTMLInputElement | null;
      if (!box) continue;
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    }
    await settle();
    q('confirm-place')!.click();
    await settle();
  };
  const place = async (amount: number) => {
    await type(amount);
    await review();
    const lead = document.querySelector('tb-bid-confirm')!.textContent!;
    await confirm();
    return lead;
  };
  const hint = () => el.querySelector('#bidhelp')!.textContent;
  const amount = () => (q('bid-amount') as HTMLInputElement).value;
  return { f, el, q, sent, settle, type, auto, review, confirm, place, hint, amount, told };
}

describe('BidPanel: a bid, and an auto-bid (migration 154)', () => {
  const open500 = { has_reserve: false, reserve_met: true, buy_now_price: null, current_bid: 500, bid_count: 4, leader: OTHER };

  it('a plain bid to start with: all of it goes in, up to the most it can be at this price', async () => {
    const { el, q, hint, amount, type, review, place, sent } = await open({
      lot: open500, answer: { status: 'leading', current_bid: 700, max: 700, auto: false, extended: false, reserve_met: true }, live: { current_bid: 700, bid_count: 5, leader: ME },
    });
    expect(q('bid-label')!.textContent).toBe('Your bid');
    expect((q('bid-auto') as HTMLInputElement).checked).toBe(false);
    expect(amount()).toBe('505');
    expect(hint()).toBe(`Minimum $505. All of your bid goes in. The most you can bid right now is $5,000. ${LATE_BID_LINE}`);
    expect(q('bid-review')!.textContent).toBe('Place bid');
    // at $500, nobody bids $50,000
    await type(50_000);
    await review();
    expect(q('bid-msg')!.textContent).toBe('The most you can bid right now is $5,000. To go higher, set an auto-bid.');
    expect(document.querySelector('tb-bid-confirm')).toBeNull();
    const lead = await place(700);
    expect(lead).toContain('Confirm your bid of $700');
    expect(sent).toEqual([['/api/bid', { lotId: 901, max: 700, auto: false }]]);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $700.");
    expect(q('bid-mine')!.textContent).toBe('Winning · your bid $700');
    // in front, there's only an auto-bid to set
    expect(q('bid-auto')).toBeNull();
    expect(q('bid-front')!.textContent).toBe("You're in front. To stay there, set an auto-bid.");
    expect(q('bid-label')!.textContent).toBe('Your maximum bid');
    expect(amount()).toBe('705');
    expect(q('bid-review')!.textContent).toBe('Set auto-bid');
    expect(el.textContent).not.toContain('your max ');
  });

  it("another member's auto-bid is higher", async () => {
    const { q, place } = await open({
      lot: open500, answer: { status: 'outbid', current_bid: 705, max: 700, auto: false, extended: false, reserve_met: true }, live: { current_bid: 705, bid_count: 6 },
    });
    await place(700);
    expect(q('bid-msg')!.textContent).toBe("Another bidder's auto-bid is higher, so they're in front at $705. Bid again, or set an auto-bid.");
    expect(q('bid-mine')!.textContent).toBe('Outbid · your bid $700');
    expect((q('bid-auto') as HTMLInputElement).checked).toBe(false);
  });

  it('an auto-bid: no limit, a step above, then changed up or down', async () => {
    const { q, auto, place, hint, amount, sent, type, review } = await open({
      lot: open500, answer: { status: 'leading', current_bid: 505, max: 9000, auto: true, extended: false, reserve_met: true }, live: { current_bid: 505, bid_count: 5, leader: ME },
    });
    await auto(true);
    expect(q('bid-label')!.textContent).toBe('Your maximum bid');
    expect(hint()).toBe(`Minimum $505. We bid for you, one step at a time, only as far as it takes to keep you in front. ${LATE_BID_LINE}`);
    expect(q('bid-review')!.textContent).toBe('Set auto-bid');
    await place(9000);
    expect(sent).toEqual([['/api/bid', { lotId: 901, max: 9000, auto: true }]]);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $505. We'll bid for you up to $9,000.");
    expect(q('bid-mine')!.textContent).toBe('Winning · your auto-bid $9,000');
    expect(q('bid-front')!.textContent).toBe("You're in front, and we'll bid for you up to $9,000.");
    expect(amount()).toBe('9000');
    expect(hint()).toBe(`You can raise it, or lower it to your bid of $505. ${LATE_BID_LINE}`);
    expect(q('bid-review')!.textContent).toBe('Change auto-bid');
    await review();
    expect(q('bid-msg')!.textContent).toBe('Your bid goes up to $9,000 already. Enter a different amount to change it.');
    await type(400);
    await review();
    expect(q('bid-msg')!.textContent).toBe("You've bid $505 already, so your maximum can't be lower than that.");
    await place(900);
    expect(sent[1]).toEqual(['/api/bid', { lotId: 901, max: 900, auto: true }]);
  });

  it('an auto-bid they have already is on, ready to set again once outbid', async () => {
    const { q, amount } = await open({ lot: open500, me: { my_max: 495, my_auto: true } });
    expect((q('bid-auto') as HTMLInputElement).checked).toBe(true);
    expect(q('bid-mine')!.textContent).toBe('Outbid · your auto-bid $495');
    expect(amount()).toBe('505');
  });

  it('Buy Now still there: never a bid of its price', async () => {
    const { q, type, review } = await open({ lot: { reserve_met: false, has_reserve: true, buy_now_price: 1500, current_bid: 500, bid_count: 4, leader: OTHER } });
    await type(1500);
    await review();
    expect(q('bid-msg')!.textContent).toBe('Buy Now is $1,500, so buy it now for that, or bid less.');
  });

  it('the amount follows the next bid until they type one, and never changes while they confirm it', async () => {
    const { f, q, amount, type, review, settle } = await open({ lot: open500 });
    const now = async (rev: number, current_bid: number) => { f.componentRef.setInput('lot', lot({ ...open500, rev, current_bid, bid_count: rev })); await settle(); };
    await now(6, 510);
    expect(amount()).toBe('515');
    await type(600);
    await now(7, 550);
    expect(amount()).toBe('600');
    await now(8, 650);
    expect(amount()).toBe('655');   // it's been passed
    await review();
    expect(document.querySelector('tb-bid-confirm')!.textContent).toContain('Confirm your bid of $655');
    await now(9, 700);
    expect(document.querySelector('tb-bid-confirm')!.textContent).toContain('Confirm your bid of $655');
    ([...document.querySelectorAll('tb-bid-confirm button')].find((b) => b.textContent === 'Change amount') as HTMLElement).click();
    await settle();
    expect(q('bid-amount')).not.toBeNull();
    expect(amount()).toBe('705');
  });
});

describe('BidPanel: an auto-bid while the reserve is still to meet (migration 152)', () => {
  it("says how it goes in before it's placed, and that all of it's in after", async () => {
    const { q, auto, place, hint, sent } = await open({
      answer: { status: 'leading', current_bid: 600, max: 600, ends_at: ends, extended: false, reserve_met: false }, live: { current_bid: 600, bid_count: 1, leader: ME },
    });
    expect(hint()).toBe(`Minimum $100. All of your bid goes in. The most you can bid right now is $1,000. ${LATE_BID_LINE}`);
    await auto(true);
    expect(hint()).toBe(`Minimum $100. ${RESERVE_BID} ${LATE_BID_LINE}`);
    const lead = await place(600);
    expect(lead).toContain("The reserve isn't met yet. If $600 is at or below it, your bid goes in at the full $600. If it's more, your bid goes to the reserve");
    expect(sent).toEqual([['/api/bid', { lotId: 901, max: 600, auto: true }]]);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $600, your full maximum. The reserve isn't met yet.");
    expect(q('bid-price')!.textContent).toBe('$600');
    expect(q('buy-now')).not.toBeNull();   // still there: the reserve isn't met
    // in front with the reserve to meet: either kind of bid could meet it
    expect(q('bid-front')!.textContent).toBe("You're in front, but the reserve isn't met yet.");
    expect(q('bid-auto')).not.toBeNull();
  });

  it('meeting the reserve: we bid from there, and Buy Now goes', async () => {
    const { el, q, auto, place, hint } = await open({
      answer: { status: 'leading', current_bid: 1000, max: 1700, ends_at: ends, extended: true, reserve_met: true },
      live: { current_bid: 1000, bid_count: 1, leader: ME, reserve_met: true, buy_now_price: null },
    });
    expect(q('buy-now')).not.toBeNull();
    await auto(true);
    await place(1700);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $1,000. We'll bid for you up to $1,700. The auction has been extended by 2 minutes.");
    expect(el.textContent).toContain('Reserve met');
    expect(q('buy-now')).toBeNull();
    expect(hint()).toBe(`You can raise it, or lower it to your bid of $1,000. ${LATE_BID_LINE}`);
  });

  it('without a reserve, or once it is met, an auto-bid bids only what it needs', async () => {
    const { q, auto, place, hint } = await open({
      lot: { has_reserve: false, reserve_met: true, buy_now_price: null, current_bid: 200, bid_count: 1, leader: OTHER },
      answer: { status: 'outbid', current_bid: 1700, max: 1700, ends_at: ends, extended: false, reserve_met: true }, live: { current_bid: 1700, bid_count: 3 },
    });
    await auto(true);
    expect(hint()).toBe(`Minimum $205. We bid for you, one step at a time, only as far as it takes to keep you in front. ${LATE_BID_LINE}`);
    const lead = await place(1700);
    expect(lead).toContain("We'll bid for you, one step at a time, only as far as it takes to keep you in front, up to $1,700.");
    expect(q('bid-msg')!.textContent).toBe("Another bidder set an auto-bid for the same amount before you, so they're in front at $1,700. Try a higher maximum.");
  });
});

describe('BidPanel: a bid nobody answered (build 24)', () => {
  const never = () => new HttpErrorResponse({ status: 503, error: { error: TROUBLE.unsure, code: 'unreached', unanswered: true } });

  it("says it can't say yet, asks for their side of the listing, and says when it's in", async () => {
    const { q, f, place, settle, amount } = await open({ lot: { has_reserve: false, reserve_met: true, buy_now_price: null, current_bid: 500, bid_count: 4, leader: OTHER }, fails: never() });
    let asked = 0;
    f.componentInstance.changed.subscribe(() => { asked++; });
    await place(700);
    expect(q('bid-msg')!.textContent).toBe(TROUBLE.unsure);
    expect(asked).toBe(1);
    expect(amount()).toBe('700');
    // their side comes, once we're answering
    f.componentRef.setInput('me', me({ my_max: 700, is_leader: true }));
    await settle();
    expect(q('bid-msg')!.textContent).toBe(TROUBLE.bidIn);
  });

  it("says when it isn't, and pressing it again is a bid like any other", async () => {
    const { q, f, place, settle, review } = await open({ lot: { has_reserve: false, reserve_met: true, buy_now_price: null, current_bid: 500, bid_count: 4, leader: OTHER }, fails: never() });
    await place(700);
    f.componentRef.setInput('me', me());
    await settle();
    expect(q('bid-msg')!.textContent).toBe(TROUBLE.bidOut);
    await review();
    expect(document.querySelector('tb-bid-confirm')!.textContent).toContain('Confirm your bid of $700');
    // what comes after that's about something else
    f.componentRef.setInput('me', me({ my_max: 700 }));
    await settle();
    expect(q('bid-msg')).toBeNull();
  });

  it('only a refusal about the Terms opens them: one still being done, or done already, is said', async () => {
    const refused = (code?: string) => new HttpErrorResponse({ status: 409, error: { error: 'Said by the API.', ...(code ? { code } : {}) } });
    for (const [code, terms] of [[undefined, true], ['running', false], ['done', false]] as const) {
      TestBed.resetTestingModule();
      const { f, q, place } = await open({ lot: { has_reserve: false, reserve_met: true, buy_now_price: null }, fails: refused(code) });
      await place(500);
      expect((f.componentInstance as unknown as { termsOpen: () => boolean }).termsOpen()).toBe(terms);
      expect(q('bid-msg')?.textContent ?? null).toBe(terms ? null : 'Said by the API.');
    }
  });
});

describe('BidPanel: an older copy of the listing, and a withdrawal (migration 152)', () => {
  it("never says outbid to the member who's leading, or takes the price back, from a copy kept from before their bid", async () => {
    const { el, q, auto, place, told, settle } = await open({
      lot: { has_reserve: false, reserve_met: true, buy_now_price: 260 },
      answer: { status: 'leading', current_bid: 100, max: 150, extended: false, reserve_met: true }, live: { current_bid: 100, bid_count: 1, leader: ME, buy_now_price: null },
    });
    expect(q('buy-now')).not.toBeNull();
    await auto(true);
    await place(150);
    told.tell({ ...lot({ rev: 5, ...{ has_reserve: false, reserve_met: true, buy_now_price: 260 } }), bids: [] } as never);
    await settle();
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $100. We'll bid for you up to $150.");
    expect(el.textContent).toContain('Winning · your auto-bid $150');
    expect(el.textContent).not.toContain('Outbid');
    expect(q('buy-now')).toBeNull();   // gone at the first bid
    expect(el.textContent).toContain('Current bid');
  });

  it('a withdrawal shows at once: a lower price, fewer bids, and Buy Now back', async () => {
    const { el, q, sent, settle } = await open({
      lot: { current_bid: 1000, bid_count: 3, reserve_met: true, buy_now_price: null, buy_now_was: 1500, leader: ME }, me: { my_max: 1700, my_auto: true, is_leader: true },
      answer: { ok: true, current_bid: 700 }, live: { current_bid: 700, bid_count: 1, reserve_met: false, buy_now_price: 1500, buy_now_was: null, leader: OTHER },
    });
    expect(q('bid-price')!.textContent).toBe('$1,000');
    expect(el.textContent).toContain('Winning · your auto-bid $1,700');
    q('withdraw-bid')!.click();
    await settle();
    q('withdraw-yes')!.click();
    await settle();
    expect(sent).toEqual([['/api/bid', { lotId: 901 }]]);
    expect(q('bid-price')!.textContent).toBe('$700');
    expect(q('bid-msg')!.textContent).toBe("Your bid has been withdrawn. You won't buy it unless you bid again.");
    expect(el.textContent).toContain('Reserve not met');
    expect(el.textContent).not.toContain('Winning');
    expect(q('buy-now')).not.toBeNull();
  });

  it("someone else's withdrawal shows on a page that's already open", async () => {
    const { q, f, settle } = await open({ lot: { current_bid: 1000, bid_count: 3, reserve_met: true, buy_now_price: null } });
    expect(q('bid-price')!.textContent).toBe('$1,000');
    // the page reads the listing again, as the edge has it now
    f.componentRef.setInput('lot', lot({ rev: 6, current_bid: 700, bid_count: 1, reserve_met: false }));
    await settle();
    expect(q('bid-price')!.textContent).toBe('$700');
    // and an older copy of it changes nothing
    f.componentRef.setInput('lot', lot({ rev: 4, current_bid: 650, bid_count: 4 }));
    await settle();
    expect(q('bid-price')!.textContent).toBe('$700');
  });

  it('each bid says when it was made: to the second today, and its day before that', async () => {
    const { q, f, settle } = await open();
    const row = (at: number) => ({ amount: 500, created_at: new Date(at).toISOString(), bidder_mask: 'Bilohi Trkuoduo', is_auto: false });
    f.componentRef.setInput('history', [row(Date.now() - 1_000), row(Date.now() - 5 * 86_400_000)]);
    await settle();
    const [now, before] = [...q('bid-history')!.querySelectorAll('div > span:last-child')].map((x) => x.textContent);
    expect(now).toMatch(/^\d{1,2}:\d\d(:\d\d)? [ap]m$|^Yesterday/);
    expect(before).toMatch(/^\d{1,2} [A-Z][a-z]{2}( \d{4})?, \d{1,2}:\d\d [ap]m$/);
  });
});

describe('BidPanel: live prices (build 25)', () => {
  const bids = (...rows: [number, string, boolean?][]) => rows.map(([amount, bidder_mask, is_auto = false], i) => ({ amount, bidder_mask, is_auto, created_at: new Date(Date.now() - i * 1000).toISOString() }));
  const doc = (rev: number, o: Record<string, unknown> = {}) => ({ id: 901, rev, status: 'live', current_bid: 0, start_price: 100, bid_count: 0, ends_at: ends, reserve_met: true, reserve_near: false, has_reserve: false,
    leader: null, winner: null, decision_by: null, sold_price: null, sold_via: null, buy_now_price: null, quantity: 1, quantity_sold: 0, bids: [], ...o }) as never;
  const winning = { lot: { has_reserve: false, reserve_met: true, buy_now_price: null, current_bid: 500, bid_count: 4, leader: ME }, me: { my_max: 500 } };

  it("somebody else's bid is on the page as it's made: the price, how many, who's in front and the history", async () => {
    const { el, q, settle, told, amount } = await open(winning);
    expect(told.asked).toEqual(['/api/live?l=901.5&h=1']);
    expect(q('bid-mine')!.textContent).toBe('Winning · your bid $500');
    expect(q('bid-price')!.className).toBe('v');
    told.tell(doc(6, { current_bid: 550, bid_count: 5, leader: OTHER, bids: bids([550, OTHER, true], [500, ME]) }));
    await settle();
    expect(q('bid-price')!.textContent).toBe('$550');
    expect(q('bid-price')!.className).toBe('v moved');
    expect(q('bid-count')!.textContent).toBe('5');
    expect(q('bid-mine')!.textContent).toBe('Outbid · your bid $500');
    expect(amount()).toBe('555');
    expect([...q('bid-history')!.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['$550', '$500']);
    expect(el.textContent).not.toContain('u1');
    // on to whatever's next
    await new Promise((r) => setTimeout(r, 520));
    expect(told.asked[1]).toBe('/api/live?l=901.6&h=1');
  });

  it("\"You're the highest bidder\" goes once they aren't", async () => {
    const { q, settle, told, place } = await open({ lot: { ...winning.lot, leader: OTHER }, answer: { status: 'leading', current_bid: 600, max: 600, auto: false, extended: false, reserve_met: true }, live: { current_bid: 600, bid_count: 5, leader: ME } });
    await place(600);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $600.");
    told.tell(doc(7, { current_bid: 650, bid_count: 6, leader: OTHER }));
    await settle();
    expect(q('bid-msg')).toBeNull();
    expect(q('bid-mine')!.textContent).toBe('Outbid · your bid $600');
  });

  it("they bid from their phone with this open: their side of it is asked for again, once", async () => {
    const { q, f, settle, told } = await open(winning);
    let asked = 0;
    f.componentInstance.changed.subscribe(() => asked++);
    told.tell(doc(6, { current_bid: 550, bid_count: 5, leader: OTHER, bids: bids([550, OTHER], [500, ME]) }));
    await settle();
    expect(asked).toBe(0);
    await new Promise((r) => setTimeout(r, 520));
    told.tell(doc(7, { current_bid: 700, bid_count: 6, leader: ME, bids: bids([700, ME], [550, OTHER], [500, ME]) }));
    await settle();
    expect(q('bid-mine')!.textContent).toContain('Winning');
    expect(asked).toBe(1);
    await new Promise((r) => setTimeout(r, 520));
    told.tell(doc(8, { current_bid: 750, bid_count: 7, leader: OTHER, bids: bids([750, OTHER], [700, ME], [550, OTHER], [500, ME]) }));
    await settle();
    expect(asked).toBe(1);
  });

  it("it's said aloud, for who can't see it change", async () => {
    const { q, settle, told } = await open(winning);
    expect(q('bid-said')!.getAttribute('role')).toBe('status');
    expect(q('bid-said')!.textContent).toBe('');
    told.tell(doc(6, { current_bid: 550, bid_count: 5, leader: OTHER }));
    await new Promise((r) => setTimeout(r, 350));
    await settle();
    expect(q('bid-said')!.textContent).toBe('Current bid $550, 5 bids. Outbid, your bid $500.');
  });

  it('it closes on the second, shows who it went to once we say, and reads the listing again once', async () => {
    const { f, q, el, settle, told } = await open({ ...winning, lot: { ...winning.lot, ends_at: new Date(Date.now() + 1200).toISOString() } });
    const states: string[] = [];
    f.componentInstance.statusChanged.subscribe((s) => states.push(s));
    expect(q('bid-form')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 2300));
    await settle();
    expect(q('bid-form')).toBeNull();
    expect(q('sold-box')).toBeNull();
    told.tell(doc(7, { status: 'sold', current_bid: 500, bid_count: 4, leader: ME, winner: ME, sold_price: 500, sold_via: 'auction', ends_at: new Date(Date.now() - 1000).toISOString() }));
    await settle();
    expect(q('sold-box')!.textContent).toBe('You bought it.');
    expect(el.textContent).toContain('Sold for$500');
    expect(states).toEqual(['sold']);
  });
});
