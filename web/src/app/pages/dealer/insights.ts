import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, type ParamMap } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { TrendPoint } from '@/lib/charts';
import {
  AGE_GROUPS, INSIGHT_KEYS, INSIGHT_LIMITS, INSIGHT_SELLERS, INSIGHT_STATES, MARKET_PAGE, changeFilter, countText, daysText, groupName, highlightLine,
  insightCategories, insightFuel, insightKind, insightQuery, insightState, monthName, paceLine, priceText, shareText, supplyText,
  type InsightGroup, type InsightKey, type InsightMonth, type InsightPart, type MarketInsights,
} from '@/lib/marketInsights';
import { Api } from '../../core/api';
import { TrendChart } from '../../shared/charts';
import { DealerData } from './data';

type Tab = 'selling' | 'sitting' | 'gaps';
const TABS: Tab[] = ['selling', 'sitting', 'gaps'];

/**
 * Market insights (/dealer/insights, migration 141; the reference site's market insights, in its Ultimate dealer package): the market
 * around the business from every listing on Tyrebiter, by the night's figures (GET /api/dealer/insights): what's asked in
 * the address (?cat=&state=&kind=&make=&model=&age=&fuel=&seller=&months=; the store's own state unless another, or all
 * of Australia, is chosen), the market now beside the business's own, how quickly it sells against the market, what
 * changed between the last two full months, what's selling, what's sitting and where the gaps are (a model opens its age
 * groups), each month's for sale, days supply, sales, days to sell, days online and price, and the market by state, type
 * and fuel; how each is worked out; and the spreadsheet. Without an Ultimate package and the store on show, what it
 * would show (and, for the owner, a way to change the package). Every role on the team has it (the reports' right).
 */
