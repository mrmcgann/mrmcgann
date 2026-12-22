import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { TOP_PICKS_PAGE, TOP_PICK_ERRORS, type TopPickListing, type TopPicksData } from '@/lib/dealerWords';
import { Api } from '../../core/api';
import { DealerTopPicksPage } from './top-picks';

const wait = () => new Promise((r) => setTimeout(r, 0));
const listing = (id: number, title: string, ref: string | null, price: number | null): TopPickListing => ({
  id, title, method: 'classified', price, state: 'QLD', stock_ref: ref, cover_url: null, ends_at: null,
});
const LISTINGS = [listing(101, '2019 Toyota HiLux SR5', 'A17', 41990), listing(102, '2020 Ford Ranger XLT', 'B22', 45990), listing(103, '2021 Isuzu D-Max SX', null, null),
  listing(104, '2018 Mazda BT-50 XT', 'C9', 29990)];
const fresh: TopPicksData = { store: { name: 'Stella Motors', slug: 'stella-motors', live: true, colour: '#0B6E4F' }, max: 10, picks: [102], listings: LISTINGS };

function open(get: () => Observable<unknown>, post: (body: { picks: number[] }) => Observable<unknown> = (b) => of({ ...fresh, ...b })) {
  const sent: { picks: number[] }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Api, useValue: { get, post: (_: string, body: { picks: number[] }) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerTopPicksPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const press = (id: string) => { q(id)!.click(); fixture.detectChanges(); };
  const type = (value: string) => { const i = q('tp-search') as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = async () => { (q('tp-save')!.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  const picks = () => [...el.querySelectorAll('[data-testid^="tp-pick-"]')].map((x) => Number(x.getAttribute('data-testid')!.slice(8)));
  return { el, q, sent, settle, press, type, submit, picks };
}

describe('top picks', () => {
  it('adds the business\'s live listings, puts them in order, takes one off, and saves them in that order', async () => {
    const { q, sent, settle, press, submit, picks } = open(() => of(fresh));
    await settle();
    expect(q('tp-not-live')).toBeNull();
    expect(q('tp-picks')!.querySelector('h3')!.textContent).toBe(TOP_PICKS_PAGE.picks(1, 10));
    expect(picks()).toEqual([102]);
    // each listing to choose from, with its number, stock number and price; the one picked already says so
    expect(q('tp-row-101')!.textContent).toContain('Listing 101, stock number A17 · $41,990');
    expect(q('tp-row-103')!.textContent).toContain('Listing 103');
    expect(q('tp-row-103')!.textContent).not.toContain('·');
    expect(q('tp-picked-102')!.textContent).toBe(TOP_PICKS_PAGE.picked);
    expect(q('tp-add-101')!.getAttribute('aria-label')).toBe('Add 2019 Toyota HiLux SR5 to your top picks');
    press('tp-add-104');
    press('tp-add-101');
    expect(picks()).toEqual([102, 104, 101]);
    // the first can't go up, the last can't go down
    expect((q('tp-up-102') as HTMLButtonElement).disabled).toBe(true);
    expect((q('tp-down-101') as HTMLButtonElement).disabled).toBe(true);
    press('tp-up-101');
    expect(picks()).toEqual([102, 101, 104]);
    press('tp-down-102');
    expect(picks()).toEqual([101, 102, 104]);
    press('tp-remove-102');
    expect(picks()).toEqual([101, 104]);
    expect(q('tp-add-102')).not.toBeNull();
    await submit();
    expect(sent).toEqual([{ picks: [101, 104] }]);
    expect(q('tp-saved')!.textContent).toBe(TOP_PICKS_PAGE.saved);
    expect(q('tp-store')!.getAttribute('href')).toBe('/stores/stella-motors');
  });

  it('finds a listing by its title, stock number or number, and lists 30 at a time', async () => {
    const many = Array.from({ length: 34 }, (_, i) => listing(200 + i, `Listing ${i} ute`, `S${i}`, 10000 + i));
    const { q, el, settle, type } = open(() => of({ ...fresh, picks: [], listings: [...LISTINGS, ...many] }));
    await settle();
    const rows = () => el.querySelectorAll('[data-testid^="tp-row-"]').length;
    expect(rows()).toBe(30);
    expect(q('tp-more')!.textContent).toBe(TOP_PICKS_PAGE.more(30, 38));
    type('ranger');
    expect(rows()).toBe(1);
    expect(q('tp-row-102')).not.toBeNull();
    type('c9');
    expect(q('tp-row-104')).not.toBeNull();
    type('#103');
    expect(q('tp-row-103')).not.toBeNull();
    type('nothing like it');
    expect(q('tp-no-match')!.textContent).toBe(TOP_PICKS_PAGE.noMatch);
  });

  it('stops at 10, says so, and shows a refusal in the API\'s words', async () => {
    const many = Array.from({ length: 11 }, (_, i) => listing(300 + i, `Ute ${i}`, null, 20000));
    const refused = new HttpErrorResponse({ status: 400, error: { error: TOP_PICK_ERRORS.live } });
    const { q, sent, settle, press, submit, picks } = open(() => of({ ...fresh, picks: many.slice(0, 9).map((l) => l.id), listings: many }), () => throwError(() => refused));
    await settle();
    expect(q('tp-full')).toBeNull();
    press('tp-add-309');
    expect(picks().length).toBe(10);
    expect(q('tp-full')!.textContent).toBe(TOP_PICKS_PAGE.full(10));
    expect((q('tp-add-310') as HTMLButtonElement).disabled).toBe(true);
    await submit();
    expect(sent.length).toBe(1);
    expect(q('tp-error')!.textContent).toBe(TOP_PICK_ERRORS.live);
    expect(q('tp-saved')).toBeNull();
  });

  it('says when the store isn\'t on show, and when there\'s nothing live to choose from', async () => {
    const { q, settle, submit } = open(() => of({ ...fresh, store: { ...fresh.store, live: false }, picks: [], listings: [] }), (b) => of({ ...fresh, store: { ...fresh.store, live: false }, ...b, listings: [] }));
    await settle();
    expect(q('tp-not-live')!.textContent).toBe(TOP_PICKS_PAGE.notLive);
    expect(q('tp-none')!.textContent).toBe(TOP_PICKS_PAGE.none);
    expect(q('tp-nothing')!.textContent).toBe(TOP_PICKS_PAGE.nothingLive);
    expect(q('tp-store')).toBeNull();
    await submit();
    expect(q('tp-saved')!.textContent).toBe(TOP_PICKS_PAGE.savedLater);
  });

  it('offers to try again when it doesn\'t load', async () => {
    let calls = 0;
    const { q, settle } = open(() => { calls++; return calls === 1 ? throwError(() => new Error('down')) : of(fresh); });
    await settle();
    expect(q('tp-failed')!.textContent).toContain(TOP_PICKS_PAGE.failed);
    q('tp-failed')!.querySelector('button')!.click();
    await settle();
    expect(q('tp-failed')).toBeNull();
    expect(q('tp-picks')).not.toBeNull();
  });
});
