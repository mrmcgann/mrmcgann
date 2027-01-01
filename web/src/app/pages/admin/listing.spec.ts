import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { AdminListingPage, type StaffListing } from './listing';
import { Staff } from '../../core/staff';
import type { FeeRefundsData } from '../../shared/fee-refunds';

/** the roles the page is opened with (staff roles, migration 128) */
let staffRoles: string[] = ['owner'];

const wait = () => new Promise((r) => setTimeout(r, 0));
const person = (first_name: string, last_name: string) => ({ first_name, last_name });

/** admin_listing() for a live Standard listing a member is selling (migration 83: with what it has against what it shows). */
const listing = (more: Partial<StaffListing> = {}, lot: Record<string, unknown> = {}): StaffListing => ({
  lot: {
    id: 10842, title: '2018 Mazda CX-5 Maxx', status: 'live', category: 'cars', state: 'QLD', suburb: 'Rocklea', seller_id: 'seller-1', withdrawn_at: null,
    fees: { pay_mode: 'direct' }, start_price: 12000, current_bid: 0, bid_count: 0, ends_at: '2027-01-08T09:00:00Z', package: 'standard', extras: [], views: 40, take: 'Serviced on time.',
    published_at: '2026-12-20T01:00:00Z', ...lot,
  },
  private: { reserve_price: null, reserve_hidden: true, withdrawn_reason: null, withdrawn_by: null },
  seller: { ...person('Enid', 'Entwistle'), id: 'seller-1', email: 'enid@example.com', mobile: '0491570110', member_name: 'enidscars', authenticated_at: '2026-12-01T00:00:00Z',
    suspended: false, balance: 231, listed_year: 1, store: null },
  photos: [],
  fees: [{ id: 41, kind: 'fee', amount: 69, gst: 6.27, status: 'paid', reason: null, paid_at: '2026-12-20T01:00:00Z', refunded_at: null, paid_by: 'balance', plan: { package: 'standard', extras: [] } }],
  balance: [], bidders: [], removed: [], watchers: 2, questions: [], reports: [], corrections: [], sale: null, problems: [],
  has: { shows: { package: 'standard', extras: [] }, shows_name: 'Standard', has: { package: 'standard', extras: [] }, has_name: 'Standard', beyond: false, given: [] },
  ...more,
});

/** What the automatic checks found (admin_screen_checks(), migration 98): a flag on the listing, with a photo it pointed to. */
export const checksOf = (more: Record<string, unknown> = {}) => ({
  listing: { id: 77, kind: 'listing', item: '10842', status: 'done', current: true, queued_at: '2026-12-20T01:00:00Z', checked_at: '2026-12-20T01:03:00Z', model: 'claude-haiku-5-5',
    verdict: 'flag', reasons: ['contact', 'photos'], note: 'A phone number painted on the tray in photo 2.', photo_ids: ['p1', 'p2'], flagged_photos: ['p2'],
    cleared_at: null, cleared_by: null, cleared_note: null },
  history: [], questions: [], ...more,
});

/** The page with GET /api/admin/listings/{id}'s answers in turn (and its checks'), and POSTs answered by action. */
async function open(reads: StaffListing[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}, checks: unknown[] = [checksOf({ listing: null })]) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0, checked = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '10842' })) } },
      {
        provide: Api,
        useValue: {
          get: (path: string) => (path.endsWith('/checks') ? of(checks[Math.min(checked++, checks.length - 1)]) : of(reads[Math.min(read++, reads.length - 1)])),
          post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
        },
      },
    ],
  });
  // what their roles include (migration 128): an owner's, unless the test says otherwise
  TestBed.inject(Staff).roles.set(staffRoles);
  const f = TestBed.createComponent(AdminListingPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => { q(id)!.click(); await settle(); };
  return { f, el, q, sent, settle, click, reads: () => read, checksRead: () => checked };
}

