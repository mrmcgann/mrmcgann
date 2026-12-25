import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { API_ACCESS, API_APPS_STAFF, apiAppStatus, type ApiApp } from '@/lib/publicApi';
import { dateTime } from '@/lib/format';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** An application as our team sees it: admin_api_apps()'s and admin_api_app()'s, with its business. */
type StaffApp = ApiApp & {
  owner: { id: string; company: string | null; member_name: string | null; email: string | null; suspended: boolean; deleted: boolean } | null;
  decided_note?: string | null; decider?: string | null; writers?: number; calls_hour?: number; deleted?: boolean;
};

const STATUSES = ['waiting', 'approved', 'declined', 'suspended'];

/**
 * API applications (/admin/api-apps; migration 140, tech's): what businesses registered to use our API, those waiting
 * first (the queue's "apiapp" opens one at ?a=<id>, due in two business days). Each is approved for what it says it
 * does (saying how it was checked, which its business doesn't see), declined or suspended saying why (its business is
 * told, and suspending stops every member's access through it), or set going again.
 */
@Component({
  selector: 'tb-admin-api-apps',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (openId(); as id) {
      <span class="muted"><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{}" data-testid="api-apps-back">{{ w.back }}</a></span>
      @if (notice(); as n) { <div class="notice ok" role="status" data-testid="api-apps-notice">{{ n }}</div> }
      <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
      @if (one.data(); as a) {
        <h1 class="d2" data-testid="api-app-name">{{ a.name }}</h1>
        <span><b data-testid="api-app-state">{{ status(a) }}</b> · {{ w.asked(when(a.asked_at)) }}@if (a.decided_at) { · {{ w.decided(when(a.decided_at), a.decider ?? null) }} }</span>
        @if (a.status === 'waiting' && a.approved) { <p class="notice" style="margin:0">{{ w.changed }}</p> }
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px;overflow-wrap:anywhere" data-testid="api-app-facts">
          <dl class="facts" style="margin:0">
            <dt>{{ w.owner }}</dt>
            <dd>@if (a.owner; as o) { <a class="blue" [routerLink]="['/admin/users', o.id]" data-testid="api-app-owner">{{ w.by(o.company, o.member_name) }}</a>@if (o.suspended) {<span class="muted"> {{ w.ownerSuspended }}</span>} }</dd>
            <dt>{{ w.purpose }}</dt><dd style="white-space:pre-wrap">{{ a.purpose }}</dd>
            <dt>{{ w.website }}</dt><dd><a class="blue" [href]="a.website" target="_blank" rel="noopener noreferrer nofollow">{{ a.website }}</a></dd>
            <dt>{{ w.contact }}</dt><dd>{{ a.contact }}</dd>
            <dt>{{ w.access }}</dt><dd>{{ accessName(a) }}</dd>
            <dt>{{ w.callbacks }}</dt><dd>@for (c of a.callbacks; track c) { <span style="display:block">{{ c }}</span> }</dd>
            <dt>{{ w.clientId }}</dt><dd><code>{{ a.client_id }}</code></dd>
          </dl>
          <span class="muted">{{ w.members(a.members, a.writers ?? 0) }} · {{ w.calls(a.calls_hour ?? 0) }}</span>
          @if (a.decided_note) { <span><b>{{ w.note }}</b>: {{ a.decided_note }}</span> }
        </div>
        @if (!a.deleted) {
          <span class="pill-row" style="align-items:center" data-testid="api-app-actions">
            @if (a.status === 'waiting') {
              <tb-staff-action action="api-app" [payload]="{ appId: a.id, do: 'approve' }" [label]="w.approve" tone="blue"
                [field]="{ name: 'note', placeholder: w.approveWhy }" testid="api-app-approve" (done)="after($event)" />
              <tb-staff-action action="api-app" [payload]="{ appId: a.id, do: 'decline' }" [label]="w.decline" tone="bad"
                [field]="{ name: 'note', placeholder: w.declineWhy }" testid="api-app-decline" (done)="after($event)" />
            }
            @if (a.status === 'suspended') {
              <tb-staff-action action="api-app" [payload]="{ appId: a.id, do: 'reinstate' }" [label]="w.reinstate" tone="soft"
                [field]="{ name: 'note', placeholder: w.reinstateWhy }" testid="api-app-reinstate" (done)="after($event)" />
            } @else {
              <tb-staff-action action="api-app" [payload]="{ appId: a.id, do: 'suspend' }" [label]="w.suspend" tone="bad"
                [field]="{ name: 'note', placeholder: w.suspendWhy }" testid="api-app-suspend" (done)="after($event)" />
            }
          </span>
        }
      }
    } @else {
      <h1 class="d2">{{ w.title }}</h1>
      <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
      <div class="pill-row" role="tablist">
        @for (t of w.tabs; track t[0]) {
          <a class="btn" [class.btn-dark]="tab() === t[0]" [class.btn-soft]="tab() !== t[0]" [routerLink]="[]" [queryParams]="t[0] === 'waiting' ? {} : { status: t[0] || 'all' }"
            role="tab" [attr.aria-selected]="tab() === t[0]" [attr.data-testid]="'api-apps-tab-' + (t[0] || 'all')">{{ t[1] }}@if (count(t[0]); as n) { ({{ n }}) }</a>
        }
      </div>
      <tb-staff-state [loading]="!list.data()" [failed]="list.failed()" (again)="list.load()" />
      @if (list.data(); as l) {
        <div class="admin-card" style="overflow-x:auto" data-testid="api-apps-list">
          @if (!l.apps.length) { <span class="muted">{{ w.none }}</span> }
          @else {
            <table class="admin-table">
              <tbody>
                @for (a of l.apps; track a.id) {
                  <tr [attr.data-testid]="'api-apps-row-' + a.id">
                    <td><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{ a: a.id }">{{ a.name }}</a><br /><span class="muted">{{ w.by(a.owner?.company ?? null, a.owner?.member_name ?? null) }}</span></td>
                    <td>{{ status(a) }}<br /><span class="muted">{{ accessName(a) }}</span></td>
                    <td>{{ w.asked(when(a.asked_at)) }}<br /><span class="muted">{{ w.members(a.members, 0) }}</span></td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </div>
      }
    }
  `,
})
export class AdminApiAppsPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = API_APPS_STAFF;
  private readonly query = toSignal(this.route.queryParamMap.pipe(map((q) => ({ a: q.get('a'), status: q.get('status') }))), { initialValue: { a: null, status: null } });
  readonly openId = computed(() => { const a = this.query().a; return a && /^\d{1,12}$/.test(a) ? Number(a) : null; });
  /** the tab: waiting first, or the status asked for ('' is all) */
  readonly tab = computed(() => { const s = this.query().status; return s === 'all' ? '' : s && STATUSES.includes(s) ? s : 'waiting'; });
  readonly list = staffData(() => firstValueFrom(this.api.get<{ apps: StaffApp[]; counts: Record<string, number> }>('/api/admin/api-apps', this.tab() ? { status: this.tab() } : {})));
  readonly one = staffData(() => firstValueFrom(this.api.get<StaffApp>(`/api/admin/api-apps/${this.openId()}`)));
  readonly notice = signal<string | null>(null);

  constructor() {
    privatePage(`${API_APPS_STAFF.title} · Admin`);
    // the list, or the application the address names, each time it changes
    effect(() => {
      const id = this.openId();
      this.tab();
      this.notice.set(null);
      if (id) { this.one.data.set(null); void this.one.load(); } else { this.list.data.set(null); void this.list.load(); }
    });
  }

  status(a: StaffApp): string { return apiAppStatus(a.status, a.approved); }
  accessName(a: StaffApp): string { return API_ACCESS[a.access]?.name ?? a.access; }
  when(iso: string): string { return iso ? dateTime(iso) : '–'; }
  count(status: string): number | null {
    const c = this.list.data()?.counts ?? {};
    return status ? (c[status] ?? null) : Object.values(c).reduce((n, x) => n + x, 0) || null;
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.one.load();
  }
}
