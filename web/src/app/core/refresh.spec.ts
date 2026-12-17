import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { refreshExpired, refreshable } from './refresh';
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
