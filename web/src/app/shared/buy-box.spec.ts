import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import type { Lot } from '@/lib/types';
import { BUY_ONLY } from '@/lib/buyWords';
import { fakeApi } from '../../testing/fake-api';
import { quietLive } from '../../testing/live';
import { Api } from '../core/api';
import type { Me } from '../core/session';
import { BuyBox } from './buy-box';
import type { LotMe } from './bid-panel';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = new Date(Date.now() + 5 * 86_400_000).toISOString();
const lot = (o: Partial<Lot> = {}) => ({
  id: 801, title: 'Bosch alternator 12V 90A', status: 'live', method: 'buynow', buy_now_price: 35, start_price: 35, quantity: 12, quantity_sold: 4, ends_at: ends,
  state: 'QLD', category: 'car-parts', pay_methods: ['bank'], pickup: 'allowed', suburb: 'Eagle Farm', seller_type: 'business', gst_status: 'inc', ...o,
}) as unknown as Lot;
const member = { user: { id: 'u1' }, profile: { suspended: false, terms_current: true }, missing: [] } as unknown as Me;
const me = (o: Partial<LotMe> = {}) => ({ my_max: null, is_leader: false, is_seller: false, watched: false, remind_hours: null, favourite_seller: false, invoice_id: null,
  last_offer: null, questions: [], purchases: [], ...o }) as LotMe;

function open(o: { lot?: Lot; me?: LotMe | null; post?: (body: Record<string, unknown>) => Observable<unknown> } = {}) {
  const sent: Record<string, unknown>[] = [];
  const went: unknown[] = [];
  const told = quietLive();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      told.provider,
      { provide: Api, useValue: fakeApi({ get: () => of({}), post: (_: string, body: Record<string, unknown>) => { sent.push(body); return o.post?.(body) ?? of({ invoiceId: 'inv-1' }); } }) },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = ((cmd: unknown) => { went.push(cmd); return Promise.resolve(true); }) as Router['navigate'];
  const fixture = TestBed.createComponent(BuyBox);
  fixture.componentRef.setInput('lot', o.lot ?? lot());
  fixture.componentRef.setInput('me', o.me === undefined ? me() : o.me);
  fixture.componentRef.setInput('member', member);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { fixture, el, q, sent, went, settle, told };
}

describe('Buy Now only box', () => {
  it("somebody else buys some: what's left is less at once, and never more are asked for than that", async () => {
    const { fixture, q, settle, told } = open({ lot: lot({ rev: 3 }) });
    const states: string[] = [];
    fixture.componentInstance.statusChanged.subscribe((s) => states.push(s));
    await settle();
    expect(told.asked).toEqual(['/api/live?l=801.3']);
    for (let i = 0; i < 5; i++) q('buy-more')!.click();
    await settle();
    expect((q('buy-qty') as HTMLInputElement).value).toBe('6');
    told.tell({ id: 801, rev: 4, status: 'live', quantity: 12, quantity_sold: 10, ends_at: ends });
    await settle();
    expect(q('buy-left')!.textContent).toBe('2 available');
    expect((q('buy-qty') as HTMLInputElement).value).toBe('2');
    await new Promise((r) => setTimeout(r, 520));
    told.tell({ id: 801, rev: 5, status: 'sold', quantity: 12, quantity_sold: 12, ends_at: ends });
    await settle();
    expect(q('buy-sold-out')).not.toBeNull();
    expect(states).toEqual(['sold']);
  });

  it('shows the price each and how many are left, and buys as many as the member chooses', async () => {
    const { q, sent, went, settle } = open();
    expect(q('buy-price')!.textContent).toBe('$35');
    expect(q('buy-left')!.textContent).toBe('8 available');
    expect(q('buy-sold')!.textContent).toBe('4 sold');
    expect(q('buy-fewer')!.hasAttribute('disabled')).toBe(true);
    q('buy-more')!.click();
    q('buy-more')!.click();
    await settle();
    expect((q('buy-qty') as HTMLInputElement).value).toBe('3');
    expect(q('buy-pay')!.textContent).toContain('$105');
    q('buy-now')!.click();
    await settle();
    expect(document.body.textContent).toContain('Buy 3 for $105?');
    expect(document.body.textContent).toContain(BUY_ONLY.lead('Bosch alternator 12V 90A', 3));
    const ack = document.querySelector('[data-testid="buy-ack"]') as HTMLInputElement;
    ack.click();
    await settle();
    (document.querySelector('[data-testid="buy-confirm"]') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 801, quantity: 3 });
    expect(went[0]).toEqual(['/account/invoices', 'inv-1']);
  });

  it('never more than are left, typed or stepped', async () => {
    const { q, fixture, settle } = open({ lot: lot({ quantity: 5, quantity_sold: 3 }) });
    const box = q('buy-qty') as HTMLInputElement;
    box.value = '9';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await settle();
    expect((q('buy-qty') as HTMLInputElement).value).toBe('2');
    expect(q('buy-more')!.hasAttribute('disabled')).toBe(true);
  });

  it('has no stepper for the last one, and says what the member bought', () => {
    const { q } = open({ lot: lot({ quantity: 3, quantity_sold: 2 }), me: me({ purchases: [{ id: 'a', quantity: 2, price: 70, created_at: '2026-12-21T01:00:00Z' }] }) });
    expect(q('buy-qty')).toBeNull();
    expect(q('buy-left')!.textContent).toBe('1 available');
    expect(q('buy-bought')!.textContent).toContain("You've bought 2 from this listing.");
  });

  it('says the database\'s refusal in its words', async () => {
    const { q, settle } = open({ post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'There are only 2 left.' } })) });
    q('buy-now')!.click();
    await settle();
    (document.querySelector('[data-testid="buy-ack"]') as HTMLInputElement).click();
    await settle();
    (document.querySelector('[data-testid="buy-confirm"]') as HTMLButtonElement).click();
    await settle();
    expect(document.body.textContent).toContain('There are only 2 left.');
  });

  it('is sold out once they\'ve all sold, and closed when it ran its time', () => {
    let v = open({ lot: lot({ status: 'sold', quantity_sold: 12 }) });
    expect(v.q('buy-sold-out')!.textContent).toContain(BUY_ONLY.soldOut);
    expect(v.q('buy-now')).toBeNull();
    TestBed.resetTestingModule();
    v = open({ lot: lot({ status: 'sold', quantity_sold: 5 }) });
    expect(v.q('buy-closed')!.textContent).toContain(BUY_ONLY.closed);
    expect(v.q('buy-sold')!.textContent).toBe('5 sold');
  });

  it('won\'t let the seller buy their own', async () => {
    const { q, settle } = open({ me: me({ is_seller: true }) });
    q('buy-now')!.click();
    await settle();
    expect(q('buy-msg')!.textContent).toBe(BUY_ONLY.own);
  });
});
