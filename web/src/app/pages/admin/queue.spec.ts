import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { QUEUE_PAGE, type QueuePageData } from '@/lib/queueWords';
import { Api } from '../../core/api';
import { AdminQueuePage } from './queue';
import { Staff } from '../../core/staff';

/** the roles the page is opened with (staff roles, migration 128) */
let staffRoles: string[] = ['owner'];

const wait = () => new Promise((r) => setTimeout(r, 0));
const MESSAGE = 'c0ffee00-0000-4000-8000-000000000001';
const none = { open: 0, overdue: 0 };
// Monday 11 January 2027, 3:00 pm in Brisbane
const data: QueuePageData = {
  now: '2027-01-11T05:00:00Z', total: 4, ready: 3, overdue: 1, mine: 1,
  counts: { locked: none, report: { open: 1, overdue: 0 }, check: none, pattern: none, risk: none, dispute: none, feedback: none, sale: { open: 1, overdue: 0 }, message: { open: 1, overdue: 1 }, store: none, licence: none, make: none, lender: none, sample: none, campaign: none, adcomplaint: none, chat: none, invoicing: none, cashout: { open: 1, overdue: 0 }, apiapp: none, background: none, courier: none },
  items: [
    { kind: 'message', id: MESSAGE, came: '2027-01-08T05:00:00Z', ready: null, due: '2027-01-11T04:00:00Z', who: null,
      facts: { name: 'Pat Example', email: 'pat@x.example', topic: 'Selling', message: 'How do I list a box trailer?' }, claim: null },
    { kind: 'report', id: '7', came: '2027-01-11T01:00:00Z', ready: null, due: '2027-01-11T06:30:00Z', who: { name: 'Bea Buyer', member: 'bea' },
      facts: { type: 'Wrong category', details: "It's a trailer, not a car.", lot: 10700, title: 'Swift 6x4 box trailer', live: true },
      claim: { name: 'Ada Admin', me: false, at: '2027-01-11T04:30:00Z' } },
    { kind: 'cashout', id: '12', came: '2027-01-11T02:00:00Z', ready: null, due: '2027-01-12T05:00:00Z', who: { name: 'Dot Trader', member: 'dot' },
      facts: { payout: 15.9, amount: 20 }, claim: { name: 'Quinn Staff', me: true, at: '2027-01-11T04:45:00Z' } },
    { kind: 'sale', id: '5', came: '2027-01-08T05:00:00Z', ready: '2027-01-12T05:00:00Z', due: '2027-01-13T05:00:00Z', who: { name: 'Tia Template', member: 'tia' },
      facts: { reason: 'no_pay', ref: 'TB-9', title: 'Holden ute tray', note: null }, claim: null },
  ],
};

async function open(d: QueuePageData = data) {
  const asked: { path: string; params: unknown }[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: (path: string, params?: unknown) => { asked.push({ path, params }); return of(d); },
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ queue: { taken: true } }); },
      },
    }],
  });
  // what their roles include (migration 128): an owner's, unless the test says otherwise
  TestBed.inject(Staff).roles.set(staffRoles);
  const f = TestBed.createComponent(AdminQueuePage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked, sent, settle, f };
}

