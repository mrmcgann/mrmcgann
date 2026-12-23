import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { RISK_PAGE } from '@/lib/riskWords';
import { Api } from '../../core/api';
import { AdminMembersPage, type StaffMember } from './members';
import { Staff } from '../../core/staff';

/** the roles the page is opened with (staff roles, migration 128) */
let staffRoles: string[] = ['owner'];

const wait = () => new Promise((r) => setTimeout(r, 0));

const member = (id: string, first: string, more: Partial<StaffMember> = {}): StaffMember => ({
  id, first_name: first, last_name: 'Risk', email: `${first.toLowerCase()}@risk.example`, mobile: '0491570301', mobile_verified: true, role: 'buyer', suspended: false,
  suspended_reason: null, authenticated_at: '2026-12-01T00:00:00Z', created_at: '2026-11-01T00:00:00Z', member_name: null, balance: 0, banned: false, ...more,
});

async function open(rows: StaffMember[], query: Record<string, string> = {}) {
  const asked: { path: string; params: unknown }[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap(query)) } },
      { provide: Api, useValue: { get: (path: string, params: unknown) => { asked.push({ path, params }); return of({ rows }); }, post: () => of({}) } },
    ],
  });
  // what their roles include (migration 128): an owner's, unless the test says otherwise
  TestBed.inject(Staff).roles.set(staffRoles);
  const f = TestBed.createComponent(AdminMembersPage);
  f.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked };
}

describe('the members list (migration 100: risk)', () => {
  it('shows a member\'s risk while it\'s elevated or high, with its biggest reason, and nothing otherwise', async () => {
    const r = await open([
      member('a', 'Kit', { risk: { score: 72, level: 'high', top: 'chargeback' } }),
      member('b', 'Ari', { risk: null }),
    ]);
    expect(r.asked[0]).toEqual({ path: '/api/admin/members', params: { q: '' } });
    const kit = r.q('member-a')!;
    expect(r.q('member-risk', kit)!.textContent).toBe('High risk · 72');
    expect(kit.textContent).toContain('A card payment disputed with their bank');
    expect(r.q('member-risk', r.q('member-b')!)).toBeNull();
    expect(r.q('members-find')).not.toBeNull();
  });

  it('lists the riskiest, the highest first, without the search', async () => {
    const r = await open([member('a', 'Lee', { risk: { score: 99, level: 'high', top: 'card_highest' } })], { risk: '1' });
    expect(r.asked[0]).toEqual({ path: '/api/admin/members', params: { risk: '1' } });
    expect(r.el.querySelector('h1')!.textContent).toBe(RISK_PAGE.riskiest);
    expect(r.el.textContent).toContain(RISK_PAGE.riskiestLead);
    expect(r.q('members-find')).toBeNull();
    expect(r.q('members-risky')!.getAttribute('aria-selected')).toBe('true');
    TestBed.resetTestingModule();
    const none = await open([], { risk: '1' });
    expect(none.el.textContent).toContain(RISK_PAGE.noneRisky);
  });

  it('shows each person the actions their roles include: staff access is given on the Staff page, and only an owner bans someone on the team (migration 128)', async () => {
    const rows = [member('a', 'Kit'), member('b', 'Ari', { role: 'admin' })];
    let r = await open(rows);
    expect([r.q('member-ban', r.q('member-a')!), r.q('member-ban', r.q('member-b')!), r.q('member-membership', r.q('member-a')!)].every(Boolean)).toBe(true);
    expect(r.el.querySelector('[data-testid="member-admin"]')).toBeNull();
    TestBed.resetTestingModule();
    staffRoles = ['safety'];
    r = await open(rows);
    expect([!!r.q('member-ban', r.q('member-a')!), !!r.q('member-suspend', r.q('member-a')!), !!r.q('member-ban', r.q('member-b')!), !!r.q('member-suspend', r.q('member-b')!)]).toEqual([true, true, false, false]);
    TestBed.resetTestingModule();
    staffRoles = ['support', 'finance'];
    r = await open(rows);
    expect([r.q('member-ban'), r.q('member-suspend'), r.q('member-membership')]).toEqual([null, null, null]);
    expect(r.q('member-a')!.textContent).toContain('Kit');
    staffRoles = ['owner'];
  });
});

describe('the members list (migration 129: notes)', () => {
  it('marks a member with a pinned note, and says how many notes they have', async () => {
    const r = await open([member('a', 'Kit', { notes: 3, pinned: 1 }), member('b', 'Ari', { notes: 1, pinned: 0 }), member('c', 'Bo')]);
    expect(r.q('member-pinned', r.q('member-a')!)!.textContent).toBe('Pinned note');
    expect(r.q('member-notes', r.q('member-a')!)!.textContent).toBe('3 notes');
    expect(r.q('member-pinned', r.q('member-b')!)).toBeNull();
    expect(r.q('member-notes', r.q('member-b')!)!.textContent).toBe('1 note');
    expect(r.q('member-notes', r.q('member-c')!)).toBeNull();
  });
});
