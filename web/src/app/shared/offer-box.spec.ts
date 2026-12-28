import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { MAKE_OFFER, type MyOffer, type PriceOffer } from '@/lib/makeOffer';
import { Api, type CardLot } from '../core/api';
import type { Me } from '../core/session';
import { OfferBox } from './offer-box';
import type { LotMe } from './bid-panel';

const wait = () => new Promise((r) => setTimeout(r, 0));
const DAY = 86_400_000;
const soon = () => new Date(Date.now() + 6 * DAY).toISOString();
/** An open auction from a private seller that takes offers, with a Buy Now price (migration 150). */
const lot = (o: Record<string, unknown> = {}) => ({ id: 901, title: 'Holden VN bonnet', status: 'live', method: 'auction', state: 'QLD', category: 'car-parts', seller_type: 'private',
  takes_offers: true, has_reserve: true, reserve_met: false, current_bid: 0, bid_count: 0, start_price: 100, buy_now_price: 400, starts_at: '2026-12-01T00:00:00Z', ends_at: soon(), pay_methods: ['bank'], ...o }) as unknown as CardLot;
const theirs = (o: Partial<PriceOffer> = {}): PriceOffer => ({ id: 7, n: 1, amount: 250, quantity: 1, delivery: { kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD' }, shipping: 0, sent_at: '2026-12-27T00:00:00Z',
  ends_at: '2026-12-28T05:42:00Z', status: 'open', why: null, counter: null, counter_ends_at: null, invoice_id: null, ...o });
const side = (o: Partial<MyOffer> = {}): MyOffer => ({ can: true, problem: null, min: 1, max: 399, stock: 1, used: 0, left: 7, offer: null, ...o });
const me = (price_offer: MyOffer | null = side(), o: Partial<LotMe> = {}) => ({ my_max: null, is_leader: false, is_seller: false, watched: false, invoice_id: null, last_offer: null, questions: [], price_offer, ...o }) as unknown as LotMe;
const ready = { user: { id: 'u1' }, missing: [], profile: { terms_current: true } } as unknown as Me;
const pickup = [{ key: 'pickup', kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD', cost: null, per: 'item' }];

function open(o: { lot?: CardLot; me?: LotMe | null; member?: Me | null; choices?: unknown[]; post?: (body: Record<string, unknown>, path: string) => Observable<unknown> } = {}) {
  const sent: Record<string, unknown>[] = [];
  const went: unknown[][] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: { get: () => of({}), post: (path: string, body: Record<string, unknown>) => { sent.push(body); return o.post?.(body, path) ?? of(side()); } } },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = ((...a: unknown[]) => { went.push(a); return Promise.resolve(true); }) as Router['navigate'];
  const f = TestBed.createComponent(OfferBox);
  f.componentRef.setInput('lot', o.lot ?? lot());
  f.componentRef.setInput('me', o.me === undefined ? me() : o.me);
  f.componentRef.setInput('member', o.member === undefined ? ready : o.member);
  f.componentRef.setInput('choices', o.choices ?? pickup);
  let changed = 0, looked = 0;
  f.componentInstance.changed.subscribe(() => changed++);
  f.componentInstance.look.subscribe(() => looked++);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => (el.querySelector(`[data-testid="${id}"]`) ?? document.querySelector(`[data-testid="${id}"]`)) as HTMLElement | null;
  const settle = async () => { await wait(); f.detectChanges(); await wait(); f.detectChanges(); };
  const type = (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); };
  const tick = (id: string) => { const i = q(id) as HTMLInputElement; i.checked = true; i.dispatchEvent(new Event('change')); };
  return { f, el, q, sent, went, settle, type, tick, changed: () => changed, looked: () => looked };
}

describe('Make an offer (migration 150)', () => {
  it('sends an offer once it\'s ticked that it\'s a purchase if the seller accepts', async () => {
    const { q, settle, type, tick, sent, changed } = open();
    expect(q('make-offer')!.textContent).toContain(MAKE_OFFER.lead);
    expect(q('offer-auction')!.textContent).toBe(MAKE_OFFER.auction);
    q('make-offer-btn')!.click();
    await settle();
    expect(document.body.textContent).toContain('Whole dollars, up to $399.');
    expect(document.body.textContent).toContain('You can take your offer back until they do. You can make up to 7 offers on a listing.');
    expect(document.body.textContent).toContain("If the seller accepts my offer, I've bought it at this price under the Terms.");
    expect((q('offer-send-btn') as HTMLButtonElement).disabled).toBe(true);
    // nothing's totalled until they've typed an amount
    expect(q('offer-total')!.textContent).not.toContain('$0');
    expect(q('offer-total')!.textContent).not.toContain('Total to pay');
    type('offer-price', '$250');
    tick('offer-ack');
    await settle();
    expect(q('offer-send-btn')!.textContent).toBe('Send offer of $250');
    expect(q('offer-total')!.textContent).toContain('Total to pay the seller$250');
    expect(q('offer-note')!.textContent).toContain('Pay the seller directly: bank transfer.');
    q('offer-send-btn')!.click();
    await settle();
    expect(sent).toEqual([{ lotId: 901, op: 'make', amount: 250, quantity: 1, delivery: 'pickup' }]);
    expect(q('offer-send-btn')).toBeNull();
    expect(changed()).toBe(1);
  });

  it('says what\'s wrong with an amount before it\'s sent, and how the bidding moves what it can be', async () => {
    const { f, q, settle, type, tick, sent } = open();
    q('make-offer-btn')!.click();
    await settle();
    type('offer-price', '400');
    tick('offer-ack');
    await settle();
    q('offer-send-btn')!.click();
    await settle();
    expect(q('offer-problem')!.textContent).toBe('Offer $399 or less.');
    f.componentRef.setInput('lot', lot({ current_bid: 120, bid_count: 2 }));
    type('offer-price', '120');
    await settle();
    q('offer-send-btn')!.click();
    await settle();
    expect(q('offer-problem')!.textContent).toBe('Bidding is at $120, so offer $121 or more.');
    expect(document.body.textContent).toContain('Whole dollars, from $121 to $399.');
    expect(sent.length).toBe(0);
  });

  it('offers for several from a Buy Now only listing: the amount each, and the total', async () => {
    const { q, settle, type, tick, sent } = open({ lot: lot({ method: 'buynow', buy_now_price: 40, start_price: 40, has_reserve: false, quantity: 5, quantity_sold: 2 }), me: me(side({ max: 39, stock: 3 })) });
    expect(q('offer-auction')).toBeNull();
    q('make-offer-btn')!.click();
    await settle();
    expect(document.body.textContent).toContain('Your offer for each');
    q('offer-more')!.click();
    await settle();
    q('offer-more')!.click();
    await settle();
    expect(q('offer-qty')!.textContent).toBe('3');
    expect((q('offer-more') as HTMLButtonElement).disabled).toBe(true);
    type('offer-price', '30');
    tick('offer-ack');
    await settle();
    expect(q('offer-send-btn')!.textContent).toBe('Send offer of $90');
    q('offer-send-btn')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'make', amount: 30, quantity: 3, delivery: 'pickup' });
  });

  it('one waiting on the seller: until when on the listing\'s clock, and taken back once it\'s asked', async () => {
    const { q, settle, sent, changed } = open({ me: me(side({ can: false, used: 1, left: 6, offer: theirs() })) });
    expect(q('my-offer-line')!.textContent).toBe("You've offered $250.");
    expect(q('my-offer-until')!.textContent).toBe('The seller has until Mon 28th Dec, 3:42pm Brisbane time to answer.');
    expect(q('make-offer')).toBeNull();
    expect(q('make-offer-again')).toBeNull();
    q('offer-take-back')!.click();
    await settle();
    expect(q('offer-take-back-ask')!.textContent).toContain('Take your offer back? It still counts toward your 7.');
    expect(sent.length).toBe(0);
    q('offer-take-back-yes')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'withdraw' });
    expect(changed()).toBe(1);
  });

  it('a counter-offer: accepted as a purchase, with its shipping on top, and on to the purchase', async () => {
    const counter = theirs({ status: 'countered', counter: 320, counter_ends_at: '2026-12-28T09:00:00Z', delivery: { key: 'ship:0', kind: 'ship', label: 'Courier', cost: 15 } as PriceOffer['delivery'], shipping: 15 });
    const { q, settle, sent, went } = open({ me: me(side({ used: 1, left: 6, offer: counter })), post: () => of({ ...side(), invoice_id: 'inv-9' }) });
    expect(q('my-offer')!.textContent).toContain(MAKE_OFFER.forYou);
    expect(q('my-offer-line')!.textContent).toBe('The seller would take $320.');
    expect(q('counter-accept')!.textContent).toBe('Accept $320');
    q('counter-accept')!.click();
    await settle();
    expect(document.body.textContent).toContain('Buy it for $320?');
    expect(document.body.textContent).toContain('Accepting the counter-offer buys the Holden VN bonnet');
    expect(q('counter-total')!.textContent).toContain('$335');
    q('counter-accept-yes')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'accept' });
    expect(went[0][0]).toEqual(['/account/invoices', 'inv-9']);
  });

  it('a counter-offer: said no to once it\'s asked, or answered by making another offer', async () => {
    const counter = theirs({ status: 'countered', counter: 320, counter_ends_at: '2026-12-28T09:00:00Z' });
    const { q, settle, sent } = open({ me: me(side({ used: 1, left: 6, offer: counter })) });
    expect(q('my-offer-again')!.textContent).toBe('You can make another offer (6 left).');
    q('counter-decline')!.click();
    await settle();
    expect(q('counter-decline-ask')!.textContent).toContain('Say no to the counter-offer of $320?');
    q('counter-decline-yes')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'decline' });
    q('make-offer-again')!.click();
    await settle();
    expect(q('offer-replaces')!.textContent).toBe("Sending this says no to the seller's counter-offer of $320.");
  });

  it('an asking price: the two agree how it\'s paid, never an account to pay into', async () => {
    const { q, settle } = open({ lot: lot({ method: 'classified', asking_price: 12000, category: 'cars', buy_now_price: null, has_reserve: false }), me: me(side({ max: 12000 })) });
    q('make-offer-btn')!.click();
    await settle();
    expect(q('offer-note')!.textContent).toBe("No buyer fees. You and the seller agree how you'll pay and when you'll get it. Their name and number are on your purchase page.");
  });

  it('how it ended, with another while there are some left; and the purchase once it\'s accepted', () => {
    let x = open({ me: me(side({ used: 1, left: 6, offer: theirs({ status: 'declined' }) })) });
    expect(x.q('my-offer-line')!.textContent).toBe('The seller declined your offer of $250.');
    expect(x.q('make-offer-again')!.textContent).toBe('Make another offer');
    TestBed.resetTestingModule();
    x = open({ me: me(side({ can: false, used: 7, left: 0, offer: theirs({ n: 7, status: 'ended' }) })) });
    expect(x.q('my-offer-again')!.textContent).toBe("You've made 7 offers on it, which is the most.");
    expect(x.q('make-offer-again')).toBeNull();
    TestBed.resetTestingModule();
    x = open({ lot: lot({ status: 'sold', sold_price: null }), me: me(side({ can: false, problem: "it isn't listed now", used: 1, left: 6, offer: theirs({ status: 'accepted', invoice_id: 'inv-9' }) })) });
    expect(x.q('my-offer-line')!.textContent).toBe("The seller accepted your offer of $250, so you've bought it.");
    expect(x.q('my-offer-purchase')!.getAttribute('href')).toBe('/account/invoices/inv-9');
  });

  it('shows nothing where the listing doesn\'t take offers, or this member can\'t make one', () => {
    for (const x of [{ lot: lot({ takes_offers: false }) }, { lot: lot({ reserve_met: true }) }, { lot: lot({ status: 'sold' }) }, { me: me(side({ can: false, problem: "you're on its seller's team" })) }, { me: me(null) }]) {
      const { q } = open(x);
      expect(q('make-offer')).toBeNull();
      expect(q('my-offer')).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it('asks someone logged out to join, and a member for the steps left or the changed Terms', async () => {
    let x = open({ me: null, member: null });
    expect(x.q('make-offer')).not.toBeNull();
    x.q('make-offer-btn')!.click();
    expect(x.went[0]).toEqual([['/join'], { queryParams: { next: '/lot/901' } }]);
    TestBed.resetTestingModule();
    x = open({ member: { ...ready, missing: [4] } as unknown as Me });
    x.q('make-offer-btn')!.click();
    await x.settle();
    expect(x.q('gate-steps')!.textContent).toBeTruthy();
    expect(x.q('offer-send-btn')).toBeNull();
    TestBed.resetTestingModule();
    x = open({ post: (b, path) => (path === '/api/terms/accept' ? of({}) : throwError(() => new HttpErrorResponse({ status: 409, error: { error: 'terms' } }))) });
    x.q('make-offer-btn')!.click();
    await x.settle();
    x.type('offer-price', '250');
    x.tick('offer-ack');
    await x.settle();
    x.q('offer-send-btn')!.click();
    await x.settle();
    expect(x.q('offer-send-btn')).toBeNull();
    x.q('gate-terms-accept')!.click();
    await x.settle();
    expect(x.changed()).toBe(1);
  });

  it('shows the database\'s refusal in its words, and looks again', async () => {
    const { q, settle, type, tick, looked } = open({ post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: "Bidding has met the reserve, so it isn't taking offers any more." } })) });
    q('make-offer-btn')!.click();
    await settle();
    type('offer-price', '250');
    tick('offer-ack');
    await settle();
    q('offer-send-btn')!.click();
    await settle();
    expect(q('offer-problem')!.textContent).toBe("Bidding has met the reserve, so it isn't taking offers any more.");
    expect(looked()).toBe(1);
  });
});

