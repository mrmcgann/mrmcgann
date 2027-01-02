import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, map, of, switchMap } from 'rxjs';
import { STATE_NAMES, modelsFor } from '@/lib/vehicles';
import { MARKET_FOR_SALE_NOTE, MARKET_SOLD_NOTE } from '@/lib/marketplace';
import { MAKE_PAGE, MAKES_PAGE } from '@/lib/pageWords';
import { makeFromSlug, makeIndexable, makeName, makePath, marketMakeGroups, modelFromSlug } from '@/lib/makes';
import { searchHref, type Facets } from '@/lib/search';
import { breadcrumbJsonLd, itemListJsonLd } from '@/lib/seo';
import { money } from '@/lib/format';
import { valueParamsFor } from '@/lib/carValue';
import { ARTICLES_ABOUT, sectionHref, type ArticleCard as Card } from '@/lib/articles';
import { makeSlug } from '@/lib/dealerMakes';
import { SHOWROOM_PAGE, fillShowroom, showroomHref } from '@/lib/newCars';
import { Api, type SearchResult } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { ArticleCard } from '../shared/article-card';
import { LotCard } from '../shared/lot-card';
import { FeedAd } from '../shared/feed-ad';
import { routeOf } from '../shared/links';
import { NotFoundBody } from './not-found';

/**
 * Browse by make (the first website's /makes, in the marketplace's words): each of the marketplace's categories that has
 * makes, with how many of each are for sale now (the search's own counts), linking to each make's page.
 */
