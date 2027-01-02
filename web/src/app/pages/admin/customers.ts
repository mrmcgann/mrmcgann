import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import type { TrendPoint } from '@/lib/charts';
import {
  COME_BACK, COMEBACK_LIMITS, FIRST_STEPS, againRows, comeBackDay, firstRows, groupChoices, keptRows, latest, weekView, type ComeBackData, type LatestView,
} from '@/lib/comeBack';
import { dateTime } from '@/lib/format';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, staffData } from '../../core/staff';
import { BarList, TrendChart } from '../../shared/charts';
import { StaffState } from '../../shared/staff-state';

/**
 * Who comes back (/admin/customers?g= = GET /api/admin/customers: admin_customers(), migration 173): how many members use
 * Tyrebiter each week, how many of each month's joiners are still here 1 to 12 months on, what they do in their first 30
 * days, and whether buyers and sellers do it again; for everyone, or for one group (where they came from, where they are,
 * personal or business). Totals worked out each night: never who, and nothing about fewer than 20.
 */
@Component({
  selector: 'tb-admin-customers',
  imports: [RouterLink, BarList, TrendChart, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    h2{font-size:22px;font-weight:800}
    .card{display:flex;flex-direction:column;gap:12px;min-width:0}
    .tw{overflow-x:auto}
    .kpi .h{font-size:14px;color:var(--ink2);line-height:1.4}
    td.num,th.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    .table td:first-child{white-space:nowrap}
    .kept{border-collapse:separate;border-spacing:3px;font-size:14px;width:100%}
    .kept th{font-size:13px;font-weight:700;color:var(--ink2);text-align:center;padding:4px 6px;white-space:nowrap}
    .kept th[scope=row]{text-align:left;color:var(--ink);font-size:14px;position:sticky;left:0;background:#FFFFFF}
    .kept td{height:44px;min-width:52px;text-align:center;border-radius:8px;font-weight:700;font-variant-numeric:tabular-nums;padding:0 4px;white-space:nowrap}
    .kept td.n{font-weight:500;background:none;text-align:right;padding-right:10px}
    .kept td.box{background:var(--panel)}
    .kept td.s0{background:#FFFFFF;box-shadow:inset 0 0 0 1px var(--line);font-weight:500}
    .kept td.s1{background:color-mix(in srgb,var(--blue) 9%,#FFFFFF)}
    .kept td.s2{background:color-mix(in srgb,var(--blue) 18%,#FFFFFF)}
    .kept td.s3{background:color-mix(in srgb,var(--blue) 28%,#FFFFFF)}
    .kept td.s4{background:color-mix(in srgb,var(--blue) 40%,#FFFFFF)}
    .kept td.s5{background:color-mix(in srgb,var(--blue) 54%,#FFFFFF)}
    .how ul{margin:0;padding-left:18px;display:grid;gap:6px;line-height:1.5}
  `,
  template: `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:10px;max-width:760px"><h1 class="d2">{{ w.heading }}</h1><p class="muted" style="margin:0">{{ w.lede }}</p></div>
      @if (page.data(); as d) {
        @if (choices().length) {
          <label class="label" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;min-width:0">{{ w.who }}
            <select class="input" style="width:auto;max-width:min(320px,100%)" (change)="pick($any($event.target).value)" data-testid="customers-group">
              <option value="" [selected]="!d.dim">{{ w.everyone }}</option>
              @for (g of choices(); track g.label) { <optgroup [label]="g.label">@for (o of g.options; track o.dim) { <option [value]="o.dim" [selected]="o.dim === d.dim">{{ o.name }}</option> }</optgroup> }
            </select>
          </label>
        }
      }
    </div>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (!d.weeks.length && !d.joined.length) { <div class="notice" data-testid="customers-none">{{ w.none }}</div> }
      @else {
        <div class="kpis" data-testid="customers-sums">
          <div class="kpi" data-testid="kpi-week"><span class="l">{{ w.week }}</span><span class="v">{{ week()?.n ?? w.notYet }}</span><span class="h">{{ week()?.note }}</span></div>
          <div class="kpi" data-testid="kpi-back"><span class="l">{{ w.back }}</span><span class="v">{{ week()?.back ?? w.notYet }}</span><span class="h">{{ week()?.backNote ?? w.backNone }}</span></div>
          <div class="kpi" data-testid="kpi-month"><span class="l">{{ w.month }}</span><span class="v">{{ month()?.value ?? w.notYet }}</span><span class="h">{{ said(month()) }}</span></div>
          <div class="kpi" data-testid="kpi-buyers"><span class="l">{{ w.buyers }}</span><span class="v">{{ buyers()?.value ?? w.notYet }}</span><span class="h">{{ said(buyers()) }}</span></div>
        </div>

        <div class="dash2">
          <div class="admin-card"><tb-trend-chart [title]="w.weeks" [points]="points()" fmt="count" [total]="false" unit="weeks" [empty]="w.none" testid="customers-weeks" /></div>
          @if (week(); as x) {
            <div class="admin-card card">
              <tb-bar-list [title]="w.split" [rows]="x.split" fmt="count" [note]="x.days" testid="customers-split" />
              <tb-bar-list [title]="w.where" [rows]="x.where" fmt="count" [note]="w.whereNote" testid="customers-where" />
            </div>
          }
        </div>

        <section class="admin-card card" data-testid="customers-kept">
          <h2>{{ w.kept }}</h2>
          <p class="muted" style="margin:0">{{ w.keptLede }}</p>
          <div class="tw" tabindex="0" role="region" [attr.aria-label]="w.kept"><table class="kept">
            <thead><tr><th scope="col" style="text-align:left">{{ w.joinedIn }}</th><th scope="col" style="text-align:right">{{ w.joined }}</th>
              @for (n of on; track n) { <th scope="col" [attr.aria-label]="w.on(n)">{{ n === 1 ? w.on(1) : n }}</th> }</tr></thead>
            <tbody>@for (r of kept(); track r.at) {
              <tr [attr.data-testid]="'kept-' + r.at"><th scope="row">{{ r.month }}</th><td class="n">{{ r.n }}</td>
                @for (c of r.cells; track $index) { <td [class]="c.share === null ? 'box' : 's' + c.shade" [attr.title]="c.said || null">{{ c.share }}</td> }</tr>
            }</tbody>
          </table></div>
          <span class="hint" style="margin:0">{{ w.keptNote }}</span>
        </section>

        <section class="admin-card card" data-testid="customers-first">
          <h2>{{ w.first }}</h2>
          <p class="muted" style="margin:0">{{ w.firstLede }}</p>
          <div class="tw" tabindex="0" role="region" [attr.aria-label]="w.first"><table class="table">
            <thead><tr><th>{{ w.joinedIn }}</th><th class="num">{{ w.joined }}</th>@for (s of steps; track s) { <th class="num">{{ w.steps[s] }}</th> }<th class="num">{{ w.fees }}</th></tr></thead>
            <tbody>@for (r of first(); track r.at) {
              <tr [attr.data-testid]="'first-' + r.at"><td>{{ r.month }}</td><td class="num">{{ r.n }}</td>@for (s of r.shares; track $index) { <td class="num">{{ s }}</td> }<td class="num">{{ r.fees }}</td></tr>
            }</tbody>
          </table></div>
        </section>

        <section class="admin-card card" data-testid="customers-again">
          <h2>{{ w.again }}</h2>
          <div class="dash2">
            @for (t of again(); track t.first) {
              <div class="tw"><table class="table">
                <thead><tr><th>{{ t.first }}</th><th class="num">{{ t.who }}</th><th class="num">{{ t.again }}</th></tr></thead>
                <tbody>@for (r of t.rows; track r.at) { <tr><td>{{ r.month }}</td><td class="num">{{ r.n }}</td><td class="num">{{ r.again }}</td></tr> }
                  @empty { <tr><td colspan="3" class="muted">{{ w.few }}</td></tr> }</tbody>
              </table></div>
            }
          </div>
          <span class="hint" style="margin:0">{{ w.againNote }}</span>
        </section>
      }

      <section class="admin-card card how">
        <h2>{{ w.how }}</h2>
        <ul>@for (l of w.howLines; track l) { <li>{{ l }}</li> }@if (d.since) { <li>{{ w.since(day(d.since)) }}</li> }</ul>
        <span style="display:flex;gap:12px 20px;flex-wrap:wrap;align-items:center">
          <a class="btn btn-soft" style="height:44px" href="/api/admin-export/customers" data-testid="customers-csv">{{ w.download }}</a>
          @if (staff.canOpen('/admin/insights')) { <a class="blue" routerLink="/admin/insights" style="font-weight:700">{{ w.insights }} ›</a> }
          @if (d.at) { <span class="muted" style="font-size:14px">{{ w.updated(when(d.at)) }}</span> }
        </span>
      </section>
    }
  `,
})
export class AdminCustomersPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly staff = inject(Staff);
  readonly w = COME_BACK;
  readonly steps = FIRST_STEPS;
  readonly on = Array.from({ length: COMEBACK_LIMITS.on }, (_, i) => i + 1);
  readonly when = dateTime;
  readonly day = comeBackDay;
  readonly said = (l: LatestView | null): string => (!l ? this.w.notEnough : l.was ? `${l.note}. ${l.was}` : l.note);
  readonly g = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('g') ?? '')), { initialValue: '' });
  readonly page = staffData(async () => firstValueFrom(this.api.get<ComeBackData>(`/api/admin/customers${this.g() ? `?g=${encodeURIComponent(this.g())}` : ''}`)));
  readonly choices = computed(() => groupChoices(this.page.data()?.dims ?? []));
  readonly week = computed(() => weekView(this.page.data()?.weeks ?? []));
  readonly month = computed(() => latest(this.page.data()?.joined ?? [], 'p1', this.w.monthNote));
  readonly buyers = computed(() => latest(this.page.data()?.bought ?? [], 'again', this.w.buyersNote));
  readonly points = computed((): TrendPoint[] => (this.page.data()?.weeks ?? []).filter((x) => x.n !== null).map((x) => ({ day: x.at, value: x.n! })));
  readonly kept = computed(() => keptRows(this.page.data()?.joined ?? []));
  readonly first = computed(() => firstRows(this.page.data()?.joined ?? []));
  readonly again = computed(() => [
    { first: this.w.againBuy, who: this.w.againBuyers, again: this.w.againBought, rows: againRows(this.page.data()?.bought ?? []) },
    { first: this.w.againSell, who: this.w.againSellers, again: this.w.againListed, rows: againRows(this.page.data()?.listed ?? []) },
  ]);

  constructor() {
    privatePage(this.w.title);
    effect(() => { this.g(); untracked(() => void this.page.load()); });
  }

  pick(g: string): void { void this.router.navigate([], { relativeTo: this.route, queryParams: { g: g || null } }); }
}
