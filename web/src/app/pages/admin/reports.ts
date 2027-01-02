import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { REPORTS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { StaffAction } from '../../shared/staff-action';
import { Shown } from '../../shared/shown';
import { StaffState } from '../../shared/staff-state';

export interface StaffReport {
  id: string; lot_id: number | null; type: string; details: string | null; status: string; created_at: string;
  profiles: { id?: string; first_name: string | null; last_name: string | null; email: string | null } | null;
}

/** What members report about listings (/admin/reports = GET /api/admin/reports: the latest 200), marked reviewed once looked at. */
@Component({
  selector: 'tb-admin-reports',
  imports: [RouterLink, OnlyOne, StaffAction, StaffState, Shown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted">{{ w.lede }}</p>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as all) {
      @let rows = shown(all);
      @if (only()) { <tb-only-one [found]="rows.length > 0" /> }
      @if (rows.length || !only()) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="reports-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (r of rows; track r.id) {
              <tr [attr.data-testid]="'report-' + r.id">
                <td><b>{{ r.type }}</b>@if (r.details) {<br />{{ r.details }}}<br /><span class="muted">{{ when(r.created_at) }}</span></td>
                <td>{{ r.profiles?.first_name }} {{ r.profiles?.last_name }}<br /><span class="muted"><tb-shown [value]="r.profiles?.email" [about]="r.profiles?.id" what="email" [page]="'reports'" /></span></td>
                <td>@if (r.lot_id) { <a class="blue" [routerLink]="['/admin/listings', r.lot_id]">#{{ r.lot_id }}</a> }</td>
                <td>{{ w.status[r.status] || r.status }}</td>
                <td>@if (r.status === 'open') { <tb-staff-action action="report" [payload]="{ reportId: r.id }" [label]="w.reviewed" tone="soft" testid="report-reviewed" says (done)="page.load()" /> }</td>
              </tr>
            }</tbody></table>
        }
      </div>
      }
    }
  `,
})
export class AdminReportsPage {
  private readonly api = inject(Api);
  readonly w = REPORTS_PAGE;
  readonly page = staffData(async () => (await firstValueFrom(this.api.get<{ rows: StaffReport[] }>('/api/admin/reports'))).rows ?? []);
  readonly when = dateTime;
  /** opened from the queue: just that one */
  readonly only = onlyOneId();

  constructor() {
    privatePage(`${REPORTS_PAGE.title} · Admin`);
    void this.page.load();
  }

  shown(rows: StaffReport[]): StaffReport[] { const id = this.only(); return id ? rows.filter((r) => String(r.id) === id) : rows; }
}
