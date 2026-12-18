import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { fmtValue } from '@/lib/metrics';
import { expectedCtr } from '@/lib/seo';
import { dayList } from '@/lib/staffViews';
import { SEO_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Site } from '../../core/site';
import { saidNote, staffData } from '../../core/staff';
import { TrendChart } from '../../shared/charts';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

interface SeoIssue { id: number; kind: string; target: string; lot_id: number | null; severity: string; message: string; fix: string | null; first_seen: string }
interface SeoTop { key: string; clicks: number; impressions: number; ctr: number; position: number }
interface SeoChance { query: string; page: string; impressions: number; clicks: number; position: number; ctr: number }
interface SeoData {
  days: number; from: string; to: string; connected: boolean; issues: SeoIssue[]; google: Record<string, number>; queries: SeoTop[]; pages: SeoTop[];
  opportunities: SeoChance[]; settings: { indexnow?: boolean; indexnow_last?: string };
}

/**
 * SEO (/admin/seo = GET /api/admin/seo, 28 days): what the nightly audit found and is still open, visitors from Google,
 * Search Console's searches and pages once it's connected (and how to connect it, for Google Cloud), the audit, the
 * IndexNow ping and Google's data on demand, and what the site does by itself.
 */
@Component({
  selector: 'tb-admin-seo',
  imports: [RouterLink, TrendChart, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:10px"><h1 class="d2">{{ w.heading }}</h1><p class="muted" style="margin:0">{{ w.lede }}</p></div>
      <div class="pill-row">
        <tb-staff-action action="seo-audit" [label]="w.audit" tone="blue" testid="seo-audit" (done)="after('audit', $event)" />
        <tb-staff-action action="indexnow" [label]="w.ping" tone="soft" testid="seo-ping" (done)="after('ping', $event)" />
        @if (page.data()?.connected) { <tb-staff-action action="gsc-sync" [label]="w.google" tone="soft" testid="seo-gsc" (done)="after('google', $event)" /> }
      </div>
    </div>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="seo-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="kpis">
        <div class="kpi"><span class="l">{{ w.kpis.visitors }}</span><span class="v" data-testid="seo-visitors">{{ count(total()) }}</span></div>
        <div class="kpi" data-testid="seo-act"><span class="l">{{ w.kpis.act }}</span><span class="v">{{ bySev(d, 'act') }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.improve }}</span><span class="v">{{ bySev(d, 'watch') + bySev(d, 'info') }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.console }}</span><span class="v" style="font-size:20px" data-testid="seo-console">{{ d.connected ? w.connected : w.notConnected }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.ping }}</span><span class="v" style="font-size:20px">{{ lastPing(d) }}</span></div>
      </div>

      <div class="admin-card"><tb-trend-chart [title]="w.chart" [points]="points()" fmt="count" kind="line" testid="chart-google" /></div>

      <div class="admin-card" data-testid="seo-issues">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:4px">{{ w.issues }}</h2>
        @for (i of d.issues.slice(0, 200); track i.id) {
          <div class="ins" data-testid="seo-issue">
            <span [class]="'sev ' + i.severity"><i aria-hidden="true"></i>{{ w.severity[i.severity] || i.severity }}</span>
            <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
              <b style="font-size:15px;overflow-wrap:anywhere">
                @if (i.lot_id) { <a class="blue" [routerLink]="['/admin/listings', i.lot_id]">{{ w.listing(i.lot_id) }}</a> }
                @else { <a class="blue" [href]="i.target" target="_blank" rel="noreferrer">{{ i.target }}</a> }{{ ': ' + i.message }}
              </b>
              @if (i.fix) { <span class="muted" style="font-size:14px"><b>{{ w.fix }}</b>&nbsp;{{ i.fix }}</span> }
            </div>
            <span class="muted" style="font-size:13px;white-space:nowrap">{{ w.since(when(i.first_seen)) }}</span>
          </div>
        }
        @if (!d.issues.length) { <p class="muted" style="margin:0">{{ w.noIssues }}</p> }
        @if (d.issues.length > 200) { <p class="hint">{{ w.more(d.issues.length - 200) }}</p> }
      </div>

      @if (!d.connected) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="gsc-setup">
          <h2 style="font-size:22px;font-weight:800">{{ w.setup.title }}</h2>
          <p class="muted" style="margin:0">{{ w.setup.lede }}</p>
          <ol style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;font-size:15px">@for (s of w.setup.steps['cloud']; track $index) { <li>{{ s }}</li> }</ol>
          <p class="hint" style="margin:0">{{ w.setup.sitemap(origin()) }}</p>
        </div>
      } @else {
        <div class="admin-card" style="overflow-x:auto" data-testid="gsc-opportunities">
          <h2 style="font-size:22px;font-weight:800;margin-bottom:4px">{{ w.win }}</h2>
          <p class="muted" style="margin:0 0 8px">{{ w.winNote }}</p>
          <table class="table">
            <thead><tr>@for (c of w.winColumns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>
              @for (r of d.opportunities; track r.query) {
                <tr><td>{{ r.query }}</td><td><a class="blue" [href]="r.page" target="_blank" rel="noreferrer">{{ r.page }}</a></td><td>{{ count(+r.impressions) }}</td><td>{{ count(+r.clicks) }}</td><td>{{ (+r.position).toFixed(1) }}</td><td>{{ low(r) ? w.rewrite : w.fine }}</td></tr>
              } @empty { <tr><td colspan="6" class="muted">{{ w.lateData }}</td></tr> }
            </tbody>
          </table>
        </div>
        <div class="dash2">
          <div class="admin-card" style="overflow-x:auto">
            <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.topSearches }}</h2>
            <table class="table">
              <thead><tr>@for (c of w.topSearchColumns; track c) { <th>{{ c }}</th> }</tr></thead>
              <tbody>
                @for (r of d.queries; track r.key) { <tr><td>{{ r.key }}</td><td>{{ count(+r.clicks) }}</td><td>{{ count(+r.impressions) }}</td><td>{{ (+r.position).toFixed(1) }}</td></tr> }
                @empty { <tr><td colspan="4" class="muted">{{ w.noData }}</td></tr> }
              </tbody>
            </table>
          </div>
          <div class="admin-card" style="overflow-x:auto">
            <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.topPages }}</h2>
            <table class="table">
              <thead><tr>@for (c of w.topPageColumns; track c) { <th>{{ c }}</th> }</tr></thead>
              <tbody>
                @for (r of d.pages; track r.key) { <tr><td><a class="blue" [href]="r.key" target="_blank" rel="noreferrer">{{ r.key }}</a></td><td>{{ count(+r.clicks) }}</td><td>{{ pct(+r.ctr) }}</td></tr> }
                @empty { <tr><td colspan="3" class="muted">{{ w.noData }}</td></tr> }
              </tbody>
            </table>
          </div>
        </div>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:8px" data-testid="seo-automatic">
        <h2 style="font-size:22px;font-weight:800">{{ w.automatic }}</h2>
        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;font-size:15px">@for (s of w.does; track $index) { <li>{{ s }}</li> }</ul>
      </div>
    }
  `,
})
export class AdminSeoPage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  readonly w = SEO_PAGE;
  readonly page = staffData(() => firstValueFrom(this.api.get<SeoData>('/api/admin/seo')));
  readonly points = computed(() => {
    const d = this.page.data();
    return d ? dayList(d.from, d.to).map((day) => ({ day, value: Number(d.google[day] || 0) })) : [];
  });
  readonly total = computed(() => this.points().reduce((a, p) => a + p.value, 0));
  readonly notice = signal<string | null>(null);

  constructor() {
    privatePage(`${SEO_PAGE.title} · Admin`);
    void this.page.load();
  }

  origin(): string { return this.site.config.publicOrigin || (typeof location !== 'undefined' ? location.origin : ''); }
  count(n: number): string { return fmtValue(n, 'count'); }
  pct(n: number): string { return fmtValue(n, 'pct'); }
  when(iso: string): string { return dateTime(iso); }
  bySev(d: SeoData, s: string): number { return d.issues.filter((i) => i.severity === s).length; }
  low(r: SeoChance): boolean { return Number(r.impressions) >= 100 && Number(r.ctr) < expectedCtr(Number(r.position)) / 2; }
  lastPing(d: SeoData): string { return d.settings.indexnow === false ? this.w.off : d.settings.indexnow_last ? dateTime(d.settings.indexnow_last) : this.w.notYet; }

  /** what a button did: the API's own note, else its numbers in words */
  after(button: 'audit' | 'ping' | 'google', answer: unknown): void {
    const o = (answer ?? {}) as { issues?: number; crawled?: number; sent?: number; rows?: number; reason?: string };
    const said = this.w.said;
    this.notice.set(saidNote(answer) ?? (button === 'audit' ? said.audit(Number(o.issues) || 0, Number(o.crawled) || 0)
      : button === 'ping' ? said.ping(Number(o.sent) || 0, o.reason || null) : said.google(Number(o.rows) || 0, o.reason || null)));
    void this.page.load();
  }
}
