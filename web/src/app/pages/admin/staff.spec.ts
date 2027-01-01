import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { STAFF_KEYS, STAFF_PAGE } from '@/lib/staffRoles';
import { Api } from '../../core/api';
import { AdminStaffPage, type StaffKey, type StaffPerson } from './staff';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ME = 'own-1';
const person = (id: string, roles: string[], more: Partial<StaffPerson> = {}): StaffPerson => ({
  id, name: `Name ${id}`, email: `${id}@team.example`, roles, two_step: true, last_sign_in: null, seen_at: '2026-12-23T00:00:00Z', added_at: '2026-12-01T00:00:00Z',
  added_by: 'Olive Owner', confirmed_at: '2026-12-01T00:00:00Z', confirmed_by: 'Olive Owner', paused: null, pauses_at: roles.includes('owner') ? null : '2027-02-06T00:00:00Z', suspended: false, ...more,
});
const team = () => ({
  me: ME,
  staff: [person(ME, ['owner']), person('sup-1', ['support', 'finance']), person('idle-1', ['tech'], { paused: 'idle', two_step: false })],
  log: [{ at: '2026-12-23T01:00:00Z', by: 'olive@team.example', action: 'staff-add', target: null, detail: { email: 'sup-1@team.example', roles: ['finance', 'support'] }, outcome: 'ok' }],
});

/** The page with GET /api/admin/staff's answer, and POSTs answered by action (an error: refused in the API's words). */
async function open(posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}, more: Record<string, unknown> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let reads = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: () => { reads++; return of({ ...team(), ...more }); },
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return (posts[path.split('/').pop()!] ?? (() => of({ ok: true })))(body); },
      },
    }],
  });
  const f = TestBed.createComponent(AdminStaffPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, sent, settle, reads: () => reads };
}

