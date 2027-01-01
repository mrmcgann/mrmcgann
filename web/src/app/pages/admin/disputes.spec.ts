import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DISPUTES_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminDisputesPage } from './disputes';
import type { DisputeView } from '../member/dispute';
import { Staff } from '../../core/staff';

/** the roles the page is opened with (staff roles, migration 128) */
let staffRoles: string[] = ['owner'];

const wait = () => new Promise((r) => setTimeout(r, 0));
const row = {
  id: 41, reason: 'not_arrived', status: 'open', outcome: null, created_at: '2026-12-22T00:10:00Z', closed_at: null, invoice_id: 'inv-7', lot_id: 10700,
  ref: 'TB-7', title: 'Narva LED work light 9in', buyer: { name: 'Bea Buyer', member: 'bea', mobile: null, email: 'bea@x.example' },
  seller: { name: 'Tia Template', company: 'Tia Parts Pty Ltd', member: 'tiaparts', mobile: '0491570110', email: 'tia@x.example' },
  last_role: 'buyer', last_at: '2026-12-22T00:10:00Z', messages: 1, review_by: '2026-12-31',
};
const view: DisputeView = {
  id: 41, invoice: 'inv-7', ref: 'TB-7', lot: 10700, title: 'Narva LED work light 9in', quantity: 1, reason: 'not_arrived', status: 'open', outcome: null,
  outcome_note: null, created_at: '2026-12-22T00:10:00Z', closed_at: null, closed_by: null, sale_cancelled: false, account_closed: false, role: 'staff',
  buyer: { name: 'Bea Buyer', company: null, member: 'bea', mobile: null, email: 'bea@x.example' },
  seller: { name: 'Tia Template', company: 'Tia Parts Pty Ltd', member: 'tiaparts', mobile: '0491570110', email: 'tia@x.example' },
  sale: { price: 60, unit_price: 60, shipping: 15, total: 75, delivery: 'Courier Australia-wide', kind: 'ship', status: 'paid', bought_at: '2026-12-10T00:00:00Z',
    paid_at: '2026-12-11T00:00:00Z', buyer_says_paid_at: null, send_by: '2026-12-18', sent_at: null, sent_courier: null, sent_number: null,
    cancelled_at: null, cancelled_by: null, seller_refunded_at: null },
  messages: [{ id: 1, role: 'buyer', to: 'both', body: 'Paid 11 days ago and nothing.', at: '2026-12-22T00:10:00Z', mine: false, pictures: [] },
    { id: 2, role: 'staff', to: 'seller', body: 'Please send the tracking number.', at: '2026-12-22T01:10:00Z', mine: true, pictures: [] }],
  can: { add: false, sorted: false }, review_by: '2026-12-31',
};

async function open(one: Record<string, unknown> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: (path: string) => (path === '/api/admin/disputes' ? of([row]) : of({ ...view, ...one })),
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of(path.endsWith('/show') ? { value: 'tia@x.example' } : { dispute: { closed: true } }); },
      },
    }],
  });
  // what their roles include (migration 128): an owner's, unless the test says otherwise
  TestBed.inject(Staff).roles.set(staffRoles);
  const f = TestBed.createComponent(AdminDisputesPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, sent, settle, f };
}

describe('AdminDisputesPage (migration 96)', () => {
  it('lists the open reports, who it waits on and by when to look', async () => {
    const { q } = await open();
    const r = q('dispute-row-41')!.textContent!;
    expect(r).toContain('Narva LED work light 9in');
    expect(r).toContain("It hasn't arrived");
    expect(r).toContain(DISPUTES_PAGE.waiting('buyer'));
    expect(r).toContain('Thursday 31 December');
    expect(r).toContain('Tia Parts Pty Ltd (Tia Template), tiaparts');
  });

  it('opens one with everything said (a message to the seller alone marked so), and closes it', async () => {
    const { q, el, sent, settle, f } = await open();
    await TestBed.inject(Router).navigateByUrl('/?d=41');
    await settle();
    expect(q('dispute-people')!.textContent).toContain('bea@x.example');
    expect(q('dispute-message-2')!.textContent).toContain('to the seller only');
    const outcome = q('dispute-outcome') as HTMLSelectElement;
    outcome.value = 'unresolved';
    outcome.dispatchEvent(new Event('change'));
    (q('dispute-close-account') as HTMLInputElement).click();
    f.detectChanges();
    (q('dispute-close-it') as HTMLButtonElement).click();
    await settle();
    const input = q('dispute-close-it-open')!.querySelector('input') as HTMLInputElement;
    input.value = 'The seller never answered us.';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    f.detectChanges();
    (Array.from(q('dispute-close-it-open')!.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/dispute', body: { disputeId: 41, do: 'close', outcome: 'unresolved', cancelSale: false, closeAccount: true, body: 'The seller never answered us.' } });
    expect(el.textContent).toContain(DISPUTES_PAGE.title);
  });

  it('offers closing the member\'s account only to trust & safety (migration 128)', async () => {
    staffRoles = ['support'];
    const { q, settle } = await open();
    await TestBed.inject(Router).navigateByUrl('/?d=41');
    await settle();
    expect(q('dispute-outcome')).not.toBeNull();
    expect(q('dispute-close-account')).toBeNull();
    staffRoles = ['owner'];
  });

  it("asks for how to reach either of them one at a time, by whose it is (migration 182)", async () => {
    const r = await open({ buyer_id: 'b-1', seller_id: 's-1', buyer: { ...view.buyer!, email: 'b•••@x.example' }, seller: { ...view.seller!, email: 't•••@x.example', mobile: '•••• ••• 110' } });
    await TestBed.inject(Router).navigate([], { queryParams: { d: 41 } });
    await r.settle();
    const people = r.q('dispute-people')!;
    expect(people.textContent).toContain('b•••@x.example');
    expect(people.querySelectorAll('button')).toHaveLength(3);
    (people.querySelectorAll('button')[2] as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/show', body: { about: 's-1', what: 'email', page: 'disputes/41' } }]);
    expect(people.textContent).toContain('tia@x.example');
  });
});
