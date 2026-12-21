import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, type Observable } from 'rxjs';
import type { Lot } from '@/lib/types';
import type { DeliveryChoice } from '@/lib/shipping';
import { Api } from '../core/api';
import type { Me } from '../core/session';
import { BuyBox } from './buy-box';
import type { LotMe } from './bid-panel';
import { MarketSale, type SaleView } from './seller-parts';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = new Date(Date.now() + 5 * 86_400_000).toISOString();
const lot = (o: Partial<Lot> = {}) => ({
  id: 901, title: 'Bosch alternator 12V 90A', status: 'live', method: 'buynow', buy_now_price: 289, start_price: 289, quantity: 12, quantity_sold: 0, ends_at: ends,
  state: 'QLD', category: 'car-parts', pay_methods: ['bank'], pickup: 'allowed', suburb: 'Eagle Farm', seller_type: 'business', gst_status: 'inc', ...o,
}) as unknown as Lot;
const CHOICES: DeliveryChoice[] = [
  { key: 'pickup', kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD', cost: 0 },
  { key: 'ship:0', kind: 'ship', label: 'Courier Australia-wide', cost: 25, per: 'item' },
  { key: 'later', kind: 'later', label: 'Shipping arranged after the sale', cost: null },
];
const member = { user: { id: 'u1' }, profile: { suspended: false, terms_current: true }, missing: [] } as unknown as Me;
const me = (o: Partial<LotMe> = {}) => ({ my_max: null, is_leader: false, is_seller: false, watched: false, remind_hours: null, favourite_seller: false, invoice_id: null,
  last_offer: null, questions: [], purchases: [], ...o }) as LotMe;

function buyBox(o: { me?: LotMe; post?: (body: Record<string, unknown>) => Observable<unknown> } = {}) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: { get: () => of({}), post: (_: string, body: Record<string, unknown>) => { sent.push(body); return o.post?.(body) ?? of({ invoiceId: 'inv-9' }); } } },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = (() => Promise.resolve(true)) as Router['navigate'];
  const fixture = TestBed.createComponent(BuyBox);
  fixture.componentRef.setInput('lot', lot());
  fixture.componentRef.setInput('me', o.me ?? me());
  fixture.componentRef.setInput('member', member);
  fixture.componentRef.setInput('choices', CHOICES);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => (el.querySelector(`[data-testid="${id}"]`) ?? document.querySelector(`[data-testid="${id}"]`)) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (id: string, v: string) => { const i = q(id) as HTMLInputElement | HTMLSelectElement; i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input')); };
  return { fixture, el, q, sent, settle, type };
}

describe('Shipping at Buy Now (migration 90)', () => {
  it('asks how they want to get it, works out each item\'s shipping, and sends the choice and the address', async () => {
    const { q, sent, settle, type } = buyBox();
    q('buy-more')!.click();
    q('buy-more')!.click();
    await settle();
    q('buy-now')!.click();
    await settle();
    expect(q('delivery-pick')!.textContent).toContain('How do you want to get it?');
    expect(q('delivery-pick')!.textContent).toContain('$75 ($25 each)');
    (q('buy-ack') as HTMLInputElement).click();
    await settle();
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent.length).toBe(0);
    expect(document.body.textContent).toContain('Choose how you want to get it.');
    (q('delivery-ship:0') as HTMLInputElement).click();
    await settle();
    expect(q('buy-shipping')!.textContent).toContain('$75 ($25 each)');
    expect(q('buy-total')!.textContent).toContain('Total to pay the seller');
    expect(q('buy-total')!.textContent).toContain('$942');
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(document.body.textContent).toContain('Add the name to send it to.');
    type('ship-name', ' Mel  Ship ');
    type('ship-line1', '12 Example St');
    type('ship-suburb', 'Paddington');
    type('ship-state', 'QLD');
    type('ship-postcode', '4064');
    await settle();
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, quantity: 3, delivery: 'ship:0', shipTo: { name: 'Mel Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' } });
  });

  it('a pick-up needs no address, and the last one they used fills in', async () => {
    const { q, sent, settle } = buyBox({ me: me({ ship_to: { name: 'Mel Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' } }) });
    q('buy-now')!.click();
    await settle();
    (q('delivery-later') as HTMLInputElement).click();
    await settle();
    expect((q('ship-line1') as HTMLInputElement).value).toBe('12 Example St');
    (q('delivery-pickup') as HTMLInputElement).click();
    await settle();
    expect(q('delivery-address')).toBeNull();
    (q('buy-ack') as HTMLInputElement).click();
    await settle();
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, quantity: 1, delivery: 'pickup' });
  });
});