describe('Staff (migration 128)', () => {
  it("lists the team: each person's roles, two-step, when it pauses (never an owner's) and what's paused", async () => {
    const { q } = await open();
    expect(q(`staff-${ME}`)!.textContent).toContain(STAFF_PAGE.you);
    expect(q(`staff-${ME}`)!.textContent).toContain(STAFF_PAGE.yourself);
    expect(q(`staff-role-${ME}-owner`)).toBeNull();
    expect(q(`staff-pauses-${ME}`)!.textContent).toBe(STAFF_PAGE.ownerNeverPauses);
    expect(q('staff-sup-1')!.textContent).toContain('Customer support and Finance');
    expect(q('staff-pauses-sup-1')!.textContent).toContain('Pauses');
    expect((q('staff-role-sup-1-support') as HTMLInputElement).checked).toBe(true);
    expect((q('staff-role-sup-1-tech') as HTMLInputElement).checked).toBe(false);
    expect(q('staff-paused-idle-1')!.textContent).toBe(STAFF_PAGE.pausedIdle);
    expect(q('staff-idle-1')!.textContent).toContain(STAFF_PAGE.notYet);
    expect(q('staff-confirm-idle-1-open')).not.toBeNull();
    expect(q(`staff-confirm-${ME}-open`)).toBeNull();
    expect(q('staff-log')!.textContent).toContain('Added someone: sup-1@team.example (Customer support and Finance)');
    expect(q('staff-what')!.textContent).toContain('Trust & safety:');
  });

  it("adds someone with the roles ticked, asking for an email and a role first, and shows the API's refusal", async () => {
    const { q, sent, settle, reads } = await open({
      'staff-add': (b) => (b['email'] === 'nobody@team.example'
        ? throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Nobody has a Tyrebiter account with that email address: they need to join first.' } }))
        : of({ ok: true, staff: { name: 'Mia New' } })),
    });
    (q('staff-add-go') as HTMLButtonElement).click();
    await settle();
    expect(q('staff-add-error')!.textContent).toBe(STAFF_PAGE.noEmail);
    const email = q('staff-add-email') as HTMLInputElement;
    email.value = 'nobody@team.example';
    email.dispatchEvent(new Event('input'));
    (q('staff-add-go') as HTMLButtonElement).click();
    await settle();
    expect(q('staff-add-error')!.textContent).toBe(STAFF_PAGE.noRoles);
    (q('staff-add-tech') as HTMLInputElement).click();
    (q('staff-add-support') as HTMLInputElement).click();
    await settle();
    (q('staff-add-go') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/staff-add', body: { email: 'nobody@team.example', roles: ['support', 'tech'] } });
    expect(q('staff-add-error')!.textContent).toContain('they need to join first');
    email.value = ' mia@team.example ';
    email.dispatchEvent(new Event('input'));
    (q('staff-add-go') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/admin/staff-add', body: { email: 'mia@team.example', roles: ['support', 'tech'] } });
    expect(q('staff-notice')!.textContent).toBe(STAFF_PAGE.added('Mia New'));
    expect(reads()).toBe(2);
  });

  it("changes someone's roles once they've changed, and takes access away saying why, asked on the page", async () => {
    const { q, sent, settle } = await open({ 'staff-remove': () => of({ ok: true, staff: { removed: true } }) });
    expect(q('staff-save-sup-1')).toBeNull();
    (q('staff-role-sup-1-finance') as HTMLInputElement).click();
    (q('staff-role-sup-1-tech') as HTMLInputElement).click();
    await settle();
    (q('staff-save-sup-1') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/staff-roles', body: { userId: 'sup-1', roles: ['support', 'tech'] } });
    expect(q('staff-notice')!.textContent).toBe(STAFF_PAGE.rolesSaved);
    (q('staff-remove-sup-1') as HTMLButtonElement).click();
    await settle();
    expect(q('staff-remove-sup-1-open')!.textContent).toContain(STAFF_PAGE.removeAsk('Name sup-1'));
    const why = q('staff-remove-sup-1-open')!.querySelector('input') as HTMLInputElement;
    why.value = 'Moved to another job';
    why.dispatchEvent(new Event('input'));
    await settle();
    (Array.from(q('staff-remove-sup-1-open')!.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Confirm') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/admin/staff-remove', body: { userId: 'sup-1', why: 'Moved to another job' } });
    expect(q('staff-notice')!.textContent).toBe(STAFF_PAGE.removed);
  });

  const key = (id: number, more: Partial<StaffKey> = {}): StaffKey => ({
    id, user: 'sup-1', who: 'Name sup-1', name: 'MacBook', device: 'Chrome on a Mac', place: 'Queensland', asked_at: '2027-01-01T00:00:00Z', opens_at: null, ok_at: null, ok_by: null,
    used_at: '2027-01-01T00:00:00Z', good: false, mine: false, there: true, ...more,
  });

  it("puts a passkey nobody's said yes to first, and asks whether you've asked them (migration 182)", async () => {
    const { q, sent, settle } = await open({}, { own: true, keys: [key(5), key(4, { user: ME, mine: true })] });
    expect(q('staff-key-5')!.textContent).toContain('MacBook, Chrome on a Mac, Queensland');
    expect(q('staff-key-4')!.textContent).toContain(STAFF_KEYS.mine);
    expect(q('staff-key-yes-4')).toBeNull();
    q('staff-key-yes-5')!.click();
    await settle();
    expect(sent).toEqual([]);
    expect(q('staff-key-yes-5-open')!.textContent).toContain(STAFF_KEYS.yesAsk);
    (q('staff-key-yes-5-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ path: '/api/admin/staff-key', body: { id: 5, do: 'yes' } }]);
    expect(q('staff-notice')!.textContent).toBe(STAFF_KEYS.saidYes);
  });

  it('shows who has one and who said yes to it, takes one off with why, and logs somebody out everywhere', async () => {
    const { q, sent, settle } = await open({ 'staff-out': () => of({ ok: true, note: "They're logged out everywhere." }) },
      { own: true, keys: [key(3, { ok_at: '2026-12-02T00:00:00Z', ok_by: 'Olive Owner', good: true }), key(2, { user: ME, mine: true, ok_at: '2026-12-01T00:00:00Z', good: true })] });
    expect(q('staff-keys-waiting')).toBeNull();
    expect(q('staff-sup-1')!.textContent).toContain(STAFF_KEYS.has);
    expect(q('staff-has-key-3')!.textContent).toContain('Olive Owner said yes to it');
    expect(q('staff-has-key-2')!.textContent).toContain(STAFF_KEYS.first);
    expect(q('staff-idle-1')!.textContent).toContain(STAFF_KEYS.none);
    expect(q('staff-what')!.textContent).toContain('The riskiest things take two people.');
    q('staff-key-off-3')!.click();
    await settle();
    const why = q('staff-key-off-3-open')!.querySelector('input')!;
    why.value = 'Lost laptop';
    why.dispatchEvent(new Event('input'));
    (q('staff-key-off-3-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent.pop()).toEqual({ path: '/api/admin/staff-key', body: { id: 3, do: 'end', why: 'Lost laptop' } });
    q('staff-out-sup-1')!.click();
    await settle();
    (q('staff-out-sup-1-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent.pop()).toEqual({ path: '/api/admin/staff-out', body: { userId: 'sup-1' } });
    expect(q('staff-notice')!.textContent).toBe("They're logged out everywhere.");
  });

  it('says nothing of passkeys while somebody else signs members in', async () => {
    const { q } = await open({}, { own: false, keys: [key(5)] });
    expect(q('staff-keys-waiting')).toBeNull();
    expect(q('staff-sup-1')!.textContent).toContain(STAFF_PAGE.twoStep);
    expect(q('staff-out-sup-1')).toBeNull();
    expect(q('staff-what')!.textContent).toContain(STAFF_PAGE.how[0]);
  });
});
