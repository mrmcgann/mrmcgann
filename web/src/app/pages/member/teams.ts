import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TEAMS_PAGE, roleName, type MyInvite, type MyTeams } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';

/**
 * Business teams (/account/teams; migration 80): the invitations to a business's team sent to the email they log in
 * with (accepted or declined here), and the team they're on (its dealer dashboard a tap away, or left). Leaving is asked
 * on the page, never in a pop-up.
 */
@Component({
  selector: 'tb-teams',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .tt{display:flex;flex-direction:column;gap:22px;min-width:0}
    .tt-card{display:flex;flex-direction:column;gap:10px;min-width:0;overflow-wrap:anywhere}
    .tt-card h2{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .tt-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    .tt-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .tt-ask span{flex:1 1 260px;font-weight:600}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="teams" [profile]="session.me()?.profile ?? null" />
        <div class="tt" data-testid="teams-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}.</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="teams-said">{{ s }}</p> }
          @if (error(); as e) { <p class="errmsg" role="alert" style="margin:0" data-testid="teams-error">{{ e }}</p> }
          @if (failed()) {
            <div class="empty" data-testid="teams-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (!data()) {
            <p class="muted">{{ w.loading }}</p>
          } @else {
            @let d = data()!;
            @if (d.team; as t) {
              <div class="admin-card tt-card" role="region" aria-labelledby="tt-team-h" data-testid="teams-team">
                <h2 id="tt-team-h">{{ w.yours }}</h2>
                <p style="margin:0"><b>{{ w.onTeam(t.store.name, name(t.role)) }}</b></p>
                <p class="muted" style="margin:0">{{ w.canNow(t.can) }}</p>
                <div class="tt-actions">
                  <a class="btn btn-dark" routerLink="/dealer" data-testid="teams-open">{{ w.open }}</a>
                  <button type="button" class="btn btn-soft" (click)="asking.set(true)" data-testid="teams-leave">{{ w.leave }}</button>
                </div>
                @if (asking()) {
                  <div class="tt-ask" role="alert" data-testid="teams-leave-ask">
                    <span>{{ w.leaveAsk(t.store.name) }}</span>
                    <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="leave(t.store.name)" data-testid="teams-leave-yes">{{ w.leaveYes }}</button>
                    <button type="button" class="btn btn-soft" (click)="asking.set(false)">{{ w.stay }}</button>
                  </div>
                }
              </div>
            }
            <div class="tt" role="region" aria-labelledby="tt-invites-h" data-testid="teams-invites">
              <h2 id="tt-invites-h" style="font-size:20px;font-weight:800;margin:0">{{ w.invites }}</h2>
              @if (!d.invites.length) { <div class="empty" data-testid="teams-none"><span class="muted">{{ w.none }}</span></div> }
              @if (d.invites.length && d.owner) { <p class="notice" style="margin:0" data-testid="teams-own-store">{{ w.ownStore }}</p> }
              @if (d.invites.length && !d.owner && d.team; as t) { <p class="notice" style="margin:0" data-testid="teams-one-team">{{ w.oneTeam(t.store.name) }}</p> }
              @for (i of d.invites; track i.id) {
                <div class="admin-card tt-card" [attr.data-testid]="'teams-invite-' + i.id">
                  <p style="margin:0"><b>{{ w.invitedAs(i.store.name, name(i.role)) }}</b></p>
                  <p class="muted" style="margin:0">{{ w.canUse(i.can) }}</p>
                  <p class="hint" style="margin:0">{{ sentLine(i) }}</p>
                  <div class="tt-actions">
                    <button type="button" class="btn btn-dark" [disabled]="busy() || d.owner || !!d.team" (click)="answer(i, true)" [attr.data-testid]="'teams-accept-' + i.id">{{ w.accept }}</button>
                    <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="answer(i, false)" [attr.data-testid]="'teams-decline-' + i.id">{{ w.decline }}</button>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class TeamsPage {
  private readonly api = inject(Api);
  readonly session = inject(Session);
  readonly w = TEAMS_PAGE;
  readonly name = roleName;
  readonly data = signal<MyTeams | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly asking = signal(false);

  constructor() {
    privatePage(TEAMS_PAGE.title);
    afterNextRender(async () => {
      if (!(await this.session.member('/account/teams'))) return;
      await this.load();
    });
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<MyTeams>('/api/account/teams')));
    } catch {
      this.failed.set(true);
    }
  }

  /** An answer sent; the page and the menus as they are now. */
  private async send(body: Record<string, unknown>, said: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      this.data.set(await firstValueFrom(this.api.post<MyTeams>('/api/account/teams', body)));
      this.said.set(said);
      this.asking.set(false);
      await this.session.load(true);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Who sent it, and until when it's open. */
  sentLine(i: MyInvite): string { return `${i.by ? `${this.w.by(i.by)} ` : ''}${this.w.openUntil(i.expires_at)}`; }

  answer(i: MyInvite, accept: boolean): Promise<void> {
    return this.send({ id: i.id, accept }, accept ? this.w.joined(i.store.name) : this.w.declined(i.store.name));
  }

  leave(store: string): Promise<void> {
    return this.send({ op: 'leave' }, this.w.left(store));
  }
}
