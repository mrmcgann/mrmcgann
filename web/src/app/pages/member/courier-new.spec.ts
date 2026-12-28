import { beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of, throwError, type Observable } from 'rxjs';
import type { CourierForm } from '@/lib/courier';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { CourierNew } from './courier-new';

const wait = () => new Promise((r) => setTimeout(r, 0));
const SALE = '11111111-2222-4333-8444-555555555555';
const FORM: CourierForm & { on: boolean } = {
  on: true, role: 'seller', invoice: SALE, ref: 'TB-00031', title: 'Brembo brake calipers, front pair', lot: 7, parts: true, authenticated: true,
  from: { name: 'Cass Carter', line1: '12 Sample Street', suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', phone: '0491570156', business: false },
  to: { name: 'Bo Carter', line1: '7 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064', phone: '0491570157', business: false },
  parcel: { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 }, contents: 'Brembo brake calipers, front pair', paid: 14, free: false, later: false, why: null,
};
const option = (key: string, price: number, o: object = {}) => ({ key, carrier: key === 'swift' ? 'Swift Couriers' : 'Slow & Sons', service: null, price, days: [1, 2], signed: false, print: true, eta: '1–2 business days', door: "Left somewhere safe if nobody's home",
  pickup: [{ day: '2027-01-05', label: 'Tuesday 5 January' }, { day: '2027-01-06', label: 'Wednesday 6 January' }], when: 'between 9am and 5pm', ...o });
const PRICES = { quote: 'q1', role: 'seller', from: FORM.from, to: FORM.to, parcel: FORM.parcel, until: '2027-01-04T03:00:00Z', options: [option('slow', 11), option('swift', 20.24, { print: false, signed: true, door: 'Someone has to be there to sign for it', pickup: [{ day: '2027-01-06', label: 'Wednesday 6 January' }] })] };

async function open(o: { form?: object; sale?: string | null; get?: () => Observable<unknown>; post?: (path: string, body: Record<string, unknown>) => Observable<unknown> } = {}) {
  const sent: [string, Record<string, unknown>][] = [], asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(o.sale === null ? {} : { sale: o.sale ?? SALE }) } } },
      { provide: Session, useValue: { member: async () => true, me: signal(null), signedIn: signal(true) } },
      { provide: Api, useValue: {
        get: (path: string) => { asked.push(path); return path.startsWith('/api/couriers/form') ? (o.get ?? (() => of({ ...FORM, ...o.form })))() : of(path === '/api/app/config' ? { balance: { minTopup: 10 } } : { balance: 80, cards: [], ready: true }); },
        post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return o.post ? o.post(path, body) : of(path === '/api/couriers/prices' ? PRICES : { ok: true, paid: true, sale: { id: 41 }, courier: { id: 12 } }); },
      } },
    ],
  });
  const went: unknown[] = [];
  TestBed.inject(Router).navigate = (async (to: unknown) => { went.push(to); return true; }) as Router['navigate'];
  const f = TestBed.createComponent(CourierNew);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement, q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = async (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input')); await settle(); };
  const tick = async (id: string) => { const i = q(id) as HTMLInputElement; i.checked = true; i.dispatchEvent(new Event('change')); await settle(); };
  return { f, sent, asked, went, settle, q, type, tick, press: async (id: string) => { q(id)!.click(); await settle(); } };
}

