import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { DEALER_STOCK_ACKS, STOCK_COLUMNS, STOCK_UPLOAD_PAGE, STOCK_WORDS, stockTemplate } from '@/lib/stockFile';
import { Api } from '../../core/api';
import { DealerUploadPage, type StockCheck, type StockHome, type StockImportView } from './upload';

const wait = () => new Promise((r) => setTimeout(r, 0));
const settings = {
  suburb: null, state: null, postcode: null, gst: null, remove_missing: true, feed_url: null, key_hint: null, key_made_at: null, acks: null, acks_version: null,
  acks_at: null, pulled_at: null, pull_problem: null, last_import: null,
};
const home = (o: Partial<StockHome> = {}): StockHome => ({
  store: 7, name: 'Stella Motors', slug: 'stella-motors', live: true, package: true, tier: 'lite', limit: 10, used: 2, cant: 'gst',
  cantWords: 'Say whether your business is registered for GST first, in your stock settings.', settings, imports: [], version: '2026-12-20', ...o,
});
const checked: StockCheck = {
  checked: { rows: 5, add: 2, change: 1, same: 0, down: 0, sold: 0, full: 0, problems: 1, skipped: 0, kept: 0, photos: true }, remove: false,
  problems: [{ n: 4, ref: 'U3', title: '2019 Toyota HiLux SR5', why: 'Leave phone numbers, emails and websites out of the description: buyers ask through Tyrebiter.' }],
  lists: { add: [{ n: 2, ref: 'U1', title: '2019 Toyota HiLux SR5' }, { n: 3, ref: 'U2', title: '2019 Toyota Corolla SR5' }], change: [{ n: 5, ref: 'U9', title: '2018 Mazda BT-50', what: ['Price'] }], down: [], full: [] },
};
const brought: StockImportView = {
  id: 41, source: 'upload', file: 'stock.csv', status: 'done', created_at: '2026-12-20T07:00:00Z', finished_at: '2026-12-20T07:00:02Z', checked: { add: 2 },
  result: { added: 2, changed: 1 }, problems: [], total: 3, next: 3,
  photos: { waiting: 4, done: 0, listings: 1, failed: [{ lot: 9, title: '2019 Toyota HiLux SR5', ref: 'U1', url: 'https://img.example/u1-2.jpg', why: 'Its address answered with an error.' }] },
};

