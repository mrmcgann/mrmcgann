import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { MEMBER_PAGE, PATTERN_KINDS } from '@/lib/patternWords';
import { RISK_PAGE } from '@/lib/riskWords';
import { NOTES_WORDS, type MemberNote } from '@/lib/noteWords';
import { SCAM_STAFF, scamSignsLine } from '@/lib/scamWords';
import { LOOKS, LOST_EMAIL } from '@/lib/staffRoles';
import { Api } from '../../core/api';
import { AdminMemberPage, type StaffCardBlock, type StaffCardPayment, type StaffMemberHistory } from './member';
import { Staff } from '../../core/staff';

/** the roles the page is opened with (staff roles, migration 128) */
const staffRoles: string[] = ['owner'];

const wait = () => new Promise((r) => setTimeout(r, 0));
const BEA = '9a9a0002-0000-4000-8000-000000000902';
const SAL = '9a9a0001-0000-4000-8000-000000000901';

/** admin_member() for a bidder at the seller's address, with the pattern open and one dealt with before. */
const history = (more: Partial<StaffMemberHistory> = {}): StaffMemberHistory => ({
  profile: {
    id: BEA, first_name: 'Bea', last_name: 'Bidwell', email: 'bea@patterns.example', mobile: '0491570201', mobile_verified: true, member_name: 'beab',
    membership: 'personal', company_name: null, abn: null, suburb: 'Brisbane City', state: 'QLD', created_at: '2026-06-01T00:00:00Z', authenticated_at: '2026-06-02T00:00:00Z',
    role: 'buyer', suspended: false, suspended_reason: null, suspended_at: null, deleted_at: null, balance: 12.5, banned: false,
  },
  links: [{ id: SAL, name: 'Sal Seller', member_name: 'sals', kinds: ['address', 'mobile'], since: '2026-12-22T01:00:00Z', suspended: false, deleted: false }],
  patterns: [
    { id: 41, kind: 'linked_bidder', status: 'open', as: 'member', member: null, other: { id: SAL, name: 'Sal Seller', member_name: 'sals' },
      facts: { kinds: ['address', 'mobile'], count: 2, live: 1, won: 0, lots: [] }, opened_at: '2026-12-22T02:00:00Z', evidence_at: '2026-12-22T02:00:00Z',
      cleared_at: '2026-12-21T00:00:00Z', cleared_by: 'Ada Admin', cleared_note: 'Flatmates; told them the rule.' },
    { id: 42, kind: 'bid_shield', status: 'cleared', as: 'member', member: null, other: { id: SAL, name: 'Sal Seller', member_name: 'sals' },
      facts: { count: 2, linked_won: false, lots: [] }, opened_at: '2026-12-01T02:00:00Z', evidence_at: '2026-12-01T02:00:00Z',
      cleared_at: '2026-12-02T00:00:00Z', cleared_by: 'Quinn Staff', cleared_note: 'Changed their mind both times.' },
  ],
  listings: [], purchases: [], sales: [], reports: [], disputes: [], audit: [],
  bids: [{ lot: 10901, title: 'Holden VE bonnet', status: 'live', bid: 450, at: '2026-12-22T02:00:00Z', removed: false, won: false, seller: { id: SAL, name: 'Sal Seller', member_name: 'sals' } }],
  topups: [{ id: 3, amount: 50, method: 'card', status: 'paid', at: '2026-12-20T00:00:00Z', card_brand: 'visa', card_last4: '4242', card_country: 'AU' }],
  cashouts: [{ id: 9, amount: 30, payout: 25.9, status: 'requested', at: '2026-12-22T03:00:00Z', paid_at: null, held_at: null, held_reason: null, account_name: 'J Other',
    account_end: '093', risks: [{ key: 'name' }, { key: 'patterns', count: 1 }] }],
  feedback: { positive: 3, neutral: 0, negative: 1 },
  ...more,
});

