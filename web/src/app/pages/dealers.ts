import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, map, of, switchMap } from 'rxjs';
import { DEALER_TYPES, DEALER_TYPE_ORDER, DIRECTORY_STATES, DIRECTORY_STATE_NAMES, DIRECTORY_WORDS, type DirectoryPlace, directoryDescription, directoryHref,
  directoryLede, directoryPlace, directoryTitle, foundLine, listingsLine, makeIn, phoneHref, placeIn, typeIn } from '@/lib/dealerDirectory';
import { kindsLine, makeOfSlug, type ShownMake } from '@/lib/dealerMakes';
import { storeAddress } from '@/lib/pageWords';
import { textOn } from '@/lib/stores';
import { breadcrumbJsonLd, businessListJsonLd } from '@/lib/seo';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { routeOf } from '../shared/links';
import { NotFoundBody } from './not-found';
import { Photo } from '../shared/photo';

/** A dealer as the directory lists it (GET /api/dealers: dealer_directory() with each logo's address). */
interface Dealer { slug: string; name: string; logo_url: string | null; colour: string; street: string | null; suburb: string | null; state: string | null;
  postcode: string | null; phone: string | null; listings: number;
  /** the makes our team has checked it's an authorised dealer for (migration 111) */
  makes?: ShownMake[] }
/** A page of the directory: on a make's page (migration 111), the make; on any, the makes there with how many dealers. */
interface Served { total: number; page: number; pages: number; per: number; dealers: Dealer[]; states: { state: string; dealers: number }[];
  towns: { slug: string; name: string; dealers: number }[]; types: { type: string; dealers: number }[]; town: { slug: string; name: string; dealers: number } | null;
  makes?: { slug: string; name: string; dealers: number }[]; make?: { slug: string; name: string; dealers: number } | null }
interface Shown { place: DirectoryPlace; q: string; page: number; data: Served | null; missing: boolean }
/** A link with how many: a place or a kind of dealer. */
interface Pick { label: string; href: { path: string; query: Record<string, string> | null } }

/**
 * The dealer directory (migration 110: /dealers, /dealers/qld, /dealers/qld/yatala, /dealers/boats, /dealers/qld/boats),
 * the reference site's Dealer Directory in Tyrebiter's design: every business with a store on show, A to Z, 24 a page, each
 * with its logo, address, phone and how many listings it has live; searched by state and by name (a plain form, so it
 * works before the page's script has loaded); the places, kinds and makes to narrow it. A make's dealers (migration 111:
 * /dealers/make/toyota, /dealers/make/toyota/qld) are those our team has checked on the maker's own dealer list, each
 * saying what for. Not found for a place, kind or make there isn't; a search, or a page with nobody on it, kept out of
 * search engines.
 */
