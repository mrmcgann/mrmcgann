import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject } from 'rxjs';
import { STEADY, TROUBLE } from '@/lib/steady';
import { errorText, termsFirst, unanswered } from './errors';
import { EXTRA, POLL, Steady, notThere, steady } from './steady';

/** What /api/health says while a page is looked at. */
let health: 'fine' | 'database' | 'nothing' = 'fine';
const now = Date.UTC(2026, 11, 30, 11, 41);
/** how far our clock is ahead of the browser's (milliseconds) */
let ahead = 0;

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // (as long as the list says, neither sooner nor later)
  health = 'fine'; ahead = 0;
  vi.stubGlobal('fetch', vi.fn(() => (health === 'nothing' ? Promise.reject(new TypeError('Failed to fetch'))
    : Promise.resolve(new Response(health === 'fine' ? '{"ok":true}' : '{"ok":false,"reason":"database"}',
      { status: health === 'fine' ? 200 : 503, headers: { Date: new Date(Date.now() + ahead).toUTCString() } })))));
});
afterEach(() => { delete document.documentElement.dataset['drawn']; TestBed.resetTestingModule(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setUp() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([steady])), provideHttpClientTesting()] });
  const http = TestBed.inject(HttpClient), ctl = TestBed.inject(HttpTestingController), keep = TestBed.inject(Steady);
  const nothing = (url: string) => ctl.expectOne(url).error(new ProgressEvent('error'));
  const after = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
  const heard = <T>(p: Promise<T>) => { const got: { value?: T; error?: HttpErrorResponse } = {}; p.then((value) => { got.value = value; }, (error: HttpErrorResponse) => { got.error = error; }); return got; };
  const get = (url: string, context?: HttpContext) => heard(new Promise<unknown>((ok, no) => http.get(url, { context }).subscribe({ next: ok, error: no })));
  const post = (url: string, body: unknown) => heard(new Promise<unknown>((ok, no) => http.post(url, body).subscribe({ next: ok, error: no })));
  return { http, ctl, keep, nothing, after, get, post };
}
const old = (behind: number, age = 0) => ({ headers: { 'X-Old-Copy': String(behind), ...(age ? { Age: String(age) } : {}) } });
const dated = () => ({ headers: { Date: new Date(Date.now()).toUTCString() } });

describe('what a page shows', () => {
  it('is asked for again until it comes, however long that takes', async () => {
    const { ctl, nothing, after, get } = setUp();
    const got = get('/api/lots/1');
    nothing('/api/lots/1');
    await after(0.9);
    ctl.expectNone('/api/lots/1');
    await after(0.2);
    ctl.expectOne('/api/lots/1').flush('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway' });
    await after(2);
    ctl.expectOne('/api/lots/1').flush({ error: "Tyrebiter isn't answering just now.", code: 'unreached' }, { status: 503, statusText: 'No' });
    for (const wait of [4, 8, 15, 30, 30, 30]) { await after(wait); nothing('/api/lots/1'); }
    expect(got).toEqual({});
    await after(30);
    ctl.expectOne('/api/lots/1').flush({ id: 1 });
    await after(0);
    expect(got.value).toEqual({ id: 1 });
    ctl.verify();
  });

  it('is what we said when we did answer: not there, no, or not now for a reason of its own', async () => {
    const { ctl, after, get, keep } = setUp();
    for (const [status, body] of [[404, { error: 'Not found' }], [400, { error: 'No' }], [403, { error: 'No' }], [401, { error: 'Log in first.' }], [503, { error: "Searching with a photo isn't on.", code: 'off' }]] as const) {
      const got = get('/api/lots/2');
      ctl.expectOne('/api/lots/2').flush(body, { status, statusText: 'No' });
      await after(0);
      expect(got.error?.status).toBe(status);
      expect(notThere(got.error)).toBe(status === 404 || status === 400);
    }
    await after(60);
    ctl.verify();
    expect(keep.state()).toBeNull();
  });

  it('that goes wrong on our side is asked for twice more, then said', async () => {
    const { ctl, after, get, keep } = setUp();
    const got = get('/api/lots/3');
    const wrong = () => ctl.expectOne('/api/lots/3').flush({ error: 'Something went wrong.' }, { status: 500, statusText: 'No' });
    wrong(); await after(1); wrong(); await after(2);
    expect(got.error).toBeUndefined();
    wrong(); await after(0);
    expect(got.error?.status).toBe(500);
    expect(notThere(got.error)).toBe(false);
    expect(keep.state()).toBe('broken');
  });

  it("waits as long as we ask when there's too many asking", async () => {
    const { ctl, after, get } = setUp();
    const got = get('/api/me');
    ctl.expectOne('/api/me').flush({ error: 'Too many' }, { status: 429, statusText: 'No', headers: { 'Retry-After': '12' } });
    await after(11);
    ctl.expectNone('/api/me');
    await after(1.1);
    ctl.expectOne('/api/me').flush({ ok: true });
    await after(0);
    expect(got.value).toEqual({ ok: true });
  });

  it('and does without is asked for once, as is a price that is asked for again in a moment anyway', async () => {
    const { ctl, nothing, after, get } = setUp();
    for (const what of [EXTRA, POLL]) {
      const got = get('/api/ads', new HttpContext().set(what, true));
      nothing('/api/ads');
      await after(60);
      expect(got.error?.status).toBe(0);
      ctl.verify();
    }
  });
});