async function open(reads: (StaffMemberHistory | Error | HttpErrorResponse)[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}, query: Record<string, string> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const asked: string[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: BEA })), queryParamMap: of(convertToParamMap(query)) } },
      {
        provide: Api,
        useValue: {
          get: (path: string) => { asked.push(path); const r = reads[Math.min(read++, reads.length - 1)]; return r instanceof Error || r instanceof HttpErrorResponse ? throwError(() => r) : of(r); },
          post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
        },
      },
    ],
  });
  // what their roles include (migration 128): an owner's, unless the test says otherwise
  TestBed.inject(Staff).roles.set(staffRoles);
  const f = TestBed.createComponent(AdminMemberPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => { q(id)!.click(); await settle(); };
  const fill = async (id: string, value: string) => {
    const input = el.querySelector(`[data-testid="${id}-open"] input`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    (el.querySelector(`[data-testid="${id}-open"] button`) as HTMLButtonElement).click();
    await settle();
  };
  return { el, q, click, fill, sent, asked, settle };
}

describe('a member\'s history for staff (migration 99)', () => {
  it('shows who they are, who they\'re linked to and how, and the patterns found, picking out the one from the queue', async () => {
    const r = await open([history()], {}, { pattern: '41' });
    expect(r.asked).toEqual([`/api/admin/members/${BEA}`]);
    expect(r.q('admin-member-name')!.textContent).toBe('Bea Bidwell');
    expect(r.el.textContent).toContain('Feedback: 3 positive, 0 neutral, 1 negative');
    const link = r.q(`link-${SAL}`)!;
    expect(link.textContent).toContain('Sal Seller');
    expect(link.textContent).toContain('Address');
    expect(link.textContent).toContain('Mobile');
    expect(link.querySelector('a')!.getAttribute('href')).toBe(`/admin/users/${SAL}`);
    const open41 = r.q('pattern-41')!;
    expect(open41.classList).toContain('picked');
    expect(open41.textContent).toContain(PATTERN_KINDS.linked_bidder.label);
    expect(open41.textContent).toContain('Same address and mobile · Bid on 2 of their auctions (1 live)');
    expect(open41.textContent).toContain(MEMBER_PAGE.reopened);
    expect(open41.textContent).toContain('Ada Admin said it looks fine');
    expect(open41.textContent).toContain(PATTERN_KINDS.linked_bidder.look);
    expect(r.q('pattern-clear', open41)).not.toBeNull();
    expect(r.q('pattern-remove-bids', open41)).not.toBeNull();
    // one dealt with: who said so, and nothing more to do
    const done = r.q('pattern-42')!;
    expect(done.classList).not.toContain('picked');
    expect(r.q('pattern-cleared', done)!.textContent).toContain('Quinn Staff said it looks fine');
    expect(r.q('pattern-clear', done)).toBeNull();
    // their cash-out, with what to look at first, and a card by its brand and last four
    expect(r.q('cashout-9')!.textContent).toContain("The bank account isn't in their name");
    expect(r.q('cashout-9')!.textContent).toContain('A pattern waiting on our team');
    expect(r.q('admin-member-cashouts')!.textContent).toContain('Visa ending 4242 (AU)');
  });

  it('says it looks fine with what was checked, and takes their bids off saying why', async () => {
    const cleared = history({ patterns: [{ ...history().patterns[0], status: 'cleared', cleared_at: '2026-12-22T04:00:00Z', cleared_note: 'Called them.' }] });
    const r = await open([history(), history(), cleared], {
      pattern: (b) => of(b['do'] === 'clear' ? { pattern: { cleared: true }, note: 'Done: it\'s left the queue.' } : { bids: { removed: 1 }, note: 'Their bids are off 1 live auction.' }),
    });
    await r.click('pattern-remove-bids');
    await r.fill('pattern-remove-bids', 'Lives with the seller.');
    expect(r.sent[0]).toEqual({ path: '/api/admin/pattern', body: { do: 'remove-bids', patternId: 41, note: 'Lives with the seller.' } });
    expect(r.q('admin-member-notice')!.textContent).toBe('Their bids are off 1 live auction.');
    await r.click('pattern-clear');
    await r.fill('pattern-clear', 'Called them.');
    expect(r.sent[1]).toEqual({ path: '/api/admin/pattern', body: { do: 'clear', patternId: 41, note: 'Called them.' } });
    expect(r.q('pattern-41')!.textContent).toContain('"Called them."');
    expect(r.q('pattern-clear')).toBeNull();
  });

  it('shows their risk with each reason\'s points, and says it looks fine with what was checked (migration 100)', async () => {
    const risky = history({ risk: { score: 72, level: 'high', high_since: '2026-12-22T01:00:00Z', worked_at: '2026-12-22T05:00:00Z', seen: null,
      reasons: [{ key: 'chargeback', count: 1, points: 50, facts: { at: '2026-12-21T23:00:00Z' } }, { key: 'card_elevated', count: 1, points: 20, facts: { at: null, score: 68 } },
        { key: 'negative', count: 1, points: 5, facts: {} }] } });
    const seen = history({ risk: { ...risky.risk!, seen: { at: '2026-12-22T06:00:00Z', by: 'Ada Admin', note: 'Called their bank.', score: 72 } } });
    const r = await open([risky, seen], { risk: () => of({ risk: { seen: true, score: 72 }, note: 'Done: they\'ve left the queue.' }) });
    const card = r.q('admin-member-risk')!;
    expect(r.q('member-risk-chip', card)!.textContent).toBe('High risk · 72');
    expect(card.textContent).toContain('72 out of 99');
    expect(r.q('risk-reason-chargeback', card)!.textContent).toContain('+50');
    expect(r.q('risk-reason-chargeback', card)!.textContent).toContain('A card payment disputed with their bank');
    expect(r.q('risk-reason-card_elevated', card)!.textContent).toContain('A card payment Stripe rated elevated risk');
    expect(r.q('risk-high-since', card)).not.toBeNull();
    expect(card.textContent).toContain(RISK_PAGE.how);
    await r.click('risk-seen');
    await r.fill('risk-seen', 'Called their bank.');
    expect(r.sent[0]).toEqual({ path: '/api/admin/risk', body: { do: 'seen', userId: BEA, note: 'Called their bank.' } });
    expect(r.q('admin-member-notice')!.textContent).toBe('Done: they\'ve left the queue.');
    expect(r.q('risk-seen-line')!.textContent).toContain('Ada Admin said it looks fine at 72');
  });

  it('at normal risk: the chip says so, nothing to say about it', async () => {
    const r = await open([history({ risk: { score: 10, level: 'normal', reasons: [{ key: 'new', count: 1, points: 10 }], seen: null, high_since: null } })]);
    expect(r.q('member-risk-chip')!.textContent).toBe('Normal risk · 10');
    expect(r.q('risk-reason-new')!.textContent).toContain('An account under 30 days old');
    expect(r.q('risk-seen')).toBeNull();
    TestBed.resetTestingModule();
    const none = await open([history({ risk: { score: 0, level: 'normal', reasons: [], seen: null } })]);
    expect(none.q('admin-member-risk')!.textContent).toContain(RISK_PAGE.none);
  });

  it('opens a pattern about someone else on their page, and says when there\'s no such member', async () => {
    const asSeller = history({ patterns: [{ ...history().patterns[0], as: 'other', member: { id: SAL, name: 'Sal Seller', member_name: 'sals' }, other: null }] });
    let r = await open([asSeller]);
    expect(r.q('pattern-clear')).toBeNull();
    expect(r.q('pattern-41')!.querySelector('a')!.getAttribute('href')).toBe(`/admin/users/${SAL}?pattern=41`);
    TestBed.resetTestingModule();
    r = await open([new HttpErrorResponse({ status: 404 })]);
    expect(r.q('admin-member-missing')!.textContent).toContain(MEMBER_PAGE.notFound);
  });
});

describe('notes on a member (migration 129)', () => {
  const NOTES: MemberNote[] = [
    { id: 7, user_id: BEA, text: 'Talk to an owner before cancelling anything of theirs.', pinned: true, pinned_at: '2026-12-23T01:00:00Z', by: 'Sid Support',
      at: '2026-12-23T01:00:00Z', mine: false, removed: null },
    { id: 6, user_id: BEA, text: 'Called about a late refund.\nSaid we would check on Friday.', pinned: false, pinned_at: null, by: 'Ada Admin',
      at: '2026-12-22T01:00:00Z', mine: true, removed: null },
    { id: 5, user_id: BEA, text: '', pinned: false, pinned_at: null, by: 'Sid Support', at: '2026-12-21T01:00:00Z', mine: false,
      removed: { at: '2026-12-21T02:00:00Z', why: 'Wrote it on the wrong member', by: 'Sid Support' } },
  ];

  it('shows the pinned ones at the top, each with who wrote it, and writes one, pinned', async () => {
    const added: MemberNote = { ...NOTES[1], id: 8, text: 'Asked about the refund again.', pinned: true, pinned_at: '2026-12-24T01:00:00Z', at: '2026-12-24T01:00:00Z' };
    const r = await open([history({ notes: NOTES }), history({ notes: [added, ...NOTES] })],
      { 'member-note': () => of({ memberNote: added, note: 'Note added and pinned to the top of their page.' }) });
    expect(r.q('pinned-note-7')!.textContent).toContain('Talk to an owner before cancelling anything of theirs.');
    expect(r.q('pinned-note-7')!.textContent).toContain('Sid Support');
    expect(r.q('note-6')!.textContent).toContain('Called about a late refund.');
    expect(r.q('note-6')!.textContent).toContain('Ada Admin');
    expect(r.q('note-5')!.textContent).toContain('was removed by Sid Support');
    expect(r.q('note-5')!.textContent).toContain('Wrote it on the wrong member');
    expect(r.q('admin-member-notes')!.textContent).toContain(NOTES_WORDS.lead);
    const text = r.q('notes-text') as HTMLTextAreaElement;
    text.value = '  Asked about the refund again.  ';
    text.dispatchEvent(new Event('input'));
    const pin = r.q('notes-pin') as HTMLInputElement;
    pin.checked = true;
    pin.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.q('notes-count')!.textContent).toBe('29 of 2,000');
    await r.click('notes-add');
    expect(r.sent[0]).toEqual({ path: '/api/admin/member-note', body: { do: 'add', userId: BEA, noteText: '  Asked about the refund again.  ', pin: true } });
    expect(r.q('admin-member-notice')!.textContent).toBe('Note added and pinned to the top of their page.');
    expect(r.q('pinned-note-8')).not.toBeNull();
    expect((r.q('notes-text') as HTMLTextAreaElement).value).toBe('');
  });

  it('stops a card number before it goes, and removes a note saying why', async () => {
    const removed = { ...NOTES[0], text: '', pinned: false, pinned_at: null, removed: { at: '2026-12-24T02:00:00Z', why: 'Written on the wrong member', by: 'Ada Admin' } };
    const r = await open([history({ notes: NOTES }), history({ notes: [NOTES[1], removed, NOTES[2]] })],
      { 'member-note': () => of({ memberNote: removed, note: 'Removed: its words are gone, and who removed it and why are kept.' }) });
    const text = r.q('notes-text') as HTMLTextAreaElement;
    text.value = 'Paid with 4111 1111 1111 1111';
    text.dispatchEvent(new Event('input'));
    await r.settle();
    await r.click('notes-add');
    expect(r.sent).toEqual([]);
    expect(r.q('notes-error')!.textContent).toContain("A note can't hold a card number");
    await r.click('note-remove');
    await r.fill('note-remove', 'Written on the wrong member');
    expect(r.sent[0]).toEqual({ path: '/api/admin/member-note', body: { do: 'remove', userId: BEA, noteId: 7, why: 'Written on the wrong member' } });
  });

  it('takes no new notes on a deleted account', async () => {
    const r = await open([history({ notes: [], profile: { ...history().profile, deleted_at: '2026-12-23T00:00:00Z' } })]);
    expect(r.q('notes-deleted')!.textContent).toBe(NOTES_WORDS.deleted);
    expect(r.q('notes-form')).toBeNull();
    expect(r.q('notes-none')!.textContent).toBe(NOTES_WORDS.none);
  });
});