describe('a listing for staff: how an asking price shows (migration 164)', () => {
  it('says it as buyers see it: in full, plus GST with the full price too, or on application', async () => {
    for (const [lot, says] of [[{ price_type: 'plus_gst', asking_price: 49500, near_offer: true }, '$45,000 + GST ($49,500 including GST)'], [{ price_type: 'poa', asking_price: null }, 'Price on application'], [{ price_type: 'asking', asking_price: 49500 }, '$49,500']] as const) {
      TestBed.resetTestingModule();
      const { q } = await open([listing({}, { method: 'classified', category: 'trucks', start_price: lot.asking_price ?? 0, ...lot })]);
      expect(q('admin-listing-asking')!.textContent).toContain(says);
      expect(q('admin-listing-asking')!.textContent).not.toMatch(/\$0\b/);
    }
  });
});

describe('a listing for staff: Buy Now on an auction (migration 152)', () => {
  it("says it's gone once bidding meets the reserve, or at the first bid without one", async () => {
    const { q } = await open([listing({}, { buy_now_price: 15000, has_reserve: true })]);
    expect(q('admin-listing-buynow')!.textContent).toBe('$15,000');
  });
  it('keeps the price it had', async () => {
    const { q } = await open([listing({}, { buy_now_price: null, buy_now_was: 15000, has_reserve: true, reserve_met: true, current_bid: 12000, bid_count: 1 })]);
    expect(q('admin-listing-buynow')!.textContent).toBe('$15,000, gone since bidding met the reserve');
  });
});

