import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { recordDay } from '@/lib/background';
import { SERVICE_PAY } from '@/lib/services';
import { REPORT_LIMITS, REPORT_PAGE, type ReportSection } from '@/lib/vehicleReport';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import { AccountNav } from '../../shared/account-nav';
import { ReportView } from '../../shared/report-view';
import type { ReportRow } from './reports';

/** GET /api/reports/{id}: one in words (reportSections()), the same its PDF has. */
export interface ReportDoc extends ReportRow { sections: ReportSection[]; foot: string; certificate: boolean; plate?: string | null; plate_state?: string | null; vin?: string | null }

/** How often a report that's on its way is asked about, while its buyer waits on the page and after. */
const SOON = 2_000, LATER = 15_000;

/**
 * One vehicle history report (/account/reports/:id; migration 160), its buyer's alone: in words, with its PDF, its PPSR
 * certificate and its tax invoice. While it's on its way it says so and looks again by itself; one that couldn't be read
 * says their money's been given back.
 */
@Component({
  selector: 'tb-report-page',
  imports: [RouterLink, AccountNav, ReportView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ro{display:flex;flex-direction:column;gap:22px;min-width:0;max-width:820px}
    .ro-links{display:flex;gap:10px;flex-wrap:wrap}
    .ro-links .btn{height:46px;font-size:15px}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="reports" [profile]="session.me()?.profile ?? null" />
        <div class="ro" data-testid="report-page">
          <a class="blue" routerLink="/account/reports" style="font-weight:700;align-self:flex-start">‹ {{ w.back }}</a>
          @if (missing()) {
            <div class="empty" data-testid="report-missing"><h1 class="boxh">{{ w.notFound }}</h1></div>
          } @else if (doc(); as r) {
            <div style="display:flex;flex-direction:column;gap:6px">
              <h1 class="d3">{{ r.what }}</h1>
              <span class="muted" data-testid="report-kind">{{ w.title }}{{ r.status === 'ready' ? ', ' + day(r.at) : '' }}</span>
            </div>
            @switch (r.status) {
              @case ('ready') {
                <div class="ro-links">
                  <a class="btn btn-dark" [href]="'/api/reports/' + r.id + '/pdf'" data-testid="report-pdf">{{ w.pdf }}</a>
                  @if (r.certificate) { <a class="btn btn-soft" [href]="'/api/reports/' + r.id + '/certificate'" data-testid="report-certificate">{{ w.certificate }}</a> }
                </div>
                <tb-report-view [sections]="r.sections" [foot]="r.foot" />
              }
              @case ('waiting') { <div class="notice" role="status" data-testid="report-waiting">{{ slow() ? w.slow : w.waiting }}</div> }
              @default { <div class="notice" role="status" data-testid="report-failed">{{ w.failed }}</div> }
            }
            <div style="display:flex;gap:6px 22px;flex-wrap:wrap;font-size:15px;font-weight:700">
              @if (r.lot) { <a class="blue" [routerLink]="['/lot', r.lot]" data-testid="report-listing">{{ w.listing }}</a> }
              @if (r.sale.how !== 'account') { <a class="blue" [href]="'/api/services/' + r.sale.id + '/invoice'" data-testid="report-invoice">{{ w.invoice }} {{ r.sale.ref }}</a> }
              @if (r.sale.status === 'refunded') { <span class="muted" data-testid="report-refunded">{{ pay.refunded }}</span> }
            </div>
          } @else if (failed()) {
            <div class="empty"><span class="muted">{{ w.loadFailed }}</span><button type="button" class="btn btn-dark" (click)="load()">Try again</button></div>
          } @else {
            <p class="muted" aria-busy="true">Loading…</p>
          }
        </div>
      </div>
    </div>
  `,
})
export class ReportPage {
  private readonly api = inject(Api);
  readonly session = inject(Session);
  readonly w = REPORT_PAGE;
  readonly pay = SERVICE_PAY;
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly doc = signal<ReportDoc | null>(null);
  readonly missing = signal(false);
  readonly failed = signal(false);
  /** when they started waiting for it on this page */
  private readonly since = signal<number | null>(null);
  private readonly now = signal(Date.now());
  readonly slow = computed(() => { const s = this.since(); return s !== null && this.now() - s >= REPORT_LIMITS.waitSeconds * 1000; });
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    privatePage(REPORT_PAGE.title);
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    afterNextRender(async () => {
      if (await this.session.member(`/account/reports/${this.id}`)) await this.load();
    });
  }

  day(at: string | null): string { return recordDay(at); }

  async load(): Promise<void> {
    clearTimeout(this.timer);
    this.failed.set(false);
    try {
      this.doc.set(await firstValueFrom(this.api.get<ReportDoc>(`/api/reports/${encodeURIComponent(this.id)}`)));
    } catch (e) {
      // while one's on its way, an answer that didn't come is asked for again
      if (e instanceof HttpErrorResponse && e.status === 404) this.missing.set(true);
      else if (!this.doc()) this.failed.set(true);
    }
    if (this.doc()?.status !== 'waiting') return;
    this.now.set(Date.now());
    if (this.since() === null) this.since.set(this.now());
    this.timer = setTimeout(() => void this.load(), this.slow() ? LATER : SOON);
  }
}
