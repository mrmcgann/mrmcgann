import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SOURCE_LABELS, type ErrorSource } from '@/lib/errorTrack';
import { dateTime } from '@/lib/format';
import { agoFrom, hourPoints } from '@/lib/staffViews';
import { HEALTH_PAGE, type StaffHost } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { TrendChart } from '../../shared/charts';
import { AskClaudeButton, ClaudeChat, FixCard, HealthButton, HealthToast, Md, SendToClaudeCode, type Fix } from '../../shared/health-parts';
import { StaffState } from '../../shared/staff-state';

interface ErrorRow {
  id: number; source: string; name: string | null; message: string; stack: string | null; path: string | null; route: string | null; release: string | null;
  first_release: string | null; context: Record<string, unknown> | null; count: number; first_seen: string; last_seen: string; status: string; status_at: string | null;
  regressed: boolean; diagnosis: string | null; diagnosed_at: string | null;
}
interface ErrorData { error: ErrorRow; hours: Record<string, number>; fixes: Fix[]; host: StaffHost; claude: boolean; github: { connected: boolean } }

/**
 * One error in full (/admin/health/errors/:id = GET /api/admin/health/errors/{id}): what, where, how often hour by
 * hour, Claude's explanation, the jobs sent to Claude Code for it (and sending one), and its stack trace.
 */
@Component({
  selector: 'tb-admin-health-error',
  imports: [RouterLink, TrendChart, AskClaudeButton, ClaudeChat, FixCard, HealthButton, HealthToast, Md, SendToClaudeCode, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="blue" routerLink="/admin/health" style="font-size:14px;font-weight:700">{{ e.back }}</a>
    <tb-staff-state [loading]="!page.data() && !missing()" [failed]="page.failed() && !missing()" (again)="page.load()" />
    @if (missing()) { <div class="empty" data-testid="error-missing"><span class="muted">{{ e.missing }}</span></div> }
    @if (page.data(); as d) {
      <div style="display:flex;flex-direction:column;gap:10px">
        <h1 class="d3" style="overflow-wrap:anywhere;font-size:clamp(24px,3vw,34px);letter-spacing:-0.02em;line-height:1.15" data-testid="error-title">{{ d.error.name && d.error.name !== 'Error' ? d.error.name + ': ' : '' }}{{ d.error.message }}</h1>
        <div class="pill-row">
          <span [class]="'sev ' + (d.error.status === 'open' ? 'act' : d.error.status === 'fixed' ? 'good' : 'off')" data-testid="error-status"><i aria-hidden="true"></i>{{ e.status(d.error.status, d.error.regressed) }}</span>
          @if (d.error.status === 'open') {
            <tb-ask-claude [errorId]="d.error.id" tone="blue" [question]="w.aboutError(d.error.id)" />
            <tb-health-button action="error-status" [payload]="{ id: d.error.id, status: 'fixed' }" [label]="w.markFixed" testid="error-fixed" (done)="page.load()" />
            <tb-health-button action="error-status" [payload]="{ id: d.error.id, status: 'ignored' }" [label]="w.ignore" testid="error-ignore" (done)="page.load()" />
          } @else {
            <tb-health-button action="error-status" [payload]="{ id: d.error.id, status: 'open' }" [label]="w.reopen" testid="error-reopen" (done)="page.load()" />
          }
        </div>
      </div>

      <div class="admin-card">
        <dl class="facts" data-testid="error-facts">
          <dt>{{ e.facts.where }}</dt><dd>{{ e.where(source(d.error.source), d.error.route, d.error.path) }}</dd>
          <dt>{{ e.facts.often }}</dt><dd>{{ w.times(d.error.count) }}</dd>
          <dt>{{ e.facts.first }}</dt><dd>{{ e.seen(when(d.error.first_seen), agoFrom(d.error.first_seen), d.error.first_release) }}</dd>
          <dt>{{ e.facts.last }}</dt><dd>{{ e.seen(when(d.error.last_seen), agoFrom(d.error.last_seen), d.error.release) }}</dd>
          @for (c of context(); track c[0]) { <dt>{{ e.context[c[0]] || c[0] }}</dt><dd>{{ c[1] }}</dd> }
        </dl>
      </div>

      <div class="admin-card"><tb-trend-chart [title]="e.chart" [points]="hours()" fmt="count" unit="hours" testid="chart-error" /></div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="diagnosis">
        <h2 style="font-size:22px;font-weight:800">{{ e.explanation }}</h2>
        @if (d.error.diagnosis) {
          <tb-md [text]="d.error.diagnosis" />
          <span class="hint">{{ e.from(when(d.error.diagnosed_at || d.error.last_seen)) }}</span>
        } @else {
          <p class="muted" style="margin:0">{{ d.claude ? e.askFor : e.noClaude }}</p>
        }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="error-fix">
        <h2 style="font-size:22px;font-weight:800">{{ e.fixIt }}</h2>
        <tb-send-claude-code [errorId]="d.error.id" [defaultTask]="send.task(d.error.source)" [githubReady]="d.github.connected" [startOpen]="!d.fixes.length" [label]="send.another" (sent)="page.load()" />
        @if (d.fixes.length) { <div>@for (f of d.fixes; track f.id) { <tb-fix-card [initial]="f" [githubReady]="d.github.connected" (changed)="page.load()" /> }</div> }
      </div>

      @if (d.error.stack) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px">
          <h2 style="font-size:22px;font-weight:800">{{ e.stack }}</h2>
          <p class="hint" style="margin:0">{{ e.stackNote }}</p>
          <pre class="stack" data-testid="error-stack">{{ d.error.stack }}</pre>
        </div>
      }

      <tb-claude-chat [claudeReady]="d.claude" [githubReady]="d.github.connected" [host]="d.host" />
    }
    <tb-health-toast />
  `,
})
export class AdminHealthErrorPage {
  private readonly api = inject(Api);
  readonly w = HEALTH_PAGE;
  readonly e = HEALTH_PAGE.error;
  readonly send = HEALTH_PAGE.send;
  readonly agoFrom = agoFrom;
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  /** asked for an error there isn't (the API's 404) */
  readonly missing = signal(false);
  readonly page = staffData(async () => {
    try {
      return await firstValueFrom(this.api.get<ErrorData>(`/api/admin/health/errors/${encodeURIComponent(this.id)}`));
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 404) this.missing.set(true);
      throw err;
    }
  });
  readonly hours = computed(() => hourPoints(this.page.data()?.hours));
  readonly context = computed(() => Object.entries(this.page.data()?.error.context ?? {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)] as [string, string]));

  constructor() {
    privatePage(`${HEALTH_PAGE.title} · Admin`);
    void this.page.load();
  }

  when(iso: string): string { return dateTime(iso); }
  source(s: string): string { return SOURCE_LABELS[s as ErrorSource] || s; }
}
