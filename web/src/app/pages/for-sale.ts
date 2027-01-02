import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, map, of, switchMap } from 'rxjs';
import { CAT, GOES_WITH, GOES_WITH_LEAD, STATE_NAMES, type CategoryKey } from '@/lib/vehicles';
import { MARKET_FOR_SALE, MARKET_FOR_SALE_NOTE, MARKET_SOLD_NOTE, forSaleTitle, marketForSaleDescription, marketForSaleLede } from '@/lib/marketplace';
import { FILTER_WORDS, searchHref } from '@/lib/search';
import { breadcrumbJsonLd, itemListJsonLd } from '@/lib/seo';
import { money } from '@/lib/format';
import { Api, type SearchResult } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { LotCard } from '../shared/lot-card';
import { routeOf } from '../shared/links';
import { NotFoundBody } from './not-found';
import { FeedAd } from '../shared/feed-ad';
import type { AdContext } from '@/lib/ads';

interface Page { cat: CategoryKey; state: string | null; live: SearchResult | null; sold: SearchResult | null }

/**
 * A category's page for search engines ("Utes & 4x4 for sale in Queensland", the first website's /for-sale/[cat] and
 * /for-sale/[cat]/[state]): what's for sale now and what sold lately, from the search API (the same listings and
 * counts the search shows), the makes and states to narrow it, and nothing made up. A page with nothing on it is kept
 * out of search engines; a category or state there isn't is not found.
 */