describe("saying so", () => {
  it("comes once it's gone on a little while and nothing else gets an answer, and goes as soon as we answer", async () => {
    const { ctl, nothing, after, get, keep } = setUp();
    health = 'nothing';
    get('/api/home');
    nothing('/api/home');
    await after(0.8);
    expect(keep.state()).toBeNull();
    await after(0.3); nothing('/api/home');
    await after(1.2);
    expect(keep.state()).toBe('reaching');
    health = 'fine';
    await after(0.9);
    ctl.expectOne('/api/home').flush({});
    await after(0);
    expect(keep.state()).toBeNull();
  });

  it("isn't us being away when it's only the one thing", async () => {
    const { nothing, after, get, keep } = setUp();
    get('/api/home');
    nothing('/api/home');
    await after(1.1); nothing('/api/home');
    await after(1.2);
    expect(keep.state()).toBe('some');
  });

  it("stays while our database's away, whatever still comes from what we have by heart", async () => {
    const { ctl, nothing, after, get, keep } = setUp();
    health = 'database';
    get('/api/balance');
    nothing('/api/balance');
    await after(2.1);
    expect(keep.state()).toBe('reaching');
    get('/api/legal/terms');
    ctl.expectOne('/api/legal/terms').flush({}, dated());
    await after(0.1);
    expect(keep.state()).toBe('reaching');
    health = 'fine';
    get('/api/legal/help');
    ctl.expectOne('/api/legal/help').flush({}, dated());
    await after(0.1);
    // what was waiting is asked for at once, and nothing's said while it's on its way
    expect(keep.state()).toBeNull();
    await after(1);
    expect(keep.state()).toBeNull();
    ctl.expectOne('/api/balance').flush({}, dated());
    await after(3);
    expect(keep.state()).toBeNull();
  });

  it('says when an old copy is from, once that is long enough ago to matter', async () => {
    const { ctl, after, get, keep } = setUp();
    get('/api/lots/4');
    ctl.expectOne('/api/lots/4').flush({}, old(1, 100));
    await after(0);
    expect(keep.from()).toBeNull();
    get('/api/lots/4');
    ctl.expectOne('/api/lots/4').flush({}, old(1, 600));
    await after(0);
    expect(Math.round((Date.now() - keep.from()!) / 1000)).toBe(601);
    // ours, while our database is away
    get('/api/lots/5');
    ctl.expectOne('/api/lots/5').flush({}, old(900));
    await after(0);
    expect(Math.round((Date.now() - keep.from()!) / 1000)).toBe(900);
    // and a new one is new
    for (const n of [4, 5]) { get(`/api/lots/${n}`); ctl.expectOne(`/api/lots/${n}`).flush({}, dated()); }
    await after(0);
    expect(keep.from()).toBeNull();
  });

  it('says a page drawn a while ago is, though nothing on it asks us anything', async () => {
    const { ctl, after, keep } = setUp();
    document.documentElement.dataset['drawn'] = new Date(now - 10 * 60_000).toISOString();
    keep.start(new Subject());
    expect(keep.from()).toBeNull();
    await after(2.1);
    expect(keep.from()).toBe(now - 10 * 60_000);
    expect(keep.state()).toBeNull();
    ctl.verify();
  });

  it("goes by our clock, not a browser's that's wrong", async () => {
    const { after, keep } = setUp();
    // theirs is an hour fast: the page is only a minute old
    document.documentElement.dataset['drawn'] = new Date(now - 61 * 60_000).toISOString();
    ahead = -60 * 60_000;
    keep.start(new Subject());
    await after(2.1);
    expect(keep.from()).toBeNull();
  });

  it('is about the page that is open: another one starts afresh', async () => {
    const { ctl, after, get, keep } = setUp();
    const turns = new Subject<void>();
    keep.start(turns);
    get('/api/lots/6');
    ctl.expectOne('/api/lots/6').flush({}, old(600));
    await after(0);
    expect(keep.from()).not.toBeNull();
    history.pushState(null, '', '/another');
    turns.next();
    expect(keep.from()).toBeNull();
    history.pushState(null, '', '/');
  });

  it("says they're offline, and asks for everything again the moment they're not", async () => {
    const { ctl, nothing, after, get, keep } = setUp();
    keep.start(new Subject());
    const got = get('/api/home');
    nothing('/api/home');
    dispatchEvent(new Event('offline'));
    expect(keep.offline()).toBe(true);
    for (const wait of [1, 2, 4]) { await after(wait); nothing('/api/home'); }
    dispatchEvent(new Event('online'));
    expect(keep.offline()).toBe(false);
    ctl.expectOne('/api/home').flush({ ok: 1 });
    await after(0);
    expect(got.value).toEqual({ ok: 1 });
  });
});

