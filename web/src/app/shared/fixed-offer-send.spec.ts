import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { FIXED_OFFER_SEND } from '@/lib/fixedOffers';
import { Api } from '../core/api';
import { FixedOfferSend, type FixedOfferBrief } from './fixed-offer-send';

const wait = () => new Promise((r) => setTimeout(r, 0));
const view = {
  can: true, problem: null, until: '2027-02-06T09:00:00Z', left: 1, state: 'QLD', method: 'auction',
  prices: { highest_bid: 200, buy_now: null, start: 40 }, bidders: [{ key: 'Kiad Nomlet', top: 200, highest: true }, { key: 'Oru Saltik', top: 150, highest: false }],
  watchers: 1, asks: 1,
};

function open(brief: FixedOfferBrief, o: { buyOnly?: boolean } = {}) {
  const posted: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [{
      provide: Api, useValue: {
        get: () => of(view),
        post: (_: string, body: Record<string, unknown>) => {
          posted.push(body);
          return of(body['op'] === 'check' ? { to: 3, title: 'A Fixed Price Offer on the Holden VN bonnet', body: 'Fern131 is offering you the Holden VN bonnet for $180, until …' } : {});
        },
      },
    }],
  });
  const fixture = TestBed.createComponent(FixedOfferSend);
  fixture.componentRef.setInput('lotId', 901);
  fixture.componentRef.setInput('brief', brief);
  fixture.componentRef.setInput('state', 'QLD');
  fixture.componentRef.setInput('buyOnly', !!o.buyOnly);
  let changed = 0;
  fixture.componentInstance.changed.subscribe(() => changed++);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { el, q, posted, settle, changed: () => changed };
}

describe('Sending a Fixed Price Offer', () => {
  it('opens with its bidders (names hidden) and the members watching ticked, the highest bid as the price, then checks and sends it', async () => {
    const { el, q, posted, settle, changed } = open({ can: true, reach: 3, asks: 1, offer: null });
    expect(q('fixed-asks-901')!.textContent).toBe('1 member asked you for one.');
    q('fixed-open-901')!.click();
    await settle();
    expect((q('fixed-price-901') as HTMLInputElement).value).toBe('200');
    expect((q('fixed-bidder-0-901') as HTMLInputElement).checked).toBe(true);
    expect(el.textContent).toContain('Bid $200, the highest bid');
    expect(el.textContent).toContain('Bid $150');
    expect(el.textContent).toContain(FIXED_OFFER_SEND.watcherOne);
    expect(el.textContent).toContain('You can send one until Sat 6th Feb, 7:00pm Brisbane time.');
    const price = q('fixed-price-901') as HTMLInputElement;
    price.value = '180';
    price.dispatchEvent(new Event('input'));
    (q('fixed-bidder-1-901') as HTMLInputElement).click();
    (q('fixed-days-7-901') as HTMLInputElement).click();
    await settle();
    q('fixed-check-901')!.click();
    await settle();
    expect(posted[0]).toEqual({ lotId: 901, op: 'check', price: 180, days: 7, quantity: 1, bidders: ['Kiad Nomlet'], watchers: true });
    expect(q('fixed-preview-901')!.textContent).toContain('A Fixed Price Offer on the Holden VN bonnet');
    expect(q('fixed-send-btn-901')!.textContent).toBe('Send it to 3 members');
    q('fixed-send-btn-901')!.click();
    await settle();
    expect(posted[1]).toMatchObject({ op: 'send', price: 180, days: 7 });
    expect(changed()).toBe(1);
  });

  it('refuses a price that isn\'t whole dollars before asking the server', async () => {
    const { q, posted, settle } = open({ can: true, reach: 3, asks: 0, offer: null });
    q('fixed-open-901')!.click();
    await settle();
    const price = q('fixed-price-901') as HTMLInputElement;
    price.value = '179.50';
    price.dispatchEvent(new Event('input'));
    q('fixed-check-901')!.click();
    await settle();
    expect(q('fixed-err-901')!.textContent).toBe('Give your price in whole dollars, from $1.');
    expect(posted.length).toBe(0);
  });

  it('shows how a sent offer is going, and withdraws it only once it\'s asked on the page', async () => {
    const { q, posted, settle } = open({ can: false, reach: null, asks: 0, offer: { id: 1, price: 180, quantity: 1, sold: 0, days: 3, sent_to: 2, sent_at: '2026-12-25T05:42:00Z',
      ends_at: '2026-12-28T05:42:00Z', status: 'open', closed_at: null, accepted: 0, declined: 1 } });
    expect(q('fixed-sent-line-901')!.textContent).toBe('Sent to 2 members: $180, until Mon 28th Dec, 3:42pm Brisbane time.');
    expect(q('fixed-progress-901')!.textContent).toBe('1 said no thanks.');
    q('fixed-withdraw-901')!.click();
    await settle();
    expect(posted.length).toBe(0);
    q('fixed-withdraw-yes-901')!.click();
    await settle();
    expect(posted[0]).toEqual({ lotId: 901, op: 'withdraw' });
  });

  it('shows nothing for a listing nobody bid on or watched', () => {
    expect(open({ can: true, reach: 0, asks: 0, offer: null }).el.textContent!.trim()).toBe('');
    TestBed.resetTestingModule();
    expect(open({ can: false, reach: null, asks: 0, offer: null }).el.textContent!.trim()).toBe('');
  });
});