function open(reads: Record<string, () => Observable<unknown>>, posts: Record<string, (body: Record<string, unknown>) => Observable<unknown>> = {}) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: Api,
        useValue: {
          get: (path: string) => (reads[path] ?? reads['*'])(),
          post: (_path: string, body: Record<string, unknown>) => { sent.push(body); return posts[String(body['op'])]?.(body) ?? of({}); },
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(DealerUploadPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { fixture, el, q, sent, settle };
}

describe('stock upload', () => {
  it('asks for the stock settings first, then keeps them', async () => {
    const saved = home({ cant: null, settings: { ...settings, suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', gst: true, acks: DEALER_STOCK_ACKS.map(([k]) => k), acks_version: '2026-12-20', acks_at: '2026-12-20T06:00:00Z' } });
    const { q, sent, settle } = open({ '/api/dealer/stock-upload': () => of(home()) }, { settings: () => of(saved) });
    await settle();
    expect(q('su-package')!.textContent).toContain('Your Lite dealer package covers 10 listings at once. 2 are up now.');
    // the settings are open until they're done
    expect(q('su-settings-save')).not.toBeNull();
    (q('su-gst-yes') as HTMLInputElement).click();
    for (const [k] of DEALER_STOCK_ACKS) (q(`su-ack-${k}`) as HTMLInputElement).click();
    const suburb = q('su-suburb') as HTMLInputElement;
    suburb.value = 'Eagle Farm';
    suburb.dispatchEvent(new Event('input'));
    (q('su-settings-save') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'settings', suburb: 'Eagle Farm', gst: true, acks: DEALER_STOCK_ACKS.map(([k]) => k) });
    expect(q('su-settings-save')).toBeNull();
    expect(q('su-settings')!.textContent).toContain('Stock at Eagle Farm QLD 4009. Registered for GST.');
    expect(q('su-settings')!.textContent).toContain('Accepted on');
  });

  it('checks a file, shows what it will do and brings it in', async () => {
    const ready = home({ cant: null, settings: { ...settings, gst: true, acks: DEALER_STOCK_ACKS.map(([k]) => k), acks_version: '2026-12-20' } });
    const { q, el, sent, settle, fixture } = open({ '/api/dealer/stock-upload': () => of(ready), '*': () => of({ ...brought, photos: { ...brought.photos, waiting: 0 } }) },
      { check: () => of(checked), import: () => of(brought) });
    await settle();
    expect(q('su-check')!.hasAttribute('disabled')).toBe(true);
    const input = q('su-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['Stock number,Price\nU1,52990\n'], 'stock.csv', { type: 'text/csv' })] });
    input.dispatchEvent(new Event('change'));
    await settle();
    (q('su-check') as HTMLButtonElement).click();
    await settle();
    expect(sent.find((b) => b['op'] === 'check')).toMatchObject({ text: 'Stock number,Price\nU1,52990\n', removeMissing: false });
    expect(q('su-count-add')!.textContent).toContain('2');
    expect(q('su-count-problems')!.textContent).toContain('1');
    expect(q('su-problems')!.textContent).toContain('Row 4, stock number U3');
    expect(q('su-list-change')!.textContent).toContain('Price');
    (q('su-bring') as HTMLButtonElement).click();
    await settle();
    expect(sent.find((b) => b['op'] === 'import')).toMatchObject({ name: 'stock.csv', removeMissing: false });
    expect(q('su-view')!.textContent).toContain(STOCK_UPLOAD_PAGE.doneTitle);
    expect(q('su-result-added')!.textContent).toContain('2');
    expect(q('su-photos-waiting')!.textContent).toContain('4 photos still to come in.');
    expect(q('su-photos-failed')!.textContent).toContain('https://img.example/u1-2.jpg');
    // the check's gone: the next file starts afresh
    expect(q('su-check-result')).toBeNull();
    fixture.destroy();
    expect(el).toBeTruthy();
  });

  it("can't bring a file in until the settings are done, and says why", async () => {
    const { q, settle } = open({ '/api/dealer/stock-upload': () => of(home({ cant: 'acks', cantWords: 'Accept the stock declarations first, in your stock settings.' })) },
      { check: () => of(checked) });
    await settle();
    const input = q('su-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'stock.csv')] });
    input.dispatchEvent(new Event('change'));
    await settle();
    (q('su-check') as HTMLButtonElement).click();
    await settle();
    expect(q('su-cant')!.textContent).toContain('Accept the stock declarations first');
    expect(q('su-bring')!.hasAttribute('disabled')).toBe(true);
  });

  it("until the store is on show, says so; a file the API refuses says why", async () => {
    const none = open({ '/api/dealer/stock-upload': () => of(home({ live: false, package: false, cant: 'not_live' })) });
    await none.settle();
    expect(none.q('su-not-live')!.textContent).toContain(STOCK_UPLOAD_PAGE.notLive);
    expect(none.q('su-not-live')!.querySelector('a')!.getAttribute('href')).toBe('/account/store');
    expect(none.q('su-file')).toBeNull();
    TestBed.resetTestingModule();
    const refused = open({ '/api/dealer/stock-upload': () => of(home({ cant: null })) },
      { check: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Add a Stock number column: it\'s how we match each row to its listing.' } })) });
    await refused.settle();
    const input = refused.q('su-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['Make,Price\n'], 'stock.csv')] });
    input.dispatchEvent(new Event('change'));
    await refused.settle();
    (refused.q('su-check') as HTMLButtonElement).click();
    await refused.settle();
    expect(refused.q('su-file-error')!.textContent).toContain('Add a Stock number column');
  });

  it('makes a feed key, shown once, and lists the latest files', async () => {
    const withFiles = home({ cant: null, imports: [{ id: 41, source: 'push', file: 'feed', status: 'done', created_at: '2026-12-20T07:00:00Z', finished_at: null, checked: {}, result: { added: 3, down: 1 }, problems: 2 }] });
    const { q, settle } = open({ '/api/dealer/stock-upload': () => of(withFiles), '*': () => of(brought) }, { key: () => of({ key: 'tbf_made-up-for-this-test', hint: 'test' }) });
    await settle();
    expect(q('su-feed-address')!.textContent).toContain('/api/feeds/stock');
    expect(q('su-history')!.textContent).toContain('Sent by your software');
    expect(q('su-history')!.textContent).toContain('3');
    (q('su-make-key') as HTMLButtonElement).click();
    await settle();
    expect(q('su-key')!.textContent).toBe('tbf_made-up-for-this-test');
    expect(q('su-remove-key')).not.toBeNull();
  });

  it('for someone on the team with stock uploads only, leaves the settings, the feed and its key to the owner and managers', async () => {
    const done = { ...settings, suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', gst: true, feed_url: 'https://dms.example/stock.csv', key_hint: 'a1b2',
      key_made_at: '2026-12-20T06:00:00Z', acks: DEALER_STOCK_ACKS.map(([k]) => k), acks_version: '2026-12-20', acks_at: '2026-12-20T06:00:00Z' };
    const { q, settle } = open({ '/api/dealer/stock-upload': () => of(home({ cant: null, settings: done, access: { role: 'stock', rights: ['reports', 'stock'] } })) });
    await settle();
    expect(q('su-settings-change')).toBeNull();
    expect(q('su-settings-team')!.textContent).toContain('the business\'s owner and managers');
    expect(q('su-feed-url')).toBeNull();
    expect(q('su-make-key')).toBeNull();
    expect(q('su-key-hint')!.textContent).toContain('a1b2');
    // a file is theirs to bring in
    expect(q('su-file')).not.toBeNull();
  });

  it("without a dealer package, parts still load (free); only the owner is sent to get one", async () => {
    const { q, settle } = open({ '/api/dealer/stock-upload': () => of(home({ package: false, access: { role: 'manager', rights: ['reports', 'leads', 'stock', 'settings', 'team'] } })) });
    await settle();
    expect(q('su-no-package')!.textContent).toContain(STOCK_UPLOAD_PAGE.noPackage);
    expect(q('su-no-package')!.querySelector('a')).toBeNull();
    expect(q('su-package')).toBeNull();
    expect(q('su-file')).not.toBeNull();
    TestBed.resetTestingModule();
    const own = open({ '/api/dealer/stock-upload': () => of(home({ package: false })) });
    await own.settle();
    expect(own.q('su-no-package')!.querySelector('a')!.textContent).toBe(STOCK_UPLOAD_PAGE.noPackageLink);
  });

  it("a part that's sold some: its notes apart from the rows left out, and one out of stock said so", async () => {
    const { q, settle } = open({ '/api/dealer/stock-upload': () => of(home({ cant: null })) }, {
      check: () => of({
        checked: { rows: 3, add: 0, change: 1, down: 1, sold: 0, same: 0, full: 0, problems: 1, notes: 1, skipped: 0, kept: 0, photos: false }, remove: false,
        problems: [{ n: 2, ref: 'P1', title: 'Bosch alternator', why: STOCK_WORDS.soldStays, note: true }, { n: 4, ref: 'P4', title: 'LED light bar', why: STOCK_WORDS.wholeDollars }],
        lists: { add: [], full: [], change: [{ n: 2, ref: 'P1', title: 'Bosch alternator', what: ['Quantity'] }], down: [{ n: 3, ref: 'P2', title: 'Pioneer head unit', sold: false, why: 'stock' }] },
      }),
    });
    await settle();
    const input = q('su-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['Stock number,Price\nP1,35\n'], 'parts.csv')] });
    input.dispatchEvent(new Event('change'));
    await settle();
    (q('su-check') as HTMLButtonElement).click();
    await settle();
    expect(q('su-problems')!.querySelectorAll('li')).toHaveLength(1);
    expect(q('su-problems')!.textContent).toContain(STOCK_WORDS.wholeDollars);
    expect(q('su-notes')!.textContent).toContain(STOCK_UPLOAD_PAGE.notesTitle);
    expect(q('su-notes')!.textContent).toContain(STOCK_WORDS.soldStays);
    expect(q('su-list-down')!.textContent).toContain(STOCK_UPLOAD_PAGE.outOfStock);
  });

  it("the template has every column, with an example row", () => {
    const lines = stockTemplate().replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0].split(',')).toEqual(STOCK_COLUMNS.map((c) => c.head));
    expect(lines).toHaveLength(2);
  });
});
