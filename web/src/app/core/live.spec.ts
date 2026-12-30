import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import type { Followable, LiveDoc } from '@/lib/livePrices';
import { fakeApi } from '../../testing/fake-api';
import { quietLive } from '../../testing/live';
import { Api } from './api';
import { Live, newest } from './live';

const mins = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const lot = (id: number, rev: number, o: Partial<Followable> = {}): Followable => ({ id, rev, status: 'live', method: 'auction', ends_at: mins(30), ...o });
const doc = (id: number, rev: number, o: Partial<LiveDoc> = {}) => ({ id, rev, status: 'live', ends_at: mins(30), current_bid: rev * 10, bid_count: rev, ...o }) as LiveDoc;

let hidden = false;
const show = (on: boolean) => { hidden = !on; document.dispatchEvent(new Event('visibilitychange')); };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function open(o: { looks?: (path: string) => unknown } = {}) {
  const told = quietLive(), looked: string[] = [];
  TestBed.configureTestingModule({ providers: [told.provider,
    { provide: Api, useValue: fakeApi({ get: (path: string) => { looked.push(path); return o.looks ? o.looks(path) : of({ lots: [] }); } }) }] });
  return { live: TestBed.inject(Live), told, looked };
}

describe('Live prices, as a page follows them', () => {
  beforeEach(() => { vi.useFakeTimers(); hidden = false; Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete (document as unknown as { hidden?: boolean }).hidden; });

  it('is told as soon as something changes, and asks on from there', async () => {
    const { live, told, looked } = open();
    let have = lot(10599, 57);
    const news: LiveDoc[][] = [];
    const f = live.follow({ lots: () => [have], own: true, bids: true, news: (docs) => { news.push(docs); have = { ...have, rev: docs[0].rev }; } });
    await pass(0);
    expect(told.asked).toEqual(['/api/live?l=10599.57&h=1']);
    await pass(3_000);
    told.tell(doc(10599, 58));
    await pass(0);
    expect(news.map((d) => d[0].rev)).toEqual([58]);
    // it was waiting a while, so it asks again straight away; the next one comes at once, and isn't followed up for half a second
    expect(told.asked).toHaveLength(2);
    expect(told.asked[1]).toBe('/api/live?l=10599.58&h=1');
    await pass(100);
    told.tell(doc(10599, 59));
    await pass(300);
    expect(told.asked).toHaveLength(2);
    await pass(100);
    expect(told.asked[2]).toBe('/api/live?l=10599.59&h=1');
    // nothing for twenty seconds: told so, and it asks again
    await pass(20_000);
    told.tell();
    await pass(0);
    expect(told.asked).toHaveLength(4);
    expect(looked).toEqual([]);
    f.stop();
    await pass(60_000);
    expect(told.asked).toHaveLength(4);
    expect(told.waiting()).toBe(false);
  });

  it("looks for itself while it can't be told, sooner near the close, and asks to be told again in a while", async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);   // (asks again after 2.5 seconds, then 6.25, then nearly 19)
    let have = lot(1, 5, { ends_at: mins(30) });
    const { live, told, looked } = open({ looks: () => (looked.length === 2 ? throwError(() => new Error('away too')) : of({ lots: looked.length === 1 ? [doc(1, 6)] : [] })) });
    const news: number[] = [];
    live.follow({ lots: () => [have], own: true, news: (docs) => { news.push(docs[0].rev); have = { ...have, rev: docs[0].rev }; } });
    await pass(0);
    told.away();
    await pass(0);
    expect(looked).toEqual(['/api/lots/live?l=1.5']);
    expect(news).toEqual([6]);
    // a few seconds on it asks to be told again
    await pass(5_100);
    expect(looked).toHaveLength(1);
    expect(told.asked).toEqual(['/api/live?l=1.5', '/api/live?l=1.6']);
    // away again, for longer each time
    told.away();
    await pass(0);
    expect(looked).toHaveLength(2);   // (that one had no answer either)
    have = { ...have, ends_at: mins(1) };
    await pass(5_100);
    expect(looked).toHaveLength(3);
    // (it's closing within a couple of minutes now: every two seconds)
    await pass(2_100);
    expect([looked.length, told.asked.length]).toEqual([3, 3]);
    told.away();
    await pass(6_100);
    expect([looked.length, told.asked.length]).toEqual([7, 3]);
  });

  it("an auction's last two minutes are looked at as well: a live service that's stuck can't say so", async () => {
    let have = lot(1, 5, { ends_at: mins(10) }), now: LiveDoc[] = [];
    const { live, told, looked } = open({ looks: () => of({ lots: now }) });
    const news: number[] = [];
    live.follow({ lots: () => [have], own: true, news: (docs) => { news.push(docs[0].rev); have = { ...have, rev: docs[0].rev }; } });
    await pass(11_000);
    expect([looked.length, told.asked.length]).toEqual([0, 1]);
    have = { ...have, ends_at: mins(1.9) };
    await pass(10_000);
    // (nothing's happened: the question goes on waiting)
    expect([looked.length, told.asked.length]).toEqual([2, 1]);
    now = [doc(1, 6)];
    await pass(5_000);
    expect(news).toEqual([6]);
    expect(told.asked).toEqual(['/api/live?l=1.5', '/api/live?l=1.6']);
    // what it's already been told isn't told it again
    await pass(5_000);
    expect(news).toEqual([6]);
    expect(told.asked).toHaveLength(2);
  });

  it("once it couldn't be told, it looks as well until it has been again", async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    let have = lot(1, 5), now: LiveDoc[] = [];
    const { live, told, looked } = open({ looks: () => of({ lots: now }) });
    const news: number[] = [];
    live.follow({ lots: () => [have], own: true, news: (docs) => { news.push(docs[0].rev); have = { ...have, rev: docs[0].rev }; } });
    await pass(12_000);
    // (half an hour to go, and nothing says it isn't being told: it only waits)
    expect([looked.length, told.asked.length]).toEqual([0, 1]);
    told.away();
    await pass(5_100);
    expect([looked.length, told.asked.length, told.waiting()]).toEqual([1, 2, true]);
    // it's waiting to be told again, but whoever's to tell it is stuck: what's new is found all the same, each time
    now = [doc(1, 6)];
    await pass(5_100);
    expect(news).toEqual([6]);
    now = [doc(1, 7)];
    await pass(5_100);
    expect(news).toEqual([6, 7]);
    expect(told.waiting()).toBe(true);
    // told again: that's enough, and it stops looking
    told.tell(doc(1, 8));
    await pass(1_000);
    expect(news).toEqual([6, 7, 8]);
    const before = looked.length;
    now = [doc(1, 9)];
    await pass(16_000);
    expect([looked.length, told.waiting()]).toEqual([before, true]);
    expect(news).toEqual([6, 7, 8]);
  });

  it('"nothing new" at once is nobody keeping it waiting: it looks for itself, never asks again and again', async () => {
    const { live, told, looked } = open();
    live.follow({ lots: () => [lot(1, 5)], own: true, news: () => undefined });
    for (let i = 0; i < 100; i++) { await pass(100); told.tell(); }
    expect(told.asked.length).toBeLessThan(5);
    expect(looked.length).toBeGreaterThan(0);
    expect(looked.length).toBeLessThan(6);
  });

  it("never while nobody's looking at the page", async () => {
    const { live, told, looked } = open();
    show(false);
    live.follow({ lots: () => [lot(1, 5)], own: true, news: () => undefined });
    await pass(60_000);
    expect(told.asked).toEqual([]);
    show(true);
    await pass(0);
    expect(told.asked).toHaveLength(1);
    show(false);
    await pass(0);
    expect(told.waiting()).toBe(false);
    await pass(600_000);
    expect(told.asked).toHaveLength(1);
    show(true);
    await pass(0);
    expect(told.asked).toHaveLength(2);
    expect(looked).toEqual([]);
  });

  it("follows what there is to follow: what's closed isn't, and what's come since is", async () => {
    const { live, told } = open();
    let have: Followable[] = [lot(3, 1), lot(1, 1, { ends_at: mins(5_000) }), lot(2, 1, { status: 'sold' }), lot(4, 1, { method: 'classified' })];
    const f = live.follow({ lots: () => have, own: true, news: () => undefined });
    await pass(0);
    expect(told.asked).toEqual(['/api/live?l=1.1,3.1']);
    f.changed();   // (nothing is)
    await pass(0);
    expect(told.asked).toHaveLength(1);
    have = [lot(3, 1), lot(9, 4)];
    f.changed();
    await pass(0);
    expect(told.asked[1]).toBe('/api/live?l=3.1,9.4');
    have = [];
    f.changed();
    await pass(0);
    expect(told.waiting()).toBe(false);
    expect(told.asked).toHaveLength(2);
  });

  it('the cards in a list: those closing within the hour, all in one question, for as long as they are on the page', async () => {
    const { live, told } = open();
    const soon = lot(7, 2, { ends_at: mins(40) }), later = lot(8, 2, { ends_at: mins(300) }), asking = lot(5, 2, { ends_at: mins(20) });
    const a = live.card(() => soon), b = live.card(() => later), c = live.card(() => asking), again = live.card(() => soon);
    await pass(60);
    expect(told.asked).toEqual(['/api/live?l=5.2,7.2&x=1']);
    told.tell(doc(7, 3));
    await pass(600);
    expect(a.now()?.rev).toBe(3);
    expect(again.now()?.rev).toBe(3);
    expect(b.now()).toBeNull();
    expect(newest({ ...soon, current_bid: 20 }, a.now())).toMatchObject({ id: 7, rev: 3, current_bid: 30, method: 'auction' });
    expect(told.asked[1]).toBe('/api/live?l=5.2,7.3&x=1');
    c.stop();
    a.stop();
    await pass(60);
    expect(told.asked[2]).toBe('/api/live?l=7.3&x=1');
    again.stop();
    b.stop();
    await pass(60);
    expect(told.waiting()).toBe(false);
  });

  it("while it isn't sure what time it is, it asks what's so now before it waits: at first, and after a sleep", async () => {
    let have = lot(1, 5);
    const { live, told, looked } = open({ looks: () => { told.unsure(false); return of({ lots: [doc(1, 7)] }); } });
    told.unsure();
    live.follow({ lots: () => [have], own: true, news: (docs) => { have = { ...have, rev: docs[0].rev }; } });
    await pass(0);
    expect([looked, told.asked]).toEqual([['/api/lots/live?l=1.5'], []]);
    await pass(2_100);
    expect(told.asked).toEqual(['/api/live?l=1.7']);
    // the lid's shut with the page open, and opened again
    told.unsure();
    await pass(2_100);
    expect(looked).toEqual(['/api/lots/live?l=1.5', '/api/lots/live?l=1.7']);
    await pass(600);
    expect(told.asked).toHaveLength(2);
  });

  it("one that never says what time it is is still told", async () => {
    const { live, told, looked } = open();
    told.unsure();
    live.follow({ lots: () => [lot(1, 5)], own: true, news: () => undefined });
    await pass(600);
    expect([looked.length, told.asked.length]).toEqual([1, 1]);
    await pass(20_000);
    told.tell();
    await pass(0);
    expect([looked.length, told.asked.length]).toEqual([1, 2]);
  });

  it('a copy from before the one the page has changes nothing', () => {
    const was = { id: 7, rev: 9, current_bid: 90 };
    expect(newest(was, doc(7, 8))).toBe(was);
    expect(newest(was, doc(6, 20))).toBe(was);
    expect(newest(was, null)).toBe(was);
  });
});
