import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DEALER_HOME, INBOX_PAGE, POPULAR_PAGE, dayPoints, leadsOf, mostViewed, packageWords, viewsPerDay, type StockRow } from '@/lib/dealerWords';
import { dateLong, money } from '@/lib/format';
import { fmtValue } from '@/lib/metrics';
import { TrendChart } from '../../shared/charts';
import { DealerData } from './data';
import { DealerTile, StockCell } from './parts';

/**
 * The dealer dashboard's first page (the dealer tool's dashboard): the period's numbers against the same days before, views
 * and leads each day, the package and how much of it is in use, the stock (live, drafts, aged and nearly aged) and the
 * most viewed listings.
 */
@Component({
  selector: 'tb-dealer-home',
  imports: [RouterLink, TrendChart, DealerTile, StockCell],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (data.dash(); as d) {
      <p class="muted" style="margin:0;max-width:780px">{{ w.lede }}</p>
      @if (waiting(); as c) {
        <a class="notice" routerLink="/dealer/inbox" [queryParams]="{ days: d.period.days }" style="display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center;color:var(--ink)"
          data-testid="dealer-inbox-notice">{{ inbox.waitingLine(c.new, c.questions) }} <b class="blue">{{ inbox.openInbox }} ›</b></a>
      }
      <div class="kpis" data-testid="dealer-tiles">
        <tb-dealer-tile [label]="w.views" [value]="n(d.totals.views)" [now]="d.totals.views" [was]="d.was.views" [days]="d.period.days" [hint]="w.viewsHint" testid="tile-views" />
        <tb-dealer-tile [label]="w.leads" [value]="n(leads())" [now]="leads()" [was]="leadsWas()" [days]="d.period.days" [hint]="w.leadsHint" testid="tile-leads" />
        <tb-dealer-tile [label]="w.watchers" [value]="n(d.totals.watchers)" [now]="d.totals.watchers" [was]="d.was.watchers" [days]="d.period.days" [hint]="w.watchersHint" testid="tile-watchers" />
        <tb-dealer-tile [label]="w.sold" [value]="n(d.totals.sold)" [now]="d.totals.sold" [was]="d.was.sold" [days]="d.period.days" [hint]="w.soldHint + ', ' + money(+d.totals.sold_value) + ' in all'" testid="tile-sold" />
        <tb-dealer-tile [label]="w.listed" [value]="n(d.totals.listed)" [now]="d.totals.listed" [was]="d.was.listed" [days]="d.period.days" [hint]="w.listedHint" testid="tile-listed" />
        <tb-dealer-tile [label]="w.storeViews" [value]="d.totals.store_views == null ? '–' : n(d.totals.store_views)" [now]="d.totals.store_views" [was]="d.was.store_views" [days]="d.period.days" [hint]="w.storeViewsHint" testid="tile-store" />
      </div>
      @if (!d.totals.views && !leads()) { <div class="notice" data-testid="dealer-nothing-yet">{{ w.nothingYet }}</div> }
      <div class="dash2">
        <div class="admin-card"><tb-trend-chart [title]="w.viewsChart" [points]="viewPoints()" fmt="count" kind="line" testid="chart-views" /></div>
        <div class="admin-card"><tb-trend-chart [title]="w.leadsChart" [points]="leadPoints()" fmt="count" testid="chart-leads" /></div>
      </div>
      <div class="dash2">
        <div class="admin-card dl-card" data-testid="dealer-package">
          <h2>{{ w.package }}</h2>
          <p style="margin:0">{{ pkg() }}</p>
          @if (d.store.next_plan && d.store.next_from) { <p class="muted" style="margin:0">{{ w.packageNext(d.store.next_plan, d.store.next_limit, dateLong(d.store.next_from)) }}</p> }
          @if (owner()) { <a class="blue" routerLink="/account/store" style="font-weight:700" data-testid="dealer-package-link">{{ w.packageLink }}</a> }
        </div>
        <div class="admin-card dl-card" data-testid="dealer-stock-card">
          <h2>{{ w.stock }}</h2>
          <div class="dl-counts">
            <a routerLink="/dealer/stock" queryParamsHandling="preserve"><b>{{ d.stock.live }}</b><span>{{ w.live }}</span></a>
            <a routerLink="/dealer/stock" [queryParams]="{ tab: 'drafts' }" queryParamsHandling="merge"><b>{{ d.stock.drafts }}</b><span>{{ w.drafts }}</span></a>
            <a routerLink="/dealer/aged" queryParamsHandling="preserve"><b>{{ d.stock.aged }}</b><span>{{ w.aged }}</span></a>
            <a routerLink="/dealer/aged" queryParamsHandling="preserve"><b>{{ d.stock.soon }}</b><span>{{ w.soon }}</span></a>
          </div>
          <a class="blue" routerLink="/dealer/stock" queryParamsHandling="preserve" style="font-weight:700">{{ w.stockLink }}</a>
        </div>
      </div>
      @if (top().length) {
        <div class="admin-card dl-card" data-testid="dealer-top">
          <h2>{{ w.top }}</h2>
          <div class="dl-list">
            @for (r of top(); track r.id) {
              <div class="dl-item"><tb-stock-cell [row]="r" /><span class="dl-num"><b>{{ perDayWords(r) }}</b><span class="muted">{{ n(r.views) }} {{ w.views.toLowerCase() }}</span></span></div>
            }
          </div>
          <a class="blue" routerLink="/dealer/popular" queryParamsHandling="preserve" style="font-weight:700">{{ w.topLink }}</a>
        </div>
      }
    }
  `,
})
export class DealerHomePage {
  readonly data = inject(DealerData);
  readonly w = DEALER_HOME;
  readonly inbox = INBOX_PAGE;
  /** what's waiting in the inbox (the menu's numbers), when anything is */
  readonly waiting = computed(() => { const c = this.data.inbox(); return c && (c.new > 0 || c.questions > 0) ? c : null; });
  readonly money = money;
  readonly dateLong = dateLong;
  readonly leads = computed(() => leadsOf(this.data.dash()?.totals));
  readonly leadsWas = computed(() => leadsOf(this.data.dash()?.was));
  readonly viewPoints = computed(() => dayPoints(this.data.dash()?.daily ?? [], 'views'));
  readonly leadPoints = computed(() => dayPoints(this.data.dash()?.daily ?? [], 'leads'));
  readonly pkg = computed(() => { const d = this.data.dash(); return d ? packageWords(d.store) : ''; });
  /** the business's own account: its package (and paying for it) are theirs (migration 80) */
  readonly owner = computed(() => this.data.access()?.role === 'owner');
  readonly top = computed(() => mostViewed(this.data.stock() ?? [], this.data.days(), 3));
  n(v: number | null | undefined): string { return fmtValue(v ?? 0, 'count'); }
  perDayWords(r: StockRow): string { return POPULAR_PAGE.perDay(viewsPerDay(r, this.data.days())); }
}