describe('An offer on a vehicle with a background check (migrations 157 and 159)', () => {
  it('says it\'s checked again before it\'s sold while that\'s paid for, else when it was last read', async () => {
    let x = open();
    x.q('make-offer-btn')!.click();
    await x.settle();
    expect(x.q('offer-checked')).toBeNull();
    TestBed.resetTestingModule();
    x = open();
    x.f.componentRef.setInput('check', { state: 'done', at: '2026-12-12T00:10:00Z', recheck: true });
    x.q('make-offer-btn')!.click();
    await x.settle();
    expect(x.q('offer-checked')!.textContent).toBe("If it's accepted, we check it again first, for stolen and money owing. If anything new turns up, the sale doesn't go ahead.");
    x.f.componentRef.setInput('check', { state: 'done', at: '2026-12-12T00:10:00Z', recheck: false });
    await x.settle();
    expect(x.q('offer-checked')!.textContent).toBe("Its records were last read on 12 December 2026, and won't be read again as an offer's accepted. Search the PPSR yourself just before you pay.");
  });

  it('a counter-offer stopped by what turned up: closed, said, and the listing read again', async () => {
    const said = "We checked it again, and it's recorded as stolen. The sale hasn't gone ahead.";
    const x = open({ me: me(side({ can: false, offer: theirs({ status: 'countered', counter: 300, counter_ends_at: '2026-12-28T05:42:00Z' }) })),
      post: () => throwError(() => new HttpErrorResponse({ status: 422, error: { error: said, code: 'background' } })) });
    x.f.componentRef.setInput('check', { state: 'done', at: '2026-12-12T00:10:00Z', recheck: true });
    let stopped = 0;
    x.f.componentInstance.stopped.subscribe(() => stopped++);
    await x.settle();
    x.q('counter-accept')!.click();
    await x.settle();
    expect(x.q('counter-checked')!.textContent).toContain("you don't owe anything");
    x.q('counter-accept-yes')!.click();
    await x.settle();
    expect(stopped).toBe(1);
    expect(x.looked()).toBe(0);
    expect(x.q('counter-accept-yes')).toBeNull();
    expect(x.q('offer-msg')!.textContent).toBe(said);
  });
});
