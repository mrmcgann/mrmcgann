import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import type { SellerOffer, SellerOffers } from '@/lib/makeOffer';
import { Api } from '../core/api';
import { SellerOffersBox } from './seller-offers';

const wait = () => new Promise((r) => setTimeout(r, 0));
/** An offer as its seller gets it (price_offers_for(), migration 150). */
const offer = (o: Partial<SellerOffer> = {}): SellerOffer => ({ id: 7, n: 1, amount: 250, quantity: 1, delivery: { kind: 'pickup', label: 'Pick-up' }, shipping: 0, sent_at: '2026-12-27T00:00:00Z',
  ends_at: '2026-12-28T00:00:00Z', status: 'open', why: null, counter: null, counter_ends_at: null, from: 'Ava150', feedback: { positive: 11, neutral: 0, negative: 1, total: 12, percent: 92 }, ...o });
const view = (o: Partial<SellerOffers> = {}): SellerOffers => ({ on: true, can: true, problem: null, max: 399, open: [offer()], earlier: [], ...o });

function open(v: SellerOffers, o: { left?: number; post?: (body: Record<string, unknown>) => Observable<unknown> } = {}) {
  const sent: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return o.post?.(body) ?? of({}); } } }],
  });
  const f = TestBed.createComponent(SellerOffersBox);
  f.componentRef.setInput('lotId', 901);
  f.componentRef.setInput('view', v);
  f.componentRef.setInput('state', 'QLD');
  f.componentRef.setInput('left', o.left ?? 1);
  let changed = 0, sold = 0;
  f.componentInstance.changed.subscribe(() => changed++);
  f.componentInstance.sold.subscribe(() => sold++);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); f.detectChanges(); await wait(); f.detectChanges(); };
  return { f, el, q, sent, settle, changed: () => changed, sold: () => sold };
}

describe('The offers on a listing, for its seller (migration 150)', () => {
  it('shows each one: how much, who by member name and feedback, how they\'d get it, and until when', () => {
    const { q } = open(view());
    const t = q('offer-7')!.textContent!;
    expect(t).toContain('$250');
    expect(t).toContain('Ava150 · 92% positive feedback (12)');
    expect(t).toContain("They'd pick it up.");
    expect(q('offer-until-7')!.textContent).toBe('Answer by Mon 28th Dec, 10:00am Brisbane time.');
    expect(q('offer-7')!.querySelector('a')!.getAttribute('href')).toBe('/members/Ava150');
    expect(q('offers-now-901')!.textContent).toBe('This listing takes offers.');
  });

  it('accepts one once it\'s asked, and says it sold', async () => {
    const { q, settle, sent, sold, changed } = open(view(), { post: () => of({ invoice_id: 'inv-9' }) });
    q('offer-accept-7')!.click();
    await settle();
    expect(q('offer-ask-7')!.textContent).toContain("Accept $250? That's a sale at that price, and your listing closes.");
    expect(sent.length).toBe(0);
    q('offer-yes-7')!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/seller/price-offer', { offerId: 7, op: 'accept' }]);
    expect(sold()).toBe(1);
    expect(changed()).toBe(0);
  });

  it('some of a Buy Now only listing\'s: the rest stay listed', async () => {
    const { q, settle } = open(view({ open: [offer({ amount: 30, quantity: 2 })], max: 39 }), { left: 5 });
    q('offer-accept-7')!.click();
    await settle();
    expect(q('offer-ask-7')!.textContent).toContain("Accept $60 for 2 ($30 each)? That's a sale at that price, and the rest stay listed.");
  });

  it('declines one once it\'s asked', async () => {
    const { q, settle, sent, changed } = open(view());
    q('offer-decline-7')!.click();
    await settle();
    expect(q('offer-ask-7')!.textContent).toContain("Decline $250? They can make another offer while it's listed.");
    q('offer-yes-7')!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/seller/price-offer', { offerId: 7, op: 'decline' }]);
    expect(changed()).toBe(1);
  });

  it('sends one counter-offer back: more than theirs, up to the price', async () => {
    const { q, settle, sent } = open(view());
    q('offer-counter-7')!.click();
    await settle();
    expect(q('offer-7')!.textContent).toContain('Whole dollars, more than $250 and up to $399. They have 24 hours to answer');
    const input = q('counter-amount-7') as HTMLInputElement;
    const type = (v: string) => { input.value = v; input.dispatchEvent(new Event('input')); };
    type('250');
    q('counter-send-7')!.click();
    await settle();
    expect(q('offer-err-7')!.textContent).toBe('Make it more than their offer of $250.');
    type('$320');
    q('counter-send-7')!.click();
    await settle();
    expect(sent).toEqual([['/api/seller/price-offer', { offerId: 7, op: 'counter', amount: 320 }]]);
  });

  it('a counter-offer with the buyer: until when, and taken back once it\'s asked', async () => {
    const { q, settle, sent } = open(view({ open: [offer({ status: 'countered', counter: 320, counter_ends_at: '2026-12-28T09:00:00Z' })] }));
    expect(q('offer-until-7')!.textContent).toBe('Your counter-offer: $320. They have until Mon 28th Dec, 7:00pm Brisbane time to answer.');
    expect(q('offer-accept-7')).toBeNull();
    q('counter-back-7')!.click();
    await settle();
    expect(q('offer-ask-7')!.textContent).toContain('Take back your counter-offer of $320?');
    q('offer-yes-7')!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/seller/price-offer', { offerId: 7, op: 'take-back' }]);
  });

  it('no counter-offer when there isn\'t a dollar between their offer and the price', () => {
    const { q } = open(view({ open: [offer({ amount: 399 })] }));
    expect(q('offer-counter-7')).toBeNull();
    expect(q('offer-accept-7')).not.toBeNull();
  });

  it('turns offers off and on, and keeps the earlier ones with how each ended', async () => {
    const { f, q, settle, sent } = open(view({ open: [], earlier: [offer({ id: 5, status: 'declined' }), offer({ id: 4, status: 'closed', why: 'bid', from: null })] }));
    expect(q('offers-none-901')!.textContent).toBe('No offers waiting.');
    expect([...q('offers-earlier-901')!.querySelectorAll('li')].map((x) => x.textContent)).toEqual(['Ava150 offered $250: you declined it', 'A member offered $250: it closed when bidding reached it']);
    expect(q('offers-switch-901')!.textContent).toBe('Stop taking offers');
    q('offers-switch-901')!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/seller/price-offer', { lotId: 901, op: 'switch', on: false }]);
    f.componentRef.setInput('view', view({ on: false }));
    await settle();
    expect(q('offers-now-901')!.textContent).toBe("This listing doesn't take offers. Offers you already have run their time.");
    f.componentRef.setInput('view', view({ on: false, open: [] }));
    await settle();
    expect(q('offers-now-901')!.textContent).toContain("It's free. Nothing's sold unless you accept");
    expect(q('offers-switch-901')!.textContent).toBe('Take offers');
    expect(q('offers-none-901')).toBeNull();
  });

  it('once it isn\'t open, only the offers it had', () => {
    const { q } = open(view({ on: true, can: false, problem: "it isn't listed now", open: [], earlier: [offer({ status: 'accepted' })] }));
    expect(q('offers-switch-901')).toBeNull();
    expect(q('offers-now-901')).toBeNull();
    expect(q('offers-earlier-901')!.textContent).toBe('Ava150 offered $250: you accepted it');
  });

  it('shows a refusal in the database\'s words beside the offer, and reads the listing again', async () => {
    const { q, settle, changed } = open(view(), { post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'That offer has run out.' } })) });
    q('offer-accept-7')!.click();
    await settle();
    q('offer-yes-7')!.click();
    await settle();
    expect(q('offer-err-7')!.textContent).toBe('That offer has run out.');
    expect(changed()).toBe(1);
  });
});

