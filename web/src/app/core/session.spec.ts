import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { Session } from './session';

const config = { stripe: false, testMode: true, sms: false, payId: false, payMode: 'direct', bank: { name: '', bsb: '', account: '', payId: null } };
const nobody = { user: null, profile: null, memberName: null, missing: [1, 2, 3, 4, 5], watched: [], config };
const tia = { ...nobody, user: { id: 'u1', email: 'tia@example.com' }, profile: { first_name: 'Tia' }, missing: [4] };
const tick = () => new Promise((r) => setTimeout(r, 0));

function setUp() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  return { session: TestBed.inject(Session), ctl: TestBed.inject(HttpTestingController), router: TestBed.inject(Router) };
}

afterEach(() => {
  document.cookie = 'tb_in=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.documentElement.classList.remove('tb-in');
});

describe('Session', () => {
  it("asks who's signed in only when the cookie says someone is", async () => {
    const { session, ctl } = setUp();
    session.start();
    expect(session.signedIn()).toBe(false);
    ctl.expectNone('/api/me');

    document.cookie = 'tb_in=1; path=/';
    session.start();
    expect(document.documentElement.classList.contains('tb-in')).toBe(true);
    ctl.expectOne('/api/me').flush(tia);
    await tick();
    expect(session.me()?.user?.email).toBe('tia@example.com');
    expect(session.profile()?.first_name).toBe('Tia');
  });

  it('refreshes a pass that ran out, then asks again', async () => {
    const { session, ctl } = setUp();
    document.cookie = 'tb_in=1; path=/';
    const me = session.load();
    ctl.expectOne('/api/me').flush(nobody);
    await tick();
    ctl.expectOne('/api/auth/refresh').flush({ ok: true });
    await tick();
    ctl.expectOne('/api/me').flush(tia);
    expect((await me).user?.id).toBe('u1');
    expect(session.signedIn()).toBe(true);
  });

  it("signed out (the refresh refused): marked so, and a member's page sends them to sign in", async () => {
    const { session, ctl, router } = setUp();
    document.cookie = 'tb_in=1; path=/';
    const going: unknown[] = [];
    router.navigate = ((cmd: unknown, extras: unknown) => { going.push([cmd, extras]); return Promise.resolve(true); }) as Router['navigate'];
    const member = session.member('/account/balance');
    ctl.expectOne('/api/me').flush(nobody);
    await tick();
    ctl.expectOne('/api/auth/refresh').flush({ error: 'Sign in again.' }, { status: 401, statusText: 'Unauthorized' });
    expect(await member).toBeNull();
    expect(session.signedIn()).toBe(false);
    expect(document.documentElement.classList.contains('tb-in')).toBe(false);
    expect(going).toEqual([[['/signin'], { queryParams: { next: '/account/balance' }, replaceUrl: true }]]);
  });
});
