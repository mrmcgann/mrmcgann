import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { MEMBER_PAGE, PATTERN_KINDS } from '@/lib/patternWords';
import { RISK_PAGE } from '@/lib/riskWords';
import { Api } from '../../core/api';
import { AdminMemberPage, type StaffMemberHistory } from './member';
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
  bids: [{ lot: 10901, title: 'Holden VE bonnet', status: 'live', max: 500, at: '2026-12-22T02:00:00Z', removed: false, won: false, seller: { id: SAL, name: 'Sal Seller', member_name: 'sals' } }],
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
    expect(r.q('risk-reason-card_elevated', card)!.textContent).toContain('A card top-up Stripe rated elevated risk');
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