describe('Accepting an offer on a vehicle with a background check (migrations 157 and 159)', () => {
  it('says it\'s checked again first, and only while its price has paid for that', async () => {
    let x = open(view());
    x.q('offer-accept-7')!.click();
    await x.settle();
    expect(x.q('offer-checked-7')).toBeNull();
    TestBed.resetTestingModule();
    x = open(view());
    x.f.componentRef.setInput('check', { state: 'done', at: '2026-12-12T00:10:00Z', recheck: false });
    x.q('offer-accept-7')!.click();
    await x.settle();
    expect(x.q('offer-checked-7')).toBeNull();
    x.f.componentRef.setInput('check', { state: 'done', at: '2026-12-12T00:10:00Z', recheck: true });
    await x.settle();
    expect(x.q('offer-checked-7')!.textContent).toBe("We check it again as you accept, for stolen and money owing. If anything new turns up, the sale doesn't go ahead, and you're both told.");
  });

  it('something new: says why the sale didn\'t go ahead, though the offer\'s gone by then', async () => {
    const said = "We checked it again, and money owing is recorded on it now. The sale hasn't gone ahead.";
    const x = open(view(), { post: () => throwError(() => new HttpErrorResponse({ status: 422, error: { error: said, code: 'background' } })) });
    x.f.componentRef.setInput('check', { state: 'done', at: '2026-12-12T00:10:00Z', recheck: true });
    x.q('offer-accept-7')!.click();
    await x.settle();
    x.q('offer-yes-7')!.click();
    await x.settle();
    expect(x.changed()).toBe(1);
    x.f.componentRef.setInput('view', view({ open: [], earlier: [offer({ status: 'closed', why: 'check' })] }));
    await x.settle();
    expect(x.q('offer-7')).toBeNull();
    expect(x.q('offers-err-901')!.textContent).toBe(said);
  });
});