describe('something pressed', () => {
  it('is sent again under the same name until we answer, so it is done once', async () => {
    const { ctl, after, post } = setUp();
    const got = post('/api/bid', { lotId: 1, max: 500 });
    const first = ctl.expectOne('/api/bid');
    const name = first.request.headers.get(STEADY.header);
    expect(name).toMatch(/^[0-9a-f-]{36}$/);
    first.error(new ProgressEvent('error'));
    await after(0.6);
    const second = ctl.expectOne('/api/bid');
    expect(second.request.headers.get(STEADY.header)).toBe(name);
    second.flush({ error: "We're still working on that. Give it a moment.", code: 'running' }, { status: 409, statusText: 'No' });
    await after(1.1);
    ctl.expectOne('/api/bid').flush({ status: 'leading' });
    await after(0);
    expect(got.value).toEqual({ status: 'leading' });
    ctl.verify();
  });

  it("says we can't say when we never heard, and pressing it again is the same press", async () => {
    const { ctl, nothing, after, post } = setUp();
    const got = post('/api/buy-now', { lotId: 1 });
    const names: (string | null)[] = [];
    for (const wait of [0.6, 1.1, 2.1, 4.1, 0]) { const r = ctl.expectOne('/api/buy-now'); names.push(r.request.headers.get(STEADY.header)); r.error(new ProgressEvent('error')); await after(wait); }
    expect(new Set(names).size).toBe(1);
    expect(errorText(got.error)).toBe(TROUBLE.unsure);
    expect(unanswered(got.error)).toBe(true);
    expect(termsFirst(got.error)).toBe(false);
    // something else is a press of its own
    const other = post('/api/buy-now', { lotId: 2 });
    const o = ctl.expectOne('/api/buy-now');
    expect(o.request.headers.get(STEADY.header)).not.toBe(names[0]);
    o.flush({ ok: true });
    await after(0);
    expect(other.value).toEqual({ ok: true });
    // the same thing again, minutes later: the same name, so the first one's answer
    await after(300);
    post('/api/buy-now', { lotId: 1 });
    const again = ctl.expectOne('/api/buy-now');
    expect(again.request.headers.get(STEADY.header)).toBe(names[0]);
    again.flush({ ok: true });
    await after(0);
    // answered: the next is new
    post('/api/buy-now', { lotId: 1 });
    expect(ctl.expectOne('/api/buy-now').request.headers.get(STEADY.header)).not.toBe(names[0]);
    void nothing;
  });

  it("is in our own words when we said each time that it hadn't been done", async () => {
    const { ctl, after, post } = setUp();
    const busy = { error: 'Tyrebiter is very busy right now. Try again in a moment.', code: 'busy' };
    for (const [last, words] of [[busy, busy.error], [{ ...busy, error: 'x', unsure: true }, TROUBLE.unsure]] as const) {
      const got = post('/api/watch', { lotId: 1, on: last === busy });
      for (let i = 0; i < 5; i++) { ctl.expectOne('/api/watch').flush(i === 1 ? last : busy, { status: 503, statusText: 'No', headers: { 'Retry-After': '2' } }); await after(5.1); }
      expect(errorText(got.error)).toBe(words);
      expect(unanswered(got.error)).toBe(true);
    }
    ctl.verify();
  });

  it("isn't begun again once they've been watching long enough", async () => {
    const { ctl, after, post } = setUp();
    const got = post('/api/offer', { lotId: 1 });
    const r = ctl.expectOne('/api/offer');
    await after(30); // (the edge gives up on us)
    r.flush({ error: TROUBLE.away, code: 'unreached' }, { status: 503, statusText: 'No' });
    await after(10);
    ctl.expectNone('/api/offer');
    expect(errorText(got.error)).toBe(TROUBLE.unsure);
  });

  it('that we answered is over, whatever we said', async () => {
    const { ctl, after, post } = setUp();
    for (const [status, body] of [[400, { error: 'Bid at least $600.' }], [409, { error: 'The Terms have changed.' }], [500, { error: 'Something went wrong.' }], [402, { error: 'Your card was declined.' }]] as const) {
      const got = post('/api/bid', { lotId: 9, max: status });
      ctl.expectOne('/api/bid').flush(body, { status, statusText: 'No' });
      await after(30);
      expect(errorText(got.error)).toBe(body.error);
      expect(unanswered(got.error)).toBe(false);
      expect(termsFirst(got.error)).toBe(status === 409);
    }
    ctl.verify();
  });

  it("is sent once, with no name, when it can't be told apart from another: a password, a file", async () => {
    const { ctl, after, post } = setUp();
    for (const [url, body] of [['/api/auth/signin', { email: 'a', password: 'b' }], ['/api/listings/photos', new FormData()], ['/api/t', { p: '/' }]] as const) {
      const got = post(url, body);
      const r = ctl.expectOne(url);
      expect(r.request.headers.has(STEADY.header)).toBe(false);
      r.error(new ProgressEvent('error'));
      await after(60);
      expect(errorText(got.error)).toBe(TROUBLE.unreached);
    }
    ctl.verify();
  });
});

