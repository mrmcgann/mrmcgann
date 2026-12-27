import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { INVITE_ROLES, TEAM_PAGE, TEAM_ROLES, activityLine, roleCan, roleName, type DealerTeam, type TeamActivity, type TeamInvite, type TeamMember, type TeamRole } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';

/**
 * The business's team (/dealer/team; migration 80, as the reference site's dealer tool users and eBay's Team access work): who's on
 * it and their roles, for everyone on it. Its owner and managers invite people by email with a role, change roles,
 * remove people, send an invitation again or cancel it, and see the activity list (what each person did here). Anyone on
 * it can leave. What each role can use is shown at the foot. Removing someone and leaving are asked on the page, never in
 * a pop-up.
 */
@Component({
  selector: 'tb-dealer-team',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .tm-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .tm-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .tm-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .tm-row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .tm-row:last-child{border-bottom:0}
    .tm-who{display:flex;flex-direction:column;gap:2px;flex:1 1 240px;min-width:0;overflow-wrap:anywhere}
    .tm-tag{font-size:13px;font-weight:800;padding:4px 10px;border-radius:999px;background:var(--panel)}
    .tm-tools{display:flex;flex-wrap:nowrap;gap:8px;align-items:center;flex:0 0 auto}
    form .tm-tools{flex-wrap:wrap}
    .tm-tools select{height:40px;min-width:130px}
    .tm-small{height:40px;padding:0 14px;font-size:14px}
    .tm-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel);margin:4px 0 8px}
    .tm-ask span{flex:1 1 260px;font-weight:600}
    .tm-roles{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
    .tm-roles legend{font-size:14px;font-weight:700;margin-bottom:8px;padding:0}
    .tm-role{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
    .tm-role input{width:20px;height:20px;margin-top:2px;accent-color:#2F5BFF;flex:0 0 auto}
    .tm-role span{display:flex;flex-direction:column;gap:2px;min-width:0}
    .tm-acts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .tm-acts li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;padding:10px 0;border-bottom:1px solid var(--line)}
    .tm-acts li:last-child{border-bottom:0}
    .tm-acts li > span:first-child{flex:1 1 280px;min-width:0;overflow-wrap:anywhere}
    .tm-dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 18px;margin:0}
    .tm-dl dt{font-weight:800}
    .tm-dl dd{margin:0}
    @media (max-width:560px){.tm-dl{grid-template-columns:minmax(0,1fr)}.tm-dl dd{margin-bottom:6px}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      @if (team(); as t) {
        <p class="muted" style="margin:0;max-width:72ch" data-testid="tm-lede">{{ t.manage ? w.lede : w.ledeMember(t.store.name, name(t.role)) }}</p>
      }
    </div>
    @if (failed()) {
      <div class="empty" data-testid="tm-failed"><span class="muted">{{ failed() }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ again }}</button></div>
    } @else if (!team()) {
      <p class="muted">{{ loading }}</p>
    } @else {
      @let t = team()!;
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="tm-said">{{ s }}</p> }
      @if (t.manage) {
        <form class="admin-card tm-card" (submit)="invite($event)" novalidate role="region" aria-labelledby="tm-invite-h" data-testid="tm-invite">
          <h3 id="tm-invite-h">{{ w.invite }}</h3>
          <label class="field" style="max-width:460px"><span>{{ w.email }}</span>
            <input class="input" type="email" inputmode="email" autocomplete="off" [value]="email()" (input)="email.set($any($event.target).value)" data-testid="tm-email" />
            <span class="hint">{{ w.emailHint }}</span>
          </label>
          <fieldset class="tm-roles">
            <legend>{{ w.role }}</legend>
            @for (r of inviteRoles; track r.id) {
              <label class="tm-role"><input type="radio" name="tm-role" [value]="r.id" [checked]="role() === r.id" (change)="role.set(r.id)" [attr.data-testid]="'tm-role-' + r.id" /><span><b>{{ r.name }}</b><span class="hint">{{ can(r.id) }}</span></span></label>
            }
          </fieldset>
          <div class="tm-tools">
            <button class="btn btn-dark" [disabled]="busy()" data-testid="tm-send">{{ busy() ? w.sending : w.send }}</button>
            <span class="hint">{{ w.places(used(), t.limit) }}</span>
          </div>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="tm-error">{{ e }}</span> }
        </form>
      }

      <div class="admin-card tm-card" role="region" aria-labelledby="tm-people-h" data-testid="tm-people">
        <h3 id="tm-people-h">{{ w.people }}</h3>
        <ul class="tm-list">
          <li class="tm-row" data-testid="tm-owner">
            <div class="tm-who"><b>{{ t.owner.name }}</b>@if (t.owner.email) {<span class="muted">{{ t.owner.email }}</span>}</div>
            <span class="tm-tag">{{ w.owner }}</span>
          </li>
          @for (m of t.members; track m.team) {
            <li class="tm-row" [attr.data-testid]="'tm-member-' + m.team">
              <div class="tm-who">
                <b>{{ m.name }}@if (m.you) {<span class="muted" style="font-weight:600">&nbsp;{{ w.you }}</span>}</b>
                @if (m.email) {<span class="muted">{{ m.email }}</span>}
                <span class="hint">{{ w.joined(m.joined_at) }}</span>
              </div>
              @if (m.you) {
                <span class="tm-tag">{{ name(m.role) }}</span>
                <button type="button" class="btn btn-soft tm-small" (click)="asking.set('leave')" data-testid="tm-leave">{{ w.leave }}</button>
              } @else if (t.manage) {
                <div class="tm-tools">
                  <select class="input" [attr.aria-label]="w.roleFor(m.name)" [disabled]="busy()" (change)="setRole(m, $any($event.target).value)" [attr.data-testid]="'tm-select-' + m.team">
                    @for (r of inviteRoles; track r.id) { <option [value]="r.id" [selected]="r.id === m.role">{{ r.name }}</option> }
                  </select>
                  <button type="button" class="btn btn-soft tm-small" [disabled]="busy()" (click)="asking.set(m.team)" [attr.data-testid]="'tm-remove-' + m.team">{{ w.remove }}</button>
                </div>
              } @else {
                <span class="tm-tag">{{ name(m.role) }}</span>
              }
            </li>
            @if (asking() === m.team) {
              <li class="tm-ask" role="alert" data-testid="tm-remove-ask">
                <span>{{ w.removeAsk(m.name) }}</span>
                <button type="button" class="btn btn-dark tm-small" [disabled]="busy()" (click)="remove(m)" data-testid="tm-remove-yes">{{ w.removeYes }}</button>
                <button type="button" class="btn btn-soft tm-small" (click)="asking.set(null)">{{ w.keep }}</button>
              </li>
            }
            @if (m.you && asking() === 'leave') {
              <li class="tm-ask" role="alert" data-testid="tm-leave-ask">
                <span>{{ w.leaveAsk(t.store.name) }}</span>
                <button type="button" class="btn btn-dark tm-small" [disabled]="busy()" (click)="leave()" data-testid="tm-leave-yes">{{ w.leaveYes }}</button>
                <button type="button" class="btn btn-soft tm-small" (click)="asking.set(null)">{{ w.stay }}</button>
              </li>
            }
          }
        </ul>
        @if (!t.manage && error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
      </div>

      @if (t.manage) {
        <div class="admin-card tm-card" role="region" aria-labelledby="tm-invites-h" data-testid="tm-invites">
          <h3 id="tm-invites-h">{{ w.invites }}</h3>
          @if (!(t.invites ?? []).length) { <p class="muted" style="margin:0">{{ w.noInvites }}</p> }
          <ul class="tm-list">
            @for (i of t.invites ?? []; track i.id) {
              <li class="tm-row" [attr.data-testid]="'tm-invite-' + i.id">
                <div class="tm-who"><b>{{ i.email }}</b><span class="muted">{{ name(i.role) }}</span><span class="hint">{{ w.sentBy(i.by, i.sent_at) }}. {{ w.openUntil(i.expires_at) }}.</span></div>
                <div class="tm-tools">
                  <button type="button" class="btn btn-soft tm-small" [disabled]="busy()" (click)="change(i, 'again')" [attr.data-testid]="'tm-again-' + i.id">{{ w.again }}</button>
                  <button type="button" class="btn btn-soft tm-small" [disabled]="busy()" (click)="change(i, 'cancel')" [attr.data-testid]="'tm-cancel-' + i.id">{{ w.cancel }}</button>
                </div>
              </li>
            }
          </ul>
        </div>

        <div class="admin-card tm-card" role="region" aria-labelledby="tm-activity-h" data-testid="tm-activity">
          <h3 id="tm-activity-h">{{ w.activity }}</h3>
          <p class="hint" style="margin:0">{{ w.activityHint }}</p>
          @if (!(t.activity ?? []).length) { <p class="muted" style="margin:0">{{ w.noActivity }}</p> }
          <ol class="tm-acts">
            @for (a of t.activity ?? []; track a.id) { <li><span>{{ line(a) }}</span><span class="hint">{{ when(a.at) }}</span></li> }
          </ol>
        </div>
      }

      <div class="admin-card tm-card" role="region" aria-labelledby="tm-roles-h" data-testid="tm-roles">
        <h3 id="tm-roles-h">{{ w.roles }}</h3>
        <dl class="tm-dl">
          @for (r of allRoles; track r.id) { <dt>{{ r.name }}</dt><dd>{{ can(r.id) }}</dd> }
        </dl>
      </div>
    }
  `,
})
export class DealerTeamPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  readonly w = TEAM_PAGE;
  readonly loading = 'Loading…';
  readonly again = 'Try again';
  readonly inviteRoles = INVITE_ROLES;
  readonly allRoles = TEAM_ROLES;
  readonly name = roleName;
  readonly can = roleCan;
  readonly when = dateTime;
  readonly team = signal<DealerTeam | null>(null);
  readonly failed = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  /** who's being asked about: someone to remove (their place on the team), or leaving */
  readonly asking = signal<number | 'leave' | null>(null);
  readonly email = signal('');
  readonly role = signal<TeamRole>('sales');
  /** places used: everyone on it but the owner, and the invitations waiting */
  readonly used = computed(() => { const t = this.team(); return t ? t.members.length + (t.invites ?? []).length : 0; });

  constructor() {
    afterNextRender(() => void this.load());
  }

  line(a: TeamActivity): string { return activityLine(a); }

  async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.team.set(await firstValueFrom(this.api.get<DealerTeam>('/api/dealer/team')));
    } catch (e) {
      this.failed.set(errorText(e));
    }
  }

  /** A change sent; the team as it is now, and what happened in words (or why not). */
  private async send(body: Record<string, unknown>, done: (t: DealerTeam) => string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      const t = await firstValueFrom(this.api.post<DealerTeam>('/api/dealer/team', body));
      this.team.set(t);
      this.said.set(done(t));
      this.asking.set(null);
      return true;
    } catch (e) {
      this.error.set(errorText(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async invite(e: Event): Promise<void> {
    e.preventDefault();
    const email = this.email().trim();
    if (await this.send({ op: 'invite', email, role: this.role() }, () => this.w.sent(email.toLowerCase()))) this.email.set('');
  }

  async setRole(m: TeamMember, role: string): Promise<void> {
    if (role === m.role) return;
    if (!(await this.send({ op: 'role', id: m.team, role }, () => this.w.changed(m.name, roleName(role))))) await this.load();
  }

  async remove(m: TeamMember): Promise<void> {
    await this.send({ op: 'remove', id: m.team }, () => this.w.removed(m.name));
  }

  async change(i: TeamInvite, op: 'again' | 'cancel'): Promise<void> {
    await this.send({ op, id: i.id }, () => (op === 'again' ? this.w.sentAgain(i.email) : this.w.cancelled(i.email)));
  }

  /** Leaving: off the dashboard, to their own business teams. */
  async leave(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post('/api/dealer/team', { op: 'leave' }));
      await this.session.load(true);
      await this.router.navigateByUrl('/account/teams');
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