describe('AdminQueuePage (migration 97)', () => {
  it('lists what the team owes members, most urgent first, then what waits on a member', async () => {
    const { q, asked } = await open();
    expect(asked[0]).toEqual({ path: '/api/admin/queue', params: {} });
    expect(q('queue-summary')!.textContent).toBe(QUEUE_PAGE.summary(3, 1, 1));
    const ready = q('queue-ready')!;
    expect(Array.from(ready.querySelectorAll('li')).map((li) => li.getAttribute('data-testid'))).toEqual([`queue-message-${MESSAGE}`, 'queue-report-7', 'queue-cashout-12']);
    const message = q(`queue-message-${MESSAGE}`)!;
    expect(message.classList).toContain('late');
    expect(q('queue-due', message)!.textContent).toBe('Overdue by 1 hour');
    expect(message.textContent).toContain('Pat Example · Selling');
    expect(message.textContent).toContain('How do I list a box trailer?');
    expect(q('queue-open', message)!.getAttribute('href')).toBe(`/admin/messages?id=${MESSAGE}`);
    const report = q('queue-report-7')!;
    expect(q('queue-due', report)!.textContent).toBe('Due today by 4:30 pm');
    expect(q('queue-due', report)!.classList).toContain('soon');
    expect(q('queue-claim', report)!.textContent).toBe('Ada Admin is on it (since Mon 11 Jan, 2:30 pm)');
    expect(q('queue-claim', q('queue-cashout-12')!)!.textContent).toBe("You're on it (since Mon 11 Jan, 2:45 pm)");
    expect(q('queue-due', q('queue-cashout-12')!)!.textContent).toBe('Due tomorrow by 3:00 pm');
    const waiting = q('queue-waiting')!;
    expect(q('queue-due', q('queue-sale-5', waiting)!)!.textContent).toBe("Waiting for the buyer's side until Tue 12 Jan, 3:00 pm");
    // a tab for each kind that has something waiting
    expect(q('queue-tab-message')!.textContent).toContain('(1)');
    expect(q('queue-tab-dispute')).toBeNull();
  });

  it("takes one, lets one go, and asks on the page before taking over someone else's", async () => {
    const { q, sent, settle, f, asked } = await open();
    // a button that asks nothing goes straight away
    (q('queue-take-open', q(`queue-message-${MESSAGE}`)!)!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/queue', body: { do: 'take', queueItem: `message:${MESSAGE}` } });
    expect(asked.length).toBe(2);
    (q('queue-release-open', q('queue-cashout-12')!)!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/admin/queue', body: { do: 'release', queueItem: 'cashout:12' } });
    (q('queue-take-over', q('queue-report-7')!) as HTMLButtonElement).click();
    f.detectChanges();
    const asking = q('queue-take-over-open', q('queue-report-7')!)!;
    expect(asking.textContent).toContain(QUEUE_PAGE.takeOverAsk('Ada Admin'));
    expect(sent.length).toBe(2);
    (Array.from(asking.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[2]).toEqual({ path: '/api/admin/queue', body: { do: 'take', queueItem: 'report:7', force: true } });
  });

  it('shows just what is overdue, or one kind', async () => {
    const { q, settle, asked } = await open();
    await TestBed.inject(Router).navigateByUrl('/?show=overdue');
    await settle();
    expect(Array.from(q('queue-ready')!.querySelectorAll('li')).length).toBe(1);
    expect(q('queue-waiting')).toBeNull();
    expect(q('queue-tab-overdue')!.getAttribute('aria-selected')).toBe('true');
    await TestBed.inject(Router).navigateByUrl('/?kind=report');
    await settle();
    expect(asked.at(-1)).toEqual({ path: '/api/admin/queue', params: { kind: 'report' } });
  });

  it('a courier booking that needs a hand, opened on its own page (migration 162)', async () => {
    const { q } = await open({ ...data, total: 1, ready: 1, overdue: 0, mine: 0, counts: { ...data.counts, courier: { open: 1, overdue: 0 } },
      items: [{ kind: 'courier', id: '12', came: '2027-01-11T01:00:00Z', ready: null, due: '2027-01-12T01:00:00Z', who: { name: 'Cass Carter', member: 'cass' },
        facts: { ref: 'CB-00012', what: 'missed', note: "The courier hasn't scanned it since it was due to be picked up on Tuesday 5 January.", carrier: 'Swift Couriers', route: 'Eagle Farm QLD to Paddington QLD' }, claim: null }] });
    const one = q('queue-courier-12')!;
    expect(one.textContent).toContain('Courier booking');
    expect(one.textContent).toContain('CB-00012: Eagle Farm QLD to Paddington QLD');
    expect(one.textContent).toContain("Swift Couriers · The courier hasn't scanned it since");
    expect(q('queue-open', one)!.getAttribute('href')).toBe('/admin/couriers?id=12');
  });

  it('shows what the automatic checks flagged or couldn\'t check, each opened where it\'s dealt with (migration 98)', async () => {
    const QUESTION = '0d6f2c1e-5a8b-4c1d-9e2f-3a4b5c6d7e8f';
    const { q } = await open({
      ...data, total: 3, ready: 3, overdue: 0, mine: 0, counts: { ...data.counts, check: { open: 3, overdue: 0 } },
      items: [
        { kind: 'check', id: '77', came: '2027-01-11T01:00:00Z', ready: null, due: '2027-01-11T06:30:00Z', who: { name: 'Dee Trader', member: 'dee' },
          facts: { what: 'listing', lot: 10835, title: '2019 Toyota HiLux SR5', reasons: ['contact', 'photos'], note: 'A phone number painted on the tray.', photos: 1, qid: null, failed: false, live: true },
          claim: null },
        { kind: 'check', id: '81', came: '2027-01-11T01:30:00Z', ready: null, due: '2027-01-11T07:00:00Z', who: null,
          facts: { what: 'question', lot: 10835, title: '2019 Toyota HiLux SR5', reasons: ['scam'], note: 'Asks to pay by gift card.', photos: 0, question: 'Can I pay with a gift card?',
            qid: QUESTION, failed: false, live: true }, claim: null },
        { kind: 'check', id: '90', came: '2027-01-11T02:00:00Z', ready: null, due: '2027-01-12T05:00:00Z', who: { name: 'Dee Trader', member: 'dee' },
          facts: { what: 'listing', lot: 10900, title: 'Swift 6x4 box trailer', reasons: [], note: "Claude didn't answer (529: Overloaded).", photos: 0, failed: true, live: true }, claim: null },
      ],
    });
    const flagged = q('queue-check-77')!;
    expect(flagged.textContent).toContain('Automatic check');
    expect(flagged.textContent).toContain('2019 Toyota HiLux SR5');
    expect(flagged.textContent).toContain('Contact details, Photos: A phone number painted on the tray. · 1 photo');
    expect(flagged.textContent).toContain('Listed by Dee Trader');
    expect(q('queue-open', flagged)!.getAttribute('href')).toBe('/admin/listings/10835');
    const asked = q('queue-check-81')!;
    expect(asked.textContent).toContain('A question on 2019 Toyota HiLux SR5');
    expect(q('queue-open', asked)!.getAttribute('href')).toBe(`/admin/questions?id=${QUESTION}`);
    expect(q('queue-check-90')!.textContent).toContain("Claude couldn't check it: Claude didn't answer (529: Overloaded).");
    expect(q('queue-tab-check')!.textContent).toContain('Automatic checks');
  });

  it('shows a pattern the database spotted, opened on the member\'s history with it picked out (migration 99)', async () => {
    const BEA = '9a9a0002-0000-4000-8000-000000000902';
    const { q } = await open({
      ...data, total: 1, ready: 1, overdue: 0, mine: 0, counts: { ...data.counts, pattern: { open: 1, overdue: 0 } },
      items: [
        { kind: 'pattern', id: '41', came: '2027-01-11T01:00:00Z', ready: null, due: '2027-01-11T06:30:00Z', who: { name: 'Bea Bidwell', member: null },
          facts: { pattern: 'linked_bidder', member: BEA, reopened: false, other: { id: 'sal', name: 'Sal Seller', member: 'sals' },
            facts: { kinds: ['address'], count: 1, live: 1, won: 0 } }, claim: null },
      ],
    });
    const it = q('queue-pattern-41')!;
    expect(it.textContent).toContain('Pattern to look at');
    expect(it.textContent).toContain("Bidding for someone they're linked to");
    expect(it.textContent).toContain('Seller: Sal Seller · Same address · Bid on 1 of their auctions (1 live)');
    expect(it.textContent).toContain('About Bea Bidwell');
    expect(q('queue-open', it)!.getAttribute('href')).toBe(`/admin/users/${BEA}?pattern=41`);
    expect(q('queue-tab-pattern')!.textContent).toContain('Patterns');
  });

  it('shows each member\'s risk, a member at high risk opened on their history, and the riskiest first (migration 100)', async () => {
    const KIT = '9b9b0003-0000-4000-8000-000000000903';
    const LEE = '9b9b0004-0000-4000-8000-000000000904';
    const { q, settle } = await open({
      ...data, total: 3, ready: 3, overdue: 0, mine: 0, risky: 2, counts: { ...data.counts, risk: { open: 1, overdue: 0 } },
      items: [
        { kind: 'message', id: MESSAGE, came: '2027-01-11T01:00:00Z', ready: null, due: '2027-01-11T06:00:00Z', who: { id: LEE, name: 'Lee Linked', member: null },
          risk: { score: 45, level: 'elevated' }, facts: { name: 'Lee Linked', message: 'Why was my bid taken off?' }, claim: null },
        { kind: 'report', id: '7', came: '2027-01-11T01:00:00Z', ready: null, due: '2027-01-11T06:30:00Z', who: { id: 'x', name: 'Bea Buyer', member: 'bea' }, risk: null,
          facts: { type: 'Wrong category', lot: 10700, title: 'Swift 6x4 box trailer' }, claim: null },
        { kind: 'risk', id: KIT, came: '2027-01-11T02:00:00Z', ready: null, due: '2027-01-12T05:00:00Z', who: { id: KIT, name: 'Kit Charged', member: null },
          risk: { score: 72, level: 'high' }, facts: { score: 72, level: 'high', again: false, reasons: [{ key: 'chargeback', count: 1, points: 50 }, { key: 'card_elevated', count: 1, points: 20 }] },
          claim: null },
      ],
    });
    const high = q(`queue-risk-${KIT}`)!;
    expect(high.textContent).toContain('Member at high risk');
    expect(high.textContent).toContain('High risk · 72');
    expect(high.textContent).toContain('A card payment disputed with their bank · A card payment Stripe rated elevated risk');
    expect(high.textContent).toContain('About Kit Charged');
    expect(q('queue-open', high)!.getAttribute('href')).toBe(`/admin/users/${KIT}`);
    expect(q('queue-risk', high)).toBeNull();
    expect(q('queue-risk', q(`queue-message-${MESSAGE}`)!)!.textContent).toBe('Elevated risk · 45');
    expect(q('queue-risk', q('queue-report-7')!)).toBeNull();
    expect(q('queue-tab-risk')!.textContent).toContain(`${QUEUE_PAGE.riskiest} (2)`);
    // only what's about a member at risk, the riskiest first
    await TestBed.inject(Router).navigateByUrl('/?show=risk');
    await settle();
    expect(Array.from(q('queue-ready')!.querySelectorAll('li')).map((li) => li.getAttribute('data-testid'))).toEqual([`queue-risk-${KIT}`, `queue-message-${MESSAGE}`]);
    expect(q('queue-risk-lead')!.textContent).toBe(QUEUE_PAGE.riskiestLead);
    expect(q('queue-tab-risk')!.getAttribute('aria-selected')).toBe('true');
  });

  it('explains only the kinds their roles deal with (migration 128: the database sends only those)', async () => {
    staffRoles = ['finance'];
    const { el } = await open();
    const told = Array.from(el.querySelectorAll('.q-why li b')).map((b) => b.textContent);
    expect(told).toEqual(['Monthly invoicing:', 'Cash-outs:']);
    staffRoles = ['owner'];
  });
});

describe('AdminQueuePage (migration 129: pinned notes)', () => {
  it('shows the notes pinned to a member beside anything about them, for whoever deals with it', async () => {
    staffRoles = ['owner'];
    const pinned = { ...data, items: data.items.map((i) => (i.kind === 'cashout'
      ? { ...i, who: { id: '9a9a0002-0000-4000-8000-000000000902', name: 'Dot Trader', member: 'dot' }, pinned: [{ id: 7, text: 'Talk to an owner before paying them out.', by: 'Sid Support', at: '2027-01-10T23:00:00Z' }] }
      : i)) };
    const r = await open(pinned);
    const item = r.q('queue-cashout-12')!;
    expect(r.q('queue-note', item)!.textContent).toBe('Pinned note: Talk to an owner before paying them out. (Sid Support, Mon 11 Jan, 9:00 am)');
    expect(r.q('queue-note', r.q('queue-report-7')!)).toBeNull();
  });
});