describe('card payments on a member (migration 130)', () => {
  const CARDS: StaffCardPayment[] = [
    { kind: 'store', id: 31, amount: 71.5, at: '2026-12-23T02:00:00Z', what: 'Westside Trucks', lot: null, brand: 'mastercard', last4: '4444', country: 'NZ', risk: 'highest', score: 88 },
    { kind: 'listing_fee', id: 21, amount: 49, at: '2026-12-22T02:00:00Z', what: 'Holden VE bonnet', lot: 10901, brand: 'visa', last4: '4242', country: 'AU', risk: 'elevated', score: null },
    { kind: 'billing', id: 11, amount: 120, at: '2026-12-21T02:00:00Z', what: null, lot: null, brand: 'visa', last4: '4242', country: 'AU', risk: 'normal', score: 12 },
    { kind: 'topup', id: 3, amount: 51.25, at: '2026-12-20T00:00:00Z', what: 'TU0000003', lot: null, brand: 'visa', last4: '4242', country: 'AU', risk: 'not_assessed', score: null },
  ];

  it('lists each card payment with what it paid for, the card and Stripe\'s rating, the ones to look at in red', async () => {
    const r = await open([history({ cards: CARDS })]);
    const box = r.q('admin-member-cashouts')!;
    expect(box.textContent).toContain(MEMBER_PAGE.cardPayments);
    expect(box.textContent).toContain(MEMBER_PAGE.cardPaymentsLead);
    const store = r.q('card-payment-store-31', box)!;
    expect(store.textContent).toContain('$71.50');
    expect(store.textContent).toContain('Store: Westside Trucks');
    expect(store.textContent).toContain('Mastercard ending 4444 (NZ)');
    expect(r.q('card-rating-store-31')!.textContent).toBe('Stripe rated it highest risk (score 88)');
    expect(r.q('card-rating-store-31')!.style.color).toBe('var(--urgent)');
    const fee = r.q('card-payment-listing_fee-21')!;
    expect(fee.querySelector('a')!.getAttribute('href')).toBe('/admin/listings/10901');
    expect(fee.querySelector('a')!.textContent).toBe('Listing fee: Holden VE bonnet');
    expect(r.q('card-rating-listing_fee-21')!.textContent).toBe('Stripe rated it elevated risk');
    expect(r.q('card-payment-billing-11')!.textContent).toContain('Monthly invoicing');
    expect(r.q('card-rating-billing-11')!.textContent).toBe('Stripe rated it normal (score 12)');
    expect(r.q('card-rating-billing-11')!.style.color).toBe('');
    expect(r.q('card-payment-topup-3')!.textContent).toContain('Top-up TU0000003');
    expect(r.q('card-rating-topup-3')!.textContent).toBe('Stripe didn\'t rate it');
  });

  it('says when there are none', async () => {
    const r = await open([history({ cards: [] })]);
    expect(r.q('admin-member-cashouts')!.textContent).toContain(MEMBER_PAGE.cardPayments);
    expect(r.q('card-payment-topup-3')).toBeNull();
  });
});