describe('The seller\'s sale with shipping (migration 90)', () => {
  const sale = (o: Partial<SaleView> = {}): SaleView => ({
    invoice: 'inv-3', ref: 'TB-1', price: 578, due_at: null, status: 'deposit_paid', buyer_says_paid_at: null, buyer: { name: 'Kit Ship', company: null, mobile: null, email: null },
    problem: null, quantity: 2, unit_price: 289, delivery: { key: 'later', kind: 'later', label: 'Shipping arranged after the sale', cost: null }, shipping: null, total: 578,
    ship_to: { name: 'Kit Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' }, ...o,
  });
  function open(s: SaleView) {
    const sent: Record<string, unknown>[] = [];
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: (_: string, body: Record<string, unknown>) => { sent.push(body); return of({ ok: true }); } } }] });
    const fixture = TestBed.createComponent(MarketSale);
    fixture.componentRef.setInput('sale', s);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    return { fixture, el, q, sent };
  }

  it('shows where to send it and sends the shipping cost', async () => {
    const { q, sent, fixture } = open(sale());
    expect(q('sale-delivery-label')!.textContent).toBe('Shipping arranged after the sale');
    expect(q('sale-ship-to')!.textContent).toContain('Kit Ship, 12 Example St, Paddington QLD 4064');
    const amount = q('ship-amount') as HTMLInputElement;
    amount.value = '35.50';
    amount.dispatchEvent(new Event('input'));
    const note = q('ship-note') as HTMLInputElement;
    note.value = 'Courier, tracked';
    note.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    q('ship-send-btn')!.click();
    await wait();
    expect(sent[0]).toEqual({ action: 'shipping', invoiceId: 'inv-3', amount: 35.5, note: 'Courier, tracked' });
  });

  it('once sent: the cost, the total, and changing it', () => {
    const { q } = open(sale({ shipping: 35.5, ship_note: 'Courier, tracked', total: 613.5 }));
    expect(q('ship-send')).toBeNull();
    expect(q('sale-total')!.textContent).toBe('$613.50');
    expect(q('ship-change')).not.toBeNull();
  });

  it('waiting for the buyer to choose', () => {
    const { q } = open(sale({ delivery: null, ship_to: null, total: 578 }));
    expect(q('sale-delivery-waiting')!.textContent).toBe('Waiting for the buyer to choose how they\'ll get it.');
    expect(q('ship-send')).toBeNull();
  });

  it('combined shipping: send it with their other purchase', () => {
    const { q } = open(sale({ delivery: { key: 'combine', kind: 'combine', label: "Combine with another item you've bought from this seller", cost: 0, with: 'TB-10432' }, shipping: 0 }));
    expect(q('sale-combined')!.textContent).toBe('Sent with their other purchase from you (TB-10432).');
    expect(q('ship-send')).toBeNull();
  });
});