describe('Booking a courier (migration 162)', () => {
  beforeEach(() => sessionStorage.clear());

  it('a seller sends a sale: their buyer\'s address as it was given, the prices against what the buyer paid, then paid for and booked', async () => {
    const x = await open();
    expect(x.asked[0]).toBe(`/api/couriers/form?invoice=${SALE}`);
    expect(x.q('courier-lede')!.textContent).toBe('Send your buyer the Brembo brake calipers, front pair. The courier picks it up from your door.');
    expect(x.q('courier-to-fixed')!.textContent).toContain('7 Example St');
    expect(x.q('to-line1')).toBeNull();
    expect((x.q('from-line1') as HTMLInputElement).value).toBe('12 Sample Street');
    await x.press('courier-see');
    expect(x.sent[0]).toEqual(['/api/couriers/prices', { invoice: SALE, from: { suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', business: false }, to: { suburb: 'Paddington', state: 'QLD', postcode: '4064', business: false },
      parcel: { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 } }]);
    expect(x.q('courier-paid')!.textContent).toBe('Your buyer paid you $14 for shipping.');
    expect(x.q('over-slow')).toBeNull();
    expect(x.q('over-swift')!.textContent).toBe('$6.24 more than your buyer paid you for shipping.');
    // what's still to do is said before anything's paid
    await x.press('service-pay');
    expect(x.q('service-error')!.textContent).toBe("Tick that its size and weight are right, and that nothing couriers won't carry is in it.");
    expect(x.sent).toHaveLength(1);
    expect(x.q('courier-hours')!.textContent).toBe("They come between 9am and 5pm. Have it packed and out by the start of that time. You don't have to be home.");
    await x.type('courier-day', '2027-01-06');
    await x.type('courier-note', 'By the roller door');
    await x.tick('courier-agree');
    await x.press('service-pay');
    expect(x.sent[1]).toEqual(['/api/services', { kind: 'courier', method: 'balance', booking: {
      quote: 'q1', option: 'slow', day: '2027-01-06', agree: true, contents: 'Brembo brake calipers, front pair', note: 'By the roller door',
      from: { name: 'Cass Carter', company: null, line1: '12 Sample Street', line2: null, phone: '0491570156' }, to: { name: 'Bo Carter', company: null, line1: '7 Example St', line2: null, phone: '0491570157' } } }]);
    expect(x.went).toEqual([['/account/couriers', 12]]);
  });

  it('another courier keeps the day when it picks up then too, and says whether there\'s a label to print', async () => {
    const x = await open();
    await x.press('courier-see');
    (x.q('option-swift') as HTMLInputElement).dispatchEvent(new Event('change'));
    await x.settle();
    expect((x.q('courier-day') as HTMLSelectElement).value).toBe('2027-01-06');
    expect(x.q('courier-options')!.textContent).toContain('No printer needed');
    expect(x.q('service-pay')!.textContent).toBe('Pay $20.24');
  });

  it('changing the parcel takes the prices away', async () => {
    const x = await open();
    await x.press('courier-see');
    expect(x.q('courier-options')).not.toBeNull();
    await x.type('parcel-weight', '9');
    expect(x.q('courier-options')).toBeNull();
    expect(x.q('courier-stale')!.textContent).toBe("Something's changed, so get the prices again.");
    await x.type('parcel-weight', 'heavy');
    await x.press('courier-see');
    expect(x.q('courier-error')!.textContent).toBe('Enter its weight in kilograms.');
    expect(x.sent).toHaveLength(1);
  });

  it('prices that come back for what it was before it changed are never shown', async () => {
    const answers = new Subject<unknown>();
    const x = await open({ post: () => answers });
    await x.press('courier-see');
    await x.type('parcel-weight', '9');
    answers.next(PRICES);
    answers.complete();
    await x.settle();
    expect(x.q('courier-options')).toBeNull();
    expect(x.q('courier-stale')!.textContent).toBe("Something's changed, so get the prices again.");
  });

  it('before the buyer\'s paid, a seller who said they\'d send the cost sends it from here', async () => {
    const x = await open({ form: { why: 'unpaid', later: true, paid: null } });
    expect(x.q('courier-unpaid')).not.toBeNull();
    await x.press('courier-see');
    expect(x.q('service-pay')).toBeNull();
    expect(x.q('courier-send-cost')!.textContent).toBe('Tell your buyer shipping is $11');
    await x.press('courier-send-cost');
    expect(x.sent[1]).toEqual(['/api/seller/sale', { action: 'shipping', invoiceId: SALE, amount: 11, note: '' }]);
    expect(x.q('courier-cost-sent')!.textContent).toBe("Done. We've told your buyer to pay you $11 for shipping, with the price.");
  });

  it('a buyer sends one to the seller, and says the street when the listing never did', async () => {
    const x = await open({ form: { role: 'buyer', paid: undefined, from: { name: 'Cass Carter', suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', phone: '0491570156', business: false } } });
    expect(x.q('courier-lede')!.textContent).toBe('Have the Brembo brake calipers, front pair picked up from the seller and brought to you.');
    expect(x.q('courier-from-fixed')!.textContent).toContain('Eagle Farm QLD 4009');
    expect(x.q('from-name')).toBeNull();
    await x.press('courier-see');
    // it's the seller who packs it and puts it out
    expect(x.q('courier-hours')!.textContent).toBe("They come between 9am and 5pm. The seller packs it and has it out by the start of that time, so agree the day with them first. Once it's booked, we tell them when it's coming and what to put on it.");
    expect(x.q('courier-agree')!.closest('label')!.textContent).toContain("I've checked with the seller: it'll be packed in what I've said");
    await x.tick('courier-agree');
    await x.press('service-pay');
    expect(x.q('service-error')!.textContent).toBe('Add the street address for the pick-up.');
    await x.type('from-line1', '9 Told St');
    await x.press('service-pay');
    expect((x.sent.at(-1)![1] as { booking: { from: object } }).booking.from).toEqual({ name: 'Cass Carter', company: null, line1: '9 Told St', line2: null, phone: '0491570156' });
  });

  it('anything else, with no sale; what they\'ve typed is there when they come back from topping up', async () => {
    let x = await open({ sale: null, form: { role: 'other', title: undefined, to: null, parcel: null, contents: undefined } });
    expect(x.asked[0]).toBe('/api/couriers/form');
    for (const [k, v] of [['to-name', 'Pat Lee'], ['to-line1', '1 High St'], ['to-suburb', 'Dubbo'], ['to-state', 'NSW'], ['to-postcode', '2830'], ['parcel-length', '30'], ['courier-contents', 'A seat cover']]) await x.type(k, v);
    x.f.componentInstance.keep();
    TestBed.resetTestingModule();
    x = await open({ sale: null, form: { role: 'other', title: undefined, to: null, parcel: null, contents: undefined } });
    expect((x.q('to-suburb') as HTMLInputElement).value).toBe('Dubbo');
    expect((x.q('to-state') as HTMLSelectElement).value).toBe('NSW');
    expect((x.q('courier-contents') as HTMLInputElement).value).toBe('A seat cover');
    TestBed.resetTestingModule();
    // another sale's form is its own
    x = await open();
    expect((x.q('courier-contents') as HTMLInputElement).value).toBe('Brembo brake calipers, front pair');
  });

  it('says one\'s booked already, that they\'re off, that they need to be authenticated first, or that the sale isn\'t found', async () => {
    let x = await open({ form: { why: 'booked', booking: 12 } });
    expect(x.q('courier-booked')!.querySelector('a')!.getAttribute('href')).toBe('/account/couriers/12');
    expect(x.q('courier-see')).toBeNull();
    TestBed.resetTestingModule();
    x = await open({ form: { on: false } });
    expect(x.q('courier-off')!.textContent).toBe("Couriers can't be booked right now.");
    TestBed.resetTestingModule();
    x = await open({ form: { authenticated: false } });
    expect(x.q('courier-authenticate')!.textContent).toContain('top up your balance with $10 or more first.');
    await x.press('courier-see');
    expect(x.q('service-pay')).toBeNull();
    TestBed.resetTestingModule();
    x = await open({ get: () => throwError(() => new HttpErrorResponse({ status: 404, error: { error: "We couldn't find that sale." } })) });
    expect(x.q('courier-failed')!.textContent).toBe("We couldn't find that sale.");
  });
});