describe('card payments Stripe blocked on a member (migration 147)', () => {
  const BLOCKS: StaffCardBlock[] = [
    { id: 9, kind: 'listing_fee', amount: 49, currency: 'aud', at: '2026-12-26T02:00:00Z', what: 'Patrol snorkel', lot: 10920, brand: 'visa', last4: '4242', country: 'AU',
      reason: 'rule', risk: 'normal', score: 8 },
    { id: 8, kind: 'topup', amount: 51.25, currency: 'aud', at: '2026-12-25T02:00:00Z', what: 'TU0000052', lot: null, brand: 'mastercard', last4: '5555', country: 'NZ',
      reason: 'highest_risk_level', risk: 'highest', score: 93 },
    { id: 7, kind: 'store', amount: 71.5, currency: 'aud', at: '2026-12-24T02:00:00Z', what: 'Sol Spares', lot: null, brand: null, last4: null, country: null,
      reason: 'highest_risk_level', risk: 'highest', score: null },
  ];

  it('lists each one with what it was for, the card tried and why, in red', async () => {
    const r = await open([history({ card_blocks: BLOCKS })]);
    const box = r.q('admin-member-cashouts')!;
    expect(box.textContent).toContain(MEMBER_PAGE.cardBlocks);
    expect(box.textContent).toContain(MEMBER_PAGE.cardBlocksLead);
    const fee = r.q('card-block-9', box)!;
    expect(fee.textContent).toContain('$49.00');
    expect(fee.querySelector('a')!.getAttribute('href')).toBe('/admin/listings/10920');
    expect(fee.querySelector('a')!.textContent).toBe('Listing fee: Patrol snorkel');
    expect(fee.textContent).toContain('Visa ending 4242 (AU)');
    expect(r.q('card-block-why-9')!.textContent).toBe("One of Stripe's fraud rules blocked it");
    expect(r.q('card-block-why-9')!.style.color).toBe('var(--urgent)');
    expect(r.q('card-block-8')!.textContent).toContain('Top-up TU0000052');
    expect(r.q('card-block-8')!.textContent).toContain('Mastercard ending 5555 (NZ)');
    expect(r.q('card-block-why-8')!.textContent).toBe('Stripe rated it highest risk (score 93)');
    expect(r.q('card-block-7')!.textContent).toContain('Store: Sol Spares');
    expect(r.q('card-block-7')!.textContent).toContain('· Card ·');
    expect(r.q('card-block-why-7')!.textContent).toBe('Stripe rated it highest risk');
    expect(r.q('card-blocks-none')).toBeNull();
  });

  it('says when there are none', async () => {
    const r = await open([history({ card_blocks: [] })]);
    expect(r.q('admin-member-cashouts')!.textContent).toContain(MEMBER_PAGE.cardBlocks);
    expect(r.q('card-blocks-none')!.textContent).toBe(MEMBER_PAGE.none);
  });
});