describe('Combined shipping (migration 92): only with another purchase from the seller on its way', () => {
  const WITH: DeliveryChoice[] = [...CHOICES.slice(0, 2), { key: 'combine', kind: 'combine', label: "Combine with another item you've bought from this seller", cost: 2, per: 'item' }];
  const other = { invoice: 'inv-1', ref: 'TB-10432', title: 'Narva spotlights, pair', ship_to: { name: 'Mel Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' } };

  function withCombine(m: LotMe) {
    const b = buyBox({ me: m });
    b.fixture.componentRef.setInput('choices', WITH);
    b.fixture.detectChanges();
    return b;
  }

  it('is there but can\'t be chosen without another purchase, and says why', async () => {
    const { q, settle } = withCombine(me());
    q('buy-now')!.click();
    await settle();
    expect((q('delivery-combine') as HTMLInputElement).disabled).toBe(true);
    expect(q('delivery-combine-with')!.textContent).toBe("Only once you've bought another item from this seller that's being sent to you and isn't paid for yet.");
  });

  it('with one: goes with it, to its address, without asking for one, and sends only the choice', async () => {
    const { q, sent, settle } = withCombine(me({ combine: other }));
    q('buy-more')!.click();
    await settle();
    q('buy-now')!.click();
    await settle();
    expect(q('delivery-combine-with')!.textContent).toBe("It's sent with your Narva spotlights, pair (TB-10432), to Mel Ship, 12 Example St, Paddington QLD 4064.");
    (q('delivery-combine') as HTMLInputElement).click();
    await settle();
    expect(q('delivery-address')).toBeNull();
    expect(q('buy-shipping')!.textContent).toContain('$4 ($2 each)');
    (q('buy-ack') as HTMLInputElement).click();
    await settle();
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ lotId: 901, quantity: 2, delivery: 'combine' });
    expect(sent[0]['shipTo']).toBeUndefined();
  });
});

describe('Delivery times and sending it (migration 93): estimated delivery, the day it\'s due, marked as sent', () => {
  it('each shipped way says when it\'s likely to arrive if it\'s paid now', async () => {
    const { fixture, q, settle } = buyBox();
    fixture.componentRef.setInput('choices', [CHOICES[0], { ...CHOICES[1], days: [2, 5], arrive: ['2026-12-29', '2027-01-04'] }, CHOICES[2]]);
    fixture.detectChanges();
    q('buy-now')!.click();
    await settle();
    expect(q('delivery-eta-ship:0')!.textContent).toBe('Estimated delivery: Tuesday 29 December to Monday 4 January');
    expect(q('delivery-eta-pickup')).toBeNull();
    expect(q('delivery-eta-later')).toBeNull();
  });

  function saleOf(o: Partial<SaleView>) {
    const sent: Record<string, unknown>[] = [];
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: (_: string, body: Record<string, unknown>) => { sent.push(body); return of({ ok: true }); } } }] });
    const fixture = TestBed.createComponent(MarketSale);
    fixture.componentRef.setInput('sale', {
      invoice: 'inv-7', ref: 'TB-7', price: 120, due_at: null, status: 'paid', buyer_says_paid_at: null, problem: null, quantity: 1, unit_price: null,
      buyer: { name: 'Kit Ship', company: null, mobile: '0491570110', email: 'kit@example.com' },
      delivery: { key: 'ship:0', kind: 'ship', label: 'Courier Australia-wide', cost: 15, days: [2, 5] }, shipping: 15, total: 135,
      ship_to: { name: 'Kit Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' }, send_by: '2026-12-23', ...o,
    } as SaleView);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const type = (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); };
    return { fixture, q, sent, type };
  }

  it('the seller sees the day it\'s due, and marks it as sent with its tracking', async () => {
    const { fixture, q, sent, type } = saleOf({});
    expect(q('sale-send-by')!.textContent).toBe('Send it by Wednesday 23 December.');
    type('sent-courier', 'Aus Post!!');
    fixture.detectChanges();
    q('sent-btn')!.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Give the courier\'s name in up to 40 letters and numbers.');
    expect(sent).toHaveLength(0);
    type('sent-courier', 'Australia Post');
    type('sent-number', '33 ABC 1234');
    fixture.detectChanges();
    q('sent-btn')!.click();
    await wait();
    expect(sent[0]).toEqual({ action: 'sent', invoiceId: 'inv-7', courier: 'Australia Post', number: '33 ABC 1234' });
  });

  it('once sent: how, and the tracking can be changed; nothing to send for a pick-up or before it\'s paid', () => {
    let s = saleOf({ sent_at: '2026-12-22T01:00:00Z', sent_courier: 'Australia Post', sent_number: '33ABC1234' });
    expect(s.q('sale-sent')!.textContent).toContain('You\'ve marked it as sent. Tracking number: 33ABC1234 (Australia Post).');
    s.q('sent-edit')!.click();
    s.fixture.detectChanges();
    expect((s.q('sent-number') as HTMLInputElement).value).toBe('33ABC1234');
    TestBed.resetTestingModule();
    s = saleOf({ delivery: { key: 'pickup', kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD', cost: 0 }, send_by: null });
    expect(s.q('sale-mark')).toBeNull();
    TestBed.resetTestingModule();
    s = saleOf({ status: 'deposit_paid' });
    expect(s.q('sale-mark')).toBeNull();
  });
});

describe('Sending it on time (migration 95): due today, and late', () => {
  function saleOf(o: Partial<SaleView>) {
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: () => of({ ok: true }) } }] });
    const fixture = TestBed.createComponent(MarketSale);
    fixture.componentRef.setInput('sale', {
      invoice: 'inv-8', ref: 'TB-8', price: 120, due_at: null, status: 'paid', buyer_says_paid_at: null, problem: null, quantity: 1, unit_price: null,
      buyer: { name: 'Kit Ship', company: null, mobile: '0491570110', email: 'kit@example.com' },
      delivery: { key: 'ship:0', kind: 'ship', label: 'Courier Australia-wide', cost: 15 }, shipping: 15, total: 135,
      ship_to: { name: 'Kit Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' }, send_by: '2026-12-23', ...o,
    } as SaleView);
    fixture.detectChanges();
    return (id: string) => (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  }

  it('the seller sees it\'s due today, or late with what to do', () => {
    let q = saleOf({ send_state: 'today' });
    expect(q('sale-send-by')!.textContent).toBe('Send it today, Wednesday 23 December.');
    TestBed.resetTestingModule();
    q = saleOf({ send_state: 'late' });
    expect(q('sale-send-by')!.textContent).toBe("Late: it was due to be sent by Wednesday 23 December. Send it as soon as you can and mark it as sent, or tell your buyer what's holding it up.");
    expect(q('sale-send-by')!.className).toContain('bad');
    expect(q('sent-btn')).not.toBeNull();
  });
});

