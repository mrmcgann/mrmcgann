import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { STAFF_PAGE } from '@/lib/staffRoles';
import { Api } from '../../core/api';
import { AdminStaffPage, type StaffPerson } from './staff';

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
async function open(posts: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let reads = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: () => { reads++; return of(team()); },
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
});
