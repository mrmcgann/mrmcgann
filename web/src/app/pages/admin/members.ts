import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { RISK_PAGE, riskReasonLine, type RiskBrief } from '@/lib/riskWords';
import { MEMBERS_PAGE } from '@/lib/staffWords';
import { NOTES_WORDS } from '@/lib/noteWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { RiskChip } from '../../shared/risk-chip';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffMember {
  id: string; first_name: string | null; last_name: string | null; email: string | null; mobile: string | null; mobile_verified: boolean; role: string;
  suspended: boolean; suspended_reason: string | null; authenticated_at: string | null; created_at: string; member_name: string | null; balance: number; banned: boolean;
  /** personal or business (migration 87), and the business's name */
  membership?: 'personal' | 'business'; company_name?: string | null;
  /** their risk while it's elevated or high (migration 100), with its biggest reason */
  risk?: (RiskBrief & { top: string | null }) | null;
  /** how many notes our team has on them, and how many are pinned (migration 129) */
  notes?: number; pinned?: number;
}

/**
 * Members (/admin/users?q= = GET /api/admin/members): the latest 200, or a search by email, surname or mobile, as the
 * marketplace knows them (their member name, whether a top-up has authenticated them, their balance, a business
 * membership), with ban, suspend, admin access and the membership (migration 87: a business one where it's clear they
 * sell in trade, back to personal only when nothing was sold as a business). Each opens their history (member.ts:
 * linked accounts and patterns, migration 99). No bidding deposit and no photo ID: those are the agent model's. Each
 * shows their risk while it's elevated or high, and ?risk=1 lists the riskiest, the highest first (migration 100).
 */
