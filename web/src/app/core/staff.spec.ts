import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Staff, saidNote, staffData } from './staff';

function staff() {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const router = TestBed.inject(Router);
  const went: string[] = [];
  router.navigate = ((commands: unknown[], extras?: { queryParams?: Record<string, string> }) => {
    went.push(`${(commands as string[]).join('/')}${extras?.queryParams ? `?next=${extras.queryParams['next']}` : ''}`);
    return Promise.resolve(true);
  }) as Router['navigate'];
  router.navigateByUrl = ((url: string) => { went.push(String(url)); return Promise.resolve(true); }) as Router['navigateByUrl'];
  return { s: TestBed.inject(Staff), http: TestBed.inject(HttpTestingController), went };
}

describe('Staff.door', () => {
  it('lets someone on the team in, with their roles and how many checks are failing', async () => {
    const { s, http, went } = staff();
    const door = s.door('/admin/listings');
    http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ access: 'ok', roles: ['support', 'finance'], broken: 2 });
    expect(await door).toBe('ok');
    expect(s.broken()).toBe(2);
    expect(s.roles()).toEqual(['support', 'finance']);
    expect(went).toEqual([]);
    // what their roles include (staff roles, migration 128): pages and actions
    expect([s.canOpen('/admin/balances'), s.canOpen('/admin/messages'), s.canOpen('/admin/reports'), s.canOpen('/admin/staff'), s.canOpen('/admin')]).toEqual([true, true, false, false, true]);
    expect([s.can('balance-adjust'), s.can('ban'), s.can('dispute'), s.can('dispute', { closeAccount: true }), s.can('settings', { key: 'ads' })]).toEqual([true, false, true, false, false]);
  });

  it('tells staff whose access is paused why, and lets them in nowhere', async () => {
    const { s, http, went } = staff();
    const door = s.door('/admin/messages');
    http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ access: 'paused', paused: 'check' });
    expect(await door).toBe('paused');
    expect([s.paused(), s.roles(), s.canOpen('/admin')]).toEqual(['check', [], false]);
    expect(went).toEqual([]);
  });

  it('sends an admin without their code this session to two-step sign-in, then back', async () => {
    const { s, http, went } = staff();
    const door = s.door('/admin/balances');
    http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ access: 'mfa' });
    expect(await door).toBe('away');
    expect(went).toEqual(['/security/two-step?next=/admin/balances']);
  });

  it('sends anyone signed out to sign in, and anyone else home', async () => {
    const out = staff();
    const door = out.s.door('/admin');
    out.http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ error: 'Sign in first.' }, { status: 401, statusText: 'Unauthorized' });
    expect(await door).toBe('away');
    expect(out.went).toEqual(['/signin?next=/admin']);
    TestBed.resetTestingModule();
    const member = staff();
    const door2 = member.s.door('/admin');
    member.http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ access: 'no' });
    expect(await door2).toBe('away');
    expect(member.went).toEqual(['/']);
  });

  it('offers to try again when the API doesn\'t answer', async () => {
    const { s, http } = staff();
    const door = s.door('/admin');
    http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ error: "That didn't work." }, { status: 503, statusText: 'Unavailable' });
    expect(await door).toBe('failed');
  });
});

describe("the door, once we sign members in ourselves (migration 182)", () => {
  it('wants a passkey, says where theirs is up to, and lets them in once it has been used', async () => {
    const { s, http, went } = staff();
    const first = s.door('/admin/listings');
    http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ access: 'key', key: { state: 'waiting', since: '2027-01-02T00:00:00Z', opens: null }, roles: [] });
    expect(await first).toBe('key');
    expect(s.key()).toEqual({ state: 'waiting', since: '2027-01-02T00:00:00Z', opens: null });
    expect(s.roles()).toEqual([]);
    const then = s.door('/admin/listings');
    http.expectOne((r) => r.url.endsWith('/api/admin/access')).flush({ access: 'ok', roles: ['support'], broken: 0 });
    expect(await then).toBe('ok');
    expect(s.key()).toBeNull();
    expect(went).toEqual([]);
  });
});

describe('staffData and saidNote', () => {
  it('keeps only the latest answer, and says when it failed', async () => {
    let n = 0;
    const answers: ((v: number) => void)[] = [];
    const { s } = staff();
    const d = TestBed.runInInjectionContext(() => staffData(() => new Promise<number>((resolve) => { n += 1; answers.push(resolve); })));
    const first = d.load();
    const second = d.load();
    answers[1](2);
    answers[0](1);
    await Promise.all([first, second]);
    expect(n).toBe(2);
    expect(d.data()).toBe(2);
    const bad = TestBed.runInInjectionContext(() => staffData(() => Promise.reject(new Error('no'))));
    await bad.load();
    expect(bad.failed()).toBe(true);
    expect(s.shut()).toBe(0);
  });

  it("sends them back to the door when it's been shut behind them: their passkey taken off, or off the team (migration 182)", async () => {
    const { s } = staff();
    const d = TestBed.runInInjectionContext(() => staffData(() => Promise.reject(new HttpErrorResponse({ status: 403, error: { error: 'Use your passkey.', code: 'staff_key', key: { state: 'no' } } }))));
    await d.load();
    expect(d.failed()).toBe(true);
    expect(s.shut()).toBe(1);
  });

  it('reads what an action said: its note, or its message', () => {
    expect(saidNote({ ok: true, note: 'Corrected.' })).toBe('Corrected.');
    expect(saidNote({ ok: true, message: 'Saved.' })).toBe('Saved.');
    expect(saidNote({ ok: true })).toBeNull();
    expect(saidNote(null)).toBeNull();
  });
});