describe('saved cards on a member (migration 132)', () => {
  it('lists each card they saved by its brand, last four digits and expiry, never Stripe\'s ids', async () => {
    const saved = [
      { id: 7, brand: 'visa', last4: '4242', name: 'Visa ending 4242', exp_month: 12, exp_year: 2028, funding: 'credit', added_at: '2026-12-12T02:14:08Z', used_at: '2026-12-18T05:40:11Z', state: 'ok' as const, country: 'AU' },
      { id: 6, brand: 'mastercard', last4: '4444', name: 'Mastercard ending 4444', exp_month: 12, exp_year: 2026, funding: 'debit', added_at: '2026-12-10T23:02:51Z', used_at: null, state: 'expiring' as const, country: null },
    ];
    const r = await open([history({ saved })]);
    const box = r.q('admin-member-cashouts')!;
    expect(box.textContent).toContain(MEMBER_PAGE.savedCards);
    expect(box.textContent).toContain(MEMBER_PAGE.savedCardsLead);
    expect(r.q('saved-card-7')!.textContent).toContain('Visa ending 4242 (AU) · Expires 12/2028');
    expect(r.q('saved-card-7')!.textContent).toContain('last used');
    expect(r.q('saved-card-6')!.textContent).toContain('Mastercard ending 4444 · Expires soon (12/2026)');
    expect(r.q('saved-card-6')!.textContent).toContain('not used yet');
    expect(box.textContent).not.toContain('pm_');
  });
});

