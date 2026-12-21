import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime, maskMobile, money } from '@/lib/format';
import { MEMBERS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffMember {
  id: string; first_name: string | null; last_name: string | null; email: string | null; mobile: string | null; mobile_verified: boolean; role: string;
  suspended: boolean; suspended_reason: string | null; authenticated_at: string | null; created_at: string; member_name: string | null; balance: number; banned: boolean;
  /** personal or business (migration 87), and the business's name */
  membership?: 'personal' | 'business'; company_name?: string | null;
}

/**
 * Members (/admin/users?q= = GET /api/admin/members): the latest 200, or a search by email, surname or mobile, as the
 * marketplace knows them (their member name, whether a top-up has authenticated them, their balance, a business
 * membership), with ban, suspend, admin access and the membership (migration 87: a business one where it's clear they
 * sell in trade, back to personal only when nothing was sold as a business). Each opens their history (member.ts:
 * linked accounts and patterns, migration 99). No bidding deposit and no photo ID: those are the agent model's.
 */
@Component({
  selector: 'tb-admin-members',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <form class="pill-row" (submit)="find($event)" data-testid="members-find">
      <input class="input" name="q" [value]="q()" [placeholder]="w.search" [attr.aria-label]="w.search" style="width:320px;max-width:100%" />
      <button class="btn btn-dark" style="height:54px">{{ w.go }}</button>
    </form>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="members-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as rows) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="members-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}</th> }</tr></thead>
            <tbody>@for (p of rows; track p.id) {
              <tr [attr.data-testid]="'member-' + p.id">
                <td><a class="blue" [routerLink]="['/admin/users', p.id]" data-testid="member-open"><b>{{ p.first_name }} {{ p.last_name }}</b></a>
                  @if (p.role === 'admin') { <span class="tag" style="background:var(--sky);height:22px;margin-left:6px">{{ w.admin }}</span> }
                  @if (p.suspended) { <span class="tag" style="background:var(--berry);height:22px;margin-left:6px" data-testid="member-suspended">{{ p.banned ? w.banned : w.suspended }}</span> }
                  @if (p.membership === 'business') { <span class="tag" style="background:var(--sun);height:22px;margin-left:6px" data-testid="member-business">{{ w.business(p.company_name ?? null) }}</span> }
                  @if (p.suspended && p.suspended_reason) { <br /><span class="errmsg" style="font-size:13px">{{ p.suspended_reason }}</span> }
                  <br /><span class="muted">{{ p.email }}<br />{{ mobile(p.mobile) }}</span></td>
                <td>{{ w.memberName(p.member_name) }}<br /><span class="muted">{{ w.mobile(p.mobile_verified) }} · {{ p.authenticated_at ? w.authenticated(when(p.authenticated_at)) : w.notAuthenticated }}</span></td>
                <td><b>{{ money(p.balance, true) }}</b></td>
                <td>{{ when(p.created_at) }}</td>
                <td><span class="pill-row">
                  @if (!p.suspended) { <tb-staff-action action="ban" [payload]="{ userId: p.id }" [label]="w.ban" [field]="{ name: 'reason', placeholder: w.banWhy }" tone="bad" testid="member-ban" (done)="after($event)" /> }
                  <tb-staff-action action="member" [payload]="{ userId: p.id, suspended: !p.suspended }" [label]="p.suspended ? w.unsuspend : w.suspend" [confirmText]="p.suspended ? w.unsuspendConfirm : w.suspendConfirm"
                    [tone]="p.suspended ? 'soft' : 'bad'" [testid]="p.suspended ? 'member-unsuspend' : 'member-suspend'" (done)="after($event)" />
                  <tb-staff-action action="member" [payload]="{ userId: p.id, role: p.role === 'admin' ? 'buyer' : 'admin' }" [label]="p.role === 'admin' ? w.removeAdmin : w.makeAdmin" [confirmText]="w.adminConfirm" tone="soft" testid="member-admin" (done)="after($event)" />
                  <tb-staff-action action="membership" [payload]="{ userId: p.id, to: p.membership === 'business' ? 'personal' : 'business' }" [label]="p.membership === 'business' ? w.makePersonal : w.makeBusiness"
                    [field]="{ name: 'why', placeholder: w.membershipWhy }" tone="soft" testid="member-membership" (done)="after($event)" />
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
  private readonly router = inject(Router);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = MEMBERS_PAGE;
  readonly q = computed(() => this.query()?.get('q') ?? '');
  readonly page = staffData(async () => (await firstValueFrom(this.api.get<{ rows: StaffMember[] }>('/api/admin/members', { q: this.q() }))).rows ?? []);
  readonly notice = signal<string | null>(null);
  readonly money = (n: number | null | undefined, cents = false) => money(n, cents);
  readonly when = dateTime;
  readonly mobile = maskMobile;

  constructor() {
    privatePage(`${MEMBERS_PAGE.title} · Admin`);
    effect(() => { this.q(); void this.page.load(); });
  }

  find(e: Event): void {
    e.preventDefault();
    const q = String(new FormData(e.target as HTMLFormElement).get('q') || '').trim();
    void this.router.navigate(['/admin/users'], { queryParams: { q: q || null } });
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
  }
}
