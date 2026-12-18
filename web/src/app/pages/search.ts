import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap, tap } from 'rxjs';
import { CAT, type CategoryKey } from '@/lib/vehicles';
import { MARKET_CATEGORIES } from '@/lib/marketplace';
import { FILTER_KEYS, SORTS, describeParts, type SearchFilters } from '@/lib/search';
import { MARKET_PAGE_META } from '@/lib/seo';
import { Api, type SearchResult } from '../core/api';
import { pageMeta } from '../core/meta';
import { LotCard } from '../shared/lot-card';
import { SearchBox } from '../shared/search-box';
import { SearchFilterPanel } from '../shared/search-filters';
import { count } from '../shared/links';
import { AdSlot, FeedAd } from '../shared/ad-slot';
import { Ads } from '../core/ads';

/**
 * Search results (/auctions), the Trade Me way: what you searched for, every category with its count, the filters you
 * chose as chips, the order, the listings (with our ad spots between them, and beside them on wide screens) and pages. Each exact search is cached at the edge for 15 seconds.
 */
@Component({
  selector: 'tb-search',
  imports: [RouterLink, LotCard, SearchBox, SearchFilterPanel, AdSlot, FeedAd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="srch-head">
        <h1 class="d3">{{ heading() }}</h1>
        <div style="width:min(720px,100%);margin:6px 0 14px"><tb-search-box [initial]="query()['q'] || ''" /></div>
        <nav class="srch-cats" aria-label="Categories">
          <a routerLink="/auctions" [queryParams]="without('cat', 'type')" [class.on]="!filters().cat">All @if (facets()?.cats; as c) {<small>{{ total(c) }}</small>}</a>
          @for (c of cats; track c.key) {
            <a routerLink="/auctions" [queryParams]="withCat(c.key)" [class.on]="filters().cat === c.key">{{ c.short || c.label }} @if (facets()?.cats; as fc) {<small>{{ count(fc[c.key]) }}</small>}</a>
          }
        </nav>
      </div>
      <div class="srch-grid" [class.with-rail]="rail()">
        <tb-search-filters [filters]="filters()" [facets]="facets()" (changed)="apply($event)" />
        <div style="min-width:0">
          <div class="srch-bar">
            <span class="count" aria-live="polite">{{ result() ? countLine() : 'Searching…' }}</span>
            @for (chip of chips(); track chip[0]) {
              <a class="active-chip" routerLink="/auctions" [queryParams]="without(chip[0])" [attr.aria-label]="'Remove ' + chip[1]">{{ chip[1] }}<span aria-hidden="true">×</span></a>
            }
            <div class="srch-sort">
              <button type="button" class="pill pill-dark filters-btn" style="height:42px" (click)="drawer.set(true)">Filters@if (chips().length) { ({{ chips().length }})}</button>
              <label class="sr-only" for="sort">Order</label>
              <select id="sort" class="input" style="height:42px;width:auto;font-weight:700;font-size:15px" [value]="filters().sort || 'featured'" (change)="sort($any($event.target).value)">
                @for (s of sorts; track s[0]) { <option [value]="s[0]">{{ s[1] }}</option> }
              </select>
            </div>
          </div>
          @if (failed()) { <div class="notice bad">We couldn't load listings just now. Refresh to try again.</div> }
          <div class="grid" [attr.aria-busy]="!result()">
            @if (result(); as r) {
              @for (l of r.lots; track l.id) { <tb-lot-card [lot]="l" /><tb-feed-ad [i]="$index" [count]="$count" /> }
            } @else if (!failed()) {
              @for (i of skeleton; track i) { <div class="card" style="min-height:360px;background:var(--panel);border-radius:32px"></div> }
            }
          </div>
          @if (result(); as r) {
            @if (!r.lots.length) {
              <div class="empty"><b>Nothing matches that yet.</b><span class="muted">Remove a filter, or try different words.</span></div>
            }
            @if (r.page > 1 || r.hasMore) {
              <nav class="pill-row" aria-label="Pages" style="justify-content:center;margin-top:40px">
                @if (r.page > 1) { <a class="btn btn-soft" routerLink="/auctions" [queryParams]="pageParams(r.page - 1)">‹ Previous</a> }
                <span class="muted" style="align-self:center">Page {{ r.page }}</span>
                @if (r.hasMore) { <a class="btn btn-soft" routerLink="/auctions" [queryParams]="pageParams(r.page + 1)">Next ›</a> }
              </nav>
            }
          }
        </div>
        @if (rail()) { <div class="srch-rail"><tb-ad-slot spot="rail" only="xwide" /></div> }
      </div>
    </div>
    @if (drawer()) {
      <div class="drawer" (click)="$event.target === $event.currentTarget && drawer.set(false)">
        <div class="in" role="dialog" aria-label="Filters">
          <div class="hd"><b style="font-size:20px">Filters</b><button class="pill pill-soft" (click)="drawer.set(false)">Close</button></div>
          <div class="bd"><tb-search-filters [filters]="filters()" [facets]="facets()" (changed)="apply($event)" /></div>
          <div class="ft">
            @if (chips().length) { <a class="btn btn-soft" style="flex:1" routerLink="/auctions">Clear all</a> }
            <button class="btn btn-blue" style="flex:2" (click)="drawer.set(false)">Show {{ countLine() || 'listings' }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class SearchPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  // every filtered search points search engines at the one search page (both websites: src/lib/seo.ts)
  private readonly setMeta = pageMeta();
  readonly count = count;
  readonly sorts = SORTS;
  readonly cats = (MARKET_CATEGORIES as readonly string[]).map((k) => CAT[k as CategoryKey]).filter(Boolean);
  readonly skeleton = [1, 2, 3, 4, 5, 6, 7, 8];
  readonly failed = signal(false);
  readonly drawer = signal(false);
  /** the rail beside the results on wide screens: the page makes room only while the spot has something to show */
  private readonly ads = inject(Ads);
  readonly rail = computed(() => this.ads.shows('rail'));

  /** the query as it is in the address bar (only the search's own keys, plus the page) */
  readonly query = toSignal(this.route.queryParamMap.pipe(map((m) => {
    const q: Record<string, string> = {};
    for (const k of [...FILTER_KEYS, 'page']) { const v = m.get(k); if (v) q[k] = v; }
    return q;
  })), { initialValue: {} as Record<string, string> });

  readonly result = toSignal<SearchResult | null>(this.route.queryParamMap.pipe(
    switchMap((m) => {
      const q: Record<string, string> = {};
      for (const k of [...FILTER_KEYS, 'page']) { const v = m.get(k); if (v) q[k] = v; }
      this.failed.set(false);
      return this.api.search(q).pipe(catchError(() => { this.failed.set(true); return of(null); }));
    }),
    tap((r) => this.setMeta({ title: r ? this.headingFor(r.filters) : MARKET_PAGE_META.search.title, description: MARKET_PAGE_META.search.description, path: MARKET_PAGE_META.search.path })),
  ), { initialValue: null });

  /** what the API understood (it reads plain words into filters), else what's in the address bar */
  readonly filters = computed<SearchFilters>(() => this.result()?.filters || (this.query() as SearchFilters));
  readonly facets = computed(() => this.result()?.facets || null);
  readonly heading = computed(() => this.headingFor(this.filters()));
  readonly chips = computed<[string, string][]>(() => {
    const f = this.filters();
    return (Object.keys(f) as (keyof SearchFilters)[]).filter((k) => !['cat', 'sort', 'view', 'q'].includes(k) && f[k])
      .map((k) => [k, describeParts({ [k]: f[k] } as SearchFilters)[0] || String(f[k])] as [string, string]).filter(([, l]) => !!l);
  });
  readonly countLine = computed(() => {
    const t = this.facets()?.total;
    return t == null ? '' : `${count(t)} ${t === 1 ? 'listing' : 'listings'}`;
  });

  /** The heading, the way Trade Me words it: the make and model, else the category, else what was searched for. */
  headingFor(f: SearchFilters): string {
    const c = f.cat ? CAT[f.cat as CategoryKey] : null;
    const mm = [f.make, f.model].filter(Boolean).join(' ');
    if (mm) return mm;
    if (f.q) return `Results for “${f.q}”`;
    if (c) return c.label;
    return f.sort === 'ending' ? 'Closing soon' : f.sort === 'newest' ? 'Just listed' : 'Everything for sale';
  }
  total(c: Record<string, number>) { return count(Object.values(c).reduce((a, b) => a + b, 0)); }
  /**
   * The search as filters, without some keys (and from the first page). Words someone typed are replaced by what the API
   * read them as ("HiLux under 30k" becomes make, model and a top price), so each chip and filter can be changed alone.
   */
  without(...keys: string[]) {
    const q: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.filters())) if (v) q[k] = String(v);
    for (const k of [...keys, 'page']) delete q[k];
    return q;
  }
  withCat(cat: string) { return { ...this.without('cat', 'type'), cat }; }
  pageParams(page: number) { return { ...this.query(), page: page > 1 ? String(page) : null }; }
  /** a filter changed: the new search, from the first page */
  apply(patch: SearchFilters) {
    const q: Record<string, string | null> = { ...this.without() };
    for (const [k, v] of Object.entries(patch)) q[k] = v ? String(v) : null;
    void this.router.navigate(['/auctions'], { queryParams: q });
  }
  sort(v: string) { void this.router.navigate(['/auctions'], { queryParams: { ...this.without('sort'), sort: v === 'featured' ? null : v } }); }
}