@Component({
  selector: 'tb-dealers-page',
  imports: [RouterLink, NotFoundBody, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown(); as s) {
      @if (s.missing) {
        <tb-not-found-body />
      } @else {
        <div class="wrap dd">
          <div class="dd-top">
            @if (crumbs().length > 1) {
              <nav class="eyebrow dd-crumbs" aria-label="Where you are">
                @for (c of crumbs(); track c[1]; let last = $last) {
                  @if (last) { <span aria-current="page">{{ c[0] }}</span> } @else { <a [routerLink]="link(c[1]).path">{{ c[0] }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span> }
                }
              </nav>
            }
            <h1 class="d2" data-testid="dd-title">{{ title() }}.</h1>
            <p class="lede" style="margin:0">{{ lede() }}</p>
            <nav class="pill-row" aria-label="The directory">
              <a class="pill pill-dark" routerLink="/dealers">{{ w.allDealers }}</a>
              <a class="pill pill-soft" routerLink="/dealers/all-categories" data-testid="dd-types-link">{{ w.dealerTypes }}</a>
            </nav>
          </div>
          <form class="soft dd-search" action="/dealers" method="get" role="search" (submit)="search($event)" data-testid="dd-search">
            <label class="field"><span>{{ w.where }}</span>
              <select class="input" name="state" data-testid="dd-state">
                <option value="" [selected]="!s.place.state">{{ w.everywhere }}</option>
                @for (st of states; track st) { <option [value]="st" [selected]="s.place.state === st">{{ names[st] }}</option> }
              </select>
            </label>
            <label class="field"><span>{{ w.search }}</span><input class="input" type="search" name="q" maxlength="60" [value]="s.q" [placeholder]="w.searchHint" data-testid="dd-q" /></label>
            <button class="btn btn-dark" type="submit">{{ w.go }}</button>
          </form>
          @for (g of groups(); track g.title) {
            <div class="dd-group" [attr.data-testid]="'dd-' + g.id">
              <h2>{{ g.title }}</h2>
              <div class="pill-row">@for (p of g.picks; track p.label) { <a class="pill pill-soft" [routerLink]="p.href.path" [queryParams]="p.href.query">{{ p.label }}</a> }</div>
            </div>
          }
          @if (s.data; as d) {
            <p class="dd-found" data-testid="dd-found"><b>{{ found() }}</b>@if (d.total) {<span class="muted">&nbsp;· {{ w.note }}</span>}</p>
            @if (d.dealers.length) {
              <ol class="dd-list" data-testid="dd-list">
                @for (x of d.dealers; track x.slug) {
                  <li class="dd-row" [attr.data-testid]="'dd-' + x.slug">
                    <span class="dd-logo" [style.background]="x.colour" [style.color]="ink(x.colour)" aria-hidden="true">
                      @if (x.logo_url) { <img [tbPhoto]="x.logo_url" photoSizes="auto, 56px" alt="" width="56" height="56" loading="lazy" /> } @else { {{ x.name.charAt(0) }} }
                    </span>
                    <span class="dd-main">
                      <a class="dd-name" [routerLink]="['/stores', x.slug]">{{ x.name }}</a>
                      @if (authorised(x); as au) { <span class="dd-auth" [attr.data-testid]="'dd-auth-' + x.slug">{{ au }}</span> }
                      @if (address(x); as a) { <span>{{ a }}</span> }
                      @if (x.phone) { <a class="blue" [href]="tel(x.phone)" [attr.data-testid]="'dd-phone-' + x.slug">{{ x.phone }}</a> }
                    </span>
                    <a class="dd-count" [routerLink]="['/stores', x.slug]" fragment="listings" [attr.aria-label]="count(x.listings) + ': ' + x.name">{{ count(x.listings) }}</a>
                  </li>
                }
              </ol>
            } @else {
              <div class="empty" data-testid="dd-empty">
                @if (s.q) {
                  <b>{{ w.noMatch }}</b><a class="btn btn-soft" [routerLink]="link(here(1, '')).path">{{ w.showAll }}</a>
                } @else if (s.place.state || s.place.type || s.place.make) {
                  <b>{{ emptyHere() }}</b><a class="btn btn-soft" routerLink="/dealers">{{ w.showAll }}</a>
                } @else {
                  <b>{{ w.empty }}</b><a class="btn btn-blue" routerLink="/account/store">{{ w.openStore }}</a>
                }
              </div>
            }
            @if (d.pages > 1) {
              <nav class="pill-row dd-pages" [attr.aria-label]="w.pages" data-testid="dd-pages">
                @if (d.page > 1) { <a class="btn btn-soft" [routerLink]="link(here(d.page - 1)).path" [queryParams]="link(here(d.page - 1)).query" rel="prev">‹ {{ w.prev }}</a> }
                <span class="muted">{{ w.pageOf(d.page, d.pages) }}</span>
                @if (d.page < d.pages) { <a class="btn btn-soft" [routerLink]="link(here(d.page + 1)).path" [queryParams]="link(here(d.page + 1)).query" rel="next">{{ w.next }} ›</a> }
              </nav>
            }
          } @else {
            <div class="empty"><b>{{ w.failed }}</b></div>
          }
        </div>
      }
    }
  `,
  styles: `
    .dd{padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:24px}
    .dd-top{display:flex;flex-direction:column;gap:12px;max-width:820px}
    .dd-crumbs{color:var(--urgent);display:flex;flex-wrap:wrap}
    .dd-search{flex-direction:row;flex-wrap:wrap;align-items:flex-end;gap:14px;padding:20px}
    .dd-search .field{flex:1 1 220px;min-width:0}
    .dd-group{display:flex;flex-direction:column;gap:10px}
    .dd-group h2{margin:0;font-size:19px}
    .dd-found{margin:0}
    .dd-list{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
    .dd-row{display:flex;align-items:center;gap:16px;padding:16px 0;border-bottom:1px solid var(--line)}
    .dd-logo{flex:0 0 56px;height:56px;border-radius:16px;display:grid;place-items:center;font-weight:800;font-size:22px;overflow:hidden}
    .dd-logo img{width:56px;height:56px;object-fit:cover;background:#FFFFFF}
    .dd-main{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
    .dd-name{font-weight:800;font-size:18px;color:var(--ink);overflow-wrap:anywhere}
    .dd-auth{font-weight:700}
    .dd-count{font-weight:700;white-space:nowrap;color:var(--ink)}
    .dd-pages{justify-content:center;align-items:center}
    @media (max-width:560px){.dd-row{flex-wrap:wrap}.dd-count{margin-left:72px}}
  `,
})
export class DealersPage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  private readonly router = inject(Router);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  readonly w = DIRECTORY_WORDS;
  readonly states = DIRECTORY_STATES;
  readonly names = DIRECTORY_STATE_NAMES;
  readonly ink = textOn;
  readonly link = routeOf;
  readonly count = listingsLine;
  readonly tel = phoneHref;
  readonly address = storeAddress;

  private readonly route = inject(ActivatedRoute);
  readonly shown = toSignal<Shown | null>(combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(
    map(([p, qp]) => {
      const place = directoryPlace(p.get('a'), p.get('b'), p.get('make'), p.get('state'));
      // the plain form's state (/dealers?state=QLD), when it isn't in the address
      const asked = String(qp.get('state') || '').toUpperCase();
      const from = place && !place.state && !place.type && !place.make && DIRECTORY_STATES.includes(asked) ? { ...place, state: asked } : place;
      const pageText = qp.get('page');
      const page = pageText === null ? 1 : /^[0-9]{1,5}$/.test(pageText) ? Number(pageText) : 0;
      return { place: from, q: String(qp.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 60), page };
    }),
    switchMap(({ place, q, page }) => {
      if (!place || page < 1) return of(this.missing(place, q));
      const params: Record<string, string> = { page: String(page) };
      if (place.state) params['state'] = place.state;
      if (place.town) params['town'] = place.town;
      if (place.type) params['type'] = place.type;
      if (place.make) params['make'] = place.make;
      if (q) params['q'] = q;
      return this.api.get<Served>('/api/dealers', params).pipe(
        map((data): Shown => { const s = { place, q, page, data, missing: false }; this.describe(s); return s; }),
        catchError((e) => of(e?.status === 404 ? this.missing(place, q) : this.failed(place, q, page))),
      );
    }),
  ), { initialValue: null });

  private missing(place: DirectoryPlace | null, q: string): Shown {
    if (this.response) this.response.status = 404;
    this.setMeta({ title: 'Page not found', noindex: true });
    return { place: place || { state: null, town: null, type: null, make: null }, q, page: 1, data: null, missing: true };
  }
  private failed(place: DirectoryPlace, q: string, page: number): Shown {
    this.setMeta({ title: directoryTitle(place), noindex: true });
    return { place, q, page, data: null, missing: false };
  }

  private readonly townName = computed(() => this.shown()?.data?.town?.name || null);
  readonly title = computed(() => { const s = this.shown(); return s ? directoryTitle(s.place, this.townName()) : ''; });
  readonly lede = computed(() => { const s = this.shown(); return s ? directoryLede(s.place, this.townName()) : ''; });
  /** a place, kind or make with nobody in it yet: "No boat dealers in Queensland yet.", "No Toyota dealers in Tasmania yet." */
  readonly emptyHere = computed(() => {
    const p = this.shown()?.place;
    const who = p?.make ? DIRECTORY_WORDS.makeDealers(makeOfSlug(p.make) ?? p.make) : p?.type ? DEALER_TYPES[p.type].toLowerCase() : 'dealers';
    return DIRECTORY_WORDS.emptyHere(who, placeIn(p?.state));
  });
  readonly found = computed(() => foundLine(this.shown()?.data?.total || 0));

  /** Where the page is: the directory, then its state, then the suburb or kind. */
  readonly crumbs = computed((): [string, string][] => {
    const p = this.shown()?.place;
    if (!p) return [];
    const out: [string, string][] = [[DIRECTORY_WORDS.title, '/dealers']];
    if (p.state) out.push([DIRECTORY_STATE_NAMES[p.state], directoryHref({ state: p.state })]);
    if (p.town) out.push([this.townName() || p.town, directoryHref(p)]);
    if (p.type) out.push([DEALER_TYPES[p.type], directoryHref(p)]);
    if (p.make) out.push([DIRECTORY_WORDS.makeDealers(makeOfSlug(p.make) ?? p.make), directoryHref(p)]);
    return out;
  });

  /** On a make's page, what each dealer is checked for: "Authorised Toyota dealer: cars and buses". */
  authorised(x: Dealer): string | null {
    const make = this.shown()?.place.make;
    const m = make ? (x.makes ?? []).find((y) => y.slug === make) : null;
    return m ? DIRECTORY_WORDS.authorised(m.make, kindsLine(m.categories)) : null;
  }

  /** The page with a page number (and the search as it is, unless it's set). */
  here(page: number, q?: string): string {
    const s = this.shown()!;
    return directoryHref({ ...s.place, q: q === undefined ? s.q : q, page });
  }

  /** The places, kinds and makes to go on to: the states, the suburbs in a state, the kinds and makes there; on a make's
   *  page, its dealers' states and the other makes. */
  readonly groups = computed(() => {
    const s = this.shown(), d = s?.data;
    if (!s || !d) return [];
    const p = s.place;
    const pick = (label: string, n: number, href: string): Pick => ({ label: DIRECTORY_WORDS.count(label, n), href: routeOf(href) });
    const out: { id: string; title: string; picks: Pick[] }[] = [];
    // the makes there (each checked on the maker's own dealer list), the one shown left out
    const makes = (title: string): void => {
      const list = (d.makes ?? []).filter((m) => m.slug !== p.make && makeOfSlug(m.slug));
      if (list.length) out.push({ id: 'makes', title, picks: list.map((m) => pick(makeIn(m.slug, p.state), m.dealers, directoryHref({ make: m.slug, state: p.state }))) });
    };
    if (p.make) {
      const name = makeOfSlug(p.make) ?? p.make;
      out.push({ id: 'states', title: DIRECTORY_WORDS.makeBy(name), picks: d.states.map((x) => pick(DIRECTORY_STATE_NAMES[x.state] || x.state, x.dealers, directoryHref({ make: p.make, state: x.state }))) });
      makes(p.state ? DIRECTORY_WORDS.makesIn(placeIn(p.state)) : DIRECTORY_WORDS.byMake);
      return out.filter((g) => g.picks.length);
    }
    if (!p.state) {
      const title = p.type ? DIRECTORY_WORDS.typesBy(DEALER_TYPES[p.type]) : DIRECTORY_WORDS.byState;
      out.push({ id: 'states', title, picks: d.states.map((x) => pick(DIRECTORY_STATE_NAMES[x.state] || x.state, x.dealers, directoryHref({ state: x.state, type: p.type }))) });
    } else {
      const towns = d.towns.filter((t) => t.slug !== p.town);
      if (towns.length) out.push({ id: 'towns', title: p.town ? DIRECTORY_WORDS.otherSuburbs(placeIn(p.state)) : DIRECTORY_WORDS.suburbsIn(placeIn(p.state)),
        picks: towns.map((t) => pick(t.name, t.dealers, directoryHref({ state: p.state, town: t.slug }))) });
      if (!p.town) {
        const types = [...d.types].filter((t) => t.type !== p.type && DEALER_TYPES[t.type]).sort((a, b) => DEALER_TYPE_ORDER.indexOf(a.type) - DEALER_TYPE_ORDER.indexOf(b.type));
        if (types.length) out.push({ id: 'types', title: DIRECTORY_WORDS.typesIn(placeIn(p.state)), picks: types.map((t) => pick(typeIn(t.type, p.state), t.dealers, directoryHref({ state: p.state, type: t.type }))) });
      }
    }
    // a state's page, and the directory's own: its makes too
    if (!p.town && !p.type) makes(p.state ? DIRECTORY_WORDS.makesIn(placeIn(p.state)) : DIRECTORY_WORDS.byMake);
    return out.filter((g) => g.picks.length);
  });

  /** The plain form, without leaving the page: its state's page, with the search. */
  search(e: Event): void {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const state = String(f.get('state') || ''), q = String(f.get('q') || '');
    const p = this.shown()?.place;
    // a kind's page keeps its kind, a make's its make, and a suburb's its suburb while the state is the same
    const href = routeOf(directoryHref({ state: state || null, town: p && state && p.state === state ? p.town : null, type: p?.type, make: p?.make, q }));
    void this.router.navigate([href.path], { queryParams: href.query });
  }

  /** The title, description, address and structured data: a search, or a page with nobody on it, isn't for search engines. */
  private describe(s: Shown): void {
    const d = s.data!;
    const town = d.town?.name || null;
    const origin = this.site.config.publicOrigin;
    const path = directoryHref({ ...s.place, page: s.page });
    const crumbs: [string, string][] = [['Home', '/'], [DIRECTORY_WORDS.title, '/dealers']];
    if (s.place.state) crumbs.push([DIRECTORY_STATE_NAMES[s.place.state], directoryHref({ state: s.place.state })]);
    if (s.place.town) crumbs.push([town || s.place.town, directoryHref(s.place)]);
    if (s.place.type) crumbs.push([DEALER_TYPES[s.place.type], directoryHref(s.place)]);
    if (s.place.make) crumbs.push([DIRECTORY_WORDS.makeDealers(makeOfSlug(s.place.make) ?? s.place.make), directoryHref(s.place)]);
    this.setMeta({
      title: s.page > 1 ? `${directoryTitle(s.place, town)} (page ${s.page})` : directoryTitle(s.place, town),
      description: directoryDescription(s.place, town), path, noindex: !!s.q || !d.total,
      data: [breadcrumbJsonLd(crumbs, origin), ...(d.dealers.length ? [businessListJsonLd(d.dealers, origin)] : [])],
    });
  }
}
