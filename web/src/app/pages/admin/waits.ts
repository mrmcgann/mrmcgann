import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import type { TrendPoint } from '@/lib/charts';
import { QUEUE_KINDS } from '@/lib/queueWords';
import { WAIT_LIMITS, WAITS_PAGE, cameRows, onTimeWords, waitKind, waitWords, wasLine, type WaitsData } from '@/lib/waitWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { BarList, TrendChart } from '../../shared/charts';
import { StaffState } from '../../shared/staff-state';

type Row = NonNullable<WaitsData['kinds']>[number];
const DAY = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Waiting times (/admin/waits?days= = GET /api/admin/waits: admin_waits(), migration 171): how long the kinds of thing this
 * person deals with waited before they were, whether that was by when we'd told the member, and when they come in. Only
 * times and how many: never whose they were, or who dealt with them.
 */
@Component({
  selector: 'tb-admin-waits',
  imports: [RouterLink, BarList, TrendChart, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    h2{font-size:22px;font-weight:800}
    td.num,th.num{text-align:right;white-space:nowrap}
    .kpi .h{font-size:14px;color:var(--ink2);line-height:1.4}
    .kpi .h.late{color:#B4123E;font-weight:700}
    .how ul{margin:8px 0 0;padding-left:18px;display:grid;gap:6px}
  `,
  template: `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:10px;max-width:760px"><h1 class="d2">{{ w.heading }}</h1><p class="muted" style="margin:0">{{ w.lede }} {{ w.yours }}</p></div>
      <div class="pill-row">
        @for (d of periods; track d) {
          <a class="pill pill-soft" [routerLink]="[]" [queryParams]="{ days: d }" [style.background]="d === days() ? 'var(--ink)' : null" [style.color]="d === days() ? '#FFFFFF' : null" [attr.aria-current]="d === days() ? 'true' : null"
             [attr.data-testid]="'waits-' + d">{{ w.tab(d) }}</a>
        }
      </div>
    </div>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="kpis" data-testid="waits-sums">
        <div class="kpi" data-testid="waits-ontime"><span class="l">{{ w.onTime }}</span><span class="v">{{ share(d.members) }}</span>
          <span class="h">{{ d.members.on_time + d.members.late ? w.onTimeOf(d.members.on_time, d.members.on_time + d.members.late) : w.nothing }}</span>
          @if (was(share(d.members), share(d.before), d.days); as l) { <span class="h">{{ l }}</span> }</div>
        <div class="kpi" data-testid="waits-middle"><span class="l">{{ w.middle }}</span><span class="v">{{ say(d.members.middle) }}</span><span class="h">{{ w.middleHint }}</span>
          @if (was(say(d.members.middle), say(d.before.middle), d.days); as l) { <span class="h">{{ l }}</span> }</div>
        <div class="kpi" data-testid="waits-most"><span class="l">{{ w.most }}</span><span class="v">{{ say(d.members.most) }}</span>
          @if (d.members.longest !== null) { <span class="h">{{ w.mostHint(say(d.members.longest)) }}</span> }
          @if (was(say(d.members.most), say(d.before.most), d.days); as l) { <span class="h">{{ l }}</span> }</div>
        <div class="kpi" data-testid="waits-now"><span class="l">{{ w.now }}</span><span class="v">{{ d.members.waiting }}</span>
          <span class="h" [class.late]="d.members.overdue > 0">{{ d.members.waiting ? w.nowHint(d.members.overdue, say(d.members.oldest)) : w.nowNone }}</span>
          <a class="blue" routerLink="/admin/queue" style="font-weight:700;font-size:14px">{{ w.toQueue }}</a></div>
      </div>
      @if (since(d); as s) { <div class="notice" data-testid="waits-since">{{ s }}</div> }

      <div class="dash2">
        <div class="admin-card"><tb-trend-chart [title]="w.over(d.unit)" [points]="points(d, 'middle')" fmt="hours" [total]="false" [unit]="d.unit === 'month' ? 'months' : 'days'" [empty]="w.nothing" testid="waits-chart-middle" /></div>
        <div class="admin-card"><tb-trend-chart [title]="w.done(d.unit)" [points]="points(d, 'done')" fmt="count" [unit]="d.unit === 'month' ? 'months' : 'days'" [empty]="w.nothing" testid="waits-chart-done" /></div>
      </div>

      @for (g of groups(); track g.title) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" [attr.data-testid]="g.testid">
          <h2>{{ g.title }}</h2>
          @if (g.lead) { <span class="hint" style="margin:0">{{ g.lead }}</span> }
          <div style="overflow-x:auto"><table class="table">
            <thead><tr>@for (c of w.columns; track c; let i = $index) { <th [class.num]="i > 0">{{ c }}</th> }</tr></thead>
            <tbody>@for (r of g.rows; track r.kind) {
              <tr [attr.data-testid]="'waits-row-' + r.kind"><td>{{ name(r.kind) }}</td><td class="num">{{ r.done }}</td><td class="num">{{ share(r) }}</td><td class="num">{{ say(r.middle) }}</td><td class="num">{{ say(r.most) }}</td>
                <td class="num">{{ say(r.longest) }}</td><td class="num" [style.color]="r.overdue ? '#B4123E' : null" [style.font-weight]="r.overdue ? 700 : null">{{ r.waiting }}@if (r.overdue) { ({{ w.overdue(r.overdue) }}) }</td></tr>
            }</tbody></table></div>
          @if (g.quiet) { <span class="muted" style="font-size:14px" [attr.data-testid]="g.testid + '-quiet'">{{ w.quiet(g.quiet) }}</span> }
        </div>
      }

      <div class="dash2">
        <div class="admin-card"><tb-bar-list [title]="w.came" [rows]="came()" fmt="count" [note]="w.cameNote" testid="waits-came" /></div>
        <div class="admin-card how" style="display:flex;flex-direction:column;gap:10px;align-items:flex-start">
          <h2>{{ w.how }}</h2>
          <ul>@for (l of w.howLines; track l) { <li>{{ l }}</li> }</ul>
          <a class="btn btn-soft" style="height:44px" href="/api/admin-export/waits" data-testid="waits-csv">{{ w.download }}</a>
        </div>
      </div>
    }
  `,
})
export class AdminWaitsPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = WAITS_PAGE;
  readonly periods = WAIT_LIMITS.periods;
  readonly days = toSignal(this.route.queryParamMap.pipe(map((q) => { const n = Number(q.get('days')); return (WAIT_LIMITS.periods as readonly number[]).includes(n) ? n : 28; })), { initialValue: 28 });
  readonly page = staffData(async () => firstValueFrom(this.api.get<WaitsData>(`/api/admin/waits?days=${this.days()}`)));
  readonly say = waitWords;
  readonly share = onTimeWords;
  readonly was = wasLine;
  readonly name = waitKind;
  readonly came = computed(() => cameRows(this.page.data()?.came));
  /** what members are waiting to hear about, then our own checks, each in the queue's order */
  readonly groups = computed(() => {
    const all = this.page.data()?.kinds ?? [];
    const group = (asked: boolean, title: string, lead: string | null, testid: string) => {
      const kinds = QUEUE_KINDS.map((k) => all.find((r) => r.kind === k.key && r.asked === asked)).filter((r): r is Row => !!r);
      const busy = (r: Row) => r.done + r.late + r.gone + r.waiting > 0;
      return { title, lead, testid, rows: kinds.filter(busy), quiet: kinds.filter((r) => !busy(r)).map((r) => waitKind(r.kind)).join(', ') };
    };
    return [group(true, this.w.asked, null, 'waits-asked'), group(false, this.w.ours, this.w.oursLead, 'waits-ours')].filter((g) => g.rows.length || g.quiet);
  });

  constructor() {
    privatePage(this.w.title);
    effect(() => { this.days(); untracked(() => void this.page.load()); });
  }

  points(d: WaitsData, what: 'middle' | 'done'): TrendPoint[] {
    const all = (d.over ?? []).map((o) => ({ day: o.at, value: Number(o[what] ?? 0) }));
    return all.some((p) => p.value > 0) ? all : [];
  }

  /** when we began, said while the period goes back further than that */
  since(d: WaitsData): string | null {
    if (!d.since || d.since <= d.from) return null;
    const [y, m, day] = d.since.split('-').map(Number);
    return this.w.since(`${day} ${DAY[m - 1]} ${y}`);
  }
}
