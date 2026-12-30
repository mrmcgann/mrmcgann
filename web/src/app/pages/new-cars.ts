import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import { ARTICLES_ABOUT, articleDay, sectionHref, type ArticleCard as Card } from '@/lib/articles';
import type { VehicleType } from '@/lib/categories';
import { directoryHref } from '@/lib/dealerDirectory';
import { KIND_ART } from '@/lib/listItem';
import {
  SHOWROOM, SHOWROOM_PAGE, fillShowroom, fromLine, hereLine, modelCount, showroomHref, versionNote, versionRows, type NewCarVersions, type ShowroomMake, type ShowroomModel,
} from '@/lib/newCars';
import { searchHref } from '@/lib/search';
import { breadcrumbJsonLd, itemListJsonLd } from '@/lib/seo';
import type { ListLot } from '@/lib/cardFields';
import { STATE_NAMES, kindLabel } from '@/lib/vehicles';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { ArticleCard } from '../shared/article-card';
import { CarArt } from '../shared/car-art';
import { LotCard } from '../shared/lot-card';
import { Photo } from '../shared/photo';
import { routeOf } from '../shared/links';

const FLAVOURS = ['tangerine', 'sky', 'lime', 'sun', 'mint', 'coral', 'lilac', 'berry'];
const SORRY = "We couldn't load this just now. Refresh to try again.";
const SHARED = `
  .nc{padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:clamp(40px,5vw,64px)}
  .nc-top{display:flex;flex-direction:column;gap:14px;max-width:820px}
  .nc-sec{padding:0;display:flex;flex-direction:column;gap:20px}
  .nc-sec h2{margin:0;font-size:clamp(28px,3.4vw,40px)}
  .nc-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 20px}
  .nc-count{font-size:19px;font-weight:800;letter-spacing:-0.02em}
`;

interface DealerRow { slug: string; name: string; logo_url: string | null; colour: string; suburb: string | null; state: string | null }
interface Beside { make: string; used: number; dealers: { total: number; items: DealerRow[] }; articles: Card[] }
interface HomeDoc { makes: ShowroomMake[]; new: number; demo: number; kinds: { kind: string; n: number }[]; latest: ListLot[] }
interface MakeDoc extends Beside { slug: string; new: number; demo: number; models: ShowroomModel[]; latest: ListLot[] }
interface ModelDoc extends Beside { make_slug: string; slug: string; model: string; new: number; demo: number; items: ListLot[]; versions?: NewCarVersions }

