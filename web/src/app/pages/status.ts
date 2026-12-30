import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { PAGE_STATES, PART_STATES, STATUS_PAGE, STATUS_PARTS, statusHost, statusLabel, type PartState, type StatusPage, type StatusPost } from '@/lib/statusWords';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';

/**
 * The status page (/status = GET /api/status: status_page(), migration 101), as the reference site's Site status announcements
 * tell members: whether Tyrebiter is working, each part of it, what's being fixed (each update, newest first), the
 * maintenance planned for the next 14 days, and the last 30 days. Staff write it (Admin → Site status). If it can't be
 * loaded, it says we're on it. Once it's also kept apart from the site (status.<domain>, which stays up when the site
 * doesn't), it says where.
 */
@Component({
  selector: 'tb-status-page',
  imports: [RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .st-head{padding:22px 24px;border-radius:20px;font-size:clamp(22px,3vw,30px);font-weight:800;letter-spacing:-0.02em}
    .st-ok{background:var(--mint)} .st-minor{background:var(--sun)} .st-major{background:var(--berry)} .st-maintenance{background:var(--sky)}
    .st-parts{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px}
    .st-part{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:14px 16px;border:1px solid var(--line);border-radius:16px}
    .st-part .tag{flex:none}
    .st-post{display:grid;gap:8px;padding:18px 20px;border:1px solid var(--line);border-radius:18px}
    .st-post h3{font-size:20px;font-weight:800;margin:0;overflow-wrap:anywhere}
    .st-ups{list-style:none;margin:0;padding:0;display:grid;gap:10px}
    .st-ups li{display:grid;gap:2px}
    .st-ups p{margin:0;line-height:1.55;overflow-wrap:anywhere}
  `],
  template: `
    <div class="wrap" style="max-width:860px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
      <h1 class="d2">{{ w.heading }}</h1>
      @if (data(); as d) {
        <div class="st-head" [class]="'st-head st-' + d.state" role="status" data-testid="status-state">{{ states[d.state] }}</div>

        @if (incidents().length) {
          <div role="region" aria-labelledby="st-now-h" style="display:grid;gap:12px" data-testid="status-now">
            <h2 id="st-now-h" style="font-size:24px;font-weight:800;margin:0">{{ w.nowTitle }}</h2>
            @for (p of incidents(); track p.id) { <ng-container *ngTemplateOutlet="post; context: { $implicit: p }" /> }
          </div>
        }
        @if (planned().length) {
          <div role="region" aria-labelledby="st-planned-h" style="display:grid;gap:12px" data-testid="status-planned">
            <h2 id="st-planned-h" style="font-size:24px;font-weight:800;margin:0">{{ w.plannedTitle }}</h2>
            @for (p of planned(); track p.id) { <ng-container *ngTemplateOutlet="post; context: { $implicit: p }" /> }
          </div>
        }

        <div role="region" aria-labelledby="st-parts-h" style="display:grid;gap:12px">
          <h2 id="st-parts-h" style="font-size:24px;font-weight:800;margin:0">{{ w.partsTitle }}</h2>
          <ul class="st-parts" data-testid="status-parts">
            @for (pt of parts(); track pt.key) {
              <li class="st-part" [attr.data-testid]="'status-part-' + pt.key">
                <span style="font-weight:700">{{ pt.label }}</span>
                <span class="tag" [class]="'tag st-' + pt.state">{{ partStates[pt.state] }}</span>
              </li>
            }
          </ul>
        </div>

        <div role="region" aria-labelledby="st-past-h" style="display:grid;gap:12px" data-testid="status-past">
          <h2 id="st-past-h" style="font-size:24px;font-weight:800;margin:0">{{ w.pastTitle }}</h2>
          @if (!d.past.length) { <span class="muted">{{ w.noPast }}</span> }
          @for (p of d.past; track p.id) { <ng-container *ngTemplateOutlet="post; context: { $implicit: p }" /> }
        </div>
        <p style="margin:0;font-size:16px;line-height:1.6;color:var(--ink2)" data-testid="status-closes">{{ w.closes }}</p>
        @if (elsewhere(d); as url) {
          <p style="margin:0;font-size:16px;line-height:1.6" data-testid="status-elsewhere">{{ w.elsewhere.before }} <a class="blue" style="font-weight:700" [href]="url">{{ host(url) }}</a>, {{ w.elsewhere.after }}</p>
        }
      } @else if (data() === null) {
        <div class="notice" role="status" data-testid="status-failed">{{ w.failed }}</div>
      }
      <p style="margin:0">{{ w.help }} <a class="blue" style="font-weight:700" routerLink="/contact">{{ w.contact }}</a></p>
    </div>

    <ng-template #post let-p>
      <article class="st-post" [attr.data-testid]="'status-post-' + p.id">
        <h3>{{ p.title }}</h3>
        <span class="muted">{{ label(p.kind, p.status) }} · {{ w.affects(p.parts) }}</span>
        @if (p.kind === 'maintenance') { <span>{{ w.when(p.starts_at, p.ends_at) }}</span> }
        <ul class="st-ups">
          @for (u of p.updates; track $index) {
            <li><b>{{ label(p.kind, u.status) }}</b><p>{{ u.body }}</p><span class="muted" style="font-size:14px">{{ w.updated(u.at) }}</span></li>
          }
        </ul>
      </article>
    </ng-template>
  `,
})
export class StatusPageView {
  readonly w = STATUS_PAGE;
  readonly states = PAGE_STATES;
  readonly partStates = PART_STATES;
  /** undefined while it loads, null if it couldn't be */
  private readonly api = inject(Api);
  /** (the server draws what it knows, and says so when that's nothing: this page is never an old copy) */
  readonly data = toSignal((isPlatformBrowser(inject(PLATFORM_ID)) ? this.api.get<StatusPage>('/api/status') : this.api.extra<StatusPage>('/api/status')).pipe(catchError(() => of(null))), { initialValue: undefined });
  readonly incidents = computed(() => (this.data()?.current ?? []).filter((p: StatusPost) => p.kind === 'incident'));
  readonly planned = computed(() => (this.data()?.current ?? []).filter((p: StatusPost) => p.kind === 'maintenance'));
  readonly parts = computed(() => STATUS_PARTS.map(([key, label]) => ({
    key, label, state: ((this.data()?.parts ?? []).find((x) => x.key === key)?.state ?? 'ok') as PartState,
  })));

  constructor() {
    pageMeta()({ title: STATUS_PAGE.title, description: STATUS_PAGE.description, path: '/status' });
  }

  label(kind: string, status: string) { return statusLabel(kind, status); }
  /** the page kept apart from the site, when the API says it's set up (only ever an https address) */
  elsewhere(d: StatusPage) { return typeof d.elsewhere === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(d.elsewhere) ? d.elsewhere : null; }
  host(url: string) { return statusHost(url); }
}