@Component({
  selector: 'tb-dealer-insights',
  imports: [RouterLink, TrendChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    section.mi-section:not(.admin-card){padding-block:0}
    .mi-filters{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;align-items:end}
    .mi-filters .input{height:44px;font-size:15px}
    .mi-points{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch;color:var(--ink2)}
    .mi-yours{font-size:13px;font-weight:600;color:var(--ink2)}
    .mi-pace{margin:0;font-size:16px;line-height:1.5;max-width:80ch}
    .mi-changes{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px;max-width:80ch;line-height:1.45}
    .mi-section h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .mi-name{font-weight:700;color:var(--ink);background:none;border:0;padding:0;font:inherit;text-align:left;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
    .mi-name:focus-visible{outline:2px solid var(--blue);outline-offset:2px;border-radius:4px}
    .mi-how{display:grid;grid-template-columns:minmax(120px,180px) minmax(0,1fr);gap:8px 16px;margin:0}
    .mi-how dt{font-weight:700}
    .mi-how dd{margin:0;color:var(--ink2);line-height:1.5;max-width:72ch}
    .mi-table{min-width:680px}
    .mi-table td:first-child{white-space:nowrap}
    .mi-on td{background:var(--panel)}
    @media (max-width:600px){.mi-how{grid-template-columns:minmax(0,1fr)}.mi-how dd{margin-bottom:6px}.mi-filters,.mi-section .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="mi-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="reload()">{{ w.again }}</button></div>
    } @else if (!page()) {
      <p class="muted" data-testid="mi-loading">{{ w.loading }}</p>
    } @else if (!page()!.can) {
      <div class="admin-card dl-card" data-testid="mi-gate">
        <p style="margin:0;font-weight:700">{{ page()!.plan === 'ultimate' ? w.gateOff : w.gate }}</p>
        <ul class="mi-points">@for (x of w.gatePoints; track x) { <li>{{ x }}</li> }</ul>
        @if (owner()) { <a class="btn btn-dark" routerLink="/account/store" style="align-self:flex-start" data-testid="mi-package">{{ w.changePackage }}</a> }
      </div>
    } @else {
      @let p = page()!;
      @let f = p.filters!;
      <form class="mi-filters" (submit)="$event.preventDefault()" [attr.aria-label]="w.filtersLabel" data-testid="mi-filters">
        <label class="field"><span>{{ w.cat }}</span>
          <select class="input" (change)="set('cat', $any($event.target).value)" data-testid="mi-cat">
            @for (c of cats(); track c[0]) { <option [value]="c[0]" [selected]="c[0] === f.cat">{{ c[1] }}</option> }
          </select>
        </label>
        <label class="field"><span>{{ w.state }}</span>
          <select class="input" (change)="set('state', $any($event.target).value)" data-testid="mi-state">
            <option value="" [selected]="!f.state">{{ w.allStates }}</option>
            @for (s of states; track s[0]) { <option [value]="s[0]" [selected]="s[0] === f.state">{{ s[1] }}</option> }
          </select>
        </label>
        @if (kinds().length || f.kind) {
          <label class="field"><span>{{ w.kind }}</span>
            <select class="input" (change)="set('kind', $any($event.target).value)" data-testid="mi-kind">
              <option value="" [selected]="!f.kind">{{ w.anyKind }}</option>
              @for (k of kinds(); track k[0]) { <option [value]="k[0]" [selected]="k[0] === f.kind">{{ k[1] }}</option> }
            </select>
          </label>
        }
        @if (makes().length || f.make) {
          <label class="field"><span>{{ w.make }}</span>
            <select class="input" (change)="set('make', $any($event.target).value)" data-testid="mi-make">
              <option value="" [selected]="!f.make">{{ w.anyMake }}</option>
              @for (m of makes(); track m[0]) { <option [value]="m[0]" [selected]="m[0] === f.make">{{ m[1] }}</option> }
            </select>
          </label>
        }
        @if (f.make) {
          <label class="field"><span>{{ w.model }}</span>
            <select class="input" (change)="set('model', $any($event.target).value)" data-testid="mi-model">
              <option value="" [selected]="!f.model">{{ w.anyModel }}</option>
              @for (m of models(); track m[0]) { <option [value]="m[0]" [selected]="m[0] === f.model">{{ m[1] }}</option> }
            </select>
          </label>
        }
        @if (ages().length || f.age != null) {
          <label class="field"><span>{{ w.age }}</span>
            <select class="input" (change)="set('age', $any($event.target).value)" data-testid="mi-age">
              <option value="" [selected]="f.age == null">{{ w.anyAge }}</option>
              @for (a of ages(); track a[0]) { <option [value]="a[0]" [selected]="+a[0] === f.age">{{ a[1] }}</option> }
            </select>
          </label>
        }
        @if (fuels().length || f.fuel) {
          <label class="field"><span>{{ w.fuel }}</span>
            <select class="input" (change)="set('fuel', $any($event.target).value)" data-testid="mi-fuel">
              <option value="" [selected]="!f.fuel">{{ w.anyFuel }}</option>
              @for (x of fuels(); track x[0]) { <option [value]="x[0]" [selected]="x[0] === f.fuel">{{ x[1] }}</option> }
            </select>
          </label>
        }
        <label class="field"><span>{{ w.seller }}</span>
          <select class="input" (change)="set('seller', $any($event.target).value)" data-testid="mi-seller">
            @for (x of sellers; track x[0]) { <option [value]="x[0]" [selected]="x[0] === f.seller">{{ x[1] }}</option> }
          </select>
        </label>
        <label class="field"><span>{{ w.months }}</span>
          <select class="input" (change)="set('months', $any($event.target).value)" data-testid="mi-months">
            @for (k of monthChoices; track k) { <option [value]="k" [selected]="k === f.months">{{ w.monthsOf(k) }}</option> }
          </select>
        </label>
      </form>

      @if (!p.as_of) {
        <p class="muted" style="margin:0" data-testid="mi-none-yet">{{ w.noFigures }}</p>
      } @else {
        <p class="muted" style="margin:0" data-testid="mi-as-of">{{ w.asOf(p.as_of) }}</p>

        <section class="mi-section" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="mi-now-h" data-testid="mi-now">
          <h3 id="mi-now-h">{{ w.nowTitle }}</h3>
          <div class="kpis">
            @for (t of tiles(); track t.key) {
              <div class="kpi" [title]="t.hint" [attr.data-testid]="'mi-tile-' + t.key">
                <span class="l">{{ t.label }}</span>
                <span class="v">{{ t.value }}</span>
                <span class="mi-yours">{{ t.yours || '&nbsp;' }}</span>
              </div>
            }
          </div>
        </section>

        <section class="admin-card dl-card mi-section" aria-labelledby="mi-pace-h" data-testid="mi-pace">
          <h3 id="mi-pace-h">{{ w.paceTitle }}</h3>
          <p class="mi-pace">{{ pace() }}</p>
        </section>

        <section class="admin-card dl-card mi-section" aria-labelledby="mi-changes-h" data-testid="mi-changes">
          <h3 id="mi-changes-h">{{ w.changesTitle }}</h3>
          @if (!p.complete || !p.previous) { <p class="muted" style="margin:0">{{ w.changesWait }}</p> }
          @else if (!changes().length) { <p class="muted" style="margin:0">{{ w.changesNone }}</p> }
          @else { <ul class="mi-changes">@for (c of changes(); track c) { <li>{{ c }}</li> }</ul> }
        </section>

        <section class="admin-card dl-card mi-section" aria-labelledby="mi-tables-h" data-testid="mi-tables">
          <h3 id="mi-tables-h" class="sr-only">{{ w.tabsLabel }}</h3>
          <div class="seg" role="tablist" [attr.aria-label]="w.tabsLabel" style="align-self:flex-start">
            @for (t of tabs; track t) {
              <button type="button" role="tab" [id]="'mi-tab-' + t" [class.on]="t === tab()" [attr.aria-selected]="t === tab()" [attr.aria-controls]="'mi-panel'"
                (click)="tab.set(t)" [attr.data-testid]="'mi-tab-' + t">{{ w.tabs[t] }}</button>
            }
          </div>
          <div id="mi-panel" role="tabpanel" [attr.aria-labelledby]="'mi-tab-' + tab()" style="display:flex;flex-direction:column;gap:8px">
            <p class="muted" style="margin:0">{{ w.tabLedes[tab()] }}</p>
            <div class="dl-table-wrap">
              <table class="table dl-table mi-table" [attr.data-testid]="'mi-table-' + tab()">
                <thead><tr>
                  <th>{{ groupHead() }}</th><th class="n">{{ w.heads.forSale }}</th><th class="n">{{ w.heads.sold }}</th><th class="n">{{ w.heads.days }}</th>
                  <th class="n">{{ w.heads.supply }}</th>@if (tab() === 'sitting') {<th class="n">{{ w.heads.online }}</th>}<th class="n">{{ w.heads.price }}</th>
                  <th class="n">{{ w.heads.yours }}</th>
                </tr></thead>
                <tbody>
                  @for (g of rows(); track g.key) {
                    <tr [attr.data-testid]="'mi-row-' + tab() + '-' + g.key">
                      <td>
                        @if (canDrill()) { <button type="button" class="mi-name" (click)="drill(g)" [attr.aria-label]="drillLabel(g)">{{ name(g) }}</button> }
                        @else { <b>{{ name(g) }}</b> }
                      </td>
                      <td class="n">{{ count(g.for_sale) }}</td><td class="n">{{ count(g.sold) }}</td><td class="n">{{ days(g.days) }}</td>
                      <td class="n">{{ supply(g.supply, g.for_sale) }}</td>@if (tab() === 'sitting') {<td class="n">{{ days(g.online) }}</td>}
                      <td class="n">{{ price(g.price) }}</td><td class="n">{{ count(g.yours) }}</td>
                    </tr>
                  } @empty {
                    <tr><td [attr.colspan]="tab() === 'sitting' ? 8 : 7" class="muted">{{ w.tabNone[tab()] }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="mi-section" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="mi-months-h" data-testid="mi-months-charts">
          <h3 id="mi-months-h">{{ w.monthsTitle }}</h3>
          @if (soFar(); as s) { <p class="muted" style="margin:0" data-testid="mi-so-far">{{ s }}</p> }
          <div class="dash2">
            <div class="admin-card"><tb-trend-chart [title]="w.charts.forSale" [points]="points('for_sale')" fmt="count" unit="months" [total]="false" [empty]="w.chartsEmpty" testid="mi-chart-for-sale" /></div>
            <div class="admin-card"><tb-trend-chart [title]="w.charts.supply" [points]="points('supply')" fmt="days" unit="months" kind="line" [empty]="w.chartsEmpty" testid="mi-chart-supply" /></div>
            <div class="admin-card"><tb-trend-chart [title]="w.charts.sold" [points]="points('sold')" fmt="count" unit="months" [empty]="w.chartsEmpty" testid="mi-chart-sold" /></div>
            <div class="admin-card"><tb-trend-chart [title]="w.charts.days" [points]="points('days')" fmt="days" unit="months" kind="line" [empty]="w.chartsEmpty" testid="mi-chart-days" /></div>
            <div class="admin-card"><tb-trend-chart [title]="w.charts.online" [points]="points('online')" fmt="days" unit="months" kind="line" [empty]="w.chartsEmpty" testid="mi-chart-online" /></div>
            <div class="admin-card"><tb-trend-chart [title]="w.charts.price" [points]="points('price')" fmt="money" unit="months" kind="line" [total]="false" [empty]="w.chartsEmpty" testid="mi-chart-price" /></div>
            <div class="admin-card"><tb-trend-chart [title]="w.charts.yours" [points]="points('you_sold')" fmt="count" unit="months" [empty]="w.chartsEmpty" testid="mi-chart-yours" /></div>
          </div>
        </section>

        @for (b of parts(); track b.key) {
          <section class="admin-card dl-card mi-section" [attr.aria-labelledby]="'mi-' + b.key + '-h'" [attr.data-testid]="'mi-' + b.key">
            <h3 [id]="'mi-' + b.key + '-h'">{{ b.title }}</h3>
            <div class="dl-table-wrap">
              <table class="table dl-table mi-table">
                <thead><tr><th>{{ b.head }}</th><th class="n">{{ w.partHeads.forSale }}</th><th class="n">{{ w.partHeads.sold }}</th><th class="n">{{ w.partHeads.supply }}</th>
                  <th class="n">{{ w.partHeads.days }}</th><th class="n">{{ w.partHeads.price }}</th><th class="n">{{ w.partHeads.yours }}</th></tr></thead>
                <tbody>
                  @for (r of b.rows; track r.key) {
                    <tr [attr.data-testid]="'mi-' + b.key + '-' + r.key" [class.mi-on]="r.on">
                      <td>@if (r.on) {<b>{{ r.name }}</b>} @else {{{ r.name }}}</td><td class="n">{{ count(r.for_sale) }}</td><td class="n">{{ count(r.sold) }}</td>
                      <td class="n">{{ supply(r.supply, r.for_sale) }}</td><td class="n">{{ days(r.days) }}</td><td class="n">{{ price(r.price) }}</td><td class="n">{{ count(r.yours) }}</td>
                    </tr>
                  } @empty { <tr><td colspan="7" class="muted">{{ w.partNone }}</td></tr> }
                </tbody>
              </table>
            </div>
          </section>
        }

        <section class="admin-card dl-card mi-section" aria-labelledby="mi-how-h" data-testid="mi-how">
          <h3 id="mi-how-h">{{ w.howTitle }}</h3>
          <dl class="mi-how">@for (h of w.how; track h[0]) { <dt>{{ h[0] }}</dt><dd>{{ h[1] }}</dd> }</dl>
        </section>
        <a class="blue" [href]="sheet()" style="font-weight:700" data-testid="mi-csv">{{ w.download }}</a>
      }
    }
  `,
})
export class DealerInsightsPage {
  private readonly api = inject(Api);
  readonly data = inject(DealerData);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly w = MARKET_PAGE;
  readonly tabs = TABS;
  readonly states = INSIGHT_STATES;
  readonly sellers = INSIGHT_SELLERS;
  readonly monthChoices = INSIGHT_LIMITS.months;
  readonly page = signal<MarketInsights | null>(null);
  readonly failed = signal(false);
  readonly tab = signal<Tab>('selling');
  private asked = 0;
  private last: ParamMap | null = null;

  readonly owner = computed(() => this.data.access()?.role === 'owner');
  readonly cats = computed(() => {
    const p = this.page();
    const have = (p?.choices?.cats ?? []).map((c) => String(c.key));
    return insightCategories(Array.from(new Set([...have, ...(p?.mine ?? []), p?.filters?.cat ?? ''])).filter((c) => !!c), p?.mine ?? []);
  });
  readonly kinds = computed(() => (this.page()?.choices?.kinds ?? []).map((k) => [String(k.key), insightKind(this.page()!.filters!.cat, String(k.key))] as [string, string])
    .sort((a, b) => a[1].localeCompare(b[1])));
  readonly makes = computed(() => (this.page()?.choices?.makes ?? []).map((m) => [String(m.key), m.name || String(m.key)] as [string, string]));
  readonly models = computed(() => (this.page()?.choices?.models ?? []).map((m) => [String(m.key), m.name || String(m.key)] as [string, string]));
  readonly ages = computed(() => (this.page()?.choices?.ages ?? []).map((a) => [String(a.key), AGE_GROUPS.find(([k]) => k === Number(a.key))?.[1] ?? String(a.key)] as [string, string]));
  readonly fuels = computed(() => (this.page()?.choices?.fuels ?? []).map((x) => [String(x.key), insightFuel(String(x.key))] as [string, string]));

  /** the market now, beside the business's own */
  readonly tiles = computed(() => {
    const p = this.page(), now = p?.now, you = p?.you;
    if (!now || !you) return [];
    const yours = (mine: number, all: number) => (all > 0 && mine > 0 ? this.w.yoursOf(countText(mine), shareText(mine / all)) : this.w.yours(countText(mine)));
    return [
      { key: 'for-sale', label: this.w.forSale, hint: this.w.forSaleHint, value: countText(now.for_sale), yours: yours(you.for_sale, now.for_sale) },
      { key: 'sold', label: this.w.sold, hint: this.w.soldHint, value: countText(now.sold), yours: yours(you.sold, now.sold) },
      { key: 'days', label: this.w.days, hint: this.w.daysHint, value: daysText(now.days), yours: you.days != null ? this.w.yours(daysText(you.days)) : '' },
      { key: 'supply', label: this.w.supply, hint: this.w.supplyHint, value: supplyText(now.supply, now.for_sale), yours: '' },
      { key: 'online', label: this.w.online, hint: this.w.onlineHint, value: daysText(now.online), yours: you.online != null ? this.w.yours(daysText(you.online)) : '' },
      { key: 'price', label: this.w.price, hint: this.w.priceHint, value: priceText(now.price), yours: you.price != null ? this.w.yours(priceText(you.price)) : '' },
      { key: 'business', label: this.w.business, hint: this.w.businessHint, value: shareText(now.business_sold), yours: '' },
    ];
  });
  readonly pace = computed(() => paceLine(this.page()?.pace));
  readonly changes = computed(() => {
    const p = this.page();
    if (!p?.complete || !p.previous || !p.filters) return [];
    return (p.highlights ?? []).map((h) => highlightLine(h, p.by ?? 'model', p.filters!.cat, p.complete!, p.previous!));
  });
  readonly rows = computed(() => (this.page()?.[this.tab()] ?? []) as InsightGroup[]);
  readonly groupHead = computed(() => ({ model: this.w.heads.model, age: this.w.heads.age, kind: this.w.heads.kind })[this.page()?.by ?? 'model']);
  /** a model opens its age groups; an age group or a kind isn't drilled further */
  readonly canDrill = computed(() => this.page()?.by === 'model');
  /** the month going: its figures are so far */
  readonly soFar = computed(() => {
    const m = this.page()?.months ?? [];
    const last = m[m.length - 1];
    return last?.partial ? this.w.partial(monthName(last.month, true)) : null;
  });
  readonly parts = computed(() => {
    const p = this.page();
    if (!p?.filters) return [];
    const f = p.filters;
    const map = (rows: InsightPart[] | undefined, name: (k: string) => string, on: string) =>
      (rows ?? []).map((r) => ({ ...r, name: name(r.key), on: r.key === on }));
    return [
      { key: 'states', title: this.w.statesTitle, head: this.w.state, rows: map(p.states, insightState, f.state) },
      { key: 'kinds', title: this.w.kindsTitle, head: this.w.kind, rows: map(p.kinds, (k) => insightKind(f.cat, k), f.kind) },
      { key: 'fuels', title: this.w.fuelsTitle, head: this.w.fuel, rows: map(p.fuels, insightFuel, f.fuel) },
    ].filter((b) => b.rows.length || b.key === 'states');
  });
  readonly sheet = computed(() => {
    const p = this.page();
    const q = new URLSearchParams(p?.filters ? insightQuery(p.filters, p.store_state) : {});
    const s = q.toString();
    return `/api/dealer/insights.csv${s ? `?${s}` : ''}`;
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((m) => { this.last = m; void this.load(m); });
  }

  async load(m: ParamMap): Promise<void> {
    const mine = ++this.asked;
    this.failed.set(false);
    const q: Record<string, string> = {};
    for (const k of INSIGHT_KEYS) { const v = m.get(k); if (v != null) q[k] = v; }
    try {
      const p = await firstValueFrom(this.api.get<MarketInsights>('/api/dealer/insights', q));
      if (mine !== this.asked) return;
      this.page.set(p);
    } catch {
      if (mine === this.asked) this.failed.set(true);
    }
  }

  reload(): void { if (this.last) void this.load(this.last); }

  /** One filter changed: the address says what's asked now (and the dashboard's period stays). */
  set(key: InsightKey, value: string): void {
    const p = this.page();
    if (!p?.filters) return;
    const f = changeFilter(p.filters, key, value);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { days: this.data.days(), ...insightQuery(f, p.store_state) } });
  }

  /** A model's own figures, by age group. */
  drill(g: InsightGroup): void {
    const p = this.page();
    if (!p?.filters || !g.make || !g.model) return;
    const f = { ...p.filters, make: g.make, model: g.model };
    void this.router.navigate([], { relativeTo: this.route, queryParams: { days: this.data.days(), ...insightQuery(f, p.store_state) } });
  }

  name(g: InsightGroup): string { return groupName(g, this.page()?.by ?? 'model', this.page()?.filters?.cat ?? ''); }
  drillLabel(g: InsightGroup): string { return this.w.drill(this.name(g)); }
  points(k: keyof Pick<InsightMonth, 'for_sale' | 'supply' | 'sold' | 'days' | 'online' | 'price' | 'you_sold'>): TrendPoint[] {
    return (this.page()?.months ?? []).filter((m) => m[k] != null).map((m) => ({ day: m.month, value: Number(m[k]) }));
  }
  count(v: number | null | undefined): string { return countText(v); }
  days(v: number | null | undefined): string { return daysText(v); }
  supply(v: number | null | undefined, forSale: number): string { return supplyText(v, forSale); }
  price(v: number | null | undefined): string { return priceText(v); }
}
