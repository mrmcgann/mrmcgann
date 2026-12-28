import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { recordDay } from '@/lib/background';
import { SERVICE_PAY, SERVICE_SAID, type ServiceSale } from '@/lib/services';
import { REPORT_PAGE } from '@/lib/vehicleReport';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import { vehicleConfig } from '../../core/vehicle';
import { AccountNav } from '../../shared/account-nav';
import type { ServiceBought } from '../../shared/service-pay';

/** GET /api/reports: a history report they've bought, and what they paid for it. */
export interface ReportRow { id: string; what: string; status: 'waiting' | 'ready' | 'failed'; at: string | null; lot: number | null; sale: ServiceSale }

/**
 * The vehicle history reports a member has bought (/account/reports; migration 160), newest first, each opened on its own
 * page. Stripe's page and the bank's come back here too (?session= or ?payment_intent=): the payment's confirmed, and the
 * report opened.
 */
@Component({
  selector: 'tb-reports-page',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .rp{display:flex;flex-direction:column;gap:22px;min-width:0}
    .rp-row{display:flex;gap:6px 20px;flex-wrap:wrap;align-items:center;padding:16px 0;border-top:1px solid var(--line);color:inherit}
    .rp-row .t{display:flex;flex-direction:column;gap:2px;flex:1 1 260px;min-width:0}
    .rp-row b{font-size:17px;overflow-wrap:anywhere}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="reports" [profile]="session.me()?.profile ?? null" />
        <div class="rp" data-testid="reports-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.mine }}</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.mineLede }}</p>
          </div>
          @if (checking()) { <div class="notice" role="status" data-testid="reports-checking">{{ w.waiting }}</div> }
          @if (error(); as e) { <div class="notice bad" role="alert" data-testid="reports-error">{{ e }}</div> }
          @if (failed()) {
            <div class="empty"><span class="muted">{{ w.loadFailed }}</span><button type="button" class="btn btn-dark" (click)="load()">Try again</button></div>
          } @else if (list(); as rows) {
            @if (rows.length) {
              <div data-testid="reports-list">
                @for (r of rows; track r.id) {
                  <a class="rp-row" [routerLink]="['/account/reports', r.id]" [attr.data-testid]="'report-' + r.id">
                    <span class="t"><b>{{ r.what }}</b><span class="muted">{{ day(r.at) }}</span></span>
                    <span class="tag" [style.background]="r.status === 'ready' ? 'var(--mint)' : 'var(--panel)'">{{ w.status[r.status] }}{{ r.sale.status === 'refunded' ? ', ' + pay.refunded.toLowerCase() : '' }}</span>
                  </a>
                }
              </div>
            } @else if (!checking()) {
              <p class="muted" style="margin:0" data-testid="reports-none">{{ w.empty }}</p>
            }
            @if (config()?.report) { <a class="btn btn-soft" routerLink="/history-report" style="align-self:flex-start" data-testid="reports-buy">{{ w.emptyGo }}</a> }
          } @else {
            <p class="muted">Loading…</p>
          }
        </div>
      </div>
    </div>
  `,
})
export class ReportsPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly session = inject(Session);
  readonly w = REPORT_PAGE;
  readonly pay = SERVICE_PAY;
  readonly config = vehicleConfig();
  readonly list = signal<ReportRow[] | null>(null);
  readonly failed = signal(false);
  readonly checking = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    privatePage(REPORT_PAGE.mine);
    afterNextRender(() => void this.start());
  }

  day(at: string | null): string { return recordDay(at); }

  private async start(): Promise<void> {
    if (!(await this.session.member('/account/reports'))) return;
    const sid = this.query.get('session'), pi = this.query.get('payment_intent');
    const paid = sid && /^cs_[A-Za-z0-9_]+$/.test(sid) ? { sessionId: sid } : pi && /^pi_[A-Za-z0-9_]+$/.test(pi) ? { intentId: pi } : null;
    if (paid) {
      this.checking.set(true);
      try {
        const b = await firstValueFrom(this.api.post<ServiceBought>('/api/services/confirm', paid));
        if (b.report) { await this.router.navigate(['/account/reports', b.report.id], { replaceUrl: true }); return; }
      } catch (e) {
        this.error.set(errorText(e, SERVICE_SAID.notPaid));
      } finally {
        this.checking.set(false);
      }
      this.location.replaceState('/account/reports');
    }
    await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.list.set((await firstValueFrom(this.api.get<{ reports: ReportRow[] }>('/api/reports'))).reports);
    } catch {
      this.failed.set(true);
    }
  }
}
