import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { DisputeNewPage } from './dispute-new';
import { DisputePage, type DisputeView } from './dispute';

const wait = () => new Promise((r) => setTimeout(r, 0));
const session = { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => null } };

/** dispute_reasons() for a purchase paid for 3 days ago. */
const reasons = {
  invoice: 'inv-7', ref: 'TB-7', lot: 10700, title: 'Narva LED work light 9in', quantity: 1, status: 'paid', open: null,
  reasons: [
    { key: 'not_arrived', problem: "from Tuesday 29 December, 7 days after you paid, if it hasn't arrived" }, { key: 'not_as_described', problem: null },
    { key: 'faulty', problem: null }, { key: 'cant_arrange', problem: null }, { key: 'no_refund', problem: "that's for a sale that's been cancelled" }, { key: 'other', problem: null },
  ],
};

async function form(posted: unknown[] = []) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), session,
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'inv-7' }) } } },
      { provide: Api, useValue: { get: () => of(reasons), post: (path: string, body: unknown) => { posted.push([path, body]); return of({ id: 41, pictures: null }); } } },
    ],
  });
  const f = TestBed.createComponent(DisputeNewPage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return Object.assign((id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, { fixture: f });
}

/** dispute_view() as the buyer: their report, and the seller's answer with a picture. */
const view = (over: Partial<DisputeView> = {}): DisputeView => ({
  id: 41, invoice: 'inv-7', ref: 'TB-7', lot: 10700, title: 'Narva LED work light 9in', quantity: 1, reason: 'faulty', status: 'open', outcome: null,
  outcome_note: null, created_at: '2026-12-22T00:10:00Z', closed_at: null, closed_by: null, sale_cancelled: false, account_closed: null, role: 'buyer',
  buyer: null, seller: { name: 'Tia Template', company: null, member: 'tiaparts', mobile: '0491570110', email: 'tia@x.example' },
  sale: { price: 60, unit_price: 60, shipping: 15, total: 75, delivery: 'Courier Australia-wide', kind: 'ship', status: 'paid', bought_at: '2026-12-18T00:00:00Z',
    paid_at: '2026-12-19T00:00:00Z', buyer_says_paid_at: null, send_by: '2026-12-28', sent_at: null, sent_courier: null, sent_number: null,
    cancelled_at: null, cancelled_by: null, seller_refunded_at: null },
  messages: [
    { id: 1, role: 'buyer', to: 'both', body: 'The clip snapped on first use.', at: '2026-12-22T00:10:00Z', mine: true, pictures: [] },
    { id: 2, role: 'seller', to: 'both', body: 'Sorry, sending a new one today.', at: '2026-12-22T03:05:00Z', mine: false, pictures: [{ id: 9, width: 640, height: 480 }] },
  ],
  can: { add: true, sorted: true }, review_by: '2026-12-31', ...over,
});

async function page(v: DisputeView, posted: unknown[] = []) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), session,
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '41' }), queryParamMap: convertToParamMap({}) } } },
      { provide: Api, useValue: { get: () => of(v), post: (path: string, body: unknown) => { posted.push([path, body]); return of({ ok: true }); } } },
    ],
  });
  const f = TestBed.createComponent(DisputePage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return Object.assign((id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, { fixture: f, el });
}

describe('Filing a dispute report (migration 96)', () => {
  it('shows each reason, with when the closed ones open', async () => {
    const q = await form();
    expect(q('dispute-reason-faulty')!.textContent).toContain("It's faulty");
    expect((q('dispute-reason-not_arrived')!.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(q('dispute-reason-not_arrived')!.textContent).toContain("From Tuesday 29 December, 7 days after you paid, if it hasn't arrived.");
    expect((q('dispute-reason-faulty')!.querySelector('input') as HTMLInputElement).disabled).toBe(false);
  });

  it('asks for a reason and enough words before sending, then sends it and opens the report', async () => {
    const posted: unknown[] = [];
    const q = await form(posted);
    const router = TestBed.inject(Router);
    const went: unknown[] = [];
    router.navigate = (async (to: unknown) => { went.push(to); return true; }) as Router['navigate'];
    q('dispute-send')!.click();
    q.fixture.detectChanges();
    expect(q('dispute-error')!.textContent).toBe("Choose what's wrong.");
    (q('dispute-reason-faulty')!.querySelector('input') as HTMLInputElement).click();
    const body = q('dispute-body') as HTMLTextAreaElement;
    body.value = 'Broken.';
    body.dispatchEvent(new Event('input'));
    q('dispute-send')!.click();
    q.fixture.detectChanges();
    expect(q('dispute-error')!.textContent).toBe("Say what's happened and what you've done to sort it out with the seller, in at least 20 characters.");
    body.value = 'The clip snapped on first use. I emailed the seller on Monday.';
    body.dispatchEvent(new Event('input'));
    q('dispute-send')!.click();
    await wait();
    expect(posted.length).toBe(1);
    const [path, sent] = posted[0] as [string, FormData];
    expect(path).toBe('/api/disputes');
    expect(sent.get('invoiceId')).toBe('inv-7');
    expect(sent.get('reason')).toBe('faulty');
    expect(sent.get('body')).toBe('The clip snapped on first use. I emailed the seller on Monday.');
    expect(went[0]).toEqual(['/account/disputes', 41]);
  });
});

describe('A dispute report (migration 96)', () => {
  it('the buyer sees what was said, with its pictures, and closes it once it\'s sorted out', async () => {
    const posted: unknown[] = [];
    const q = await page(view(), posted);
    expect(q.el.querySelector('h1')!.textContent).toBe("It's faulty.");
    expect(q('dispute-review-by')!.textContent).toBe("If it isn't sorted out between you, our team looks at it by Thursday 31 December.");
    expect(q('dispute-message-1')!.textContent).toContain('You');
    expect(q('dispute-message-2')!.textContent).toContain('The seller');
    expect(q('dispute-message-2')!.querySelector('img')!.getAttribute('src')).toBe('/api/disputes/41/pictures/9');
    expect(q('dispute-other')!.textContent).toContain('tia@x.example');
    q('dispute-sorted')!.click();
    q.fixture.detectChanges();
    expect(q.el.textContent).toContain('Keep it open');
    expect(q.el.textContent).not.toContain('Keep waiting');
    q('dispute-sorted-yes')!.click();
    await wait();
    expect(posted).toContainEqual(['/api/disputes/41', { op: 'sorted' }]);
  });

  it('the seller answers, and can\'t close it', async () => {
    const q = await page(view({ role: 'seller', seller: null, buyer: { name: 'Bea Buyer', company: null, member: 'bea', mobile: null, email: 'bea@x.example' }, can: { add: true, sorted: false } }));
    expect(q('dispute-add')).not.toBeNull();
    expect(q('dispute-sorted')).toBeNull();
    expect(q('dispute-other')!.textContent).toContain('The buyer');
  });

  it('closed: how it ended', async () => {
    const q = await page(view({ status: 'closed', outcome: 'refunded', outcome_note: 'Refunded in full.', closed_at: '2026-12-23T00:00:00Z', can: { add: false, sorted: false } }));
    expect(q('dispute-closed')!.textContent).toContain('The seller has refunded the buyer.');
    expect(q('dispute-closed')!.textContent).toContain('Refunded in full.');
    expect(q('dispute-add')).toBeNull();
  });
});
