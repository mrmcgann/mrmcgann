import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { Lot } from '@/lib/types';
import { LATE_BID_LINE, RESERVE_BID } from '@/lib/buyWords';
import { Api } from '../core/api';
import { Session, type Me } from '../core/session';
import { BidPanel, type LotMe } from './bid-panel';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = new Date(Date.now() + 5 * 86_400_000).toISOString();
const lot = (o: Partial<Lot> = {}) => ({
  id: 901, title: 'Ford diff', status: 'live', method: 'auction', start_price: 100, current_bid: 0, bid_count: 0, buy_now_price: 1500, has_reserve: true, reserve_met: false, reserve_near: false,
  ends_at: ends, state: 'QLD', category: 'car-parts', pay_methods: ['bank'], pickup: 'allowed', suburb: 'Eagle Farm', seller_type: 'private', gst_status: 'private', leader_id: null, winner_id: null,
  sold_price: null, sold_via: null, decision_by: null, ...o,
}) as unknown as Lot;
const member = { user: { id: 'u1' }, profile: { suspended: false, terms_current: true }, missing: [] } as unknown as Me;
const me = (o: Partial<LotMe> = {}) => ({ my_max: null, is_leader: false, is_seller: false, watched: false, remind_hours: null, favourite_seller: false, invoice_id: null,
  last_offer: null, questions: [], purchases: [], ...o }) as LotMe;

/**
 * The bid box, its bid (or withdrawal) answered with [answer] and the listing as that left it ([live], its rev one more).
 * With [late], the edge still gives the copy it kept from before, as it can for a second or two.
 */
async function open(o: { lot?: Partial<Lot>; me?: Partial<LotMe>; answer?: Record<string, unknown>; live?: Partial<Lot>; late?: boolean } = {}) {
  const sent: [string, unknown][] = [];
  let l = lot({ rev: 5, ...o.lot });
  const first = l;
  const after = (path: string, body: unknown) => {
    sent.push([path, body]);
    l = { ...l, ...o.live, rev: Number(l.rev) + 1 } as Lot;
    return of({ ...o.answer, live: l });
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { me: () => member, load: async () => member, member: async () => member, hasCookie: () => true } },
      { provide: Api, useValue: {
        get: (path: string) => of(path.endsWith('/live') ? { ...(o.late ? first : l) } : []),
        post: after,
        request: (_: string, path: string, body: unknown) => after(path, body),
      } },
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
  const place = async (max: number) => {
    const box = q('bid-amount') as HTMLInputElement;
    box.value = String(max);
    box.dispatchEvent(new Event('input'));
    await settle();
    q('bid-review')!.click();
    await settle();
    const lead = document.querySelector('tb-bid-confirm')!.textContent!;
    const ack = q('confirm-ack') as HTMLInputElement;
    ack.checked = true;
    ack.dispatchEvent(new Event('change'));
    await settle();
    q('confirm-place')!.click();
    await settle();
    return lead;
  };
  const hint = () => el.querySelector('#bidhelp')!.textContent;
  return { f, el, q, sent, settle, place, hint };
}

describe('BidPanel: a maximum while the reserve is still to meet (migration 152)', () => {
  it("says how it goes in before it's placed, and that all of it's in after", async () => {
    const { q, place, hint, sent } = await open({
      answer: { status: 'leading', current_bid: 600, max: 600, ends_at: ends, extended: false, reserve_met: false }, live: { current_bid: 600, bid_count: 1, leader_id: 'u1' },
    });
    expect(hint()).toBe(`Minimum $100. ${RESERVE_BID} ${LATE_BID_LINE}`);
    const lead = await place(600);
    expect(lead).toContain("The reserve isn't met yet. If $600 is at or below it, your bid goes in at the full $600. If it's more, your bid goes to the reserve");
    expect(sent).toEqual([['/api/bid', { lotId: 901, max: 600 }]]);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $600, your full maximum. The reserve isn't met yet.");
    expect(q('bid-price')!.textContent).toBe('$600');
    expect(q('buy-now')).not.toBeNull();   // still there: the reserve isn't met
  });

  it('meeting the reserve: we bid from there, and Buy Now goes', async () => {
    const { el, q, place, hint } = await open({
      answer: { status: 'leading', current_bid: 1000, max: 1700, ends_at: ends, extended: true, reserve_met: true },
      live: { current_bid: 1000, bid_count: 1, leader_id: 'u1', reserve_met: true, buy_now_price: null },
    });
    expect(q('buy-now')).not.toBeNull();
    await place(1700);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $1,000. We'll bid for you up to $1,700. The auction has been extended by 2 minutes.");
    expect(el.textContent).toContain('Reserve met');
    expect(q('buy-now')).toBeNull();
    expect(hint()).toBe(`Minimum $1,010. We bid for you, one increment at a time, up to your max. ${LATE_BID_LINE}`);
  });

  it('without a reserve, or once it is met, a maximum bids only what it needs', async () => {
    const { q, place, hint } = await open({
      lot: { has_reserve: false, reserve_met: true, buy_now_price: null, current_bid: 200, bid_count: 1, leader_id: 'u2' },
      answer: { status: 'outbid', current_bid: 1700, max: 1700, ends_at: ends, extended: false, reserve_met: true }, live: { current_bid: 1700, bid_count: 3 },
    });
    expect(hint()).toBe(`Minimum $205. We bid for you, one increment at a time, up to your max. ${LATE_BID_LINE}`);
    const lead = await place(1700);
    expect(lead).toContain("We'll bid for you, one increment at a time, only as far as needed to keep you in front, up to $1,700.");
    expect(q('bid-msg')!.textContent).toBe("Another bidder set the same maximum before you, so they're in front at $1,700. Try a higher maximum.");
  });
});

describe('BidPanel: an older copy of the listing, and a withdrawal (migration 152)', () => {
  it("never says outbid to the member who's leading, or takes the price back, from a copy kept from before their bid", async () => {
    const { el, q, place } = await open({
      late: true, lot: { has_reserve: false, reserve_met: true, buy_now_price: 260 },
      answer: { status: 'leading', current_bid: 100, max: 150, extended: false, reserve_met: true }, live: { current_bid: 100, bid_count: 1, leader_id: 'u1', buy_now_price: null },
    });
    expect(q('buy-now')).not.toBeNull();
    await place(150);
    expect(q('bid-msg')!.textContent).toBe("You're the highest bidder at $100. We'll bid for you up to $150.");
    expect(el.textContent).toContain('Winning · your max $150');
    expect(el.textContent).not.toContain('Outbid');
    expect(q('buy-now')).toBeNull();   // gone at the first bid
    expect(el.textContent).toContain('Current bid');
  });

  it('a withdrawal shows at once: a lower price, fewer bids, and Buy Now back', async () => {
    const { el, q, sent, settle } = await open({
      late: true, lot: { current_bid: 1000, bid_count: 3, reserve_met: true, buy_now_price: null, buy_now_was: 1500, leader_id: 'u1' }, me: { my_max: 1700, is_leader: true },
      answer: { ok: true, current_bid: 700 }, live: { current_bid: 700, bid_count: 1, reserve_met: false, buy_now_price: 1500, buy_now_was: null, leader_id: 'u2' },
    });
    expect(q('bid-price')!.textContent).toBe('$1,000');
    expect(el.textContent).toContain('Winning · your max $1,700');
    q('withdraw-bid')!.click();
    await settle();
    q('withdraw-yes')!.click();
    await settle();
    expect(sent).toEqual([['/api/bid', { lotId: 901 }]]);
    expect(q('bid-price')!.textContent).toBe('$700');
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
});
