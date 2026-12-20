import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { TEAMS_PAGE, type MyTeams } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { TeamsPage } from './teams';

const wait = () => new Promise((r) => setTimeout(r, 0));
const invited: MyTeams = {
  invites: [{ id: 5, role: 'sales', can: 'the dashboard and reports, and the inbox: the emails and questions buyers send', invited_at: '2026-12-20T00:00:00Z',
    expires_at: '2027-01-03T00:00:00Z', by: 'Stella Stock', store: { name: 'Stella Motors', slug: 'stella-motors', logo_path: null, suburb: 'Dandenong', state: 'VIC' } }],
  team: null, owner: false,
};
const onTeam: MyTeams = {
  invites: [], owner: false,
  team: { id: 5, role: 'sales', can: 'the dashboard and reports, and the inbox: the emails and questions buyers send', joined_at: '2026-12-20T00:00:00Z',
    store: { name: 'Stella Motors', slug: 'stella-motors', logo_path: null } },
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown>) {
  const sent: Record<string, unknown>[] = [];
  let reloaded = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => { reloaded++; return null; } } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(TeamsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  return { q, sent, settle, reloads: () => reloaded };
}

describe('business teams', () => {
  it('shows an invitation, accepts it, and the team is theirs', async () => {
    const { q, sent, settle, reloads } = open(() => of(invited), () => of(onTeam));
    await settle();
    expect(q('teams-invite-5')!.textContent).toContain('Stella Motors has invited you to its team as Sales.');
    expect(q('teams-invite-5')!.textContent).toContain("You'd be able to use the dashboard and reports, and the inbox");
    expect(q('teams-invite-5')!.textContent).toContain('Sent by Stella Stock. Open until 3 January 2027.');
    expect(q('teams-team')).toBeNull();
    (q('teams-accept-5') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ id: 5, accept: true });
    expect(q('teams-said')!.textContent).toBe(TEAMS_PAGE.joined('Stella Motors'));
    expect(q('teams-team')!.textContent).toContain("You're on the Stella Motors team as Sales.");
    expect(q('teams-none')!.textContent).toContain(TEAMS_PAGE.none);
    expect(reloads()).toBe(1);
  });

  it('leaves the team, asked on the page first', async () => {
    const { q, sent, settle } = open(() => of(onTeam), () => of({ invites: [], team: null, owner: false }));
    await settle();
    (q('teams-leave') as HTMLButtonElement).click();
    await settle();
    expect(q('teams-leave-ask')!.textContent).toContain(TEAMS_PAGE.leaveAsk('Stella Motors'));
    expect(sent.length).toBe(0);
    (q('teams-leave-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'leave' });
    expect(q('teams-said')!.textContent).toBe(TEAMS_PAGE.left('Stella Motors'));
    expect(q('teams-team')).toBeNull();
  });

  it('holds Accept for a store owner and for someone on another team, and says why', async () => {
    const owner = open(() => of({ ...invited, owner: true }), () => of(onTeam));
    await owner.settle();
    expect(owner.q('teams-own-store')!.textContent).toBe(TEAMS_PAGE.ownStore);
    expect((owner.q('teams-accept-5') as HTMLButtonElement).disabled).toBe(true);
    expect((owner.q('teams-decline-5') as HTMLButtonElement).disabled).toBe(false);
    TestBed.resetTestingModule();
    const other = { ...invited.invites[0], id: 6, store: { ...invited.invites[0].store, name: 'Coastline Caravans', slug: 'coastline-caravans' } };
    const member = open(() => of({ ...onTeam, invites: [other] }), () => of(onTeam));
    await member.settle();
    expect(member.q('teams-one-team')!.textContent).toBe(TEAMS_PAGE.oneTeam('Stella Motors'));
    expect(member.q('teams-own-store')).toBeNull();
    expect((member.q('teams-accept-6') as HTMLButtonElement).disabled).toBe(true);
    (member.q('teams-accept-6') as HTMLButtonElement).click();
    await member.settle();
    expect(member.sent.length).toBe(0);
  });

  it('shows the refusal in its words', async () => {
    const { q, settle } = open(() => of(invited),
      () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'That invitation has run out. Ask them to send it again.' } })));
    await settle();
    expect(q('teams-one-team')).toBeNull();
    (q('teams-accept-5') as HTMLButtonElement).click();
    await settle();
    expect(q('teams-error')!.textContent).toBe('That invitation has run out. Ask them to send it again.');
  });
});
