import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SECURITY_PAGE, staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffAdmin { id: string; name: string; email: string | null; two_step: boolean; last_sign_in: string | null }
export interface AdminLogEntry { id: number; at: string; actor_email: string | null; action: string; target: string | null; detail: unknown; outcome: string | null; ip: string | null }
interface SecurityData { security: { mfa_required: boolean; admins: StaffAdmin[] } | null; log: AdminLogEntry[] }

/**
 * Security (/admin/security = GET /api/admin/security): who has admin access and whether each has two-step sign-in,
 * the switch that makes every admin use it, and the admin log (the latest 200; nobody can edit or delete it).
 */
@Component({
  selector: 'tb-admin-security',
  imports: [StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="security-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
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
