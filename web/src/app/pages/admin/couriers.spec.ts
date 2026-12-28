import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { booking } from '../../../testing/courier';
import { AdminCouriersPage, type CouriersAdmin } from './couriers';

const wait = () => new Promise((r) => setTimeout(r, 0));
const row = { id: 12, ref: 'CB-00012', route: 'Eagle Farm QLD to Paddington QLD', contents: 'Brake calipers', carrier: 'Swift Couriers', status: 'booked', state: 'booked', day: '2027-01-05', price: 13.5, cost: 12, trouble: 'missed', trouble_note: "The courier hasn't scanned it since it was due to be picked up on Tuesday 5 January.",
  problem: null, at: '2027-01-04T00:10:00Z', user: 'u1', who: 'Cass Carter' };
const page = (o: Partial<CouriersAdmin> = {}): CouriersAdmin => ({
  on: true, why_off: null, wanted: true, percent: 10, least: 1.5, mark: { supplier: 'Sample couriers' }, examples: [{ cost: 10, price: 11.5 }, { cost: 50, price: 55 }],
  months: [{ month: '2027-01', n: 3, paid: 40.45, cost: 35.5, back: 1 }], counts: { trouble: 1, waiting: 1, way: 2, all: 6 }, bookings: [row], ...o,
});

async function open(d: CouriersAdmin | object, o: { query?: Record<string, string>; roles?: string[]; post?: (path: string, body: Record<string, unknown>) => unknown } = {}) {
  const sent: unknown[] = [], asked: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap(o.query ?? {})), snapshot: {} } },
      { provide: Api, useValue: { get: (path: string, params?: unknown) => { asked.push([path, params]); return of(d); }, post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return o.post ? o.post(path, body) : of({ note: 'Saved.' }); } } }],
  });
  TestBed.inject(Staff).roles.set((o.roles ?? ['owner']) as never);
  const f = TestBed.createComponent(AdminCouriersPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement, q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { sent, asked, settle, q, type: (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); }, press: async (id: string) => { q(id)!.click(); await settle(); } };
}

describe('Couriers, our team\'s page (migration 162)', () => {
  it('says whether they\'re on, what goes on top and makes, and which bookings need a hand', async () => {
    const x = await open(page());
    expect(x.asked[0]).toEqual(['/api/admin/couriers', { show: 'trouble' }]);
    expect(x.q('couriers-on')!.textContent).toBe('On');
    expect([...x.q('couriers-examples')!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent))).toEqual([['$10', '$11.50', '$1.50'], ['$50', '$55', '$5']]);
    expect([...x.q('couriers-months')!.querySelectorAll('tbody td')].map((c) => c.textContent)).toEqual(['January 2027', '3', '$40.45', '$35.50', '$4.95', '1']);
    expect(x.q('couriers-tab-way')!.textContent).toBe('On the way (3)');
    expect(x.q('couriers-row-12')!.textContent).toContain("The courier hasn't scanned it");
    x.type('couriers-percent', '12.5');
    await x.press('couriers-save');
    expect(x.sent).toEqual([['/api/admin/courier-settings', { percent: '12.5', least: '1.5' }]]);
    expect(x.q('couriers-said')!.textContent).toBe('Saved.');
  });

  it('says why they\'re off, turns them off and on, and says what\'s wrong with a number', async () => {
    const x = await open(page({ on: false, why_off: { why: 'team' }, wanted: false }), { post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Enter from 7 to 50 per cent: any less, and a card payment can cost us more than we make.' } })) });
    expect(x.q('couriers-why')!.textContent).toBe('Turned off by our team. The ones already booked carry on.');
    expect(x.q('couriers-switch')!.textContent).toBe('Turn on');
    await x.press('couriers-switch');
    expect(x.sent).toEqual([['/api/admin/courier-settings', { on: true }]]);
    expect(x.q('couriers-said')!.textContent).toBe('Enter from 7 to 50 per cent: any less, and a card payment can cost us more than we make.');
  });

  it('support deals with bookings, and leaves what goes on top to finance', async () => {
    const x = await open(page(), { roles: ['support'] });
    expect(x.q('couriers-save')).toBeNull();
    expect(x.q('couriers-switch')).toBeNull();
    expect((x.q('couriers-percent') as HTMLInputElement).disabled).toBe(true);
  });

  it('one booking: what it cost us, what\'s wrong, and an extra charge to pass on or not', async () => {
    const one = { ...booking({ extra: 0 }), user: 'u1', who: 'Cass Carter', cost: 12, charged: 63.4, supplier: 'Sample couriers', reference: 'T-1', checked_at: null, trouble: 'extra', trouble_note: 'The courier has charged $63.40 more. It weighed 24 kg, not 5.', dealt_at: null, dealt_note: null, dealt_by: null,
      refund: { amount: 13.5, refunded: 0, left: 13.5 } };
    const x = await open(one, { query: { id: '12' }, post: () => of({ courier: one, note: "Passed on. The member's been told." }) });
    expect(x.asked[0]).toEqual(['/api/admin/couriers/12', undefined]);
    const facts = x.q('courier-one')!.textContent!;
    for (const t of ['They paid$13.50', 'The courier charges us$12', "Extra the courier's charged us$63.40", 'With the courier companySample couriers, T-1']) expect(facts).toContain(t);
    expect(x.q('courier-one-trouble')!.textContent).toContain('An extra charge to decide');
    for (const id of ['courier-dealt', 'courier-extra', 'courier-waive', 'courier-refund']) expect(x.q(id)).not.toBeNull();
    await x.press('courier-extra');
    const i = x.q('courier-extra-open')!.querySelector('input')!;
    i.value = 'It weighed 24 kg, not 5'; i.dispatchEvent(new Event('input'));
    x.q('courier-extra-open')!.querySelector<HTMLButtonElement>('button.btn')!.click();
    await x.settle();
    expect(x.sent).toEqual([['/api/admin/courier', { bookingId: 12, do: 'extra', note: 'It weighed 24 kg, not 5' }]]);
    expect(x.q('couriers-said')!.textContent).toBe("Passed on. The member's been told.");
  });
});
