import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import type { CourierBooking } from '@/lib/courier';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { booking } from '../../../testing/courier';
import { CourierPage } from './courier';
import { CouriersPage } from './couriers';

const wait = () => new Promise((r) => setTimeout(r, 0));
const session = { member: async () => true, me: signal(null), profile: signal(null), signedIn: signal(true) };

async function list(o: { query?: Record<string, string>; couriers?: CourierBooking[]; on?: boolean; confirm?: () => Observable<unknown> } = {}) {
  const sent: unknown[] = [], went: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(o.query ?? {}) } } },
      { provide: Session, useValue: session },
      { provide: Api, useValue: { get: () => of({ on: o.on ?? true, couriers: o.couriers ?? [booking()] }), post: (path: string, body: unknown) => { sent.push([path, body]); return (o.confirm ?? (() => of({ ok: true, paid: true, courier: { id: 12 } })))(); } } },
    ],
  });
  TestBed.inject(Router).navigate = (async (to: unknown) => { went.push(to); return true; }) as Router['navigate'];
  const f = TestBed.createComponent(CouriersPage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return { sent, went, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('The couriers they\'ve booked (migration 162)', () => {
  it('each with where it is and what it cost, opened on its own page', async () => {
    const { q } = await list({ couriers: [booking(), booking({ id: 9, status: 'delivered', title: 'Delivered', tone: 'good', price: 21.45 })] });
    expect(q('courier-12')!.getAttribute('href')).toBe('/account/couriers/12');
    expect(q('courier-12')!.textContent).toContain('Eagle Farm QLD to Paddington QLD, Swift Couriers');
    expect(q('courier-9')!.textContent).toContain('$21.45');
    expect(q('courier-9')!.textContent).toContain('Delivered');
    expect(q('couriers-new')!.getAttribute('href')).toBe('/account/couriers/new');
  });

  it('none yet, or none to be had right now', async () => {
    let x = await list({ couriers: [] });
    expect(x.q('couriers-none')!.textContent).toContain("You haven't booked a courier yet.");
    TestBed.resetTestingModule();
    x = await list({ on: false });
    expect(x.q('couriers-new')).toBeNull();
    expect(x.q('couriers-off')!.textContent).toBe("Couriers can't be booked right now.");
    expect(x.q('courier-12')).not.toBeNull();
  });

  it('back from paying on Stripe\'s page: confirmed, and the booking opened; one that didn\'t go through is said', async () => {
    let x = await list({ query: { service: '41', session: 'cs_test_1' } });
    expect(x.sent).toEqual([['/api/services/confirm', { sessionId: 'cs_test_1' }]]);
    expect(x.went).toEqual([['/account/couriers', 12]]);
    TestBed.resetTestingModule();
    x = await list({ query: { service: '41', payment_intent: 'pi_9' }, confirm: () => throwError(() => new HttpErrorResponse({ status: 409, error: { error: "That payment hasn't gone through. Your card hasn't been charged." } })) });
    expect(x.q('couriers-error')!.textContent).toBe("That payment hasn't gone through. Your card hasn't been charged.");
    expect(x.q('courier-12')).not.toBeNull();
  });
});

async function one(answers: (CourierBooking | HttpErrorResponse)[], post?: (body: Record<string, unknown>) => Observable<unknown>, id = '12') {
  const sent: unknown[] = [];
  let at = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }) } } },
      { provide: Session, useValue: session },
      { provide: Api, useValue: {
        get: () => { const a = answers[Math.min(at++, answers.length - 1)]; return a instanceof HttpErrorResponse ? throwError(() => a) : of(a); },
        post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return post!(body); },
      } },
    ],
  });
  const f = TestBed.createComponent(CourierPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await vi.advanceTimersByTimeAsync(0); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement, q = (k: string) => el.querySelector(`[data-testid="${k}"]`) as HTMLElement | null;
  return { sent, settle, q, asked: () => at, press: async (k: string) => { q(k)!.click(); await settle(); }, later: async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); f.detectChanges(); await settle(); } };
}

