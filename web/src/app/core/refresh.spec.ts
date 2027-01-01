import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { createHash } from 'node:crypto';
import { firstThings, refreshExpired, refreshable } from './refresh';
import { Session } from './session';

function setUp(signedIn: boolean, refreshWorks: boolean) {
  const calls = { refresh: 0 };
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([refreshExpired])),
      provideHttpClientTesting(),
      { provide: Session, useValue: { browser: true, hasCookie: () => signedIn, refresh: () => { calls.refresh++; return Promise.resolve(refreshWorks); } } },
    ],
  });
  return { http: TestBed.inject(HttpClient), ctl: TestBed.inject(HttpTestingController), calls };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('refreshing a pass that ran out', () => {
  it('is for our API only, never signing in itself', () => {
    expect(refreshable('/api/me')).toBe(true);
    expect(refreshable('https://tyrebiter.com.au/api/balance?x=1')).toBe(true);
    expect(refreshable('/api/auth/refresh')).toBe(false);
    expect(refreshable('/api/auth/signin')).toBe(false);
    for (const open of ['join', 'join/verify', 'forgot/verify', 'callback', 'signout', 'passkey/options', 'not-me', 'device']) expect(refreshable(`/api/auth/${open}`)).toBe(false);
    // a pass lasts a quarter of an hour, so these run out of it on a page that's been open a while
    for (const theirs of ['security', 'password', 'email', 'email/verify', 'fresh', 'two-step', 'check', 'check/send']) expect(refreshable(`/api/auth/${theirs}`)).toBe(true);
    expect(refreshable('/auctions')).toBe(false);
    expect(refreshable('/apix/me')).toBe(false);
  });

  it('refreshes once and tries again when the API says sign in first', async () => {
    const { http, ctl, calls } = setUp(true, true);
    const answer = firstValueFrom(http.get<{ ok: boolean }>('/api/balance'));
    ctl.expectOne('/api/balance').flush({ error: 'Sign in first.' }, { status: 401, statusText: 'Unauthorized' });
    await tick();
    ctl.expectOne('/api/balance').flush({ ok: true });
    expect(await answer).toEqual({ ok: true });
    expect(calls.refresh).toBe(1);
    ctl.verify();
  });

  it("passes the refusal on when the refresh fails, or nobody's signed in", async () => {
    for (const [signedIn, works] of [[true, false], [false, true]] as const) {
      TestBed.resetTestingModule();
      const { http, ctl, calls } = setUp(signedIn, works);
      const answer = firstValueFrom(http.get('/api/balance')).then(() => 'ok', (e: { status: number }) => e.status);
      ctl.expectOne('/api/balance').flush({ error: 'Sign in first.' }, { status: 401, statusText: 'Unauthorized' });
      expect(await answer).toBe(401);
      expect(calls.refresh).toBe(signedIn ? 1 : 0);
      ctl.verify();
    }
  });

  it('leaves other refusals alone', async () => {
    const { http, ctl, calls } = setUp(true, true);
    const answer = firstValueFrom(http.post('/api/profile', {})).then(() => 'ok', (e: { status: number }) => e.status);
    ctl.expectOne('/api/profile').flush({ errors: { first_name: 'Enter your first name.' } }, { status: 400, statusText: 'Bad Request' });
    expect(await answer).toBe(400);
    expect(calls.refresh).toBe(0);
  });
});