@Component({
  selector: 'tb-admin-members',
  imports: [RouterLink, RiskChip, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ risky() ? rw.riskiest : w.heading }}</h1>
    <div class="pill-row" role="tablist" data-testid="members-views">
      <a class="btn" [class.btn-dark]="!risky()" [class.btn-soft]="risky()" routerLink="/admin/users" role="tab" [attr.aria-selected]="!risky()" data-testid="members-all">{{ rw.everyone }}</a>
      <a class="btn" [class.btn-dark]="risky()" [class.btn-soft]="!risky()" routerLink="/admin/users" [queryParams]="{ risk: 1 }" role="tab" [attr.aria-selected]="risky()"
         data-testid="members-risky">{{ rw.riskiest }}</a>
    </div>
    @if (risky()) { <p class="muted" style="margin:0">{{ rw.riskiestLead }}</p> } @else {
      <form class="pill-row" (submit)="find($event)" data-testid="members-find">
        <input class="input" name="q" [value]="q()" [placeholder]="w.search" [attr.aria-label]="w.search" style="width:320px;max-width:100%" />
        <button class="btn btn-dark" style="height:54px">{{ w.go }}</button>
      </form>
    }
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="members-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as rows) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ risky() ? rw.noneRisky : w.none }}</p> } @else {
          <table class="table" data-testid="members-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (p of rows; track p.id) {
              <tr [attr.data-testid]="'member-' + p.id">
                <td><a class="blue" [routerLink]="['/admin/users', p.id]" data-testid="member-open"><b>{{ p.first_name }} {{ p.last_name }}</b></a>
                  @if (p.role === 'admin') { <span class="tag" style="background:var(--sky);height:22px;margin-left:6px">{{ w.admin }}</span> }
                  @if (p.suspended) { <span class="tag" style="background:var(--berry);height:22px;margin-left:6px" data-testid="member-suspended">{{ p.banned ? w.banned : w.suspended }}</span> }
                  @if (p.membership === 'business') { <span class="tag" style="background:var(--sun);height:22px;margin-left:6px" data-testid="member-business">{{ w.business(p.company_name ?? null) }}</span> }
                  @if (p.pinned) { <span class="tag" style="background:var(--sun);height:22px;margin-left:6px" data-testid="member-pinned">{{ nw.listTag }}</span> }
                  @if (p.risk; as rk) { &nbsp;<tb-risk-chip [risk]="rk" testid="member-risk" /> @if (rk.top) { <br /><span class="muted" style="font-size:13px">{{ top(rk.top) }}</span> } }
                  @if (p.notes) { <br /><span class="muted" style="font-size:13px" data-testid="member-notes">{{ nw.listCount(p.notes) }}</span> }
                  @if (p.suspended && p.suspended_reason) { <br /><span class="errmsg" style="font-size:13px">{{ p.suspended_reason }}</span> }
                  <br /><span class="muted">{{ p.email }}<br />{{ p.mobile || '' }}</span></td>
                <td>{{ w.memberName(p.member_name) }}<br /><span class="muted">{{ w.mobile(p.mobile_verified) }} · {{ p.authenticated_at ? w.authenticated(when(p.authenticated_at)) : w.notAuthenticated }}</span></td>
                <td><b>{{ money(p.balance, true) }}</b></td>
                <td>{{ when(p.created_at) }}</td>
                <td><span class="pill-row">
                  <!-- trust & safety's (staff roles, migration 128); someone on the team, an owner's; staff access is given on Admin → Staff -->
                  @if (touch(p)) {
                    @if (!p.suspended) { <tb-staff-action action="ban" [payload]="{ userId: p.id }" [label]="w.ban" [field]="{ name: 'reason', placeholder: w.banWhy }" tone="bad" testid="member-ban" (done)="after($event)" /> }
                    <tb-staff-action action="member" [payload]="{ userId: p.id, suspended: !p.suspended }" [label]="p.suspended ? w.unsuspend : w.suspend" [confirmText]="p.suspended ? w.unsuspendConfirm : w.suspendConfirm"
                      [tone]="p.suspended ? 'soft' : 'bad'" [testid]="p.suspended ? 'member-unsuspend' : 'member-suspend'" (done)="after($event)" />
                  }
                  @if (staff.can('membership')) {
                    <tb-staff-action action="membership" [payload]="{ userId: p.id, to: p.membership === 'business' ? 'personal' : 'business' }" [label]="p.membership === 'business' ? w.makePersonal : w.makeBusiness"
                      [field]="{ name: 'why', placeholder: w.membershipWhy }" tone="soft" testid="member-membership" (done)="after($event)" />
                  }
                </span></td>
              </tr>
            }</tbody></table>
        }
      </div>
    }
  `,
})
export class AdminMembersPage {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  private readonly router = inject(Router);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = MEMBERS_PAGE;
  readonly rw = RISK_PAGE;
  readonly nw = NOTES_WORDS;
  readonly q = computed(() => this.query()?.get('q') ?? '');
  /** the riskiest members, not a search */
  readonly risky = computed(() => this.query()?.get('risk') === '1');
  readonly page = staffData(async () =>
    (await firstValueFrom(this.api.get<{ rows: StaffMember[] }>('/api/admin/members', this.risky() ? { risk: '1' } : { q: this.q() }))).rows ?? []);
  readonly notice = signal<string | null>(null);
  readonly money = (n: number | null | undefined, cents = false) => money(n, cents);
  readonly when = dateTime;

  constructor() {
    privatePage(`${MEMBERS_PAGE.title} · Admin`);
    effect(() => { this.q(); this.risky(); void this.page.load(); });
  }

  top(key: string): string { return riskReasonLine({ key, count: 1 }); }

  find(e: Event): void {
    e.preventDefault();
    const q = String(new FormData(e.target as HTMLFormElement).get('q') || '').trim();
    void this.router.navigate(['/admin/users'], { queryParams: { q: q || null } });
  }

  /** whether they can ban or suspend this member: trust & safety's; someone on the team, an owner's (migration 128) */
  touch(p: { role: string }): boolean {
    return this.staff.can('ban') && (p.role !== 'admin' || this.staff.roles().includes('owner'));
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
  }
}
