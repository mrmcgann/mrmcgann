import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { LOOKS } from '@/lib/staffRoles';
import { SECURITY_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminSecurityPage } from './security';

const wait = () => new Promise((r) => setTimeout(r, 0));
const base = { security: { mfa_required: true, admins: [{ id: 'own-1', name: 'Olive Owner', email: 'olive@team.example', two_step: true, last_sign_in: null }] }, log: [] };
const BEA = '9a9a0002-0000-4000-8000-000000000902';

async function open(more: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({ ...base, ...more }) } }] });
  const f = TestBed.createComponent(AdminSecurityPage);
  f.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); }
  return (id: string) => (f.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
}

describe('Security for staff', () => {
  it('has the two-step switch while somebody else signs members in', async () => {
    const q = await open({ own: false });
    expect(q('sec-mfa')!.textContent).toContain(SECURITY_PAGE.onText);
    expect(q('mfa-off')).not.toBeNull();
    expect(q('sec-own')).toBeNull();
  });

  it("says a passkey opens the staff pages, with nothing to turn off, and who's looked at members (migration 182)", async () => {
    const q = await open({ own: true, looks: {
      people: [{ who: 'Sam Support', id: 'sam-1', day: 4, week: 20, month: 81, details: 9, members: 60 }],
      latest: [{ at: '2027-01-02T00:00:00Z', who: 'Sam Support', kind: 'detail', page: 'listings/10432', what: 'email', about: BEA, member: 'beab' }],
    } });
    expect(q('sec-mfa')).toBeNull();
    expect(q('mfa-off')).toBeNull();
    expect(q('sec-own')!.textContent).toContain("can't be turned off");
    expect(q('looks-sam-1')!.textContent).toBe('Sam Support42081960');
    const all = q('sec-looks')!;
    expect(all.textContent).toContain(LOOKS.allLede);
    expect(all.textContent).toContain('Sam Support asked for their email address');
    expect(all.textContent).toContain('on listing 10432');
    expect(all.querySelector('details a')!.getAttribute('href')).toBe(`/admin/users/${BEA}`);
  });
});
