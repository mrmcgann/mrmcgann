import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { STOCK_PAGE, leadsOf, stockTab, type StockRow, type StockTab } from '@/lib/dealerWords';
import { money } from '@/lib/format';
import { PRICE_WAYS } from '@/lib/priceWays';
import { fmtValue } from '@/lib/metrics';
import { DealerData } from './data';
import { DealerRating, MarketCell, StockCell } from './parts';

type Sort = 'newest' | 'views' | 'fewest' | 'oldest' | 'leads';
const SORTS: [Sort, string][] = [['newest', 'Newest first'], ['views', 'Most views'], ['fewest', 'Fewest views'], ['oldest', 'Up longest'], ['leads', 'Most leads']];
const TABS: StockTab[] = ['live', 'drafts', 'ended'];

/**
 * The stock (the dealer tool's current stock): every listing of the business, live, drafts and ended in the last 90 days
 * (?tab=), found by title or number, in the order chosen, each with its price, how long it's been up, its views and
 * leads in the period, how it's doing against similar listings, and its market (MyListings, migration 141: how its price
 * sits with similar listings for sale, how many and the days supply, how quickly similar ones sold; for one that came
 * down, the market that month). Changes are made where they always are, on My listings.
 */
@Component({
  selector: 'tb-dealer-stock',
  imports: [RouterLink, StockCell, DealerRating, MarketCell],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `.st-main td{border-bottom:0;padding-bottom:6px} .st-more td{padding-top:0;padding-left:94px}`,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0">{{ w.lede }}</p>
    </div>
    <div class="dl-bar">
      <div class="seg" role="tablist" aria-label="Stock">
        @for (t of tabs; track t) {
          <button type="button" role="tab" [class.on]="t === tab()" [attr.aria-selected]="t === tab()" (click)="go(t)" [attr.data-testid]="'stock-tab-' + t">{{ w.tabs[t] }} ({{ counts()[t] }})</button>
        }
      </div>
      <div class="dl-bar-r">
        <input class="input" type="search" [placeholder]="w.find" [attr.aria-label]="w.find" [value]="find()" (input)="find.set($any($event.target).value)" data-testid="stock-find" />
        <select class="input" aria-label="Order" [value]="sort()" (change)="sort.set($any($event.target).value)" data-testid="stock-sort">
          @for (s of sorts; track s[0]) { <option [value]="s[0]">{{ s[1] }}</option> }
        </select>
      </div>
    </div>
    <div class="dl-table-wrap admin-card">
      <table class="table dl-table" data-testid="stock-table">
        <thead><tr>@for (c of w.columns; track c; let i = $index) { <th [class.n]="i > 0 && i < 6">{{ c }}</th> }</tr></thead>
        <tbody>
          @for (r of shown(); track r.id) {
            <tr class="st-main" [attr.data-testid]="'stock-row-' + r.id">
              <td><tb-stock-cell [row]="r" /></td>
              <td class="n" [style.white-space]="r.price_type === 'poa' ? 'normal' : null">{{ price(r) }}@if (r.was_price) {<br /><s class="muted">{{ money(r.was_price) }}</s>}</td>
              <td class="n">{{ w.days(r.age) }}</td>
              <td class="n">{{ n(r.views) }}<br /><span class="muted">{{ w.viewsTotal(r.views_total) }}</span></td>
              <td class="n">{{ n(r.watchers) }}</td>
              <td class="n">{{ n(leads(r)) }}</td>
              <td><tb-dealer-rating [row]="r" part="label" /></td>
            </tr>
            <tr class="st-more" [attr.data-testid]="'stock-more-' + r.id"><td colspan="7"><tb-market-cell [row]="r" /><tb-dealer-rating [row]="r" part="tips" /></td></tr>
          } @empty {
            <tr><td colspan="7" class="muted">{{ find() ? w.none : w.empty[tab()] }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    <a class="blue" routerLink="/sell/dashboard" style="font-weight:700">{{ w.manage }}</a>
  `,
})
export class DealerStockPage {
  readonly data = inject(DealerData);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly w = STOCK_PAGE;
  readonly tabs = TABS;
  readonly sorts = SORTS;
  readonly money = money;
  readonly tab = toSignal(this.route.queryParamMap.pipe(map((m) => (TABS as string[]).includes(m.get('tab') ?? '') ? (m.get('tab') as StockTab) : 'live')), { initialValue: 'live' as StockTab });
  readonly find = signal('');
  readonly sort = signal<Sort>('newest');
  readonly counts = computed(() => {
    const c: Record<StockTab, number> = { live: 0, drafts: 0, ended: 0 };
    for (const r of this.data.stock() ?? []) c[stockTab(r)]++;
    return c;
  });
  readonly shown = computed(() => {
    const q = this.find().trim().toLowerCase();
    const rows = (this.data.stock() ?? []).filter((r) => stockTab(r) === this.tab()
      && (!q || r.title.toLowerCase().includes(q) || String(r.id) === q.replace(/^#/, '') || (r.stock_ref ?? '').toLowerCase() === q));
    const by: Record<Sort, (a: StockRow, b: StockRow) => number> = {
      newest: () => 0,
      views: (a, b) => b.views - a.views,
      fewest: (a, b) => a.views - b.views,
      oldest: (a, b) => (b.age ?? -1) - (a.age ?? -1),
      leads: (a, b) => this.leads(b) - this.leads(a),
    };
    return [...rows].sort((a, b) => by[this.sort()](a, b) || 0);
  });

  go(tab: StockTab): void { void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'live' ? null : tab }, queryParamsHandling: 'merge' }); }
  leads(r: StockRow): number { return leadsOf(r); }
  price(r: StockRow): string { return r.price_type === 'poa' ? PRICE_WAYS.poa : r.price == null ? '–' : money(r.price); }
  n(v: number): string { return fmtValue(v, 'count'); }
}
