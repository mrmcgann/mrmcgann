import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { booking } from '../../../testing/courier';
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

async function open(contacts: Record<string, unknown>, status = 'paid', posted: unknown[] = [], problem: Record<string, unknown> | null = null, lot: object = purchase({}).lot) {
  const data = { ...purchase(contacts), problem, lot };
  data.purchase.status = status;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'inv-9' }) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => null } },
      { provide: Api, useValue: { get: () => of(data), post: (path: string, body: unknown) => { posted.push([path, body]); return of({}); } } },
    ],
  });
  const f = TestBed.createComponent(PurchasePage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return Object.assign((id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, { fixture: f });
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

  it('says what to do about its registration, but not for a part', async () => {
    const q = await open({}), data = purchase({});
    expect(q('purchase-rego')!.textContent).toContain('transfer the registration into your name');
    TestBed.resetTestingModule();
    const p = await open({}, 'paid', [], null, { ...data.lot, category: 'car-parts' });
    expect(p('pickup')!.textContent).toContain("Paid. It's yours.");
    expect(p('purchase-rego')).toBeNull();
  });

  it('a courier that\'s booked says where it is in its place (migration 162)', async () => {
    const q = await open({ send_state: 'late', courier: booking({ mine: false, label: false, price: undefined }), courier_can: null });
    expect(q('sale-courier-line')!.textContent).toBe('Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.');
    expect(q('sale-courier-number')!.textContent).toBe('Tracking number: SW123456');
    expect(q('delivery-send-by')).toBeNull();
    expect(q('sale-courier-label')).toBeNull();
    TestBed.resetTestingModule();
    // something they'd have to pick up themselves
    const p = await open({ delivery: { key: 'pickup', kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD', cost: 0 }, shipping: 0, ship_to: null, send_by: null, courier: null, courier_can: 'book' });
    expect(p('sale-courier-book')!.textContent).toBe("Can't get there? Send a courier for it ›");
    expect(p('sale-courier-book')!.getAttribute('href')).toBe('/account/couriers/new?sale=inv-9');
  });

  it('once it\'s late: ask the seller first, and from when it can be cancelled', async () => {
    const q = await open({ send_state: 'late', cancel_from: '2026-12-29', can_cancel: false });
    expect(q('delivery-send-by')!.textContent).toBe("It was due to be sent by Monday 21 December and isn't marked as sent yet. Ask the seller what's happening.");
    expect(q('delivery-send-by')!.className).toContain('bad');
    expect(q('purchase-cancel-line')!.textContent).toBe("If it still isn't sent, you can cancel the sale from Tuesday 29 December.");
    expect(q('cancel-sale')).toBeNull();
  });

  it('once it\'s sent, how it was sent instead', async () => {
    const q = await open({ send_state: 'sent', sent_at: '2026-12-21T01:00:00Z', sent_courier: 'Australia Post', sent_number: '33ABC1234' });
    expect(q('delivery-send-by')).toBeNull();
    expect(q('delivery-sent')!.textContent).toContain('Tracking number: 33ABC1234 (Australia Post).');
  });
});

describe('Your purchase: cancelling one that isn\'t sent, and dispute reports (migration 96)', () => {
  it('a week on, the buyer cancels it, asked on the page', async () => {
    const posted: unknown[] = [];
    const q = await open({ send_state: 'late', cancel_from: '2026-12-29', can_cancel: true }, 'paid', posted);
    expect(q('purchase-cancel-line')!.textContent).toContain("It's more than a week since the seller confirmed your payment, so you can cancel the sale.");
    q('cancel-sale')!.click();
    q.fixture.detectChanges();
    expect(q('cancel-confirm')!.textContent).toContain("We'll tell the seller to refund your $304 straight away, to the account it came from. You can't undo it.");
    q('cancel-yes')!.click();
    await wait();
    expect(posted).toContainEqual(['/api/purchase', { action: 'cancel', invoiceId: 'inv-9' }]);
  });

  it('a cancelled sale: who, the refund owed, and filing a dispute report', async () => {
    const until = new Date(Date.now() + 20 * 86400000).toISOString();
    const q = await open({ status: 'cancelled', cancelled_by: 'buyer', cancelled_day: '2026-12-29', refund_due: 304, refunded_day: null, dispute: null, dispute_until: until }, 'cancelled');
    expect(q('purchase-delivery')).toBeNull();
    expect(q('purchase-cancelled-line')!.textContent).toBe("You cancelled this sale on Tuesday 29 December, because it wasn't sent.");
    expect(q('purchase-refund')!.textContent).toBe('The seller must refund your $304 straight away, to the account it came from.');
    expect(q('seller-contact')).not.toBeNull();
    expect(q('purchase-file-link')!.getAttribute('href')).toBe('/account/invoices/inv-9/dispute');
  });

  it('a dispute report: where it\'s up to, and no second one while it\'s open', async () => {
    const until = new Date(Date.now() + 20 * 86400000).toISOString();
    const q = await open({ send_state: 'due', dispute: { id: 41, status: 'open', reason: 'faulty', outcome: null, day: '2026-12-22', closed_day: null }, dispute_until: until });
    expect(q('purchase-dispute-line')!.textContent).toBe("You filed a dispute report on Tuesday 22 December: it's faulty.");
    expect(q('purchase-dispute-see')!.getAttribute('href')).toBe('/account/disputes/41');
    expect(q('purchase-file')).toBeNull();
  });
});

describe('Your purchase: the seller says it isn\'t going ahead (migration 142, the reference site\'s way)', () => {
  /** what the seller told us, as failed_sale_view() gives it to the buyer */
  const told = (o: Record<string, unknown> = {}) => ({ id: 7, reason: 'no_pay', note: 'Nothing in my account', status: 'open', how: null, at: '2026-12-26T00:00:00Z', paid: false,
    auto_at: '2026-12-28T15:27:00Z', answer: null, answered_at: null, answer_note: null, staff_at: null, decided_at: null, decision_note: null, relist: null, ...o });

  it('what the seller says, when it\'s cancelled, and agreeing, asked on the page first', async () => {
    const posted: unknown[] = [];
    const q = await open({ delivery: null, total: 289 }, 'deposit_paid', posted, told());
    expect(q('purchase-fell-through')!.textContent).toContain('The seller says this sale isn\'t going ahead');
    expect(q('fell-through-line-0')!.textContent).toBe("The seller says your payment hasn't arrived.");
    expect(q('fell-through-line-1')!.textContent).toBe('They say: "Nothing in my account."');
    expect(q('fell-through-line-2')!.textContent).toBe("If that's right, you don't need to do anything: the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time). If you still want it, tell us before then.");
    q('fell-through-agree')!.click();
    q.fixture.detectChanges();
    expect(q('fell-through-agree-ask')!.textContent).toContain("It's cancelled straight away, and you can't undo it.");
    q('fell-through-agree-yes')!.click();
    await wait();
    expect(posted).toContainEqual(['/api/purchase', { action: 'answer', problemId: 7, agree: true, note: '' }]);
  });

  it('still wanting it takes a few words for our team', async () => {
    const posted: unknown[] = [];
    const q = await open({ delivery: null, total: 289 }, 'deposit_paid', posted, told());
    q('fell-through-ahead')!.click();
    q.fixture.detectChanges();
    const note = q('fell-through-note') as HTMLTextAreaElement;
    note.value = 'ok';
    note.dispatchEvent(new Event('input'));
    q('fell-through-send')!.click();
    q.fixture.detectChanges();
    expect(q('purchase-fell-through')!.textContent).toContain("Tell us in a few words what's happening (if you've paid, when and how).");
    expect(posted).toEqual([]);
    note.value = 'I paid on Friday by PayID';
    note.dispatchEvent(new Event('input'));
    q('fell-through-send')!.click();
    await wait();
    expect(posted).toContainEqual(['/api/purchase', { action: 'answer', problemId: 7, agree: false, note: 'I paid on Friday by PayID' }]);
  });

  it('a paid one they agreed to cancel: the refund, and "I haven\'t agreed"', async () => {
    const q = await open({}, 'paid', [], told({ reason: 'agreed', note: null, paid: true, auto_at: null, staff_at: '2099-01-01T00:00:00Z' }));
    expect(q('purchase-fell-through')!.textContent).toContain("The seller says you've agreed to cancel");
    expect(q('fell-through-line-1')!.textContent).toBe("If that's right, confirm it, and the seller refunds your $304 to the account it came from. If you haven't agreed, tell us.");
    expect(q('fell-through-ahead')!.textContent).toBe("I haven't agreed");
  });

  it('a cancelled one says how, and nothing more to answer', async () => {
    const q = await open({ cancelled_by: 'seller', cancelled_day: '2026-12-29', refund_due: null, dispute: null, dispute_until: null }, 'cancelled', [],
      told({ status: 'approved', how: 'no_answer' }));
    expect(q('purchase-cancelled-line')!.textContent).toBe("The seller told us the sale wasn't going ahead and you didn't answer within 3 days, so it was cancelled on Tuesday 29 December.");
    expect(q('purchase-fell-through')).toBeNull();
  });
});

describe('Your purchase: one the two of you arrange (migration 150)', () => {
  const agreed = { delivery: { key: 'pickup', kind: 'pickup', label: 'Pick-up from Rocklea, QLD', cost: null }, shipping: 0, total: 289, ship_to: null, send_by: null };
  it('no account to pay into: agree with the seller how, look it over first, then say it\'s paid', async () => {
    const posted: unknown[] = [];
    const q = await open({ ...agreed, arrange: true, status: 'deposit_paid' }, 'deposit_paid', posted);
    const t = q('pay-seller')!.textContent!;
    expect(t).toContain('$289');
    expect(q('pay-arrange')!.textContent).toBe("Agree with the seller how you'll pay and when you'll get it. Their name and number are on this page, and only here.");
    expect(t).toContain("don't pay: it's a scam");
    expect(t).toContain('Look it over, and its papers, before you pay.');
    expect(t).not.toContain('BSB');
    expect(q.fixture.nativeElement.textContent).not.toContain("account details aren't ready yet");
    expect(q('seller-contact')!.textContent).toContain('0491 570 110');
    q('said-paid')!.click();
    expect(JSON.stringify(posted[0])).toContain('inv-9');
  });

  it('with an account, it\'s paid into as before', async () => {
    const q = await open({ ...agreed, pay: { account_name: 'Tia Template', bsb: '064-000', account_number: '1234 5678', payid: null }, status: 'deposit_paid' }, 'deposit_paid');
    expect(q('pay-seller')!.textContent).toContain('064-000');
    expect(q('pay-arrange')).toBeNull();
    expect(q('pay-changed')).toBeNull();
  });

  it("says when the account's been changed since they bought it, and when we've put back one a thief changed (migration 181)", async () => {
    const pay = { account_name: 'Tia Template', bsb: '064-000', account_number: '1234 5678', payid: null };
    const q = await open({ ...agreed, pay: { ...pay, changed_day: '2026-12-29', put_back: false }, status: 'deposit_paid' }, 'deposit_paid');
    expect(q('pay-changed')!.textContent).toBe("The seller gave us this account on Tuesday 29 December, after you bought it. Before you pay, read it back to them over the phone, on a number you've already spoken to them on. If you can't, contact us first.");
    expect(q('pay-changed')!.getAttribute('role')).toBe('alert');
    TestBed.resetTestingModule();
    const back = await open({ ...agreed, pay: { ...pay, changed_day: '2026-12-29', put_back: true }, status: 'deposit_paid' }, 'deposit_paid');
    expect(back('pay-changed')!.textContent).toContain("we've put it back. If you've paid a different account, ring your bank now");
  });
});

describe('Your purchase: before paying for a vehicle (migration 157)', () => {
  const background = { state: 'done', at: '2026-12-28T00:10:00Z', owing_at: '2026-12-28T00:10:00Z', vin_end: '123456', stolen: false, written_off: 'none', registered: 'registered', owing: false, vin: 'JM0KE1072A0123456' };
  const buying = async (b: unknown, status = 'deposit_paid') => {
    const q = await open({ pay: { account_name: 'Tia Template', bsb: '064-000', account_number: '12345678', payid: null } }, status);
    const page = q.fixture.componentInstance;
    page.data.update((d) => ({ ...d!, background: b as never }));
    q.fixture.detectChanges();
    return q;
  };

  it('gives the whole VIN to search the PPSR by, with its check, above how to pay', async () => {
    const q = await buying(background);
    expect(q('purchase-vin')!.textContent).toBe('JM0KE1072A0123456');
    expect(q('purchase-background')!.textContent).toContain('Search the PPSR yourself just before you pay, with its VIN.');
    expect(q('background-owing')!.textContent).toContain('No money owing recorded');
    expect(q('pay-seller')).not.toBeNull();
    expect(q('purchase-background')!.compareDocumentPosition(q('pay-seller')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('recorded as stolen since: not to pay, and nowhere to', async () => {
    const q = await buying({ ...background, stolen: true });
    expect(q('purchase-stolen')!.textContent).toContain("Don't pay for it. Contact us, and we'll look into it with you.");
    expect(q('purchase-stolen')!.querySelector('a')!.getAttribute('href')).toBe('/contact');
    // said once, and nothing beside it about paying
    expect(q('background-stolen')!.textContent!.trim()).toMatch(/Recorded as stolen$/);
    expect(q('purchase-background')!.querySelector('h2,h3,.boxh')!.textContent).toBe('Background check');
    expect(q('purchase-background')!.textContent).not.toContain('before you pay');
    expect(q('purchase-vin')!.textContent).toBe('JM0KE1072A0123456');
    expect(q('pay-seller')).toBeNull();
  });

  it('without a check or a VIN, says to ask for it; once it\'s paid, or for a part, nothing', async () => {
    let q = await buying({ state: 'none', vin: null });
    expect(q('purchase-no-vin')!.textContent).toBe('Ask the seller for its VIN.');
    expect(q('background-rows')).toBeNull();
    TestBed.resetTestingModule();
    q = await buying(background, 'paid');
    expect(q('purchase-background')).toBeNull();
    TestBed.resetTestingModule();
    q = await buying(null);
    expect(q('purchase-background')).toBeNull();
    expect(q('pay-seller')).not.toBeNull();
  });
});
