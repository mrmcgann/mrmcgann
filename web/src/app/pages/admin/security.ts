import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LOOKS } from '@/lib/staffRoles';
import { SECURITY_PAGE, staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffAdmin { id: string; name: string; email: string | null; two_step: boolean; last_sign_in: string | null }
export interface AdminLogEntry { id: number; at: string; actor_email: string | null; action: string; target: string | null; detail: unknown; outcome: string | null; ip: string | null }
/** Who on the team has looked at members, and how many (admin_staff_looks(), migration 182). */
export interface StaffLooks {
  people: { who: string | null; id: string; day: number; week: number; month: number; details: number; members: number }[];
  latest: { at: string; who: string | null; kind: string; page: string; what: string | null; about: string | null; member: string | null }[];
}
/** `own`: we sign members in ourselves, so a passkey opens the staff pages and there's no switch. */
interface SecurityData { security: { mfa_required: boolean; admins: StaffAdmin[] } | null; log: AdminLogEntry[]; looks?: StaffLooks | null; own?: boolean }

/**
 * Security (/admin/security = GET /api/admin/security): who has admin access and whether each has two-step sign-in,
 * the switch that makes every admin use it (gone once we sign members in ourselves: a passkey it is), who's looked at members and how
 * many (migration 182), and the admin log (the latest 200; nobody can edit or delete it).
 */
@Component({
  selector: 'tb-admin-security',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="security-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (d.own) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="sec-own">
        <h2 style="font-size:22px;font-weight:800">{{ w.ownTitle }}</h2>
        <span>{{ w.ownText }}</span>
        <span><a class="blue" style="font-weight:700" routerLink="/admin/staff">{{ w.ownLink }} ›</a></span>
      </div>
      } @else {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="sec-mfa">
        <h2 style="font-size:22px;font-weight:800">{{ w.mfaTitle }}</h2>
        @if (d.security?.mfa_required !== false) {
          <span><span class="sev good"><i aria-hidden="true"></i>{{ w.on }}</span>{{ ' ' + w.onText }}</span>
          <span><tb-staff-action action="settings" [payload]="{ key: 'security', value: { admin_mfa: false } }" [label]="w.turnOff" tone="bad" [confirmText]="w.turnOffConfirm" testid="mfa-off" (done)="after(w.turnedOff)" /></span>
        } @else {
          <span><span class="sev act"><i aria-hidden="true"></i>{{ w.off }}</span>{{ ' ' + w.offText }}</span>
          <span><tb-staff-action action="settings" [payload]="{ key: 'security', value: { admin_mfa: true } }" [label]="w.turnOn" tone="blue" testid="mfa-on" (done)="after(w.turnedOn)" /></span>
        }
      </div>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="sec-admins">
        <h2 style="font-size:22px;font-weight:800">{{ w.admins(admins(d).length) }}</h2>
        <span class="muted" style="font-size:15px">{{ w.adminsNote(missing(d)) }}</span>
        <table class="table">
          <thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
          <tbody>
            @for (a of admins(d); track a.id) {
              <tr [attr.data-testid]="'admin-' + a.id">
                <td><b>{{ a.name || w.noName }}</b></td>
                <td>{{ a.email }}</td>
                <td>
                  @if (a.two_step) { <span class="sev good"><i aria-hidden="true"></i>{{ w.setUp }}</span> }
                  @else { <span class="sev act"><i aria-hidden="true"></i>{{ w.notYet }}</span> }
                </td>
                <td style="white-space:nowrap">{{ when(a.last_sign_in) }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (d.looks; as l) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="sec-looks">
          <h2 style="font-size:22px;font-weight:800">{{ lw.allTitle }}</h2>
          <span class="muted" style="font-size:15px">{{ lw.allLede }}</span>
          <table class="table">
            <thead><tr>@for (c of lw.columns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>
              @for (x of l.people; track x.id) {
                <tr [attr.data-testid]="'looks-' + x.id"><td><b>{{ x.who || w.noName }}</b></td><td>{{ x.day }}</td><td>{{ x.week }}</td><td>{{ x.month }}</td><td>{{ x.details }}</td><td>{{ x.members }}</td></tr>
              } @empty { <tr><td colspan="6" class="muted">{{ lw.none }}</td></tr> }
            </tbody>
          </table>
          @if (l.latest.length) {
            <details>
              <summary style="font-weight:700;cursor:pointer">{{ lw.latest }}</summary>
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;font-size:14px">
                @for (x of l.latest; track $index) {
                  <span>{{ lw.line(x) }}@if (x.about) { · <a class="blue" [routerLink]="['/admin/users', x.about]">{{ x.member || w.noName }}</a> } · <span class="muted">{{ lw.at(x.page) }} · {{ when(x.at) }}</span></span>
                }
              </div>
            </details>
          }
        </div>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="sec-log">
        <h2 style="font-size:22px;font-weight:800">{{ w.logTitle }}</h2>
        <span class="muted" style="font-size:15px">{{ w.logNote }}</span>
        @if (d.log.length) {
          <table class="table">
            <thead><tr>@for (c of w.logColumns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>
              @for (e of d.log; track e.id) {
                <tr>
                  <td style="white-space:nowrap">{{ when(e.at) }}</td>
                  <td>{{ e.actor_email || w.site }}</td>
                  <td>
                    <b>{{ e.action }}</b>
                    @if (e.target) { <br /><span class="muted" style="font-size:13px">{{ e.target }}</span> }
                    @if (w.fields(e.detail); as f) { <br /><span class="muted" style="font-size:13px">{{ f }}</span> }
                  </td>
                  <td>{{ e.outcome === 'ok' ? w.done : e.outcome || '' }}</td>
                  <td style="font-size:13px">{{ e.ip || '' }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <span class="muted">{{ w.nothing }}</span>
        }
      </div>
    }
  `,
})
export class AdminSecurityPage {
  private readonly api = inject(Api);
  readonly w = SECURITY_PAGE;
  readonly lw = LOOKS;
  readonly page = staffData(() => firstValueFrom(this.api.get<SecurityData>('/api/admin/security')));
  readonly notice = signal<string | null>(null);

  constructor() {
    privatePage(`${SECURITY_PAGE.title} · Admin`);
    void this.page.load();
  }

  admins(d: SecurityData): StaffAdmin[] { return d.security?.admins ?? []; }
  missing(d: SecurityData): number { return this.admins(d).filter((a) => !a.two_step).length; }
  when(iso: string | null): string { return staffWhen(iso, this.w.never); }

  after(said: string): void {
    this.notice.set(said);
    void this.page.load();
  }
}