@Component({
  selector: 'tb-makes-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
      <div style="display:flex;flex-direction:column;gap:12px;max-width:820px">
        <span class="eyebrow" style="color:var(--urgent)">{{ w.eyebrow }}</span>
        <h1 class="d2">{{ w.heading }}</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
      </div>
      @for (g of groups; track g.key) {
        <div style="display:flex;flex-direction:column;gap:12px" [attr.data-testid]="'makes-' + g.key">
          <h2 class="d3" style="font-size:30px"><a [routerLink]="['/for-sale', g.key]">{{ g.label }}</a></h2>
          <div class="pill-row">@for (m of g.makes; track m) { <a class="pill pill-soft" [routerLink]="path(m)">{{ m }}@if (counts()[m]; as n) { ({{ n }})}</a> }</div>
        </div>
      }
    </div>
  `,
})
export class MakesPage {
  readonly w = MAKES_PAGE;
  readonly groups = marketMakeGroups();
  readonly path = (m: string) => makePath(m);
  readonly counts = toSignal(inject(Api).extra<Facets>('/api/lots/facets').pipe(map((f) => f?.makes || {}), catchError(() => of({} as Record<string, number>))),
    { initialValue: {} as Record<string, number> });

  constructor() {
    pageMeta()({ title: MAKES_PAGE.title, description: MAKES_PAGE.description, path: '/makes' });
  }
}

interface Estimate { count: number; low?: number; mid?: number; high?: number }
interface Page { make: string | null; model: string | null; live: SearchResult | null; sold: SearchResult | null; est: Estimate | null; read: Card[] }

/**
 * A make's page, or a make and model's (the first website's /makes/[make] and /makes/[make]/[model], in the
 * marketplace's words): what's for sale now and what sold lately (from the search itself, nothing made up), the middle
 * half of recent sales on a model's page once there are three, the models and states to narrow it, and selling one. A
 * page with nothing on it is kept out of search engines; a make or model we don't know is not found.
 */
@Component({
  selector: 'tb-make-page',
  imports: [RouterLink, LotCard, FeedAd, ArticleCard, NotFoundBody],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (page(); as p) {
      @if (!p.make) {
        <tb-not-found-body />
      } @else {
        @let name = title();
        <div class="wrap" style="padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
          <div style="display:flex;flex-direction:column;gap:12px;max-width:820px">
            <nav aria-label="Breadcrumb" class="crumbs left">
              @for (c of crumbs(); track c[1]; let last = $last) {
                <span>@if (last) {{{ c[0] }}} @else {<a [routerLink]="c[1]">{{ c[0] }}</a><span aria-hidden="true"> › </span>}</span>
              }
            </nav>
            <h1 class="d2" data-testid="make-title">{{ w.title(name) }}.</h1>
            <p class="lede" style="margin:0" data-testid="make-lede">{{ w.lede(name, count()) }} {{ note }}</p>
            @if (range(); as r) { <div class="notice" data-testid="make-range">{{ r }}</div> }
            @if (!p.model && models().length) {
              <div class="pill-row" data-testid="make-models">@for (m of models(); track m[0]) { <a class="pill pill-soft" [routerLink]="path(p.make, m[0])">{{ m[0] }} ({{ m[1] }})</a> }</div>
            }
          </div>
          @if (live().length) {
            <h2 class="sr-only">Listings</h2>
            <div class="grid" data-testid="make-lots">@for (l of live(); track l.id) { <tb-lot-card [lot]="l" /><tb-feed-ad [i]="$index" [count]="$count" /> }</div>
          }
          <a class="btn btn-dark" style="align-self:center" [routerLink]="search().path" [queryParams]="search().query">{{ live().length ? w.searchAll(name) : w.searchSave(name) }}</a>
          @if (showroom(); as s) { <a class="blue" [routerLink]="s" style="font-weight:700;align-self:center" data-testid="make-showroom">{{ fill(showroomWords.fromMakes, { name }) }} ›</a> }
          @if (read().length) {
            <section style="display:flex;flex-direction:column;gap:18px" data-testid="make-read">
              <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 20px"><h2 class="d3" style="font-size:36px">{{ about.title }}</h2><a class="more" [routerLink]="reviews" [queryParams]="readQuery()">{{ about.all }} ›</a></div>
              <div class="grid" style="gap:34px 24px">@for (a of read(); track a.id) { <tb-article-card [card]="a" /> }</div>
            </section>
          }
          @if (sold().length) {
            <section style="display:flex;flex-direction:column;gap:14px" data-testid="make-sold">
              <h2 class="d3" style="font-size:36px">{{ w.sold(name) }}</h2>
              <div class="rows">
                @for (l of sold(); track l.id) {
                  <div><a class="blue" [routerLink]="['/lot', l.id]">{{ l.title }}</a><b>{{ money(l.sold_price) }}<span class="muted" style="font-weight:500">@if (l.state) { · {{ l.state }}}@if (l.ends_at) { · {{ day(l.ends_at) }}}</span></b></div>
                }
              </div>
              <p class="hint" style="margin:0">{{ soldNote }}</p>
            </section>
          }
          @if ((p.model || !models().length) && others().length) {
            <section style="display:flex;flex-direction:column;gap:12px" data-testid="make-others">
              <h2 class="d3" style="font-size:30px">{{ w.models(p.make) }}</h2>
              <div class="pill-row">@for (m of others(); track m) { <a class="pill pill-soft" [routerLink]="path(p.make, m)">{{ m }}</a> }</div>
            </section>
          }
          @if (states().length) {
            <section style="display:flex;flex-direction:column;gap:12px" data-testid="make-states">
              <h2 class="d3" style="font-size:30px">{{ w.byState(name) }}</h2>
              <div class="pill-row">@for (s of states(); track s.code) { <a class="pill pill-soft" [routerLink]="s.route.path" [queryParams]="s.route.query">{{ s.name }} ({{ s.n }})</a> }</div>
            </section>
          }
          <section style="display:flex;flex-direction:column;gap:10px;max-width:820px">
            <h2 class="d3" style="font-size:30px">{{ w.sellTitle(name) }}</h2>
            <p class="muted" style="margin:0">{{ w.sell }} <a class="blue" routerLink="/sell" style="font-weight:700">{{ w.sellLink }}</a></p>
            @if (worth(); as q) { <a class="blue" routerLink="/value-my-car" [queryParams]="q" style="font-weight:700;align-self:flex-start" data-testid="make-value">{{ w.value(name) }}</a> }
          </section>
        </div>
      }
    }
  `,
})
export class MakePage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  readonly w = MAKE_PAGE;
  readonly note = MARKET_FOR_SALE_NOTE;
  readonly soldNote = MARKET_SOLD_NOTE;
  readonly money = money;
  readonly path = (make: string, model?: string | null) => makePath(make, model);
  private readonly params = inject(ActivatedRoute).paramMap;

  readonly page = toSignal<Page | null>(this.params.pipe(
    map((p) => {
      const make = makeFromSlug(String(p.get('make') || ''));
      return { make, model: make && p.has('model') ? modelFromSlug(make, String(p.get('model'))) : null, asked: p.has('model') };
    }),
    switchMap(({ make, model, asked }) => {
      if (!make || (asked && !model)) {
        if (this.response) this.response.status = 404;
        this.setMeta({ title: 'Page not found', noindex: true });
        return of<Page>({ make: null, model: null, live: null, sold: null, est: null, read: [] });
      }
      const f: Record<string, string> = { make, ...(model ? { model } : {}) };
      return combineLatest([
        this.api.search(f),
        this.api.search({ ...f, view: 'closed', facets: '0' }, true).pipe(catchError(() => of(null))),
        model ? this.api.extra<Estimate>('/api/estimate', { make, model }).pipe(catchError(() => of({ count: 0 }))) : of(null),
        this.site.config.reading ? this.api.extra<{ items: Card[] }>('/api/articles/list', { make: makeSlug(make), ...(model ? { model: makeSlug(model) } : {}) }).pipe(map((r) => r.items.slice(0, 4)), catchError(() => of([]))) : of([]),
      ]).pipe(map(([live, sold, est, read]) => {
        const page: Page = { make, model, live, sold, est, read };
        this.describe(page);
        return page;
      }), catchError(() => of(null)));
    }),
  ), { initialValue: null });

  /** what there is to read about it, and its page in the showroom while there's a new one or a demonstrator here (migration 168) */
  readonly about = ARTICLES_ABOUT;
  readonly reviews = sectionHref('reviews');
  readonly fill = fillShowroom;
  readonly showroomWords = SHOWROOM_PAGE;
  readonly read = computed(() => this.page()?.read ?? []);
  readonly readQuery = computed(() => { const p = this.page()!; return { make: makeSlug(p.make!), ...(p.model ? { model: makeSlug(p.model) } : {}) }; });
  readonly showroom = computed(() => {
    const p = this.page();
    return this.site.config.showroom?.show === 'ours' && p?.make && (p.live?.lots ?? []).some((l) => l.category === 'cars' && (l.condition === 'new' || l.condition === 'demo')) ? showroomHref(makeSlug(p.make), p.model ? makeSlug(p.model) : null) : null;
  });
  readonly title = computed(() => { const p = this.page(); return p?.make ? makeName(p.make, p.model) : ''; });
  readonly live = computed(() => (this.page()?.live?.lots || []).slice(0, 24));
  /** how many are for sale: the search's first page, and "48+" past it */
  readonly count = computed(() => { const r = this.page()?.live; return r ? r.lots.length + (r.hasMore ? 1 : 0) : 0; });
  readonly sold = computed(() => (this.page()?.sold?.lots || []).filter((l) => l.status === 'sold' && l.sold_price).slice(0, 12));
  readonly range = computed(() => {
    const e = this.page()?.est;
    return e && e.count >= 3 && e.low && e.mid && e.high ? MAKE_PAGE.range(this.title(), money(e.low), money(e.high), money(e.mid), e.count) : null;
  });
  /** the make's models with something for sale, most first (the search counts them as "Make|Model") */
  readonly models = computed(() => {
    const make = this.page()?.make;
    return Object.entries(this.page()?.live?.facets?.models || {}).filter(([k]) => k.startsWith(`${make}|`)).map(([k, n]) => [k.slice(String(make).length + 1), n] as [string, number])
      .filter(([m]) => modelsFor(make).includes(m)).sort((a, b) => b[1] - a[1]).slice(0, 16);
  });
  /** the make's other models we know, with nothing for sale */
  readonly others = computed(() => {
    const p = this.page();
    const live = new Set(this.models().map(([m]) => m));
    return modelsFor(p?.make).filter((m) => !live.has(m) && m !== p?.model).slice(0, 12);
  });
  readonly states = computed(() => {
    const p = this.page()!;
    return Object.entries(p.live?.facets?.states || {}).sort((a, b) => b[1] - a[1]).map(([code, n]) => ({
      code, n, name: STATE_NAMES[code] || code, route: routeOf(searchHref({ make: p.make!, ...(p.model ? { model: p.model } : {}), state: code })),
    }));
  });
  /** Value my car for this model, while it's in the menus (migration 161) */
  readonly worth = computed(() => { const p = this.page(); return this.site.config.value && p?.make && p.model ? valueParamsFor(p.make, p.model) : null; });
  readonly search = computed(() => { const p = this.page()!; return routeOf(searchHref({ make: p.make!, ...(p.model ? { model: p.model } : {}) })); });
  readonly crumbs = computed((): [string, string][] => {
    const p = this.page();
    if (!p?.make) return [];
    return [[MAKE_PAGE.crumbs.home, '/'], [MAKE_PAGE.crumbs.makes, '/makes'], [p.make, makePath(p.make)], ...(p.model ? [[p.model, makePath(p.make, p.model)] as [string, string]] : [])];
  });

  day(iso: string): string {
    return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Brisbane' });
  }

  /** The title, description, address and structured data: a page with nothing on it isn't for search engines. */
  private describe(p: Page): void {
    const name = makeName(p.make!, p.model);
    const live = p.live?.lots || [];
    const sold = p.sold?.lots || [];
    const e = p.est;
    const origin = this.site.config.publicOrigin;
    const path = makePath(p.make!, p.model);
    const crumbs: [string, string][] = [[MAKE_PAGE.crumbs.home, '/'], [MAKE_PAGE.crumbs.makes, '/makes'], [p.make!, makePath(p.make!)], ...(p.model ? [[p.model, path] as [string, string]] : [])];
    this.setMeta({
      title: MAKE_PAGE.title(name),
      description: MAKE_PAGE.description(name, live.length + (p.live?.hasMore ? 1 : 0), e && e.count >= 3 && e.low && e.high ? MAKE_PAGE.rangeShort(money(e.low), money(e.high)) : null),
      path,
      noindex: !makeIndexable(live.length, sold),
      data: [breadcrumbJsonLd(crumbs, origin), ...(live.length ? [itemListJsonLd(live, origin)] : [])],
    });
  }
}