describe('One courier booking (migration 162)', () => {
  afterEach(() => vi.useRealTimers());

  it('while it\'s being booked it looks again by itself, then says what to do now', async () => {
    vi.useFakeTimers();
    const x = await one([booking({ status: 'waiting', state: 'waiting', title: 'Booking your courier', line: "We're booking it with Swift Couriers now.", number: null, label: false, can_ask: false }), booking()]);
    expect(x.q('courier-now')!.textContent).toBe("Booking your courierWe're booking it with Swift Couriers now.");
    expect(x.q('courier-todo')).toBeNull();
    await x.later(2_600);
    expect(x.q('courier-now')!.textContent).toContain('Courier booked');
    expect(x.q('courier-number')!.textContent).toBe('SW123456');
    expect([...x.q('courier-todo')!.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Pack it so nothing moves inside, and tape every seam.', 'Print the label and stick it on the biggest side, where it can be scanned.',
      "Leave it where the driver can find it on Tuesday 5 January, between 9am and 5pm. You don't have to be home."]);
    expect(x.q('courier-label')).not.toBeNull();
    const facts = [...x.q('courier-facts')!.querySelectorAll('dt')].map((d) => `${d.textContent}: ${d.nextElementSibling!.textContent}`);
    expect(facts).toEqual(['Pick-up: Tuesday 5 January, between 9am and 5pm', 'From: Cass Carter, 12 Sample Street, Eagle Farm QLD 4009', 'To: Bo Carter, 7 Example St, Paddington QLD 4064', "What's in it: Brake calipers", 'Parcel: Box, 40 × 30 × 20 cm, 5 kg',
      "At the door: Left somewhere safe if nobody's home", 'You paid: $13.50']);
    expect(x.q('courier-invoice')!.getAttribute('href')).toBe('/api/services/41/invoice');
    const asked = x.asked();
    await x.later(60_000);
    expect(x.asked()).toBe(asked);
  });

  it('one nobody came for says so, and what to do with it', async () => {
    vi.useFakeTimers();
    const x = await one([booking({ missed: true, line: "Swift Couriers was due to pick it up on Tuesday 5 January, and hasn't scanned it yet." })]);
    expect(x.q('courier-now')!.textContent).toContain("hasn't scanned it yet.");
    expect(x.q('courier-todo')!.textContent).toContain("Still got it? Leave it out for the driver, and tell us below: we'll ask the courier where they are.");
    expect(x.q('courier-todo')!.textContent).not.toContain('Leave it where the driver can find it on');
  });

  it('no label to print: its number is written on it', async () => {
    vi.useFakeTimers();
    const x = await one([booking({ print: false, label: false })]);
    expect(x.q('courier-todo')!.textContent).toContain('Write SW123456 on the biggest side, in letters the driver can read.');
    expect(x.q('courier-label')).toBeNull();
  });

  it('cancelled, asked on the page first', async () => {
    vi.useFakeTimers();
    const x = await one([booking()], () => of(booking({ status: 'cancelled', title: 'Cancelled', line: 'You cancelled the courier. What you paid is going back the way you paid it.', tone: 'off', can_cancel: false, can_ask: false, label: false, sale: { id: 41, ref: 'VS-00041', how: 'balance', status: 'refunded' } })));
    await x.press('courier-cancel');
    expect(x.q('courier-cancel-ask')!.textContent).toContain('What you paid goes back the way you paid it.');
    await x.press('courier-cancel-yes');
    expect(x.sent).toEqual([['/api/couriers/12', { op: 'cancel' }]]);
    expect(x.q('courier-now')!.textContent).toContain('Cancelled');
    expect(x.q('courier-refunded')!.textContent).toBe('Refunded');
    expect(x.q('courier-cancel')).toBeNull();
  });

  it('something\'s wrong with it: said to our team, who say what they did', async () => {
    vi.useFakeTimers();
    const x = await one([booking()], () => of(booking({ asked: "The courier didn't come: I waited in all day.", can_ask: false })));
    await x.press('courier-help');
    await x.press('courier-why-missed');
    const n = x.q('courier-help-note') as HTMLTextAreaElement;
    n.value = 'I waited in all day.'; n.dispatchEvent(new Event('input'));
    await x.press('courier-help-go');
    expect(x.sent).toEqual([['/api/couriers/12', { op: 'help', reason: 'missed', note: 'I waited in all day.' }]]);
    expect(x.q('courier-asked')!.textContent).toBe("You told us: The courier didn't come: I waited in all day. We're looking into it.");
    TestBed.resetTestingModule();
    const y = await one([booking({ answer: "The courier never came, so it's free" })]);
    expect(y.q('courier-answer')!.textContent).toBe("Our team said: The courier never came, so it's free.");
  });

  it('the other side of the sale sees where it is, and never what it cost; one that isn\'t theirs isn\'t found', async () => {
    vi.useFakeTimers();
    let x = await one([booking({ mine: false, status: 'collected', state: 'moving', title: 'On its way', tone: 'good', price: undefined, from: undefined, to: undefined, sale: undefined, invoice: undefined, label: false, can_cancel: undefined, can_ask: undefined,
      events: [{ at: '2027-01-05T01:00:00Z', what: 'Picked up' }] })]);
    expect(x.q('courier-events')!.textContent).toContain('Picked up');
    expect(x.q('courier-facts')!.textContent).not.toContain('You paid');
    expect(x.q('courier-todo')).toBeNull();
    expect(x.q('courier-cancel')).toBeNull();
    TestBed.resetTestingModule();
    x = await one([new HttpErrorResponse({ status: 404, error: { error: "We couldn't find that booking." } })]);
    expect(x.q('courier-missing')!.textContent).toBe("We couldn't find that booking.");
    TestBed.resetTestingModule();
    x = await one([booking()], undefined, 'new-ish');
    expect(x.q('courier-missing')).not.toBeNull();
    expect(x.asked()).toBe(0);
  });
});