describe('a listing for staff: what it has, and a free promotion (migration 83)', () => {
  it('names its package, and says nothing when it shows only what was paid for', async () => {
    const { q, el } = await open([listing()]);
    expect(el.textContent).toContain('Standard');
    expect(q('admin-listing-beyond')).toBeNull();
    expect(q('fee-41')!.textContent).toContain('Listing fee or upgrade (Standard)');
  });

  it('warns when it shows more than was paid for or given, and names who gave what and why', async () => {
    const shown = listing({
      fees: [
        { id: 41, kind: 'fee', amount: 69, gst: 6.27, status: 'paid', reason: null, paid_at: '2026-12-20T01:00:00Z', refunded_at: null, paid_by: 'balance', plan: { package: 'standard', extras: [] } },
        { id: 42, kind: 'credit', amount: 9, gst: 0, status: 'paid', reason: 'Given by Tyrebiter: Sorry about the outage', paid_at: '2026-12-20T02:00:00Z', refunded_at: null, paid_by: null,
          plan: { package: 'standard', extras: ['highlight'] }, given: true, given_by: person('Ada', 'Admin') },
        { id: 43, kind: 'credit', amount: 109, gst: 0, status: 'paid', reason: 'Covered by your Premium dealer package', paid_at: '2026-12-20T03:00:00Z', refunded_at: null, paid_by: null,
          plan: { package: 'premium', extras: [] }, dealer: 'premium' },
      ],
      has: { shows: { package: 'premium', extras: [] }, shows_name: 'Premium', has: { package: 'standard', extras: ['highlight'] }, has_name: 'Standard + Highlight', beyond: true, given: [] },
    }, { package: 'premium' });
    const { q } = await open([shown]);
    expect(q('admin-listing-beyond')!.textContent).toContain('It shows Premium, but Standard + Highlight was paid for or given.');
    expect(q('fee-42')!.textContent).toContain('Given by Tyrebiter (Ada Admin) (Standard + Highlight)');
    expect(q('fee-42')!.textContent).toContain('Sorry about the outage');
    expect(q('fee-42')!.textContent).not.toContain('Given by Tyrebiter: Sorry');
    expect(q('fee-43')!.textContent).toContain('Covered by a dealer package (Premium)');
  });

  it('gives a promotion on top of what it has, never less, saying why, and shows what the API said', async () => {
    const after = listing({}, { package: 'premium' });
    const r = await open([listing(), after], { 'listing-give': () => of({ ok: true, note: "Given: Premium, free. The seller's been told." }) });
    await r.click('give-open');
    const pkg = r.q('give-package') as HTMLSelectElement;
    // never less than it has: Basic can't be chosen
    expect([...pkg.options].map((o) => [o.value, o.disabled])).toEqual([['basic', true], ['standard', false], ['premium', false]]);
    expect(pkg.value).toBe('standard');
    // Standard includes its subtitle; the rest can be ticked; nothing more chosen yet, so nothing to give
    expect((r.q('give-extra-subtitle')!.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(r.q('give-extra-subtitle')!.textContent).toContain('(included)');
    expect((r.q('give-save') as HTMLButtonElement).disabled).toBe(true);
    // Premium: everything it includes ticked and fixed
    pkg.value = 'premium';
    pkg.dispatchEvent(new Event('change'));
    r.f.detectChanges();
    for (const e of ['subtitle', 'highlight', 'feature']) expect((r.q(`give-extra-${e}`)!.querySelector('input') as HTMLInputElement).checked).toBe(true);
    expect(r.q('give-save')!.textContent).toContain('Give Premium, free');
    const why = r.q('give-why') as HTMLInputElement;
    why.value = 'Sorry about the outage';
    why.dispatchEvent(new Event('input'));
    r.f.detectChanges();
    (r.q('listing-give') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/listing-give', body: { lotId: 10842, package: 'premium', extras: [], why: 'Sorry about the outage' } }]);
    expect(r.q('admin-listing-notice')!.textContent).toContain("Given: Premium, free. The seller's been told.");
    expect(r.q('listing-give')).toBeNull();
    expect(r.reads()).toBe(2);
  });

  it('gives an extra on its own, and says why the API refused', async () => {
    const r = await open([listing()], {
      'listing-give': () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Say why, in a few words: the seller is told.' } })),
    });
    await r.click('give-open');
    (r.q('give-extra-feature')!.querySelector('input') as HTMLInputElement).click();
    r.f.detectChanges();
    expect(r.q('give-save')!.textContent).toContain('Give Standard + Home page, free');
    await r.click('give-save');
    expect(r.sent[0].body).toEqual({ lotId: 10842, package: 'standard', extras: ['feature'], why: '' });
    expect(r.q('give-error')!.textContent).toContain('Say why, in a few words: the seller is told.');
    expect(r.q('listing-give')).not.toBeNull();
  });

  it('gives a draft with nothing paid its listing free, and offers nothing for a listing that has closed, isn\'t a member\'s or has everything', async () => {
    const draft = listing({ fees: [], has: { shows: { package: 'basic', extras: [] }, shows_name: 'Basic', has: null, has_name: null, beyond: false, given: [] } }, { status: 'draft', package: 'basic' });
    let r = await open([draft], { 'listing-give': () => of({ ok: true, note: "Given: Basic, free. The seller's been told." }) });
    await r.click('give-open');
    expect((r.q('give-save') as HTMLButtonElement).disabled).toBe(false);
    expect(r.q('give-save')!.textContent).toContain('Give Basic, free');
    TestBed.resetTestingModule();
    r = await open([listing({}, { status: 'sold' })]);
    expect(r.q('give-open')).toBeNull();
    TestBed.resetTestingModule();
    r = await open([listing({ seller: null }, { seller_id: null })]);
    expect(r.q('give-open')).toBeNull();
    // one that already has everything: Premium includes every extra
    TestBed.resetTestingModule();
    r = await open([listing({ has: { shows: { package: 'premium', extras: [] }, shows_name: 'Premium', has: { package: 'premium', extras: [] }, has_name: 'Premium', beyond: false, given: [] } },
      { package: 'premium' })]);
    expect(r.q('give-open')).toBeNull();
  });
});

describe('a listing for staff: what the automatic checks found (migration 98)', () => {
  it('shows the flag, what Claude saw and the photo it pointed to, and says it looks fine with what was checked', async () => {
    const photos = [{ id: 'p1', path: '10842/a.jpg' }, { id: 'p2', path: '10842/b.jpg' }] as unknown as StaffListing['photos'];
    const cleared = checksOf({ listing: { ...checksOf().listing, cleared_at: '2026-12-20T02:00:00Z', cleared_by: 'Ada Admin', cleared_note: "It's the dealer's own sign." } });
    const r = await open([listing({ photos })], { screen: () => of({ check: { cleared: true } }) }, [checksOf(), cleared]);
    expect(r.q('check-line')!.textContent).toContain('Contact details, Photos');
    expect(r.q('check-line')!.textContent).toContain('A phone number painted on the tray in photo 2.');
    expect(r.q('check-seen')!.textContent).toContain('It saw all 2 photos.');
    const shown = r.q('check-photos')!.querySelectorAll('img');
    expect(shown.length).toBe(1);
    expect(shown[0].getAttribute('src')).toContain('10842/b.jpg');
    await r.click('check-fine');
    (r.el.querySelector('[data-testid="check-fine-open"] input') as HTMLInputElement).value = "It's the dealer's own sign.";
    r.el.querySelector('[data-testid="check-fine-open"] input')!.dispatchEvent(new Event('input'));
    (r.el.querySelector('[data-testid="check-fine-open"] button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/screen', body: { do: 'clear', checkId: 77, note: "It's the dealer's own sign." } }]);
    expect(r.checksRead()).toBe(2);
    expect(r.q('check-cleared')!.textContent).toContain("Ada Admin said it looks fine");
    expect(r.q('check-cleared')!.textContent).toContain("It's the dealer's own sign.");
    expect(r.q('check-fine')).toBeNull();
  });

  it('says when it\'s waiting, when nothing was found, and when Claude couldn\'t check it, and checks again', async () => {
    let r = await open([listing()], {}, [checksOf({ listing: { ...checksOf().listing, status: 'waiting', verdict: null, reasons: [], note: null, flagged_photos: [] } })]);
    expect(r.q('check-line')!.textContent).toContain('Waiting to be checked.');
    expect(r.q('check-again')).toBeNull();
    TestBed.resetTestingModule();
    r = await open([listing()], {}, [checksOf({ listing: { ...checksOf().listing, verdict: 'ok', reasons: [], note: null, flagged_photos: [] } })]);
    expect(r.q('check-line')!.textContent).toContain('nothing found');
    expect(r.q('check-fine')).toBeNull();
    TestBed.resetTestingModule();
    r = await open([listing()], { screen: () => of({ check: { again: true } }) },
      [checksOf({ listing: { ...checksOf().listing, status: 'failed', verdict: null, reasons: [], note: "Claude didn't answer (529: Overloaded).", flagged_photos: [] } })]);
    expect(r.q('check-line')!.textContent).toContain("Claude couldn't check it: Claude didn't answer (529: Overloaded).");
    expect(r.q('check-fine')).not.toBeNull();
    (r.el.querySelector('[data-testid="check-again-open"] button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/screen', body: { do: 'again', checkId: 77 } }]);
  });

  it('lists the questions it flagged, and the checks before', async () => {
    const { q } = await open([listing()], {}, [checksOf({
      listing: { ...checksOf().listing, verdict: 'ok', reasons: [], note: null, flagged_photos: [] },
      questions: [{ id: 81, kind: 'question', item: '0d6f2c1e-5a8b-4c1d-9e2f-3a4b5c6d7e8f', status: 'done', current: true, verdict: 'flag', reasons: ['scam'], note: 'Asks to pay by gift card.',
        checked_at: '2026-12-20T03:00:00Z', question: 'Can I pay with a gift card?', answer: null, photo_ids: [], flagged_photos: [], cleared_at: null }],
      history: [{ id: 70, kind: 'listing', status: 'done', current: false, verdict: 'flag', reasons: ['contact'], checked_at: '2026-12-19T03:00:00Z', photo_ids: [], flagged_photos: [] }],
    })]);
    expect(q('check-question-81')!.textContent).toContain('Can I pay with a gift card?');
    expect(q('check-question-81')!.textContent).toContain('Scam signs');
    expect(q('check-question-81')!.querySelector('a')!.getAttribute('href')).toContain('/admin/questions?id=0d6f2c1e-5a8b-4c1d-9e2f-3a4b5c6d7e8f');
    expect(q('check-history')!.textContent).toContain('Contact details');
  });

  it('says it hasn\'t been checked yet', async () => {
    const { q } = await open([listing()]);
    expect(q('check-none')!.textContent).toContain("Not checked yet");
  });
});

describe("a listing for staff: its video (migration 124)", () => {
  it('shows its YouTube video, and takes it off saying why, the seller told', async () => {
    const r = await open([listing({}, { youtube: 'dQw4w9WgXcQ' }), listing({}, { youtube: null })],
      { 'listing-video-off': () => of({ ok: true, note: "The video's off the listing. The seller's been told why." }) });
    const video = r.q('admin-listing-video')!;
    expect(video.querySelector('a')!.getAttribute('href')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(video.querySelector('a')!.getAttribute('rel')).toBe('noopener noreferrer');
    await r.click('video-off');
    expect(r.q('video-off-open')!.textContent).toContain('The seller is told why');
    const why = r.q('video-off-open')!.querySelector('input') as HTMLInputElement;
    why.value = 'Shows a phone number';
    why.dispatchEvent(new Event('input'));
    r.f.detectChanges();
    (r.q('video-off-open')!.querySelectorAll('button')[0] as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/listing-video-off', body: { lotId: 10842, why: 'Shows a phone number' } }]);
    expect(r.q('admin-listing-notice')!.textContent).toContain("The video's off the listing.");
    expect(r.q('admin-listing-video')).toBeNull();
  });

  it('shows nothing for a listing with no video', async () => {
    const r = await open([listing()]);
    expect(r.q('admin-listing-video')).toBeNull();
  });
});

describe("a listing for staff: its hotspots (migration 144)", () => {
  it('lists its hotspots, and takes one down saying why, the seller told', async () => {
    const spots = [{ id: 7, place: 'outside', kind: 'feature', label: 'Tow bar', note: 'Rated to 3,500 kg.', video: 'M7lc1UVf-VE' },
      { id: 8, place: 'inside', kind: 'damage', label: 'Seat wear', note: null, video: null }];
    const r = await open([listing({ spin_spots: spots }), listing({ spin_spots: [spots[1]] })],
      { 'spin-spot-off': () => of({ ok: true, note: "The hotspot's off the spin. The seller's been told why." }) });
    expect(r.q('admin-listing-spots')!.textContent).toContain('Its hotspots');
    expect(r.q('admin-spot-7')!.textContent).toContain('On the spin · Feature: Tow bar · Rated to 3,500 kg.');
    expect(r.q('admin-spot-8')!.textContent).toContain('Inside · Wear or damage: Seat wear');
    // its video, to look at on YouTube
    expect(r.q('admin-spot-video-7')!.getAttribute('href')).toBe('https://www.youtube.com/watch?v=M7lc1UVf-VE');
    expect(r.q('admin-spot-video-8')).toBeNull();
    await r.click('spot-off-7');
    expect(r.q('spot-off-7-open')!.textContent).toContain('Its other hotspots stay');
    const why = r.q('spot-off-7-open')!.querySelector('input') as HTMLInputElement;
    why.value = 'It covers a dent';
    why.dispatchEvent(new Event('input'));
    r.f.detectChanges();
    (r.q('spot-off-7-open')!.querySelectorAll('button')[0] as HTMLButtonElement).click();
    await r.settle();
    expect(r.sent).toEqual([{ path: '/api/admin/spin-spot-off', body: { lotId: 10842, spotId: 7, why: 'It covers a dent' } }]);
    expect(r.q('admin-listing-notice')!.textContent).toContain("The hotspot's off the spin.");
    expect(r.q('admin-spot-7')).toBeNull();
    expect(r.q('admin-spot-8')).not.toBeNull();
  });

  it('shows nothing for a listing with no hotspots, and only safety takes one down', async () => {
    let r = await open([listing()]);
    expect(r.q('admin-listing-spots')).toBeNull();
    TestBed.resetTestingModule();
    staffRoles = ['support'];
    r = await open([listing({ spin_spots: [{ id: 7, place: 'outside', kind: 'feature', label: 'Tow bar', note: null }] })]);
    expect(r.q('admin-spot-7')).not.toBeNull();
    expect(r.q('spot-off-7')).toBeNull();
    staffRoles = ['owner'];
  });
});

describe('a listing for staff: each tool is its role\'s (migration 128)', () => {
  it('shows customer support correcting and giving, never taking down, refunding or removing bids', async () => {
    const live = listing({ bidders: [{ user_id: 'b-1', first_name: 'Bea', last_name: 'Bidder', email: 'bea@example.com', mobile: null, member_name: 'bea', bid: 12500, leading: true } as never],
      reports: [{ id: 5, type: 'scam', email: 'r@example.com', details: 'Looks off', status: 'open', created_at: '2026-12-21T00:00:00Z' } as never] }, { youtube: 'dQw4w9WgXcQ' });
    let r = await open([live], {}, [checksOf()]);
    expect(['take-down', 'video-off', 'remove-bids', 'check-fine'].map((id) => !!r.q(id))).toEqual([true, true, true, true]);
    TestBed.resetTestingModule();
    staffRoles = ['support'];
    r = await open([live], {}, [checksOf()]);
    expect(['take-down', 'video-off', 'remove-bids', 'refund-fees'].map((id) => r.q(id))).toEqual([null, null, null, null]);
    expect(r.el.querySelector('tb-listing-checks')).toBeNull();
    expect(r.el.querySelector('tb-listing-correct')).not.toBeNull();
    expect(r.q('admin-listing-reports')?.querySelector('tb-staff-action') ?? null).toBeNull();
    staffRoles = ['owner'];
  });
});

describe('a listing for staff: its fees and refunds (migration 142)', () => {
  /** admin_fees(null, lot): its listing fee, paid by card, with $10 of it refunded already */
  const fees: FeeRefundsData = {
    fees: [{ item: 'listing_fee', item_id: 41, kind: 'listing_fee', fee: 41, amount: 69, gst: 6.27, refunded: 10, refunded_gst: 0.91, left: 59, how: 'card', intent: 'pi_1',
      lot: 10842, store: null, sale: null, what: 'Listing fee: 2018 Mazda CX-5 Maxx (#10842)', at: '2026-12-20T01:00:00Z', ref: 'LF-00041', note: true, pending: false }],
    refunds: [{ id: 18, kind: 'listing_fee', fee: 41, what: 'Listing fee: 2018 Mazda CX-5 Maxx (#10842)', ref: 'LF-00041', amount: 10, gst: 0.91, to: 'card', why: 'The Home page spot didn\'t show',
      status: 'done', at: '2026-12-21T01:00:00Z', lot: 10842, note: 'AN-00018', receipt: null, invoice: null }],
  };

  it('shows what\'s left of each fee and the refunds made', async () => {
    const { q } = await open([listing({ fee_refunds: fees })]);
    expect(q('fee-refunds')!.textContent).toContain('Fees and refunds');
    expect(q('fee-left-listing_fee-41')!.textContent).toBe('$59 left of $69');
    expect(q('fee-refund-made-18')!.textContent).toContain('$10.00 Listing fee: 2018 Mazda CX-5 Maxx (#10842) · back to their card · Done');
    expect(q('fee-refund-made-18')!.textContent).toContain("Why: The Home page spot didn't show.");
  });

  it('refunds one (finance): checked first, back to the card or onto the balance, then made', async () => {
    staffRoles = ['finance'];
    try {
      const after = listing({ fee_refunds: { ...fees, fees: [{ ...fees.fees[0], refunded: 69, left: 0 }] } });
      const r = await open([listing({ fee_refunds: fees }), after], {
        'fee-refund': (b) => of(b['dry'] ? { check: { ok: true, dry: true, kind: 'listing_fee', fee: 41, amount: 59, gst: 5.36, to: b['to'], left: 59, note: true } }
          : { refund: { id: 19, status: 'done', to: b['to'], amount: 59 }, note: 'Refunded $59.00 onto their balance. They\'ve been told.' }),
      });
      await r.click('fee-refund-listing_fee-41');
      // why, in a few words, before it's checked
      await r.click('fee-refund-check');
      expect(r.q('fee-refund-form')!.textContent).toContain('Say why, in 5 to 300 characters: the member sees it.');
      expect(r.sent).toEqual([]);
      const why = r.q('fee-refund-why') as HTMLInputElement;
      why.value = 'Our mistake';
      why.dispatchEvent(new Event('input'));
      (r.q('fee-refund-balance') as HTMLInputElement).click();
      await r.settle();
      await r.click('fee-refund-check');
      expect(r.sent[0]).toEqual({ path: '/api/admin/fee-refund', body: { kind: 'listing_fee', feeId: 41, amount: null, why: 'Our mistake', to: 'balance', dry: true } });
      expect(r.q('fee-refund-checked')!.textContent).toBe('Refunds $59.00 ($5.36 GST) onto their balance. They get an adjustment note for it.');
      expect(r.q('fee-refund-go')!.textContent).toBe('Refund $59.00');
      await r.click('fee-refund-go');
      expect(r.sent[1].body).toEqual({ kind: 'listing_fee', feeId: 41, amount: null, why: 'Our mistake', to: 'balance', dry: false });
      expect(r.q('admin-listing-notice')!.textContent).toContain("Refunded $59.00 onto their balance. They've been told.");
      expect(r.q('fee-left-listing_fee-41')!.textContent).toBe('Refunded in full');
      expect(r.q('fee-refund-listing_fee-41')).toBeNull();
    } finally {
      staffRoles = ['owner'];
    }
  });

  it('only finance refunds one', async () => {
    staffRoles = ['support'];
    try {
      const { q } = await open([listing({ fee_refunds: fees })]);
      expect(q('fee-left-listing_fee-41')).not.toBeNull();
      expect(q('fee-refund-listing_fee-41')).toBeNull();
    } finally {
      staffRoles = ['owner'];
    }
  });
});

describe('a listing for staff: its offers (migration 150)', () => {
  it('shows each one, who made it, and how it ended; and what an auction sold for by one', async () => {
    const o = { n: 1, quantity: 1, delivery: { kind: 'pickup' }, shipping: 0, why: null, counter: null, counter_ends_at: null, ends_at: '2026-12-21T01:00:00Z' };
    const { q, el } = await open([listing({
      price_offers: [
        { ...o, id: 31, amount: 11000, status: 'accepted', sent_at: '2026-12-20T01:00:00Z', decided_at: '2026-12-20T03:00:00Z', buyer: { ...person('Ava', 'Buyer'), id: 'u-ava', email: 'ava@x.example', member_name: 'Ava150' } },
        { ...o, id: 32, amount: 9000, status: 'declined', counter: 11500, sent_at: '2026-12-20T01:00:00Z', decided_at: '2026-12-20T02:00:00Z', buyer: null },
      ] as unknown as StaffListing['price_offers'],
      sale: { id: 's1', ref: 'TB-9', status: 'deposit_paid', price: 11000, sold_via: 'offer', created_at: '2026-12-20T03:00:00Z', buyer_says_paid_at: null, seller_paid_at: null, buyer: null },
    }, { status: 'sold', sold_price: null, bid_count: 2, current_bid: 8000 })]);
    expect(q('admin-offer-31')!.textContent).toContain('$11,000: accepted (');
    expect(q('admin-offer-31')!.textContent).toContain('Ava Buyer (Ava150)');
    expect(q('admin-offer-31')!.querySelector('a')!.getAttribute('href')).toBe('/admin/users/u-ava');
    expect(q('admin-offer-32')!.textContent).toContain('$9,000: declined');
    expect(q('admin-offer-32')!.textContent).toContain('Counter-offer: $11,500.');
    expect(q('admin-listing-offers')!.textContent).toContain('nobody else sees them at all');
    expect(el.textContent).toContain('$11,000');
    expect(el.textContent).not.toContain('$8,000');
  });

  it('says nothing on a listing with none', async () => {
    const { q } = await open([listing()]);
    expect(q('admin-listing-offers')).toBeNull();
  });
});

describe('a listing for staff: its background check (migration 157)', () => {
  const asked = (more: Record<string, unknown> = {}) => ({ id: 31, why: 'listed', status: 'done', at: '2026-12-28T00:10:00Z', plate: 'ABC12D', plate_state: 'QLD', vin: 'JM0KE1072A0123456', records_at: '2026-12-28T00:10:00Z',
    owing_at: null, matched: true, is: 'a 2018 Mazda CX-5', stolen: true, written_off: 'none', registered: 'registered', owing: null, holders: null, supplier: 'Test records', reference: 'T-31', problem: null, tries: 1,
    copied: false, by: null, dealt: null, ...more });
  const now = (more: Record<string, unknown> = {}) => ({ state: 'done', at: '2026-12-28T00:10:00Z', stolen: true, written_off: 'none', registered: 'registered', owing: null, open: true, ...more });
  const with_ = (background: unknown) => listing({ background: background as StaffListing['background'] });

  it('shows what buyers see, each time we asked, and says what was done about a stolen one', async () => {
    const { q, sent, click, el } = await open([with_({ now: now(), checks: [asked()], state: { on: true, owing: true } })], { background: () => of({ ok: true, note: 'Kept. It leaves the queue.' }) });
    expect(q('background-stolen')!.textContent).toContain('Recorded as stolen');
    expect(q('background-asked-31')!.textContent).toContain('ABC12D (QLD)');
    expect(q('background-asked-31')!.textContent).toContain('VIN JM0KE1072A0123456');
    expect(q('background-asked-31')!.textContent).toContain('Test records, T-31');
    expect(q('background-match')).toBeNull();
    await click('background-dealt');
    const box = q('background-dealt-open')!;
    const why = box.querySelector('input')!;
    why.value = 'Rang the seller: police have it as recovered';
    why.dispatchEvent(new Event('input'));
    box.querySelector('button')!.click();
    for (let i = 0; i < 3; i++) await wait();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/background', body: { lotId: 10842, do: 'dealt', note: 'Rang the seller: police have it as recovered' } });
    expect(el.textContent).toBeTruthy();
  });

  it('one the records have as something else can be said to be the right one', async () => {
    const { q } = await open([with_({ now: { state: 'unmatched', open: true, is: 'a 2009 Holden Commodore' }, checks: [asked({ matched: false, is: 'a 2009 Holden Commodore', stolen: null, written_off: null, registered: null })], state: { on: true, owing: true } })]);
    expect(q('background-why')!.textContent).toContain("We couldn't match it");
    expect(q('background-asked-31')!.textContent).toContain('For something else: a 2009 Holden Commodore');
    expect(q('background-match')).not.toBeNull();
    expect(q('background-dealt')).toBeNull();
  });

  it('dealt with once it\'s been said, off while there\'s no supplier, and nothing for a boat', async () => {
    let x = await open([with_({ now: now(), checks: [asked({ dealt: { at: '2026-12-28T01:00:00Z', note: 'Recovered', by: 'Ada Admin' } })], state: { on: false, owing: false } })]);
    expect(x.q('background-off')!.textContent).toBe("Background checks aren't on now. This is the last one.");
    expect(x.q('background-dealt')).toBeNull();
    expect(x.q('background-again')).toBeNull();
    expect(x.q('background-dealt-31')!.textContent).toContain('Ada Admin on');
    TestBed.resetTestingModule();
    x = await open([listing()]);
    expect(x.q('admin-listing-background')).toBeNull();
  });
});

describe('a listing for staff: its safety and fuel ratings (migration 158)', () => {
  const model = { name: 'Ford Falcon', series: 'FG/FG-X', from: 2008, to: 2016, overall: null, driver: 5, others: 3, avoid: 1, group: 'Large', pick: false };
  const with_ = (ratings: unknown) => listing({ ratings: ratings as StaffListing['ratings'] });

  it('shows what buyers see, and takes them off saying why', async () => {
    const { q, sent, click } = await open([with_({ off: false, safety: { edition: 2021, year: 2010, model: 'Falcon', models: [model] } })], { 'listing-ratings': () => of({ ok: true, note: "The ratings are off the listing. The seller's been told why." }) });
    expect(q('admin-listing-ratings')!.textContent).toContain('5 out of 5 for protecting its driver');
    expect(q('ratings-put-back')).toBeNull();
    await click('ratings-take-off');
    const box = q('ratings-take-off-open')!;
    const why = box.querySelector('input')!;
    why.value = "It's a Falcon from Argentina";
    why.dispatchEvent(new Event('input'));
    box.querySelector('button')!.click();
    for (let i = 0; i < 3; i++) await wait();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/listing-ratings', body: { lotId: 10842, off: true, why: "It's a Falcon from Argentina" } });
  });

  it('puts them back, says when there are none, and nothing for a boat', async () => {
    let x = await open([with_({ off: true })]);
    expect(x.q('ratings-off')!.textContent).toContain('Our team took the ratings off');
    expect(x.q('ratings-put-back')).not.toBeNull();
    TestBed.resetTestingModule();
    x = await open([with_({ off: false })]);
    expect(x.q('ratings-none')).not.toBeNull();
    expect(x.q('ratings-take-off')).toBeNull();
    TestBed.resetTestingModule();
    x = await open([listing()]);
    expect(x.q('admin-listing-ratings')).toBeNull();
  });
});