@Component({
  selector: 'tb-for-sale-page',
  imports: [RouterLink, LotCard, NotFoundBody, FeedAd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (page(); as p) {
      @if (!valid()) {
        <tb-not-found-body />
      } @else {
        @let c = category()!;
        <div class="wrap fsale">
          <div class="fsale-top">
            @if (p.state) {
              <span class="eyebrow" style="color:var(--urgent)"><a [routerLink]="['/for-sale', p.cat]">{{ c.label }}</a> · {{ where() }}</span>
            } @else {
              <span class="eyebrow" style="color:var(--urgent)">{{ words.eyebrow('Australia') }}</span>
            }
            <h1 class="d2" data-testid="forsale-title">{{ title() }}.</h1>
            <p class="lede" style="margin:0" data-testid="forsale-market">{{ lede() }} {{ note }}</p>
            @if (makes().length) {
              <div class="pill-row">@for (m of makes(); track m.name) { <a class="pill pill-soft" [routerLink]="m.route.path" [queryParams]="m.route.query">{{ m.name }} ({{ m.n }})</a> }</div>
            }
          </div>
          @if (live().length) {
            <!-- in the default order, which sellers can pay to be higher in (register section 119) -->
            <p class="muted" style="margin:0;font-size:14px" data-testid="paid-order">{{ filterWords.paid }} <a class="blue" style="font-weight:700" routerLink="/help" fragment="h-buying">{{ filterWords.paidHow }} ›</a></p>
            <h2 class="sr-only">Listings</h2>
            <div class="grid" data-testid="forsale-lots">@for (l of live(); track l.id) { <tb-lot-card [lot]="l" /><tb-feed-ad [i]="$index" [count]="$count" [ctx]="adCtx()" /> }</div>
          }
          <a class="btn btn-dark" style="align-self:center" [routerLink]="search().path" [queryParams]="search().query">{{ live().length ? words.searchAll(c.label.toLowerCase()) : words.searchSave }}</a>
          @if (sold().length) {
            <section class="fsale-sec" data-testid="forsale-sold">
              <h2 class="d3" style="font-size:36px">{{ words.sold(p.state ? where() : null) }}</h2>
              <div class="rows">
                @for (l of sold(); track l.id) {
                  <div><a class="blue" [routerLink]="['/lot', l.id]">{{ l.title }}</a><b>{{ money(l.sold_price) }}@if (l.ends_at) {<span class="muted" style="font-weight:500"> · {{ day(l.ends_at) }}</span>}</b></div>
                }
              </div>
              <p class="hint" style="margin:0">{{ soldNote }}</p>
            </section>
          }
          @if (goesWith().length) {
            <!-- what goes with it: a motorbike's parts and gear, a boat's parts (migration 155) -->
            <section class="fsale-sec" data-testid="forsale-also">
              <h2 class="d3" style="font-size:30px">{{ alsoLead }}.</h2>
              <div class="pill-row">@for (k of goesWith(); track k.key) { <a class="pill pill-soft" [routerLink]="['/for-sale', k.key]">{{ k.label }}</a> }</div>
            </section>
          }
          @if (!p.state && states().length) {
            <section class="fsale-sec" data-testid="forsale-states">
              <h2 class="d3" style="font-size:30px">{{ words.byState }}</h2>
              <div class="pill-row">@for (s of states(); track s.code) { <a class="pill pill-soft" [routerLink]="['/for-sale', p.cat, s.code.toLowerCase()]">{{ s.name }}@if (s.n) { ({{ s.n }})}</a> }</div>
            </section>
          }
        </div>
      }
    }
  `,
  styles: `
    .fsale{padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px}
    .fsale-top{display:flex;flex-direction:column;gap:12px;max-width:820px}
    .fsale-sec{display:flex;flex-direction:column;gap:14px}
  `,
})
export class ForSalePage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  readonly words = MARKET_FOR_SALE;
  readonly filterWords = FILTER_WORDS;
  readonly note = MARKET_FOR_SALE_NOTE;
  readonly soldNote = MARKET_SOLD_NOTE;
  readonly money = money;

  readonly page = toSignal<Page | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => ({ cat: String(p.get('cat') || ''), state: p.get('state') ? String(p.get('state')).toUpperCase() : null })),
    switchMap(({ cat, state }) => {
      if (!CAT[cat as CategoryKey] || (state !== null && !STATE_NAMES[state])) {
        if (this.response) this.response.status = 404;
        this.setMeta({ title: 'Page not found', noindex: true });
        return of<Page>({ cat: cat as CategoryKey, state, live: null, sold: null });
      }
      const f: Record<string, string> = { cat, ...(state ? { state } : {}) };
      return combineLatest([
        this.api.search(f),
        this.api.search({ ...f, view: 'closed', facets: '0' }, true).pipe(catchError(() => of(null))),
      ]).pipe(map(([live, sold]) => {
        const page: Page = { cat: cat as CategoryKey, state, live, sold };
        this.describe(page);
        return page;
      }), catchError(() => of(null)));
    }),
  ), { initialValue: null });

  readonly valid = computed(() => { const p = this.page(); return !!p && !!CAT[p.cat] && (p.state === null || !!STATE_NAMES[p.state]); });
  readonly category = computed(() => (this.page() ? CAT[this.page()!.cat] : null));
  readonly alsoLead = GOES_WITH_LEAD;
  readonly goesWith = computed(() => (GOES_WITH[this.page()?.cat as CategoryKey] ?? []).map((k) => CAT[k]));
  readonly where = computed(() => (this.page()?.state ? STATE_NAMES[this.page()!.state!] : 'Australia'));
  readonly title = computed(() => forSaleTitle(this.category()?.label || '', this.page()?.state ? this.where() : null));
  readonly live = computed(() => (this.page()?.live?.lots || []).slice(0, 24));
  /** how many are for sale: the search's first page, and "48+" past it, as the first website counts them */
  private readonly count = computed(() => { const r = this.page()?.live; return r ? r.lots.length + (r.hasMore ? 1 : 0) : 0; });
  readonly lede = computed(() => { const c = this.category()!; return marketForSaleLede(this.count(), c.one, c.label.toLowerCase(), this.where()); });
  readonly sold = computed(() => (this.page()?.sold?.lots || []).filter((l) => l.status === 'sold' && l.sold_price).slice(0, 8));
  readonly makes = computed(() => Object.entries(this.page()?.live?.facets?.makes || {}).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([name, n]) => ({ name, n, route: routeOf(searchHref({ cat: this.page()!.cat, make: name, ...(this.page()!.state ? { state: this.page()!.state! } : {}) })) })));
  readonly states = computed(() => {
    const counts = this.page()?.live?.facets?.states || {};
    return Object.keys(counts).length ? Object.keys(STATE_NAMES).map((code) => ({ code, name: STATE_NAMES[code], n: counts[code] || 0 })) : [];
  });
  readonly search = computed(() => { const p = this.page()!; return routeOf(searchHref({ cat: p.cat, ...(p.state ? { state: p.state } : {}) })); });
  /** what this page is about, as a campaign can be aimed at it: its category, and its state when it has one */
  readonly adCtx = computed((): AdContext => ({ cat: this.page()?.cat ?? null, state: this.page()?.state ?? null }));

  day(iso: string): string {
    return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Brisbane' });
  }

  /** The title, description, address and structured data: a page with nothing on it isn't for search engines. */
  private describe(p: Page): void {
    const c = CAT[p.cat];
    const where = p.state ? STATE_NAMES[p.state] : 'Australia';
    const path = p.state ? `/for-sale/${p.cat}/${p.state.toLowerCase()}` : `/for-sale/${p.cat}`;
    const live = p.live?.lots || [];
    const sold = (p.sold?.lots || []).filter((l) => l.status === 'sold' && l.sold_price);
    const origin = this.site.config.publicOrigin;
    const crumbs: [string, string][] = [['Home', '/'], [c.label, `/for-sale/${p.cat}`], ...(p.state ? [[where, path] as [string, string]] : [])];
    this.setMeta({
      title: forSaleTitle(c.label, p.state ? where : null), description: marketForSaleDescription(c.label, where), path,
      noindex: !live.length && !sold.length,
      data: [breadcrumbJsonLd(crumbs, origin), ...(live.length ? [itemListJsonLd(live, origin)] : [])],
    });
  }
}