describe("somebody else's address", () => {
  it('is left alone', async () => {
    const { ctl, after, get } = setUp();
    const got = get('https://status.example.com/status.json');
    ctl.expectOne('https://status.example.com/status.json').error(new ProgressEvent('error'));
    await after(60);
    expect(got.error?.status).toBe(0);
    ctl.verify();
  });
});

describe('what time it is (build 25)', () => {
  const asked = async (o: ReturnType<typeof setUp>, headers: Record<string, string>, took = 0) => {
    void o.get('/api/lots/1');
    await vi.advanceTimersByTimeAsync(took);
    o.ctl.expectOne('/api/lots/1').flush({}, { headers });
    await vi.advanceTimersByTimeAsync(0);
  };
  const said = (at: number, came = at) => ({ Date: new Date(at).toUTCString(), 'X-Now': `${Math.round(came)} ${Math.round(at)}` });

  it("is by our clock, whatever the device's says, to a few thousandths of a second", async () => {
    const o = setUp();
    expect(o.keep.now()).toBe(Date.now());
    ahead = -190_000; // a device three minutes fast
    // forty thousandths there and back: what we said was true somewhere in the middle
    await asked(o, said(Date.now() + ahead + 20), 40);
    expect(Math.abs(o.keep.now() - (Date.now() + ahead))).toBeLessThanOrEqual(21);
    await asked(o, said(Date.now() + ahead + 4), 8);
    expect(Math.abs(o.keep.now() - (Date.now() + ahead))).toBeLessThanOrEqual(5);
    // one with only an ordinary date, to the second, takes nothing from that
    await asked(o, { Date: new Date(Date.now() + ahead).toUTCString() });
    expect(Math.abs(o.keep.now() - (Date.now() + ahead))).toBeLessThanOrEqual(5);
  });

  it('is as near when the answer was kept waiting', async () => {
    const o = setUp();
    ahead = 90_000;
    // three seconds before we had anything to say, and ten thousandths each way
    await asked(o, said(Date.now() + ahead + 3_010, Date.now() + ahead + 10), 3_020);
    expect(Math.abs(o.keep.now() - (Date.now() + ahead))).toBeLessThanOrEqual(11);
    expect(o.keep.sure()).toBe(true);
  });

  it("isn't taken from an answer the browser may have kept, or an old copy", async () => {
    const o = setUp();
    await asked(o, { ...said(Date.now() - 45_000), 'Cache-Control': 'public, max-age=60, s-maxage=300' });
    expect(o.keep.now()).toBe(Date.now());
    await asked(o, { ...said(Date.now() - 300_000), Age: '300' });
    expect(o.keep.now()).toBe(Date.now());
    await asked(o, { ...said(Date.now() + 5_000), 'Cache-Control': 'public, max-age=0, s-maxage=15' });
    expect(Math.abs(o.keep.now() - Date.now() - 5_000)).toBeLessThan(2);
  });

  it("a device that's been asleep knows it only guesses, until it's told again", async () => {
    const o = setUp();
    expect(o.keep.sure()).toBe(false);
    await asked(o, { Date: new Date(Date.now()).toUTCString() });
    expect(o.keep.sure()).toBe(false);
    await asked(o, said(Date.now()));
    expect(o.keep.sure()).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(o.keep.sure()).toBe(true);
    // ten minutes go by with its steady clock stopped
    vi.setSystemTime(Date.now() + 600_000);
    expect(o.keep.sure()).toBe(false);
    expect(Math.abs(o.keep.now() - Date.now())).toBeLessThan(5);
    await asked(o, said(Date.now()));
    expect(o.keep.sure()).toBe(true);
    expect(Math.abs(o.keep.now() - Date.now())).toBeLessThan(5);
  });
});
