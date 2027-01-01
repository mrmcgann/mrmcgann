import { describe, expect, it } from 'vitest';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { STAFF_KEY, STAFF_REFUSALS, STAFF_ROLE_SHELL } from '@/lib/staffRoles';
import { STAFF_NAV } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { Passkeys } from '../../core/passkeys';
import { Staff } from '../../core/staff';
import { AdminShell } from './shell';

@Component({ selector: 'tb-blank', template: '<p data-testid="the-page">The page</p>' })
class Blank {}

const wait = () => new Promise((r) => setTimeout(r, 0));

/** The shell on a page's address, with what GET /api/admin/access says. */
async function open(access: Record<string, unknown> | (() => Record<string, unknown>), url: string, post: (path: string, body: unknown) => unknown = () => ({})) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', component: Blank }]), { provide: Api, useValue: { get: () => of(typeof access === 'function' ? access() : access), post: (path: string, body: unknown) => of(post(path, body)) } },
      { provide: Passkeys, useValue: { works: true, sign: () => Promise.resolve({ id: 'made' }) } }],
  });
  await TestBed.inject(Router).navigateByUrl(url);
  const f = TestBed.createComponent(AdminShell);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, settle: async () => { for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 5)); f.detectChanges(); TestBed.tick(); } }, menu: () => Array.from(el.querySelectorAll('.side-nav a')).map((a) => a.textContent!.trim()) };
}

describe('AdminShell: the menu and pages by role (migration 128)', () => {
  it('shows an owner every page', async () => {
    const { menu } = await open({ access: 'ok', roles: ['owner'], broken: 0 }, '/admin/staff');
    expect(menu()).toEqual(STAFF_NAV.map(([, label]) => label));
  });

  it("shows support only the pages its role includes, and says so in place of one it doesn't", async () => {
    const s = await open({ access: 'ok', roles: ['support'], broken: 0 }, '/admin/messages');
    expect(s.menu()).toEqual(['Dashboard', 'Queue', 'Waiting times', 'Listings', 'Sales that fell through', 'Dispute reports', 'Members', 'Contact messages', 'Car ratings', 'Vehicle checks', 'Couriers', 'On call', 'Fees & settings', 'Two people']);
    expect(s.q('the-page')).not.toBeNull();
    TestBed.resetTestingModule();
    const b = await open({ access: 'ok', roles: ['support'], broken: 0 }, '/admin/balances');
    expect(b.q('the-page')).toBeNull();
    expect(b.q('admin-no-role')!.textContent).toContain(STAFF_ROLE_SHELL.noRole);
    expect(b.q('admin-no-role')!.textContent).toContain('Your roles: Customer support');
  });

  it("says so when an owner's shut the staff pages to everyone else", async () => {
    const { q, menu } = await open({ access: 'paused', paused: 'shut' }, '/admin');
    expect(q('admin-paused')!.textContent).toContain(STAFF_ROLE_SHELL.shutTitle);
    expect(q('admin-paused')!.textContent).toContain(STAFF_REFUSALS.paused.shut);
    expect(menu()).toEqual([]);
  });

  it('tells staff whose access is paused why', async () => {
    const { q, menu } = await open({ access: 'paused', paused: 'idle' }, '/admin');
    expect(q('admin-paused')!.textContent).toContain(STAFF_ROLE_SHELL.pausedTitle);
    expect(q('admin-paused')!.textContent).toContain(STAFF_REFUSALS.paused.idle);
    expect(menu()).toEqual([]);
  });

  it('opens with their passkey, in place, once we sign members in ourselves (migration 182)', async () => {
    const posted: string[] = [];
    let used = false;
    const { q, menu, settle } = await open(() => (used ? { access: 'ok', roles: ['support'], broken: 0 } : { access: 'key', key: { state: 'touch' }, roles: [] }), '/admin/messages', (path, body) => {
      posted.push(path);
      if (path === '/api/auth/fresh') { expect(body).toEqual({ staff: true }); return { check: { ticket: 't', methods: ['passkey'] } }; }
      if (path === '/api/auth/check') used = true;
      return path.endsWith('/send') ? { options: {} } : { ok: true };
    });
    expect(q('admin-key-touch')!.textContent).toContain(STAFF_KEY.touchTitle);
    expect(q('the-page')).toBeNull();
    expect(menu()).toEqual([]);
    q('admin-key-use')!.click();
    await settle();
    expect(posted).toEqual(['/api/auth/fresh', '/api/auth/check/send', '/api/auth/check']);
    expect(q('the-page')).not.toBeNull();
    expect(menu()).toContain('Members');
    expect(document.querySelector('[data-testid="fresh-check"]')).toBeNull();
  });

  it("says where a new passkey is up to: waiting for an owner, opening by itself for an only one, refused, or none yet", async () => {
    for (const [key, id, words] of [
      [{ state: 'waiting', since: '2027-01-02T00:00:00Z', opens: null }, 'admin-key-waiting', STAFF_KEY.waitingLede],
      [{ state: 'waiting', since: '2027-01-02T00:00:00Z', opens: '2027-01-05T00:00:00Z' }, 'admin-key-waiting', "There's no other owner to say yes to it"],
      [{ state: 'no' }, 'admin-key-no', STAFF_KEY.noLede],
      [{ state: 'none' }, 'admin-key-none', STAFF_KEY.noneLede],
    ] as const) {
      const { q } = await open({ access: 'key', key, roles: [] }, '/admin');
      expect(q(id)!.textContent).toContain(words);
      expect(q('the-page')).toBeNull();
      if (key.state === 'none') expect(q(id)!.querySelector('a')!.getAttribute('href')).toBe('/account/security');
      TestBed.resetTestingModule();
    }
  });

  it('goes back to the door when a page finds it shut', async () => {
    let ok = true;
    const { q, settle } = await open(() => (ok ? { access: 'ok', roles: ['support'], broken: 0 } : { access: 'key', key: { state: 'no' }, roles: [] }), '/admin/messages');
    expect(q('the-page')).not.toBeNull();
    ok = false;
    TestBed.inject(Staff).shut.update((n) => n + 1);
    await settle();
    expect(q('the-page')).toBeNull();
    expect(q('admin-key-no')).not.toBeNull();
  });
});
