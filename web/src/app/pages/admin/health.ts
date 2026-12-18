import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { SOURCE_LABELS, type ErrorSource } from '@/lib/errorTrack';
import { dateTime } from '@/lib/format';
import { QUICK_FIXES, ago, type QuickFix } from '@/lib/healthChecks';
import { agoFrom, areaOrder, clockBeat, hourPoints } from '@/lib/staffViews';
import { HEALTH_PAGE, type StaffHost } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Site } from '../../core/site';
import { Staff, staffData } from '../../core/staff';
import { TrendChart } from '../../shared/charts';
import { AskClaudeButton, ClaudeChat, FixCard, HealthButton, HealthSettings, HealthToast, type Fix } from '../../shared/health-parts';
import { StaffState } from '../../shared/staff-state';

interface CheckRow { key: string; area: string; status: string; title: string; detail: string | null; fix: string | null; action: string | null; value: number | null; since: string; checked_at: string }
interface ErrRow { id: number; source: string; name: string | null; message: string; route: string | null; path: string | null; count: number; first_seen: string; last_seen: string; status: string; regressed: boolean }
interface HealthData {
  checks: CheckRow[]; lastChecked: string | null; overall: { status: string; title: string }; tab: string; host: StaffHost; claude: boolean;
  github: { connected: boolean; repo: string | null; publicRepo: boolean | null };
  events: { id: number; at: string; area: string; from_status: string | null; to_status: string; title: string }[];
  errors: ErrRow[]; counts: { open: number; fixed: number; ignored: number }; hours: Record<string, number>;
  runs: { started_at: string; ms: number | null; ok: boolean }[]; fixes: Fix[]; settings: { alerts?: boolean; sms?: boolean; db_limit_gb?: number };
}

/**
 * Site health (/admin/health?errors= = GET /api/admin/health, which runs the checks first when they're out of date):
 * is everything running, what's broken and what to do, the errors people hit, the clock's last hour, Claude Code's
 * fixes, setting Claude up (worded for Google Cloud), the alerts, and Ask Claude's panel.
 */