describe('AutoPay on a member (migration 133)', () => {
  const visa = { id: 7, brand: 'visa', last4: '4242', name: 'Visa ending 4242', exp_month: 12, exp_year: 2028, state: 'ok' as const };
  const charge = { id: 31, due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, charged: 50.23, status: 'paid' as const, card: 'Visa ending 4242' };

  it("shows theirs, and turns it off saying why (they're told)", async () => {
    const on = { on: true, card: visa, since: '2026-12-25T01:00:00Z', balance: 0, owe: 0, set_up: true, charges: [charge] };
    const r = await open([history({ autopay: on }), history({ autopay: { ...on, on: false, off: { at: '2027-01-08T01:00:00Z', why: 'staff', note: 'Asked us to by phone' }, off_by: 'Ada Admin' } })],
      { 'autopay-off': () => of({ note: 'AutoPay is off on their account. They\'ve been told why.' }) });
    expect(r.q('admin-member-autopay')!.textContent).toContain('it charges their Visa ending 4242');
    expect(r.q('admin-autopay-charge-31')!.textContent).toContain('Thursday 7 January: charged $50.23');
    await r.click('member-autopay-off');
    await r.fill('member-autopay-off', 'Asked us to by phone');
    expect(r.sent[0]).toEqual({ path: '/api/admin/autopay-off', body: { userId: BEA, why: 'Asked us to by phone' } });
    expect(r.q('admin-member-autopay')!.textContent).toContain('Ada Admin turned it off (Asked us to by phone)');
    expect(r.q('member-autopay-off')).toBeNull();
  });

  it('says when it was never set up, and leaves the button to those whose role includes it', async () => {
    const r = await open([history({ autopay: { on: false, balance: 0, owe: 0, set_up: false, charges: [] } })]);
    expect(r.q('admin-member-autopay')!.textContent).toBe('Never set up.');
    expect(r.q('member-autopay-off')).toBeNull();
  });
});


