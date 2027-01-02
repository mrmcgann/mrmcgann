import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { INSIGHT_PERIODS, type Totals } from '@/lib/metrics';
import { insightsView, type BarRow, type Series } from '@/lib/staffViews';
import { INSIGHTS_PAGE, NEWSLETTER_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { BarList, Spark, TrendChart } from '../../shared/charts';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

interface InsightRow { id: number; key: string; day: string; severity: string; area: string; title: string; body: string; action: string | null; link: string | null }
interface InsightsData {
  days: number; from: string; to: string; cur: Totals; prev: Totals; series: Series; searches: [string, number][]; zero: [string, number][];
  insights: InsightRow[]; settings: { daily?: boolean; weekly?: boolean; hour?: number; weekday?: number; [k: string]: unknown };
}
const ORDER: Record<string, number> = { act: 0, watch: 1, good: 2, info: 3 };

/**
 * Insights (/admin/insights?days= = GET /api/admin/insights): every number about the marketplace, worked out from the
 * database's totals the same way on both websites (insightsView in src/lib/staffViews.ts): what the insights engine
 * noticed, the tiles against the period before, the charts, the funnel, where people come from, and the briefing.
 */
@Component({
  selector: 'tb-admin-insights',
  imports: [RouterLink, BarList, Spark, TrendChart, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:10px"><h1 class="d2">{{ w.heading }}</h1><p class="muted" style="margin:0">{{ w.updated(days()) }}</p><a class="blue" routerLink="/admin/customers" style="font-weight:700" data-testid="insights-come-back">{{ w.comeBack }} ›</a></div>
      <div class="pill-row">
        @for (d of periods; track d) {
          <a class="pill pill-soft" [routerLink]="[]" [queryParams]="{ days: d }" [style.background]="d === days() ? 'var(--ink)' : null" [style.color]="d === days() ? '#FFFFFF' : null" [attr.data-testid]="'period-' + d">{{ w.period(d) }}</a>
        }
        <tb-staff-action action="insights-refresh" [payload]="{ days: 35 }" [label]="w.refresh" tone="blue" testid="insights-refresh" (done)="after($event, w.refreshed)" />
      </div>
    </div>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="insights-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (view(); as v) {
      @if (v.nothingYet) { <div class="notice" data-testid="insights-empty">{{ w.nothingYet }}</div> }
      @if (summary(); as s) {
        <div class="admin-card" data-testid="ai-summary"><span class="eyebrow" style="color:var(--grape)">{{ w.summary }}</span><p style="font-size:17px;line-height:1.6;margin:8px 0 0">{{ s.body }}</p></div>
      }
      <div class="admin-card" data-testid="insight-feed">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:4px">{{ w.feed }}</h2>
        @for (r of feed(); track r.id) {
          <div class="ins" data-testid="insight">
            <span [class]="'sev ' + r.severity"><i aria-hidden="true"></i>{{ w.severity[r.severity] || r.severity }}</span>
            <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
              <b style="font-size:16px">{{ r.title }}</b>
              <span class="muted" style="font-size:14px">{{ r.body }}</span>
              @if (r.action) { <span style="font-size:14px"><b>{{ w.whatToDo }}</b>&nbsp;{{ r.action }}</span> }
              @if (r.link) {
                @if (r.link.startsWith('/')) {
                  @let to = route(r.link);
                  <a class="blue" [routerLink]="to.path" [queryParams]="to.query" [fragment]="to.fragment" style="font-size:14px;font-weight:700">{{ w.open }}</a>
                }
                @else { <a class="blue" [href]="r.link" target="_blank" rel="noreferrer" style="font-size:14px;font-weight:700">{{ w.open }}</a> }
              }
            </div>
            <span class="pill-row" style="flex-wrap:nowrap">
              <tb-staff-action action="insight" [payload]="{ id: r.id, status: 'done' }" [label]="w.done" tone="soft" [testid]="'insight-done-' + r.id" says (done)="page.load()" />
              <tb-staff-action action="insight" [payload]="{ id: r.id, status: 'dismissed' }" [label]="w.dismiss" tone="soft" [testid]="'insight-dismiss-' + r.id" says (done)="page.load()" />
            </span>
          </div>
        }
        @if (!feed().length) { <p class="muted" style="margin:0">{{ w.feedNone }}</p> }
      </div>

      @for (g of v.groups; track g.name) {
        <div style="display:flex;flex-direction:column;gap:12px">
          <h2 style="font-size:22px;font-weight:800">{{ g.name }}</h2>
          <div class="kpis">
            @for (k of g.kpis; track k.key) {
              <div class="kpi" [title]="k.hint" [attr.data-testid]="'kpi-' + k.key">
                <span class="l">{{ k.label }}</span>
                <span class="v">{{ k.value }}</span>
                <span style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  @if (k.delta; as d) { <span [class]="'d ' + d.good">{{ arrow(d.dir) }}&nbsp;{{ d.dir === 'flat' ? w.noChange : d.text }}</span> }
                  @else { <span class="d flat">–</span> }
                  @if (k.spark) { <tb-spark [values]="k.spark" /> }
                </span>
              </div>
            }
          </div>
        </div>
      }

      <div class="dash2">
        @for (ch of v.charts; track ch.key) {
          <div class="admin-card"><tb-trend-chart [title]="ch.title" [points]="ch.points" [fmt]="ch.fmt" [kind]="ch.kind" [testid]="'chart-' + ch.key" /></div>
        }
      </div>

      <div class="dash2">
        <div class="admin-card"><tb-bar-list [title]="w.funnel" [rows]="v.funnel" fmt="count" testid="funnel" [note]="w.funnelNote" /></div>
        <div class="admin-card" id="sources"><tb-bar-list [title]="w.sources" [rows]="v.sources" fmt="count" testid="sources" [note]="w.sourcesNote" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.salesSources" [rows]="v.salesSources" fmt="money" testid="sales-sources" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.devices" [rows]="v.devices" fmt="count" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.pages" [rows]="v.pages" fmt="count" [note]="w.pagesNote" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.states" [rows]="v.states" fmt="count" [note]="w.statesNote" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.via" [rows]="v.via" fmt="count" testid="via" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.leads" [rows]="v.leads" fmt="count" [note]="w.leadsNote" /></div>
      </div>

      <div class="admin-card" style="overflow-x:auto">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.byCategory }}</h2>
        <table class="table" data-testid="cat-table">
          <thead><tr>@for (c of w.categoryColumns; track c) { <th>{{ c }}</th> }</tr></thead>
          <tbody>
            @for (r of v.categories; track r.c) {
              <tr><td><a class="blue" [routerLink]="['/for-sale', r.c]">{{ r.label }}</a></td><td>{{ r.live }}</td><td>{{ r.listed }}</td><td>{{ r.sold }}</td><td>{{ r.gmv }}</td><td>{{ r.st }}</td><td>{{ r.bpl }}</td></tr>
            } @empty { <tr><td colspan="7" class="muted">{{ w.nothing }}</td></tr> }
          </tbody>
        </table>
      </div>
      <div class="admin-card" style="overflow-x:auto">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.byState }}</h2>
        <table class="table" data-testid="state-table">
          <thead><tr>@for (c of w.stateColumns; track c) { <th>{{ c }}</th> }</tr></thead>
          <tbody>
            @for (r of v.stateRows; track r.s) { <tr><td>{{ r.label }}</td><td>{{ r.listed }}</td><td>{{ r.sold }}</td><td>{{ r.gmv }}</td><td>{{ r.visitors }}</td></tr> }
            @empty { <tr><td colspan="5" class="muted">{{ w.nothing }}</td></tr> }
          </tbody>
        </table>
      </div>

      <div class="dash2" id="searches">
        <div class="admin-card"><tb-bar-list [title]="w.searches" [rows]="searchRows()" fmt="count" testid="top-searches" [note]="w.searchesNote" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.zero" [rows]="zeroRows()" fmt="count" testid="zero-searches" [note]="w.zeroNote" /></div>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="briefing-settings">
        <h2 style="font-size:22px;font-weight:800">{{ b.title }}</h2>
        <p class="muted" style="margin:0">{{ b.note }}</p>
        <label class="checkrow"><input type="checkbox" [checked]="weekly()" (change)="weekly.set($any($event.target).checked)" data-testid="briefing-weekly" />{{ b.weekly }}
          <select class="input" style="width:150px;height:38px;margin-left:6px" (change)="weekday.set(+$any($event.target).value)" data-testid="briefing-day">
            @for (d of days7; track d; let i = $index) { <option [value]="i" [selected]="i === weekday()">{{ d }}</option> }
          </select>
        </label>
        <label class="checkrow"><input type="checkbox" [checked]="daily()" (change)="daily.set($any($event.target).checked)" data-testid="briefing-daily" />{{ b.daily }}</label>
        <label class="field" style="max-width:220px"><span>{{ b.at }}</span>
          <select class="input" (change)="hour.set(+$any($event.target).value)" data-testid="briefing-hour">
            @for (h of hours; track h) { <option [value]="h" [selected]="h === hour()">{{ hourLabel(h) }}</option> }
          </select>
        </label>
        <div class="pill-row">
          <button type="button" class="btn btn-dark" (click)="saveBriefing()" data-testid="briefing-save">{{ b.save }}</button>
          <button type="button" class="btn btn-soft" (click)="sendBriefing()" data-testid="briefing-send">{{ b.send }}</button>
        </div>
        @if (briefingSaid(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status" data-testid="briefing-said">{{ s.text }}</span> }
      </div>
      <p class="hint" style="margin:0">{{ w.footnote[0] }}<a class="blue" routerLink="/admin/seo">{{ w.footnote[1] }}</a>{{ w.footnote[2] }}</p>
    }
  `,
})
export class AdminInsightsPage {
  private readonly api = inject(Api);
  readonly w = INSIGHTS_PAGE;
  readonly b = INSIGHTS_PAGE.briefing;
  readonly periods = INSIGHT_PERIODS;
  readonly days7 = NEWSLETTER_PAGE.days;
  readonly hours = Array.from({ length: 24 }, (_, h) => h);
  readonly hourLabel = NEWSLETTER_PAGE.hourLabel;
  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('days'))), { initialValue: null });
  readonly days = computed(() => INSIGHT_PERIODS.find((d) => String(d) === this.asked()) ?? 30);
  readonly page = staffData(() => firstValueFrom(this.api.get<InsightsData>('/api/admin/insights', { days: String(this.days()) })));
  /** the marketplace's numbers, laid out (the new website is the marketplace's) */
  readonly view = computed(() => {
    const d = this.page.data();
    return d ? insightsView({ cur: d.cur, prev: d.prev, series: d.series, from: d.from, to: d.to, market: true }) : null;
  });
  readonly summary = computed(() => this.page.data()?.insights.find((r) => r.key === 'summary') ?? null);
  readonly feed = computed(() => (this.page.data()?.insights ?? []).filter((r) => r.key !== 'summary').sort((a, b) => (ORDER[a.severity] ?? 9) - (ORDER[b.severity] ?? 9)));
  readonly searchRows = computed((): BarRow[] => (this.page.data()?.searches ?? []).map(([q, v]) => ({ label: q, value: v })));
  readonly zeroRows = computed((): BarRow[] => (this.page.data()?.zero ?? []).map(([q, v]) => ({ label: q, value: v })));
  readonly notice = signal<string | null>(null);
  readonly weekly = signal(true);
  readonly daily = signal(false);
  readonly weekday = signal(1);
  readonly hour = signal(7);
  readonly briefingSaid = signal<{ ok: boolean; text: string } | null>(null);

  constructor() {
    privatePage(`${INSIGHTS_PAGE.title} · Admin`);
    // a new period is a new question
    effect(() => { this.days(); void this.page.load(); });
    // the briefing's form starts from what's saved
    effect(() => {
      const s = this.page.data()?.settings;
      if (!s) return;
      this.weekly.set(s.weekly !== false);
      this.daily.set(!!s.daily);
      this.weekday.set(typeof s.weekday === 'number' ? s.weekday : 1);
      this.hour.set(typeof s.hour === 'number' ? s.hour : 7);
    });
  }

  arrow(dir: string): string { return dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■'; }

  /** One of our own links ("/admin/listings?status=live", "/admin/insights#searches") as the router takes it: the path,
   *  its query and its fragment apart (a "?" left in the path would be escaped into it). */
  route(link: string): { path: string; query: Record<string, string> | null; fragment: string | undefined } {
    const [rest, fragment] = link.split('#', 2);
    const [path, search] = rest.split('?', 2);
    return { path, query: search ? Object.fromEntries(new URLSearchParams(search)) : null, fragment: fragment || undefined };
  }

  after(answer: unknown, words: string): void {
    this.notice.set(saidNote(answer) ?? words);
    void this.page.load();
  }

  async saveBriefing(): Promise<void> {
    this.briefingSaid.set(null);
    const value = { ...(this.page.data()?.settings ?? {}), weekly: this.weekly(), daily: this.daily(), weekday: this.weekday(), hour: this.hour() };
    try {
      await firstValueFrom(this.api.post('/api/admin/settings', { key: 'insights', value }));
      this.briefingSaid.set({ ok: true, text: this.b.saved });
    } catch (e) {
      this.briefingSaid.set({ ok: false, text: errorText(e, this.b.failed) });
    }
  }

  async sendBriefing(): Promise<void> {
    this.briefingSaid.set({ ok: true, text: this.b.sending });
    try {
      const d = await firstValueFrom(this.api.post<{ queued?: number }>('/api/admin/briefing-send', { kind: 'weekly' }));
      this.briefingSaid.set({ ok: true, text: this.b.sent(Number(d?.queued) || 0) });
    } catch (e) {
      this.briefingSaid.set({ ok: false, text: errorText(e, this.b.sendFailed) });
    }
  }
}