/** Beside a make's or model's new cars: who our team has checked is authorised to sell it (migration 111), what there is to read about it, and used ones. */
@Component({
  selector: 'tb-showroom-beside',
  imports: [RouterLink, ArticleCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:contents}
    ${SHARED}
    .nc-dealers{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:12px;margin:0;padding:0;list-style:none}
    .nc-dealers a{display:flex;align-items:center;gap:14px;padding:14px;border-radius:22px;background:var(--panel);color:var(--ink);text-decoration:none;height:100%;box-sizing:border-box}
    .nc-dealers a:hover b{text-decoration:underline;text-underline-offset:3px}
    .nc-logo{flex:0 0 52px;height:52px;border-radius:15px;display:grid;place-items:center;font-weight:800;font-size:21px;overflow:hidden}
    .nc-logo img{width:52px;height:52px;object-fit:contain;background:#FFFFFF}
    .nc-dealers span{min-width:0;overflow-wrap:anywhere}
    .nc-read{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:34px 24px}
  `,
  template: `
    @let d = doc();
    @if (d.dealers.items.length) {
      <section class="nc-sec" data-testid="showroom-dealers">
        <div class="nc-head"><h2 class="d3">{{ fill(w.dealers, { make: d.make }) }}</h2>
          @if (d.dealers.total > d.dealers.items.length) { <a class="more" [routerLink]="dealersAll()">{{ fill(w.dealersAll, { make: d.make }) }} ›</a> }</div>
        <p class="muted" style="margin:-8px 0 0">{{ fill(w.dealersNote, { make: d.make }) }}</p>
        <ul class="nc-dealers">
          @for (x of d.dealers.items; track x.slug) {
            <li><a [routerLink]="['/stores', x.slug]" [attr.data-testid]="'showroom-dealer-' + x.slug">
              <span class="nc-logo" [style.background]="x.logo_url ? '#FFFFFF' : x.colour" aria-hidden="true">@if (x.logo_url) { <img [src]="x.logo_url" alt="" loading="lazy" /> } @else { {{ x.name.slice(0, 1).toUpperCase() }} }</span>
              <span><b>{{ x.name }}</b>@if (x.suburb || x.state) { <br /><span class="muted">{{ x.suburb }}@if (x.suburb && x.state) {, }{{ x.state }}</span> }</span>
            </a></li>
          }
        </ul>
      </section>
    }
    @if (d.articles.length) {
      <section class="nc-sec" data-testid="showroom-articles">
        <div class="nc-head"><h2 class="d3">{{ about.title }}</h2><a class="more" [routerLink]="reviews" [queryParams]="{ make: slug() }">{{ about.all }} ›</a></div>
        <div class="nc-read">@for (a of d.articles; track a.id) { <tb-article-card [card]="a" /> }</div>
      </section>
    }
    @if (d.used > 0) {
      <p style="margin:0"><a class="blue" [routerLink]="usedAt().path" [queryParams]="usedAt().query" style="font-weight:700;font-size:18px" data-testid="showroom-used">{{ fill(w.used, { name: name() }) }} ({{ d.used.toLocaleString('en-AU') }}) ›</a></p>
    }
  `,
})
export class ShowroomBeside {
  readonly doc = input.required<Beside>();
  readonly slug = input.required<string>();
  readonly model = input<string | null>(null);
  readonly w = SHOWROOM_PAGE;
  readonly about = ARTICLES_ABOUT;
  readonly fill = fillShowroom;
  readonly reviews = sectionHref('reviews');
  readonly name = computed(() => [this.doc().make, this.model()].filter(Boolean).join(' '));
  readonly dealersAll = computed(() => directoryHref({ make: this.slug() }));
  readonly usedAt = computed(() => routeOf(searchHref({ cat: 'cars', make: this.doc().make, ...(this.model() ? { model: this.model()! } : {}), cond: 'used' })));
}

/**
 * The New Car Showroom (migration 168): the makes there are new cars and demonstrators of, new ones by type, and what's just
 * been listed. While our team sends people to a partner's showroom instead, it says whose and opens it.
 */
@Component({
  selector: 'tb-new-cars-page',
  imports: [RouterLink, LotCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    ${SHARED}
    .nc-makes{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:12px;margin:0;padding:0;list-style:none}
    .nc-makes a{display:flex;flex-direction:column;gap:3px;padding:18px 20px;border-radius:22px;background:var(--panel);color:var(--ink);text-decoration:none;height:100%;box-sizing:border-box}
    .nc-makes a:hover b{text-decoration:underline;text-underline-offset:3px}
    .nc-makes b{font-size:21px;letter-spacing:-0.025em}
    .nc-makes span{font-size:14px;color:var(--ink2)}
  `,
  template: `
    <div class="wrap nc">
      <div class="nc-top">
        <h1 class="d2">{{ w.title }}.</h1>
        @if (partner; as p) {
          <p class="lede" style="margin:0" data-testid="showroom-partner">{{ fill(w.partnerLede, { name: p.name }) }}</p>
          <a class="btn btn-dark" style="align-self:flex-start" [href]="p.url" target="_blank" rel="noopener noreferrer">{{ fill(w.partnerGo, { name: p.name }) }}</a>
        } @else { <p class="lede" style="margin:0">{{ w.lede }}</p> }
        <a class="blue" [routerLink]="about.path" [fragment]="about.fragment" style="font-weight:700;align-self:flex-start">{{ w.about }} ›</a>
      </div>
      @if (doc(); as d) {
        @if (d.makes.length) {
          <section class="nc-sec" aria-labelledby="nc-makes" data-testid="showroom-makes">
            <div class="nc-head"><h2 class="d3" id="nc-makes">{{ w.makes }}</h2>@if (d.new || d.demo) { <span class="nc-count" data-testid="showroom-count">{{ here(d) }}</span> }</div>
            <ul class="nc-makes">
              @for (m of d.makes; track m.slug) {
                <li><a [routerLink]="href(m.slug)" [attr.data-testid]="'showroom-make-' + m.slug"><b>{{ m.make }}</b><span>{{ models(m.models) }}</span><span>{{ here(m) }}</span></a></li>
              }
            </ul>
          </section>
          @if (d.kinds.length > 1) {
            <section class="nc-sec" aria-labelledby="nc-kinds" data-testid="showroom-kinds">
              <h2 class="d3" id="nc-kinds">{{ w.kinds }}</h2>
              <div class="pill-row">@for (k of d.kinds; track k.kind) { <a class="pill pill-soft" routerLink="/auctions" [queryParams]="{ cat: 'cars', type: k.kind, cond: 'new' }">{{ kind(k.kind) }} ({{ k.n }})</a> }</div>
            </section>
          }
        } @else {
          <section class="nc-sec" data-testid="showroom-none">
            <p class="lede" style="margin:0"><b>{{ w.none }}</b> {{ w.noneLine }}</p>
            <a class="btn btn-soft" style="align-self:flex-start" routerLink="/auctions" [queryParams]="{ cat: 'cars', cond: 'new' }">{{ w.save }}</a>
          </section>
        }
        @if (d.latest.length) {
          <section class="nc-sec" aria-labelledby="nc-latest" data-testid="showroom-latest">
            <h2 class="d3" id="nc-latest">{{ w.latest }}</h2>
            <div class="grid">@for (l of d.latest; track l.id) { <tb-lot-card [lot]="l" /> }</div>
            <div class="pill-row" style="justify-content:center">
              @if (d.new) { <a class="btn btn-dark" routerLink="/auctions" [queryParams]="{ cat: 'cars', cond: 'new' }" data-testid="showroom-all-new">{{ w.allNew }}</a> }
              @if (d.demo) { <a class="btn btn-soft" routerLink="/auctions" [queryParams]="{ cat: 'cars', cond: 'demo' }" data-testid="showroom-all-demo">{{ w.allDemo }}</a> }
            </div>
          </section>
        }
      } @else if (failed()) { <div class="notice bad" role="alert">{{ sorry }}</div> }
    </div>
  `,
})
export class NewCarsPage {
  readonly w = SHOWROOM_PAGE;
  readonly sorry = SORRY;
  readonly fill = fillShowroom;
  readonly here = hereLine;
  readonly models = modelCount;
  readonly href = showroomHref;
  readonly about = routeOf(SHOWROOM_PAGE.aboutHref);
  private readonly state = inject(Site).config.showroom;
  readonly partner = this.state?.show === 'partner' ? this.state : null;
  private readonly setMeta = pageMeta();
  readonly failed = signal(false);
  readonly doc = toSignal<HomeDoc | null>(inject(Api).get<HomeDoc>('/api/new-cars').pipe(
    map((d) => { this.describe(d); return d; }), catchError(() => { this.failed.set(true); this.describe(null); return of(null); })), { initialValue: null });
  kind(k: string): string { return kindLabel('cars', k) || k; }
  private describe(d: HomeDoc | null) {
    // while it's a partner's, or there's nothing in it, it isn't for search engines
    this.setMeta({ title: SHOWROOM_PAGE.title, description: SHOWROOM_PAGE.description, path: SHOWROOM, noindex: !!this.partner || !d?.makes.length });
  }
}

/** One make in the showroom: its models, what's just been listed, and what's beside it. */
@Component({
  selector: 'tb-new-make-page',
  imports: [RouterLink, LotCard, CarArt, Photo, ShowroomBeside],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    ${SHARED}
    .nc-models{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:30px 24px;margin:0;padding:0;list-style:none}
    .nc-models a{display:flex;flex-direction:column;gap:12px;color:var(--ink);text-decoration:none}
    .nc-pic{position:relative;display:block;aspect-ratio:16/10;border-radius:24px;overflow:hidden}
    .nc-pic.has{background:var(--panel)}
    .nc-pic img{display:block;width:100%;height:100%;object-fit:cover}
    .nc-m{display:flex;flex-direction:column;gap:2px;padding-inline:4px}
    .nc-m b{font-size:21px;letter-spacing:-0.025em}
    .nc-models a:hover .nc-m b{text-decoration:underline;text-underline-offset:3px}
    .nc-m span{font-size:15px;color:var(--ink2)}
    .nc-m .p{font-weight:700;color:var(--ink)}
  `,
  template: `
    @if (doc(); as d) {
      <div class="wrap nc">
        <div class="nc-top">
          <nav aria-label="Breadcrumb" class="crumbs left"><span><a routerLink="/">Home</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span><a [routerLink]="root">{{ w.title }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span>{{ d.make }}</span></nav>
          <h1 class="d2" data-testid="showroom-title">{{ fill(w.makeTitle, { make: d.make }) }}.</h1>
          <p class="lede" style="margin:0">{{ fill(w.makeLede, { make: d.make }) }}</p>
          <span class="nc-count" data-testid="showroom-count">{{ here(d) }}</span>
        </div>
        <section class="nc-sec" aria-labelledby="nc-models" data-testid="showroom-models">
          <h2 class="d3" id="nc-models">{{ w.models }}</h2>
          <ul class="nc-models">
            @for (m of d.models; track m.slug; let i = $index) {
              <li><a [routerLink]="href(d.slug, m.slug)" [attr.data-testid]="'showroom-model-' + m.slug">
                <span [class]="m.picture_url ? 'nc-pic has' : 'nc-pic stage bg-' + flavour(i)" aria-hidden="true">
                  @if (m.picture_url) { <img [tbPhoto]="m.picture_url" photoSizes="auto, (min-width: 1000px) 320px, (min-width: 640px) 46vw, 94vw" alt="" loading="lazy" decoding="async" /> } @else { <tb-car-art [type]="art(m.kind)" /> }
                </span>
                <span class="nc-m"><b>{{ m.model }}</b><span>{{ here(m) }}</span>@if (from(m); as f) { <span class="p">{{ f }}</span> }</span>
              </a></li>
            }
          </ul>
        </section>
        @if (d.latest.length) {
          <section class="nc-sec" aria-labelledby="nc-latest" data-testid="showroom-latest">
            <h2 class="d3" id="nc-latest">{{ w.latest }}</h2>
            <div class="grid">@for (l of d.latest; track l.id) { <tb-lot-card [lot]="l" /> }</div>
          </section>
        }
        <tb-showroom-beside [doc]="d" [slug]="d.slug" />
      </div>
    } @else if (missing()) {
      <div class="wrap nc"><div class="nc-top" data-testid="showroom-missing"><h1 class="d3">{{ w.missing }}</h1><p class="lede" style="margin:0"><a class="blue" [routerLink]="root" style="font-weight:700">{{ w.missingBack }} ›</a></p></div></div>
    } @else if (failed()) { <div class="wrap nc"><div class="notice bad" role="alert">{{ sorry }}</div></div> }
  `,
})
export class NewMakePage {
  readonly w = SHOWROOM_PAGE;
  readonly root = SHOWROOM;
  readonly sorry = SORRY;
  readonly fill = fillShowroom;
  readonly here = hereLine;
  readonly from = fromLine;
  readonly href = showroomHref;
  private readonly site = inject(Site).config;
  private readonly api = inject(Api);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  private readonly got = toSignal<{ d: MakeDoc | null; missing: boolean } | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => String(p.get('make') || '')),
    switchMap((make) => (NAMED.test(make) ? this.api.get<MakeDoc | null>(`/api/new-cars/${make}`) : of<MakeDoc | null>(null)).pipe(
      map((d) => {
        if (!d) return gone(this.response, this.setMeta);
        const title = fillShowroom(SHOWROOM_PAGE.makeTitle, { make: d.make }), origin = this.site.publicOrigin;
        this.setMeta({ title, description: fillShowroom(SHOWROOM_PAGE.makeLede, { make: d.make }), path: showroomHref(d.slug), noindex: this.site.showroom?.show !== 'ours',
          data: [breadcrumbJsonLd([['Home', '/'], [SHOWROOM_PAGE.title, SHOWROOM], [d.make, showroomHref(d.slug)]], origin), ...(d.latest.length ? [itemListJsonLd(d.latest, origin)] : [])] });
        return { d, missing: false };
      }),
      catchError((e: { status?: number }) => of(e?.status === 404 ? gone(this.response, this.setMeta) : { d: null, missing: false })),
    )),
  ), { initialValue: null });
  readonly doc = computed(() => this.got()?.d ?? null);
  readonly missing = computed(() => !!this.got()?.missing);
  readonly failed = computed(() => !!this.got() && !this.doc() && !this.missing());
  art(kind: string | undefined): VehicleType { return KIND_ART[kind ?? ''] ?? 'car'; }
  flavour(i: number): string { return FLAVOURS[i % FLAVOURS.length]; }
}

/** One model in the showroom: every one for sale here, cheapest first, then its versions and prices when a data company has them. */
@Component({
  selector: 'tb-new-model-page',
  imports: [RouterLink, LotCard, ShowroomBeside],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    ${SHARED}
    .nc-tab{overflow-x:auto;border:1px solid var(--line);border-radius:22px}
    .nc-tab table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.4}
    .nc-tab th,.nc-tab td{text-align:left;vertical-align:top;padding:12px 16px;border-bottom:1px solid var(--line);min-width:130px}
    .nc-tab thead th{background:var(--panel);font-size:16px}
    .nc-tab tbody th{position:sticky;left:0;background:var(--bg,#FFFFFF);font-weight:600;color:var(--ink2);min-width:120px}
    .nc-tab tr:last-child > *{border-bottom:0}
    .nc-tab .price td{font-size:18px;font-weight:800;letter-spacing:-0.02em}
  `,
  template: `
    @if (doc(); as d) {
      <div class="wrap nc">
        <div class="nc-top">
          <nav aria-label="Breadcrumb" class="crumbs left"><span><a routerLink="/">Home</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span><a [routerLink]="root">{{ w.title }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span><a [routerLink]="href(d.make_slug)">{{ d.make }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span>{{ d.model }}</span></nav>
          <h1 class="d2" data-testid="showroom-title">{{ fill(w.modelTitle, { name: name() }) }}.</h1>
          <p class="lede" style="margin:0">{{ fill(w.modelLede, { name: name() }) }}</p>
          <span class="nc-count" data-testid="showroom-count">{{ here(d) }}</span>
        </div>
        @if (d.items.length) {
          <section class="nc-sec" aria-labelledby="nc-items" data-testid="showroom-items">
            <h2 class="d3" id="nc-items">{{ w.forSale }}</h2>
            <div class="grid">@for (l of d.items; track l.id) { <tb-lot-card [lot]="l" /> }</div>
          </section>
        } @else {
          <section class="nc-sec" data-testid="showroom-none">
            <p class="lede" style="margin:0"><b>{{ w.none }}</b> {{ w.noneLine }}</p>
            <a class="btn btn-soft" style="align-self:flex-start" [routerLink]="search().path" [queryParams]="search().query">{{ w.save }}</a>
          </section>
        }
        @if (d.versions; as v) {
          <section class="nc-sec" aria-labelledby="nc-versions" data-testid="showroom-versions">
            <h2 class="d3" id="nc-versions">{{ w.versions }}</h2>
            <div class="nc-tab" tabindex="0" role="region" aria-labelledby="nc-versions"><table>
              <thead><tr><th scope="col">{{ w.version }}</th>@for (x of v.rows; track $index) { <th scope="col">{{ x.name }}</th> }</tr></thead>
              <tbody>@for (r of rows(); track r.key) { <tr [class.price]="r.key === 'price'"><th scope="row">{{ r.label }}</th>@for (c of r.cells; track $index) { <td>{{ c ?? '–' }}</td> }</tr> }</tbody>
            </table></div>
            <p class="hint" style="margin:0" data-testid="showroom-note">{{ note() }}</p>
          </section>
        }
        <tb-showroom-beside [doc]="d" [slug]="d.make_slug" [model]="d.model" />
      </div>
    } @else if (missing()) {
      <div class="wrap nc"><div class="nc-top" data-testid="showroom-missing"><h1 class="d3">{{ w.missing }}</h1><p class="lede" style="margin:0"><a class="blue" [routerLink]="root" style="font-weight:700">{{ w.missingBack }} ›</a></p></div></div>
    } @else if (failed()) { <div class="wrap nc"><div class="notice bad" role="alert">{{ sorry }}</div></div> }
  `,
})
export class NewModelPage {
  readonly w = SHOWROOM_PAGE;
  readonly root = SHOWROOM;
  readonly sorry = SORRY;
  readonly fill = fillShowroom;
  readonly here = hereLine;
  readonly href = showroomHref;
  private readonly site = inject(Site).config;
  private readonly api = inject(Api);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  private readonly got = toSignal<{ d: ModelDoc | null; missing: boolean } | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => [String(p.get('make') || ''), String(p.get('model') || '')]),
    switchMap(([make, model]) => (NAMED.test(make) && NAMED.test(model) ? this.api.get<ModelDoc | null>(`/api/new-cars/${make}/${model}`) : of<ModelDoc | null>(null)).pipe(
      map((d) => {
        if (!d) return gone(this.response, this.setMeta);
        const name = `${d.make} ${d.model}`, origin = this.site.publicOrigin, path = showroomHref(d.make_slug, d.slug);
        this.setMeta({ title: fillShowroom(SHOWROOM_PAGE.modelTitle, { name }), description: fillShowroom(SHOWROOM_PAGE.modelLede, { name }), path, noindex: this.site.showroom?.show !== 'ours',
          data: [breadcrumbJsonLd([['Home', '/'], [SHOWROOM_PAGE.title, SHOWROOM], [d.make, showroomHref(d.make_slug)], [d.model, path]], origin), ...(d.items.length ? [itemListJsonLd(d.items, origin)] : [])] });
        return { d, missing: false };
      }),
      catchError((e: { status?: number }) => of(e?.status === 404 ? gone(this.response, this.setMeta) : { d: null, missing: false })),
    )),
  ), { initialValue: null });
  readonly doc = computed(() => this.got()?.d ?? null);
  readonly missing = computed(() => !!this.got()?.missing);
  readonly failed = computed(() => !!this.got() && !this.doc() && !this.missing());
  readonly name = computed(() => { const d = this.doc(); return d ? `${d.make} ${d.model}` : ''; });
  readonly rows = computed(() => { const v = this.doc()?.versions; return v ? versionRows(v) : []; });
  readonly note = computed(() => { const v = this.doc()?.versions; return v ? versionNote(v, articleDay(v.at), v.state ? STATE_NAMES[v.state] ?? null : null) : ''; });
  readonly search = computed(() => { const d = this.doc(); return routeOf(searchHref(d ? { cat: 'cars', make: d.make, model: d.model, cond: 'new' } : { cat: 'cars', cond: 'new' })); });
}

const NAMED = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function gone(response: { status?: number } | null, setMeta: ReturnType<typeof pageMeta>): { d: null; missing: boolean } {
  if (response) response.status = 404;
  setMeta({ title: 'Page not found', noindex: true });
  return { d: null, missing: true };
}