describe('Price tests on a member (migration 145)', () => {
  it('shows the tests they were in, their group, when they first saw its prices and whether they were told', async () => {
    const r = await open([history({ price_tests: [
      { id: 3, name: 'Standard for less', state: 'running', starts_on: '2026-12-20', ends_on: '2027-01-02', grp: 'test', seen: '2026-12-21T23:30:00Z', told: false },
      { id: 4, name: 'Premium for more', state: 'planned', starts_on: '2027-01-10', ends_on: '2027-01-23', grp: 'test', seen: null, told: true },
    ] })]);
    expect(r.q('member-test-3')!.textContent).toContain('Standard for less');
    expect(r.q('member-test-3')!.textContent).toContain('Running: in its test group, first saw its prices on 22 December 2026');
    expect(r.q('member-test-4')!.textContent).toContain('Planned: in its test group, emailed about it');
  });

  it("hides how to reach them until it's asked for, and what they'd go to always (migration 182)", async () => {
    const base = history();
    const r = await open([{ ...base, profile: { ...base.profile, email: 'b•••@patterns.example', mobile: '•••• ••• 201' } }], { show: (b) => of({ value: b['what'] === 'address' ? '12 Ann St, Brisbane City QLD 4000' : '0491570201' }) });
    expect(r.el.textContent).toContain('b•••@patterns.example');
    expect(r.el.textContent).toContain('••• Brisbane City QLD'.replace('••• ', '•••, '));
    await r.click('show-mobile');
    expect(r.sent.pop()).toEqual({ path: '/api/admin/show', body: { about: BEA, what: 'mobile', page: 'users' } });
    expect(r.q('shown-mobile')!.textContent).toBe('0491570201');
    await r.click('show-address');
    expect(r.q('shown-address')!.textContent).toBe('12 Ann St, Brisbane City QLD 4000');
    expect(r.q('admin-member-trading')!.textContent).toContain('$450');
  });

  it("starts moving an account whose email they've lost, keeping what was typed while somebody else is asked", async () => {
    let asked = 0;
    const r = await open([history(), history({ lift: { kind: 'email', email: 'n•••@new.example', asked: '2027-01-02T00:00:00Z', at: '2027-01-05T00:00:00Z', staff: true, how: 'Rang back' } })], {
      'account-email': () => (asked++ ? of({ ok: true, note: 'It moves on Tuesday 5 January.' }) : throwError(() => new HttpErrorResponse({ status: 409, error: { error: 'This takes two people. Olive Owner has been asked.', code: 'second' } }))),
    });
    expect(r.q('lost-email')!.textContent).toContain(LOST_EMAIL.lede);
    await r.click('lost-email-open');
    const type = (id: string, value: string) => { const i = r.q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };
    type('lost-email-to', 'new@new.example');
    type('lost-email-how', 'Rang the mobile on the account; knew the last three top-ups.');
    await r.click('lost-email-go');
    expect(r.sent[0]).toEqual({ path: '/api/admin/account-email', body: { userId: BEA, email: 'new@new.example', how: 'Rang the mobile on the account; knew the last three top-ups.' } });
    expect(r.q('lost-email-said')!.textContent).toContain('Olive Owner has been asked');
    expect((r.q('lost-email-to') as HTMLInputElement).value).toBe('new@new.example');
    await r.click('lost-email-go');
    expect(r.q('admin-member-notice')!.textContent).toContain('It moves on');
    expect(r.q('lost-email-lift')!.textContent).toContain('n•••@new.example');
    expect(r.q('lost-email-open')).toBeNull();
    expect(r.q('lost-email-stop')).not.toBeNull();
  });

  it("shows who on the team has looked, to owners and trust & safety", async () => {
    const looks = [{ at: '2027-01-02T01:00:00Z', who: 'Sam Support', kind: 'detail', page: 'users', what: 'mobile' }, { at: '2027-01-02T00:00:00Z', who: 'Sam Support', kind: 'people', page: 'users', what: null }];
    const r = await open([history({ looks })]);
    expect(r.q('admin-member-looks')!.textContent).toContain('Sam Support asked for their mobile');
    expect(r.q('admin-member-looks')!.textContent).toContain('Sam Support looked');
    TestBed.resetTestingModule();
    staffRoles.splice(0, 1, 'support');
    try {
      const s = await open([history()]);
      expect(s.q('admin-member-looks')).toBeNull();
      expect(s.el.textContent).not.toContain(LOOKS.lede);
      expect(s.q('lost-email')).not.toBeNull();
    } finally {
      staffRoles.splice(0, 1, 'owner');
    }
  });
});

