import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { LOCK_CARD, type LockRow, type LocksData } from '@/lib/alarmWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { MemberLocks } from './member-locks';

const wait = () => new Promise((r) => setTimeout(r, 0));
const row = (o: Partial<LockRow> = {}): LockRow => ({ id: 4, why: 'password', facts: { held: 1 }, at: '2027-01-02T01:00:00Z', opened_at: null, seen_at: null, seen_by: null, seen_note: null, ...o });

async function open(d: LocksData | null, roles: string[] = ['safety'], answer: unknown = {}, picked = '') {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of(answer); } } }] });
  TestBed.inject(Staff).roles.set(roles as never);
  const f = TestBed.createComponent(MemberLocks);
  f.componentRef.setInput('user', 'u-1');
  f.componentRef.setInput('of', d);
  f.componentRef.setInput('picked', picked);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const press = async (id: string, why: string) => {
    q(id)!.click();
    f.detectChanges();
    const box = q(`${id}-open`)!, input = box.querySelector('input')!;
    input.value = why;
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    box.querySelector<HTMLButtonElement>('button.btn')!.click();
    await settle();
  };
  return { sent, el, q, press };
}

describe("Somebody in a member's account (migration 184)", () => {
  it('is locked for a member who rings, by support or trust & safety, saying how we know it is them', async () => {
    const locked: LocksData = { locked: true, ours: true, items: [row({ why: 'team', facts: {}, seen_at: '2027-01-02T01:00:00Z', seen_by: 'Sam Testing', seen_note: 'She rang.' })] };
    const r = await open({ locked: false, ours: true, items: [] }, ['support'], { note: "It's locked.", locks: locked });
    expect(r.q('lock-now')).toBeNull();
    await r.press('lock-account', 'She rang, on the number we have.');
    expect(r.sent).toEqual([{ path: '/api/admin/account-lock', body: { userId: 'u-1', why: 'She rang, on the number we have.' } }]);
    expect(r.q('lock-now')!.textContent).toBe(LOCK_CARD.locked);
    expect(r.q('lock-account')).toBeNull();
    expect(r.q('locks-notice')!.textContent).toBe("It's locked.");
    expect(r.el.textContent).toContain('Our team locked it');
    expect(r.el.textContent).toContain('Sam Testing looked into it');
  });

  it('shows what they told us was not them, to be looked into by trust & safety', async () => {
    const r = await open({ locked: false, ours: true, items: [row({ opened_at: '2027-01-02T03:00:00Z' })] }, ['safety'], {}, '4');
    expect(r.el.textContent).toContain("They told us a new password wasn't them");
    expect(r.el.textContent).toContain('1 cash-out held.');
    expect(r.el.textContent).toContain('They opened it again');
    await r.press('lock-seen-4', 'Her old laptop. Nothing was bought.');
    expect(r.sent).toEqual([{ path: '/api/admin/account-lock-seen', body: { lockId: 4, note: 'Her old laptop. Nothing was bought.' } }]);
    TestBed.resetTestingModule();
    // support can lock one, and somebody else looks into it
    const support = await open({ locked: false, ours: true, items: [row()] }, ['support']);
    expect(support.q('lock-seen-4')).toBeNull();
    expect(support.q('lock-account')).not.toBeNull();
    TestBed.resetTestingModule();
    const finance = await open({ locked: false, ours: true, items: [] }, ['finance']);
    expect(finance.q('lock-account')).toBeNull();
  });

  it("says when their log-in isn't ours to lock", async () => {
    const r = await open({ locked: null, ours: false, items: [] });
    expect(r.q('lock-not-ours')!.textContent).toBe(LOCK_CARD.notOurs);
    expect(r.q('lock-account')).toBeNull();
    TestBed.resetTestingModule();
    expect((await open(null)).q('member-locks')).toBeNull();
  });
});