@Component({
  selector: 'tb-admin-health',
  imports: [RouterLink, TrendChart, AskClaudeButton, ClaudeChat, FixCard, HealthButton, HealthSettings, HealthToast, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:10px"><h1 class="d2">{{ w.heading }}</h1><p class="muted" style="margin:0">{{ w.lede }}</p></div>
      <div class="pill-row">
        <tb-health-button action="run" [label]="w.run" testid="health-run" (done)="reload()" />
        <tb-ask-claude [label]="w.ask" tone="blue" testid="health-ask" />
      </div>
    </div>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div [class]="'hbanner ' + (d.overall.status === 'off' ? 'ok' : d.overall.status)" data-testid="health-banner" role="status">
        <span class="dot" aria-hidden="true"></span>
        <b>{{ d.overall.title }}</b>
        <span class="muted" style="font-size:14px">{{ d.lastChecked ? w.lastChecked(agoFrom(d.lastChecked)) : w.notChecked }}</span>
        @if (d.overall.status === 'fail') { <span style="margin-left:auto"><tb-ask-claude [label]="w.whatsWrong" tone="dark" [question]="w.whatsWrongQ" /></span> }
      </div>

      <div class="kpis">
        <div class="kpi"><span class="l">{{ w.kpis.clock }}</span><span class="v" style="font-size:22px">{{ clockLine(d) }}</span></div>
        <div class="kpi" data-testid="kpi-errors"><span class="l">{{ w.kpis.errors24 }}</span><span class="v">{{ last24().toLocaleString('en-AU') }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.openErrors }}</span><span class="v">{{ d.counts.open.toLocaleString('en-AU') }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.queue }}</span><span class="v">{{ (+(value(d, 'messages.queue') || 0)).toLocaleString('en-AU') }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.db }}</span><span class="v" style="font-size:22px">{{ value(d, 'db.speed') != null ? w.ms(+value(d, 'db.speed')!) : '–' }}</span></div>
        <div class="kpi"><span class="l">{{ w.kpis.fixes }}</span><span class="v">{{ openFixes() }}</span></div>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="heartbeat">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline">
          <b style="font-size:15px">{{ w.beat.title }}</b>
          <div class="beat-legend"><span style="--c:#0ca30c">{{ w.beat.ran }}</span><span style="--c:#fab219">{{ w.beat.part }}</span><span style="--c:#d03b3b">{{ w.beat.missed }}</span></div>
        </div>
        <div class="beat" role="img" [attr.aria-label]="beatLabel()">
          @for (b of beat(); track $index) { <i [class]="b" [title]="w.beat.minute(60 - $index, b)"></i> }
        </div>
        @if (!ever()) { <span class="hint">{{ w.beat.none[d.host] }}</span> }
      </div>

      <div class="admin-card" data-testid="health-checks">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.checks }}</h2>
        @if (!d.checks.length) { <p class="muted" style="margin:0">{{ w.noChecks }}</p> }
        @for (area of areas(); track area) {
          <div class="harea">
            <h3>{{ area }}</h3>
            @for (c of inArea(d, area); track c.key) {
              <div [class]="bad(c) ? 'hrow' : 'hrow quiet'" [attr.data-testid]="'check-' + c.key">
                <span [class]="'sev ' + pill(c)[0]"><i aria-hidden="true"></i>{{ pill(c)[1] }}</span>
                <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
                  <span class="t">{{ c.title }}</span>
                  @if (c.detail) { <span [class]="bad(c) ? '' : 'muted'" [style.font-size.px]="bad(c) ? 14 : 13">{{ c.detail }}</span> }
                  @if (bad(c) && c.fix) { <span class="muted" style="font-size:14px"><b>{{ w.whatToDo }}</b>&nbsp;{{ c.fix }}</span> }
                  @if (bad(c)) { <span class="muted" style="font-size:12px">{{ w.since(when(c.since)) }}</span> }
                </div>
                @if (bad(c)) {
                  <div class="pill-row" style="justify-content:flex-end">
                    @if (quick(c); as q) { <tb-health-button action="quick-fix" [payload]="{ fix: c.action }" [label]="q.label" tone="blue" [confirmText]="w.goAhead(q.does)" [testid]="'quick-' + c.key" (done)="reload()" /> }
                    <tb-ask-claude [checkKey]="c.key" [question]="w.aboutCheck(c.title)" />
                  </div>
                } @else { <span></span> }
              </div>
            }
          </div>
        }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="health-errors">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
          <h2 style="font-size:22px;font-weight:800">{{ w.errors }}</h2>
          <nav class="htabs" [attr.aria-label]="w.errors">
            @for (t of w.tabs; track t[0]) {
              <a [class]="d.tab === t[0] ? 'on' : ''" [routerLink]="[]" [queryParams]="{ errors: t[0] === 'open' ? null : t[0] }" [attr.data-testid]="'errors-' + t[0]">{{ w.tab(t[1], count(d, t[0])) }}</a>
            }
          </nav>
        </div>
        <tb-trend-chart [title]="w.errorsChart" [points]="hours()" fmt="count" unit="hours" testid="chart-errors" />
        <p class="hint" style="margin:0">{{ w.errorsNote }}</p>
        <div>
          @if (!d.errors.length) { <p class="muted" style="margin:0">{{ w.noErrors(d.tab) }}</p> }
          @for (e of d.errors; track e.id) {
            <div class="hrow" data-testid="error-row">
              <span class="hsrc">{{ source(e.source) }}</span>
              <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
                <a class="hmsg" [routerLink]="['/admin/health/errors', e.id]">{{ e.name && e.name !== 'Error' ? e.name + ': ' : '' }}{{ e.message }}</a>
                <span class="muted" style="font-size:13px">{{ (e.route || e.path || w.unknownPlace) + ' · ' + w.times(e.count) + ' · ' + w.lastSeen(agoFrom(e.last_seen)) + ' · ' + w.firstSeen(agoFrom(e.first_seen)) }}@if (fresh(e)) {<span class="hbadge">{{ w.fresh }}</span>}@if (e.regressed && e.status === 'open') {<span class="hbadge back">{{ w.back }}</span>}</span>
              </div>
              <div class="pill-row" style="justify-content:flex-end">
                <a class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" [routerLink]="['/admin/health/errors', e.id]">{{ w.details }}</a>
                @if (e.status === 'open') { <tb-ask-claude [errorId]="e.id" [question]="w.aboutError(e.id)" /> }
                @if (e.status === 'open') {
                  <tb-health-button action="error-status" [payload]="{ id: e.id, status: 'fixed' }" [label]="w.markFixed" [testid]="'error-fixed-' + e.id" (done)="reload()" />
                  <tb-health-button action="error-status" [payload]="{ id: e.id, status: 'ignored' }" [label]="w.ignore" [testid]="'error-ignore-' + e.id" (done)="reload()" />
                } @else {
                  <tb-health-button action="error-status" [payload]="{ id: e.id, status: 'open' }" [label]="w.reopen" [testid]="'error-reopen-' + e.id" (done)="reload()" />
                }
              </div>
            </div>
          }
        </div>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="health-fixes">
        <h2 style="font-size:22px;font-weight:800">{{ w.fixes }}</h2>
        <p class="muted" style="margin:0">{{ w.fixesNote }}</p>
        @if (!d.fixes.length) { <p class="muted" style="margin:8px 0 0">{{ w.noFixes }}</p> }
        @else { <div style="margin-top:6px">@for (f of d.fixes; track f.id) { <tb-fix-card [initial]="f" [githubReady]="d.github.connected" (changed)="reload()" /> }</div> }
      </div>

      <div class="admin-card" style="overflow-x:auto" data-testid="health-log">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.log }}</h2>
        <table class="table">
          <thead><tr>@for (c of w.logColumns; track c) { <th>{{ c }}</th> }</tr></thead>
          <tbody>
            @for (e of d.events; track e.id) {
              <tr><td style="white-space:nowrap">{{ when(e.at) }}</td><td>{{ e.area + ': ' + e.title }}</td>
                <td style="white-space:nowrap">{{ (e.from_status ? statusWord(e.from_status) : w.newCheck) + ' → ' }}<b>{{ statusWord(e.to_status) }}</b></td></tr>
            } @empty { <tr><td colspan="3" class="muted">{{ w.noLog }}</td></tr> }
          </tbody>
        </table>
      </div>

      <div class="dash2">
        <div class="admin-card setup" style="display:flex;flex-direction:column;gap:12px" data-testid="health-setup">
          <h2 style="font-size:22px;font-weight:800">{{ s.title }}</h2>
          <span><b>{{ s.ask }}</b>&nbsp;{{ d.claude ? s.connected : s.askKey[d.host] }}</span>
          <span><b>{{ s.code }}</b>&nbsp;{{ d.github.connected ? s.connectedTo(d.github.repo || '') : s.notYet }}</span>
          @if (d.github.publicRepo) { <p class="errmsg" style="margin:0;font-size:14px" data-testid="public-repo">{{ s.publicRepo }}</p> }
          <details [open]="!d.github.connected">
            <summary class="blue" style="cursor:pointer;font-weight:700;font-size:14px">{{ d.github.connected ? s.how : s.show }}</summary>
            <ol style="margin-top:10px">@for (step of s.steps(d.host); track $index) { <li>{{ step }}</li> }</ol>
          </details>
          <p class="hint" style="margin:0">{{ s.only }}</p>
        </div>
        <div class="admin-card setup" style="display:flex;flex-direction:column;gap:12px">
          <h2 style="font-size:22px;font-weight:800">{{ w.alerts.title }}</h2>
          <tb-health-settings [value]="d.settings" [host]="d.host" />
          <p class="hint" style="margin:0">{{ w.alerts.monitor(d.host, origin()) }}</p>
        </div>
      </div>

      <tb-claude-chat [claudeReady]="d.claude" [githubReady]="d.github.connected" [host]="d.host" />
    }
    <tb-health-toast />
  `,
})
export class AdminHealthPage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  private readonly staff = inject(Staff);
  readonly w = HEALTH_PAGE;
  readonly s = HEALTH_PAGE.setup;
  readonly agoFrom = agoFrom;
  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('errors'))), { initialValue: null });
  readonly tab = computed(() => (['open', 'fixed', 'ignored'].includes(this.asked() ?? '') ? this.asked()! : 'open'));
  readonly page = staffData(() => firstValueFrom(this.api.get<HealthData>('/api/admin/health', { errors: this.tab() })));
  readonly hours = computed(() => hourPoints(this.page.data()?.hours));
  readonly last24 = computed(() => this.hours().slice(24).reduce((a, p) => a + p.value, 0));
  readonly ever = computed(() => {
    const d = this.page.data();
    return !!d && (d.runs.length > 0 || d.checks.some((c) => c.key === 'clock.running' && c.status === 'ok'));
  });
  readonly beat = computed(() => clockBeat(this.page.data()?.runs ?? [], this.ever()));
  readonly beatLabel = computed(() => {
    const b = this.beat();
    return this.w.beat.label(b.filter((x) => x === 'ok').length, b.filter((x) => x === 'part').length, b.filter((x) => x === 'miss').length);
  });
  readonly areas = computed(() => areaOrder(this.w.areas, (this.page.data()?.checks ?? []).map((c) => c.area)));
  readonly openFixes = computed(() => (this.page.data()?.fixes ?? []).filter((f) => !['merged', 'closed'].includes(f.status)).length);

  constructor() {
    privatePage(`${HEALTH_PAGE.title} · Admin`);
    // a new tab is a new question
    effect(() => { this.tab(); void this.page.load(); });
    // the menu's red dot follows what the page found
    effect(() => {
      const d = this.page.data();
      if (d) this.staff.broken.set(d.checks.filter((c) => c.status === 'fail').length);
    });
  }

  reload(): void { void this.page.load(); }
  origin(): string { return this.site.config.publicOrigin || (typeof location !== 'undefined' ? location.origin : ''); }
  when(iso: string): string { return dateTime(iso); }
  value(d: HealthData, key: string): number | null { return d.checks.find((c) => c.key === key)?.value ?? null; }
  clockLine(d: HealthData): string { const v = this.value(d, 'clock.running'); return v != null ? this.w.ago(ago(Number(v) * 1000)) : this.w.kpis.notRunning; }
  inArea(d: HealthData, area: string): CheckRow[] { return d.checks.filter((c) => c.area === area); }
  bad(c: CheckRow): boolean { return c.status === 'fail' || c.status === 'warn'; }
  pill(c: CheckRow): [string, string] { return this.w.pill[c.status] ?? ['off', c.status]; }
  statusWord(status: string): string { return (this.w.pill[status] ?? ['', status])[1]; }
  quick(c: CheckRow): { label: string; does: string } | null { return c.action && Object.hasOwn(QUICK_FIXES, c.action) ? QUICK_FIXES[c.action as QuickFix] : null; }
  count(d: HealthData, tab: string): number { return d.counts[tab as keyof HealthData['counts']] ?? 0; }
  source(s: string): string { return SOURCE_LABELS[s as ErrorSource] || s; }
  fresh(e: ErrRow): boolean { return Date.now() - new Date(e.first_seen).getTime() < 86400000; }
}