describe('messages of theirs that read like a known scam (migration 186)', () => {
  const to = { id: SAL, name: 'Sal Seller' };
  it('says what each reads like, to whom and about what, and shows its words only when there is reason to', async () => {
    const r = await open([history({ warnings: [
      { id: 7, source: 'chat', at: '2027-01-02T03:00:00Z', signs: ['payid', 'courier'], lot: 10901, title: 'Holden VE bonnet', to, state: 'reported', shown: true, words: 'Upgrade your PayID\nfirst.' },
      { id: 6, source: 'email', at: '2027-01-01T03:00:00Z', signs: ['elsewhere'], lot: null, title: null, to: { id: SAL, name: null }, state: null, shown: false, words: null },
      { id: 5, source: 'dispute', at: '2026-12-01T03:00:00Z', signs: ['code'], lot: null, title: null, to, state: 'fine', shown: true, words: null },
    ] })]);
    const box = r.q('admin-member-warnings')!;
    expect(box.querySelector('h2')!.textContent).toBe(SCAM_STAFF.title);
    const first = r.q('warning-7', box)!;
    expect(first.textContent).toContain(scamSignsLine(['payid', 'courier']));
    expect(first.textContent).toContain(SCAM_STAFF.state['reported']);
    expect(first.querySelector('blockquote')!.textContent).toBe('Upgrade your PayID\nfirst.');
    expect(first.querySelector('a[href="/admin/listings/10901"]')!.textContent).toBe('Holden VE bonnet');
    const second = r.q('warning-6', box)!;
    expect(second.querySelector('blockquote')).toBeNull();
    expect(second.textContent).toContain(SCAM_STAFF.hidden);
    expect(second.textContent).toContain(SCAM_STAFF.to('a member'));
    expect(r.q('warning-5', box)!.textContent).toContain(SCAM_STAFF.lost);
  });

  it('nothing of it on anybody else', async () => {
    expect((await open([history({ warnings: [] })])).q('admin-member-warnings')).toBeNull();
  });
});
