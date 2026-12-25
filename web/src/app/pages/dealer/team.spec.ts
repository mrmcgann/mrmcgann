import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { TEAM_PAGE, type DealerTeam } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { DealerTeamPage } from './team';

const wait = () => new Promise((r) => setTimeout(r, 0));
const owner: DealerTeam = {
  store: { id: 7, name: 'Stella Motors', slug: 'stella-motors' }, role: 'owner', rights: ['reports', 'leads', 'stock', 'settings', 'team', 'store'],
  manage: true, limit: 30,
  owner: { id: 'o', name: 'Stella Stock', member: 'stella', email: 'stella@example.com' },
  members: [
    { id: 't', name: 'Tom Staff', member: null, email: 'tom@example.com', team: 11, role: 'manager', joined_at: '2026-12-18T00:00:00Z', you: false },
    { id: 's', name: 'Sue Staff', member: null, email: 'sue@example.com', team: 12, role: 'sales', joined_at: '2026-12-19T00:00:00Z', you: false },
  ],
  invites: [{ id: 21, email: 'kim@example.com', role: 'stock', invited_at: '2026-12-20T00:00:00Z', sent_at: '2026-12-20T00:00:00Z', expires_at: '2027-01-03T00:00:00Z', by: 'Tom Staff' }],
  activity: [{ id: 3, at: '2026-12-20T03:00:00Z', action: 'answer', detail: { title: '2019 Toyota HiLux SR5' }, who: 'Sue Staff' }],
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = () => of(owner)) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Session, useValue: { load: async () => null } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerTeamPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { el, q, sent, settle, fixture };
}

describe('the team', () => {
  it('shows the owner the team, invites someone with a role, changes a role and removes someone, asked on the page', async () => {
    const { q, sent, settle, el, fixture } = open(() => of(owner));
    await settle();
    expect(q('tm-lede')!.textContent).toContain(TEAM_PAGE.lede);
    expect(q('tm-owner')!.textContent).toContain('Stella Stock');
    expect(q('tm-owner')!.textContent).toContain('Owner');
    expect(q('tm-member-11')!.textContent).toContain('tom@example.com');
    expect((q('tm-select-12') as HTMLSelectElement).value).toBe('sales');
    expect(q('tm-invite-21')!.textContent).toContain('Sent by Tom Staff on 20 December 2026. Open until 3 January 2027.');
    expect(q('tm-activity')!.textContent).toContain('Sue Staff answered a question on the 2019 Toyota HiLux SR5');
    expect(q('tm-invite')!.textContent).toContain('3 of 30 places used');
    expect(q('tm-roles')!.textContent).toContain('Everything on the dealer dashboard: the inbox, live chat, watchlist offers, stock uploads, the online shop, top picks, 360° spins, the enquiry forms and the team');
    // an invitation: their email and a role
    const email = q('tm-email') as HTMLInputElement;
    email.value = 'Kim2@Example.com';
    email.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (q('tm-role-stock') as HTMLInputElement).click();
    (q('tm-send') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'invite', email: 'Kim2@Example.com', role: 'stock' });
    expect(q('tm-said')!.textContent).toBe(TEAM_PAGE.sent('kim2@example.com'));
    expect((q('tm-email') as HTMLInputElement).value).toBe('');
    // a role changed straight from the list
    const sel = q('tm-select-12') as HTMLSelectElement;
    sel.value = 'manager';
    sel.dispatchEvent(new Event('change'));
    await settle();
    expect(sent[1]).toEqual({ op: 'role', id: 12, role: 'manager' });
    expect(q('tm-said')!.textContent).toBe('Sue Staff is now Manager.');
    // removing someone is asked on the page first
    (q('tm-remove-11') as HTMLButtonElement).click();
    await settle();
    expect(q('tm-remove-ask')!.textContent).toContain(TEAM_PAGE.removeAsk('Tom Staff'));
    expect(sent.length).toBe(2);
    (q('tm-remove-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[2]).toEqual({ op: 'remove', id: 11 });
    expect(q('tm-remove-ask')).toBeNull();
    // an invitation sent again
    (q('tm-again-21') as HTMLButtonElement).click();
    await settle();
    expect(sent[3]).toEqual({ op: 'again', id: 21 });
    expect(el.textContent).toContain('Sent to kim@example.com again.');
  });

  it('shows someone in sales the team without its emails, invitations or activity, and lets them leave', async () => {
    const sales: DealerTeam = {
      ...owner, role: 'sales', rights: ['reports', 'leads'], manage: false, invites: null, activity: null,
      owner: { id: 'o', name: 'Stella Stock', member: 'stella' },
      members: owner.members.map((m) => ({ ...m, email: undefined, you: m.team === 12 })),
    };
    const { q, sent, settle } = open(() => of(sales), () => of({ ok: true }));
    await settle();
    expect(q('tm-lede')!.textContent).toBe(TEAM_PAGE.ledeMember('Stella Motors', 'Sales'));
    expect(q('tm-invite')).toBeNull();
    expect(q('tm-invites')).toBeNull();
    expect(q('tm-activity')).toBeNull();
    expect(q('tm-select-11')).toBeNull();
    expect(q('tm-member-11')!.textContent).toContain('Manager');
    expect(q('tm-member-12')!.textContent).toContain('(you)');
    (q('tm-leave') as HTMLButtonElement).click();
    await settle();
    expect(q('tm-leave-ask')!.textContent).toContain(TEAM_PAGE.leaveAsk('Stella Motors'));
    (q('tm-leave-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'leave' });
  });

  it('says what the API refuses, in its words', async () => {
    const { q, settle } = open(() => of(owner),
      () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: "You've already invited them. Send it again from Invitations waiting." } })));
    await settle();
    const email = q('tm-email') as HTMLInputElement;
    email.value = 'kim@example.com';
    email.dispatchEvent(new Event('input'));
    (q('tm-send') as HTMLButtonElement).click();
    await settle();
    expect(q('tm-error')!.textContent).toBe("You've already invited them. Send it again from Invitations waiting.");
    expect(q('tm-said')).toBeNull();
  });
});
