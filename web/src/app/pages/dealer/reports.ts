import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AGED_PAGE, AUDIENCE_PAGE, LEADS_PAGE, LEAD_KINDS, POPULAR_PAGE, STOCK_PAGE, TIME_TO_SELL_PAGE, WANT_PAGE, audienceRows, bandWords, categoryName,
  dayPoints, leadsOf, mostViewed, needAttention, viewsPerDay, type StockRow,
} from '@/lib/dealerWords';
import { money } from '@/lib/format';
import { PRICE_WAYS } from '@/lib/priceWays';
import { fmtValue } from '@/lib/metrics';
import { BarList, TrendChart } from '../../shared/charts';
import { DealerData } from './data';
import { DealerRating, DealerTile, StockCell } from './parts';

const count = (v: number | null | undefined) => fmtValue(v ?? 0, 'count');

/** Leads (the dealer tool's lead tracking): each kind against the days before, each day's, and each listing's. */
@Component({
  selector: 'tb-dealer-leads',
  imports: [TrendChart, BarList, DealerTile, StockCell],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (data.dash(); as d) {
      <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0">{{ w.lede }}</p></div>
      <div class="kpis">
        @for (k of kinds; track k[0]) {
          <tb-dealer-tile [label]="k[1]" [value]="count(d.totals[k[0]])" [now]="d.totals[k[0]]" [was]="d.was[k[0]]" [days]="d.period.days" [hint]="k[2]" [testid]="'lead-' + k[0]" />
        }
      </div>
      <div class="dash2">
        <div class="admin-card"><tb-trend-chart [title]="w.chart" [points]="points()" fmt="count" testid="chart-leads-each-day" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.byKind" [rows]="byKind()" fmt="count" testid="leads-by-kind" /></div>
      </div>
      <div class="admin-card dl-table-wrap">
        <h2 style="margin-bottom:8px">{{ w.byListing }}</h2>
        <table class="table dl-table" data-testid="leads-table">
          <thead><tr>@for (c of w.columns; track c; let i = $index) { <th [class.n]="i > 0">{{ c }}</th> }</tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr><td><tb-stock-cell [row]="r" /></td><td class="n">{{ count(r.emails) }}</td><td class="n">{{ count(r.chats) }}</td><td class="n">{{ count(r.calls) }}</td><td class="n">{{ count(r.questions) }}</td>
                <td class="n">{{ count(r.bidders) }}</td><td class="n">{{ count(r.offers) }}</td><td class="n">{{ count(r.watchers) }}</td></tr>
            } @empty { <tr><td colspan="8" class="muted">{{ w.none }}</td></tr> }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class DealerLeadsPage {
  readonly data = inject(DealerData);
  readonly w = LEADS_PAGE;
  readonly kinds = LEAD_KINDS;
  readonly count = count;
  readonly points = computed(() => dayPoints(this.data.dash()?.daily ?? [], 'leads'));
  readonly byKind = computed(() => { const t = this.data.dash()?.totals; return t ? LEAD_KINDS.map(([k, label]) => ({ label, value: Number(t[k] ?? 0) })).filter((r) => r.value > 0) : []; });
  readonly rows = computed(() => (this.data.stock() ?? []).filter((r) => leadsOf(r) + r.watchers > 0).sort((a, b) => leadsOf(b) - leadsOf(a) || b.watchers - a.watchers || a.id - b.id).slice(0, 50));
}

/** Aged stock (the dealer tool's aged stock): listings up 60 days or more, and those nearly there (the database's lines). */
@Component({
  selector: 'tb-dealer-aged',
  imports: [RouterLink, StockCell, DealerRating],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (data.dash(); as d) {
      <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0;max-width:780px">{{ w.lede(d.stock.aged_days, d.stock.soon_days) }}</p></div>
      @for (g of groups(); track g.key) {
        <div class="admin-card dl-table-wrap" [attr.data-testid]="'aged-' + g.key">
          <h2 style="margin-bottom:8px">{{ g.title }} ({{ g.rows.length }})</h2>
          <table class="table dl-table">
            <thead><tr>@for (c of w.columns; track c; let i = $index) { <th [class.n]="i > 0 && i < 5">{{ c }}</th> }</tr></thead>
            <tbody>
              @for (r of g.rows; track r.id) {
                <tr><td><tb-stock-cell [row]="r" /></td><td class="n">{{ days(r.age) }}</td><td class="n" [style.white-space]="r.price_type === 'poa' ? 'normal' : null">{{ r.price_type === 'poa' ? onApplication : r.price == null ? '–' : money(r.price) }}</td>
                  <td class="n">{{ count(r.views) }}</td><td class="n">{{ count(r.watchers) }}</td><td><tb-dealer-rating [row]="r" /></td></tr>
              } @empty { <tr><td colspan="6" class="muted">{{ w.none }}</td></tr> }
            </tbody>
          </table>
        </div>
      }
      <p class="hint" style="margin:0">{{ w.ideas }} <a class="blue" routerLink="/sell/dashboard" style="font-weight:700">{{ manage }}</a></p>
    }
  `,
})
export class DealerAgedPage {
  readonly data = inject(DealerData);
  readonly w = AGED_PAGE;
  readonly onApplication = PRICE_WAYS.poa;
  readonly manage = STOCK_PAGE.manage;
  readonly count = count;
  readonly money = money;
  readonly days = STOCK_PAGE.days;
  readonly groups = computed(() => {
    const rows = this.data.stock() ?? [];
    const of = (k: 'aged' | 'soon') => rows.filter((r) => r.aged === k).sort((a, b) => (b.age ?? 0) - (a.age ?? 0) || a.id - b.id);
    return [{ key: 'aged', title: this.w.aged, rows: of('aged') }, { key: 'soon', title: this.w.soon, rows: of('soon') }];
  });
}

/** Popular listings (the dealer tool's popular listings): the most viewed a day, and those that need a hand. */
@Component({
  selector: 'tb-dealer-popular',
  imports: [StockCell, DealerRating],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0">{{ w.lede }}</p></div>
    <div class="dash2">
      <div class="admin-card dl-card" data-testid="popular-top">
        <h2>{{ w.top }}</h2>
        <div class="dl-list">
          @for (r of top(); track r.id) {
            <div class="dl-item"><tb-stock-cell [row]="r" /><span class="dl-num"><b>{{ w.perDay(perDay(r)) }}</b><span class="muted">{{ count(r.views) }} views</span></span></div>
          } @empty { <p class="muted" style="margin:0">{{ w.none }}</p> }
        </div>
      </div>
      <div class="admin-card dl-card" data-testid="popular-attention">
        <h2>{{ w.attention }}</h2>
        <p class="hint" style="margin:0">{{ w.attentionNote }}</p>
        <div class="dl-list">
          @for (r of attention(); track r.id) {
            <div class="dl-item dl-item-rated"><tb-stock-cell [row]="r" /><span class="dl-num"><b>{{ w.perDay(perDay(r)) }}</b><tb-dealer-rating [row]="r" /></span></div>
          } @empty { <p class="muted" style="margin:0">{{ w.none }}</p> }
        </div>
      </div>
    </div>
  `,
})
export class DealerPopularPage {
  readonly data = inject(DealerData);
  readonly w = POPULAR_PAGE;
  readonly count = count;
  readonly top = computed(() => mostViewed(this.data.stock() ?? [], this.data.days(), 10));
  readonly attention = computed(() => needAttention(this.data.stock() ?? [], this.data.days(), 10));
  perDay(r: StockRow): number { return viewsPerDay(r, this.data.days()); }
}

/** Time to sell (the dealer tool's time to sell): the business's days to sell against similar listings', by category and price band. */
@Component({
  selector: 'tb-dealer-time-to-sell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (data.market(); as m) {
      <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0;max-width:780px">{{ w.lede }}</p></div>
      <div class="notice ok" data-testid="sell-yours">{{ w.yours(m.sell.days, m.sell.sold) }}</div>
      <div class="admin-card dl-table-wrap">
        <table class="table dl-table" data-testid="sell-table">
          <thead><tr>@for (c of w.columns; track c; let i = $index) { <th [class.n]="i > 1">{{ c }}</th> }</tr></thead>
          <tbody>
            @for (r of m.sell.rows; track r.category + r.band) {
              <tr><td>{{ cat(r.category) }}</td><td>{{ band(r.range) }}</td><td class="n">{{ count(r.sold) }}</td><td class="n">{{ w.days(r.days) }}</td>
                <td class="n">{{ count(r.market_sold) }}</td><td class="n">{{ w.days(r.market_days) }}</td></tr>
            } @empty { <tr><td colspan="6" class="muted">{{ w.none }}</td></tr> }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class DealerTimeToSellPage {
  readonly data = inject(DealerData);
  readonly w = TIME_TO_SELL_PAGE;
  readonly count = count;
  readonly cat = categoryName;
  readonly band = bandWords;
}

/** Audience (the dealer tool's audience): who looked at the listings, from which states, on what and from where; never who. */
@Component({
  selector: 'tb-dealer-audience',
  imports: [BarList, DealerTile],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (data.dash(); as d) {
      <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0;max-width:780px">{{ w.lede }}</p></div>
      <div class="kpis">
        <tb-dealer-tile [label]="w.visitors" [value]="count(d.audience.visitors)" [hint]="w.visitorsHint" testid="audience-visitors" />
        <tb-dealer-tile [label]="w.views" [value]="count(d.audience.views)" testid="audience-views" />
      </div>
      @if (!d.audience.views) { <div class="notice">{{ w.none }}</div> }
      <div class="dash2">
        <div class="admin-card"><tb-bar-list [title]="w.regions" [rows]="regions()" fmt="count" testid="audience-regions" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.devices" [rows]="devices()" fmt="count" testid="audience-devices" /></div>
        <div class="admin-card"><tb-bar-list [title]="w.sources" [rows]="sources()" fmt="count" testid="audience-sources" /></div>
      </div>
    }
  `,
})
export class DealerAudiencePage {
  readonly data = inject(DealerData);
  readonly w = AUDIENCE_PAGE;
  readonly count = count;
  readonly regions = computed(() => audienceRows('regions', this.data.dash()?.audience.regions));
  readonly devices = computed(() => audienceRows('devices', this.data.dash()?.audience.devices));
  readonly sources = computed(() => audienceRows('sources', this.data.dash()?.audience.sources));
}

/** What buyers want (the dealer tool's popular searches): what they searched for, and the makes, models and price bands they looked at. */
@Component({
  selector: 'tb-dealer-want',
  imports: [BarList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0;max-width:780px">{{ w.lede }}</p></div>
    <div class="dash2">
      <div class="admin-card"><tb-bar-list [title]="w.searches" [rows]="searches()" fmt="count" [note]="w.searchesNote" testid="want-searches" /></div>
      <div class="admin-card"><tb-bar-list [title]="w.makes" [rows]="makes()" fmt="count" [note]="w.makesNote" testid="want-makes" /></div>
      <div class="admin-card"><tb-bar-list [title]="w.bands" [rows]="bands()" fmt="count" [note]="w.bandsNote" testid="want-bands" /></div>
    </div>
  `,
})
export class DealerWantPage {
  readonly data = inject(DealerData);
  readonly w = WANT_PAGE;
  readonly searches = computed(() => (this.data.market()?.searches ?? []).map((s) => ({ label: s.term, value: s.n })));
  readonly makes = computed(() => (this.data.market()?.makes ?? []).map((m) => ({ label: this.w.makeLabel(m), value: m.views, sub: m.watches ? this.w.watches(m.watches) : undefined })));
  readonly bands = computed(() => (this.data.market()?.bands ?? []).filter((b) => b.views > 0)
    .map((b) => ({ label: `${bandWords(b.range)} (${categoryName(b.category)})`, value: b.views, sub: b.watches ? this.w.watches(b.watches) : undefined })));
}
