import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { AdminListingPage, type StaffListing } from './listing';

const wait = () => new Promise((r) => setTimeout(r, 0));
const person = (first_name: string, last_name: string) => ({ first_name, last_name });

/** admin_listing() for a live Standard listing a member is selling (migration 83: with what it has against what it shows). */
const listing = (more: Partial<StaffListing> = {}, lot: Record<string, unknown> = {}): StaffListing => ({
  lot: {
    id: 10842, title: '2018 Mazda CX-5 Maxx', status: 'live', category: 'cars', state: 'QLD', suburb: 'Rocklea', seller_id: 'seller-1', withdrawn_at: null,
    fees: { pay_mode: 'direct' }, start_price: 12000, current_bid: 0, bid_count: 0, ends_at: '2027-01-08T09:00:00Z', package: 'standard', extras: [], views: 40, take: 'Serviced on time.',
    published_at: '2026-12-20T01:00:00Z', ...lot,
  },
  private: { reserve_price: 12000, withdrawn_reason: null, withdrawn_by: null },
  seller: { ...person('Enid', 'Entwistle'), id: 'seller-1', email: 'enid@example.com', mobile: '0491570110', member_name: 'enidscars', authenticated_at: '2026-12-01T00:00:00Z',
    suspended: false, balance: 231, listed_year: 1, store: null },
  photos: [],
  fees: [{ id: 41, kind: 'fee', amount: 69, gst: 6.27, status: 'paid', reason: null, paid_at: '2026-12-20T01:00:00Z', refunded_at: null, paid_by: 'balance', plan: { package: 'standard', extras: [] } }],
  balance: [], bidders: [], removed: [], watchers: 2, questions: [], reports: [], corrections: [], sale: null, problems: [],
  has: { shows: { package: 'standard', extras: [] }, shows_name: 'Standard', has: { package: 'standard', extras: [] }, has_name: 'Standard', beyond: false, given: [] },
  ...more,
});

/** The page with GET /api/admin/listings/{id}'s answers in turn, and POSTs answered by action. */
async function open(reads: StaffListing[], posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '10842' })) } },
      {
        provide: Api,
        useValue: {
          get: () => of(reads[Math.min(read++, reads.length - 1)]),
          post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path.split('/').pop()!](body); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(AdminListingPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => { q(id)!.click(); await settle(); };
  return { f, el, q, sent, settle, click, reads: () => read };
}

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