describe('something wanted before a press is done', () => {
  const setUpFirst = () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([firstThings, refreshExpired])),
        provideHttpClientTesting(),
        { provide: Session, useValue: { browser: true, hasCookie: () => true, refresh: () => Promise.resolve(true) } },
      ],
    });
    return { http: TestBed.inject(HttpClient), ctl: TestBed.inject(HttpTestingController) };
  };
  const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const until = async (there: () => unknown) => { for (let i = 0; i < 400 && !there(); i++) { TestBed.tick(); await new Promise((r) => setTimeout(r, 5)); } TestBed.tick(); };
  const fresh = { error: "Check it's you first.", code: 'fresh' };
  const at = (path: string) => (r: { url: string }) => r.url.endsWith(path);

  it('a small sum is worked out by itself, and the same log-in sent again with its answer', async () => {
    const { http, ctl } = setUpFirst();
    const answer = firstValueFrom(http.post<{ ok: boolean }>('/api/auth/signin', { email: 'a@example.com', password: 'x' }));
    const puzzle = { id: 'abcdefghijklmnopqrstuv', bits: 10, until: 2_000_000_000, sig: 'sss' };
    ctl.expectOne('/api/auth/signin').flush({ error: 'x', code: 'puzzle', puzzle }, { status: 403, statusText: 'Forbidden' });
    let again: { body: { email: string; puzzle: { n: number } }; flush: (b: unknown) => void } | null = null;
    await until(() => { const r = ctl.match('/api/auth/signin'); if (r.length) again = { body: r[0].request.body, flush: (b) => r[0].flush(b as object) }; return again; });
    const sent = again!.body;
    expect(sent.email).toBe('a@example.com');
    expect(createHash('sha256').update(`${puzzle.id}.${sent.puzzle.n}`).digest().readUInt32BE(0) < 2 ** 22).toBe(true);
    again!.flush({ ok: true });
    expect(await answer).toEqual({ ok: true });
  });

  it("showing it's them: over the page they're on, then the press goes through by itself", async () => {
    const { http, ctl } = setUpFirst();
    const answer = firstValueFrom(http.post<{ ok: boolean }>('/api/balance', { op: 'withdraw', amount: 50 }));
    const first = ctl.expectOne('/api/balance'), had = first.request.headers.get('X-Here');
    first.flush(fresh, { status: 403, statusText: 'Forbidden' });
    await until(() => q('fresh-check'));
    await until(() => { const r = ctl.match(at('/api/auth/fresh')); if (r.length) r[0].flush({ ok: true, check: { ticket: 't1', methods: ['email'], to: 's•••@example.com' } }); return r.length; });
    await until(() => q('second-step-sent') ?? q('second-step'));
    expect(q('fresh-check')!.textContent).toContain("This changes something that matters, so show us it's you first.");
    expect(q('fresh-check')!.textContent).toContain("We've emailed a code to s•••@example.com. Enter it to carry on.");
    expect(document.querySelectorAll('[data-testid="fresh-check"] h1')).toHaveLength(0);
    (q('fresh-check')!.querySelector('input[name="code"]') as HTMLInputElement).value = '123456';
    q('second-step')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const done = ctl.expectOne(at('/api/auth/check'));
    expect(done.request.body).toEqual({ ticket: 't1', method: 'email', code: '123456' });
    done.flush({ ok: true, fresh: true, here: 'the-word-this-page-was-given' });
    let with_: string | null = null;
    await until(() => { const r = ctl.match('/api/balance'); if (r.length) { expect(r[0].request.body).toEqual({ op: 'withdraw', amount: 50 }); with_ = r[0].request.headers.get('X-Here'); r[0].flush({ ok: true }); } return r.length; });
    expect(await answer).toEqual({ ok: true });
    // and the page shows it's the one they did it on
    expect(had).not.toBe('the-word-this-page-was-given');
    expect(with_).toBe('the-word-this-page-was-given');
    expect(q('fresh-check')).toBeNull();
  });

  it("the word our API gives a page is kept in the page, and only ever shown to our API", async () => {
    const { http, ctl } = setUpFirst();
    const from = async (url: string, body: unknown) => { const a = firstValueFrom(http.post(url, {})); const r = ctl.expectOne(url); r.flush(body as object); await a; return r.request.headers.get('X-Here'); };
    await from('/api/auth/signin', { ok: true, here: 'word-of-this-page' });
    expect(await from('/api/auth/password', { ok: true })).toBe('word-of-this-page');
    // (an answer of anything else that has one of its own isn't it)
    await from('/api/account/teams', { ok: true, here: 'not-this' });
    expect(await from('/api/balance', { ok: true })).toBe('word-of-this-page');
    for (const other of ['/auctions', 'https://elsewhere.example/auth/x', '/api/auth/signin']) expect(await from(other, { ok: true })).toBeNull();
    for (const kept of [localStorage, sessionStorage]) expect(JSON.stringify({ ...kept })).not.toContain('word-of-this-page');
    expect(document.cookie).not.toContain('word-of-this-page');
  });

  it("closed without it, it isn't done and the page says why", async () => {
    const { http, ctl } = setUpFirst();
    const answer = firstValueFrom(http.post('/api/account/close', {})).then(() => null, (e: { error: unknown }) => e.error);
    ctl.expectOne('/api/account/close').flush(fresh, { status: 403, statusText: 'Forbidden' });
    await until(() => q('fresh-cancel'));
    await until(() => { const r = ctl.match(at('/api/auth/fresh')); if (r.length) r[0].flush({ error: 'No emails just now.' }, { status: 503, statusText: 'Unavailable' }); return r.length; });
    await until(() => q('fresh-error'));
    expect(q('fresh-error')!.textContent).toBe('No emails just now.');
    q('fresh-cancel')!.click();
    expect(await answer).toEqual(fresh);
    expect(q('fresh-check')).toBeNull();
  });
});
