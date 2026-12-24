import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import type { Lot } from '@/lib/types';
import { FIXED_OFFER_BUY, type FixedOfferView } from '@/lib/fixedOffers';
import { Api } from '../core/api';
import { FixedOfferBox } from './fixed-offer-box';
import type { LotMe } from './bid-panel';

const wait = () => new Promise((r) => setTimeout(r, 0));
const lot = { id: 901, title: 'Holden VN bonnet', status: 'passed', method: 'auction', state: 'QLD', category: 'car-parts' } as unknown as Lot;
const offer = (o: Partial<FixedOfferView> = {}): FixedOfferView => ({ price: 180, left: 1, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z',
  status: 'open', mine: 'sent', bought: null, invoice_id: null, state: 'QLD', seller: 'Fern131', ...o });
const me = (o: Partial<LotMe> = {}) => ({ my_max: null, is_leader: false, is_seller: false, watched: true, remind_hours: null, favourite_seller: false, invoice_id: null,
  last_offer: null, questions: [], ...o }) as LotMe;
const pickup = [{ key: 'pickup', kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD', cost: null, per: 'item' }];

function open(o: { me?: LotMe; choices?: unknown[]; post?: (body: Record<string, unknown>) => Observable<unknown> } = {}) {
  const sent: Record<string, unknown>[] = [];
  const went: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: { get: () => of({}), post: (_: string, body: Record<string, unknown>) => { sent.push(body); return o.post?.(body) ?? of({ invoice_id: 'inv-9' }); } } },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = ((cmd: unknown) => { went.push(cmd); return Promise.resolve(true); }) as Router['navigate'];
  const fixture = TestBed.createComponent(FixedOfferBox);
  fixture.componentRef.setInput('lot', lot);
  fixture.componentRef.setInput('me', o.me ?? me({ fixed_offer: offer() }));
  fixture.componentRef.setInput('choices', o.choices ?? pickup);
  let changed = 0;
  fixture.componentInstance.changed.subscribe(() => changed++);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => (el.querySelector(`[data-testid="${id}"]`) ?? document.querySelector(`[data-testid="${id}"]`)) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { fixture, el, q, sent, went, settle, changed: () => changed };
}

describe('Fixed Price Offer box', () => {
  it('shows the offer sent to the member, until when on the listing\'s clock, and accepts it as a purchase', async () => {
    const { q, sent, went, settle } = open();
    expect(q('fixed-offer-line')!.textContent).toBe('Fern131 is offering it to you for $180.');
    expect(q('fixed-offer-until')!.textContent).toBe('Until Mon 28th Dec, 3:42pm Brisbane time.');
    expect(q('fixed-accept')!.textContent).toBe('Accept for $180');
    q('fixed-accept')!.click();
    await settle();
    expect(document.body.textContent).toContain('Buy it for $180?');
    expect(document.body.textContent).toContain('Accepting it buys the Holden VN bonnet');
    q('fixed-accept-yes')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'accept', quantity: 1, delivery: 'pickup' });
    expect(went[0]).toEqual(['/account/invoices', 'inv-9']);
  });

  it('says no thanks only once it\'s asked on the page', async () => {
    const { q, sent, settle, changed } = open();
    q('fixed-decline')!.click();
    await settle();
    expect(q('fixed-decline-ask')!.textContent).toContain(FIXED_OFFER_BUY.declineAsk);
    expect(sent.length).toBe(0);
    q('fixed-decline-yes')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'decline' });
    expect(changed()).toBe(1);
  });

  it('chooses how many from a Buy Now listing\'s offer, and shows the database\'s refusal in its words', async () => {
    const { q, sent, settle } = open({
      me: me({ fixed_offer: offer({ buy_only: true, left: 3, quantity: 3, price: 35 }) }),
      post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: "There's only 1 left." } })),
    });
    expect(q('fixed-offer-line')!.textContent).toBe('Fern131 is offering them to you for $35 each, with 3 to sell.');
    q('fixed-accept')!.click();
    await settle();
    (document.querySelector('[aria-label="One more"]') as HTMLButtonElement).click();
    await settle();
    expect(q('fixed-qty')!.textContent).toBe('2');
    q('fixed-accept-yes')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'accept', quantity: 2 });
    expect(document.body.textContent).toContain("There's only 1 left.");
  });

  it('says where it\'s up to once it\'s answered, sold, withdrawn or ended', async () => {
    for (const [o, want] of [[{ mine: 'accepted', status: 'sold', invoice_id: 'inv-2' }, FIXED_OFFER_BUY.accepted], [{ status: 'sold' }, FIXED_OFFER_BUY.sold],
      [{ status: 'withdrawn' }, FIXED_OFFER_BUY.withdrawn], [{ status: 'ended' }, FIXED_OFFER_BUY.ended], [{ mine: 'declined' }, FIXED_OFFER_BUY.declined]] as const) {
      TestBed.resetTestingModule();
      const { q } = open({ me: me({ fixed_offer: offer(o as Partial<FixedOfferView>) }) });
      expect(q('fixed-offer-done')!.textContent).toBe(want);
      expect(q('fixed-accept')).toBeNull();
      if ('invoice_id' in o) expect(q('fixed-offer-purchase')).not.toBeNull();
    }
  });

  it('lets a member who bid or watched ask the seller for one, once', async () => {
    const { q, sent, settle } = open({ me: me({ fixed_offer: null, fixed_ask: { can: true, asked: false } }) });
    expect(q('fixed-ask')!.textContent).toContain(FIXED_OFFER_BUY.askLine);
    q('fixed-ask-btn')!.click();
    await settle();
    expect(sent[0]).toEqual({ lotId: 901, op: 'ask' });
    TestBed.resetTestingModule();
    const again = open({ me: me({ fixed_offer: null, fixed_ask: { can: false, asked: true } }) });
    expect(again.q('fixed-asked')!.textContent).toBe(FIXED_OFFER_BUY.asked);
    expect(again.q('fixed-ask-btn')).toBeNull();
    TestBed.resetTestingModule();
    expect(open({ me: me({ fixed_offer: null, fixed_ask: { can: false, asked: false } }) }).q('fixed-ask')).toBeNull();
  });
});
