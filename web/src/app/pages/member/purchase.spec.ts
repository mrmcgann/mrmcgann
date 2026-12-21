import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { PurchasePage } from './purchase';

const wait = () => new Promise((r) => setTimeout(r, 0));

/** A purchase paid for and being sent (GET /api/purchases/{id}, as tests/fixtures/api/purchase-shipping.json has it), with
 *  where sending it is up to (migration 95). */
const purchase = (contacts: Record<string, unknown>) => ({
  purchase: { id: 'inv-9', ref: 'TB-9', lot_id: 10900, status: 'paid', price: 289, total: 304, due_at: null, created_at: '2026-12-18T02:00:00Z',
    buyer_says_paid_at: null, cancel_reason: null, pay_method: 'direct', quantity: 1, unit_price: 289 },
  lot: { title: 'Bosch alternator 12V 90A', gst_status: 'inc' },
  contacts: { invoice: 'inv-9', ref: 'TB-9', lot: 10900, title: 'Bosch alternator 12V 90A', price: 289, status: 'paid', role: 'buyer',
    seller: { name: 'Tia Template', company: 'Tia Parts Pty Ltd', mobile: '0491570110', email: 'tia@x.example' }, pay: null, pickup: null,
    delivery: { key: 'ship:0', kind: 'ship', label: 'Courier Australia-wide', cost: 15 }, shipping: 15, total: 304,
    ship_to: { name: 'Bea Buyer', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' }, send_by: '2026-12-21', ...contacts },
  feedback: null,
});

async function open(contacts: Record<string, unknown>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'inv-9' }) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => null } },
      { provide: Api, useValue: { get: () => of(purchase(contacts)), post: () => of({}) } },
    ],
  });
  const f = TestBed.createComponent(PurchasePage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
}

describe('Your purchase: sending it on time (migration 95)', () => {
  it('says when the seller sends it, and on the day', async () => {
    let q = await open({ send_state: 'due' });
    expect(q('delivery-send-by')!.textContent).toBe('The seller sends it by Monday 21 December.');
    TestBed.resetTestingModule();
    q = await open({ send_state: 'today' });
    expect(q('delivery-send-by')!.textContent).toBe('The seller sends it today, Monday 21 December.');
    expect(q('delivery-late-contact')).toBeNull();
  });

  it('once it\'s late: ask the seller first, then tell us', async () => {
    const q = await open({ send_state: 'late' });
    expect(q('delivery-send-by')!.textContent).toContain("It was due to be sent by Monday 21 December and isn't marked as sent yet. Ask the seller first; if you can't sort it out, tell us.");
    expect(q('delivery-send-by')!.className).toContain('bad');
    expect(q('delivery-late-contact')!.textContent).toBe('Contact us');
    expect(q('delivery-late-contact')!.getAttribute('href')).toBe('/contact');
  });

  it('once it\'s sent, how it was sent instead', async () => {
    const q = await open({ send_state: 'sent', sent_at: '2026-12-21T01:00:00Z', sent_courier: 'Australia Post', sent_number: '33ABC1234' });
    expect(q('delivery-send-by')).toBeNull();
    expect(q('delivery-sent')!.textContent).toContain('Tracking number: 33ABC1234 (Australia Post).');
  });
});