describe('Shipping by destination (migration 94): an option for one state goes only to an address in it', () => {
  it('says which state it delivers to, and won\'t go elsewhere', async () => {
    const { fixture, q, sent, settle, type } = buyBox({ me: me({ ship_to: { name: 'Mel Ship', line1: '3 Example Rd', suburb: 'Newtown', state: 'NSW', postcode: '2042' } }) });
    fixture.componentRef.setInput('choices', [CHOICES[0], { ...CHOICES[1], to: 'AU' }, { key: 'ship:1', kind: 'ship', label: 'Brisbane metro', cost: 8, to: 'QLD' }]);
    fixture.detectChanges();
    q('buy-now')!.click();
    await settle();
    expect(q('delivery-to-ship:1')!.textContent).toBe('Queensland only');
    expect(q('delivery-to-ship:0')).toBeNull();
    (q('delivery-ship:1') as HTMLInputElement).click();
    await settle();
    (q('buy-ack') as HTMLInputElement).click();
    await settle();
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(document.body.textContent).toContain('That shipping option only delivers to Queensland.');
    expect(sent).toHaveLength(0);
    type('ship-state', 'QLD');
    type('ship-suburb', 'Paddington');
    type('ship-postcode', '4064');
    await settle();
    (q('buy-confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, quantity: 1, delivery: 'ship:1', shipTo: { name: 'Mel Ship', line1: '3 Example Rd', suburb: 'Paddington', state: 'QLD', postcode: '4064' } });
  });
});
