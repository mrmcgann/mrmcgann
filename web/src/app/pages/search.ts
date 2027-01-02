import { ChangeDetectionStrategy, Component, HostListener, Injector, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, firstValueFrom, map, of, switchMap, tap } from 'rxjs';
import { CAT, GOES_WITH_LEAD, type CategoryKey } from '@/lib/vehicles';
import { CATEGORY_CLEARS, FILTER_KEYS, FILTER_WORDS, GROUP_KEYS, SAVE_SEARCH, alsoSee, countedSearch, groupTitle, groupValue, paidOrder, quickGroups, quickKinds, saveLabel, searchHeading, sortsFor, type FilterGroup, type SearchFilters } from '@/lib/search';
import { MARKET_PAGE_META } from '@/lib/seo';
import { FirstDraw } from '../core/first-draw';
import { Api, type SearchResult } from '../core/api';
import { pageMeta } from '../core/meta';
import { LotCard } from '../shared/lot-card';
import { SearchBox } from '../shared/search-box';
import { SearchFilterPanel } from '../shared/search-filters';
import { count } from '../shared/links';
import { AdSlot } from '../shared/ad-slot';
import { FeedAd } from '../shared/feed-ad';
import { Over } from '../shared/over-page';
import { searchContext } from '@/lib/ads';
import { Ads } from '../core/ads';
import { Session } from '../core/session';
import { Counters } from '../core/counters';
import { errorText } from '../core/errors';
import { PHOTO_SEARCH } from '@/lib/photoSearchWords';
import { openPhotoSearch, type PhotoNote } from '../shared/photo-search';
import { SAVED_PARAM, SAVED_SEARCHES, isNew, newLine, savedId } from '@/lib/savedSearches';

/**
 * Search results (/auctions), the way the reference site's are laid out: the heading ("Cars for sale"), "Search within Cars",
 * then Refine with the main filters beside it as chips ("Make: All", "Year: Any") and the category's kinds with their
 * counts; Refine opens every filter folded shut in the reference site's order, a chip opens just its own. Then "Showing N
 * results", saving the category or search for alerts, the sort, one column of listings with our ad spots after the 4th
 * and the 10th and a native ad between them (after the 7th, migration 120), and beside them a tall ad that stays in view
 * on wide screens. Each exact search is cached at the edge for 15 seconds.
 */
@Component({
  selector: 'tb-search',
  imports: [RouterLink, LotCard, SearchBox, SearchFilterPanel, AdSlot, FeedAd, Over],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" [class.srch-wide]="rail()">
      <div class="srch-head">
        <h1 class="d3">{{ heading() }}</h1>
        <div style="width:min(720px,100%)"><tb-search-box [initial]="query()['q'] || ''" [placeholder]="within()" [within]="within() ? filters().cat || '' : ''" /></div>
      </div>
      <div class="rf-wrap">
      <div class="rf-bar" role="group" [attr.aria-label]="w.title">
        <button type="button" class="rf-btn" [class.on]="panel() === 'all'" [attr.aria-expanded]="panel() === 'all'" (click)="toggle('all')" data-testid="refine">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
          {{ w.title }}@if (setCount()) { ({{ setCount() }})}
        </button>
        @for (g of quick(); track g) {
          <button type="button" class="rf-chip" [class.on]="panel() === g" [class.set]="isSet(g)" [attr.aria-expanded]="panel() === g" (click)="toggle(g)">{{ chipText(g) }}</button>
        }
        @for (k of kinds().kinds; track k[0]) {
          <a class="rf-kind" routerLink="/auctions" [queryParams]="withType(k[0])" [class.on]="filters().type === k[0]" [attr.aria-current]="filters().type === k[0] || null">{{ k[1] }}@if (facets()?.types; as t) {<small>({{ count(t[k[0]] || 0) }})</small>}</a>
        }
        @if (kinds().all; as n) {
          <button type="button" class="rf-chip" [class.on]="panel() === 'type'" [attr.aria-expanded]="panel() === 'type'" (click)="toggle('type')" data-testid="all-types">{{ w.allTypes(n) }}</button>
        }
      </div>
      @if (panel(); as p) {
        <div tbOver>
        <div class="rf-shade" (click)="panel.set(null)"></div>
        <div class="rf-pop" [class.all]="p === 'all'" role="dialog" aria-modal="true" aria-labelledby="rf-title">
          <div class="rf-pop-hd"><h2 id="rf-title" tabindex="-1">{{ p === 'all' ? w.refineSearch : groupName(p) }}</h2><button type="button" class="pill pill-soft" (click)="panel.set(null)">Close</button></div>
          <div class="rf-pop-bd"><tb-search-filters [filters]="filters()" [facets]="facets()" [only]="p === 'all' ? null : p" (changed)="apply($event)" /></div>
          <div class="rf-pop-ft">
            @if (p === 'all') {
              <span class="rf-links">
                <a routerLink="/auctions" [queryParams]="cleared()" (click)="panel.set(null)">{{ w.clear }}</a>
                <a routerLink="/auctions" [queryParams]="expired()" (click)="panel.set(null)">{{ w.searchAll }}</a>
              </span>
            }
            <button type="button" class="btn btn-blue" (click)="panel.set(null)" data-testid="view-results">{{ w.show(facets()?.total ?? null) }}</button>
            <span class="sr-only" role="status">{{ w.show(facets()?.total ?? null) }}</span>
          </div>
        </div>
        </div>
      }
      </div>
      @if (also().length) {
        <!-- what goes with it: a motorbike's parts and gear, a boat's parts, a car's parts and stereos (migration 155) -->
        <p class="srch-also" data-testid="also-see"><span>{{ alsoLead }}</span>@for (a of also(); track a.label) { <a routerLink="/auctions" [queryParams]="a.f">{{ a.label }}</a> }</p>
      }
      @if (photo(); as p) {
        <div class="pn" data-testid="photo-note">
          @if (p.thumb) { <img [src]="p.thumb" alt="" class="pn-thumb" /> }
          <div class="pn-words">
            <span><b>{{ pw.from }}</b> {{ p.parts.join(', ') }}</span>
            @if (p.widened) { <span data-testid="photo-widened">{{ p.widened }}</span> }
            <span class="muted">{{ pw.notQuite }}</span>
          </div>
          <button type="button" class="btn btn-soft" (click)="photoAgain()">{{ pw.another }}</button>
        </div>
      }
      @if (ofSaved(); as s) {
        <!-- one of their saved searches (migration 153): how many are new since they last looked, each marked below -->
        <div class="pn" data-testid="saved-note">
          <span class="pn-words"><span><b>{{ sw.results }}</b> {{ newLine(s.new_count) }}</span></span>
          <a class="more" style="font-size:16px" routerLink="/watchlist" fragment="searches">{{ sw.all }} ›</a>
        </div>
      }
      <div class="srch-results" [class.with-rail]="rail()">
        <div style="min-width:0">
          <h2 class="sr-only" id="results" tabindex="-1">{{ w.results }}</h2>
          <div class="srch-bar">
            <span class="count" aria-live="polite">{{ result() ? countLine() : w.searching }}</span>
            @if (canSave()) {
              <button type="button" class="pill" style="background:var(--blue-fill);color:#FFFFFF" [disabled]="saving() !== 'idle'" (click)="save()" data-testid="save-search">{{ saving() === 'saved' ? saveWords.saved : saving() === 'saving' ? saveWords.saving : saveText() }}</button>
            }
            <div class="srch-sort">
              <label class="sr-only" for="sort">{{ w.sort }}</label>
              <!-- the order chosen marks its own option: a select's value set before its options exist shows the first -->
              <select id="sort" class="input" style="height:42px;width:auto;font-weight:700;font-size:15px" (change)="sort($any($event.target).value)">
                @for (s of sorts(); track s[0]) { <option [value]="s[0]" [selected]="s[0] === (filters().sort || 'featured')">{{ w.sort }}: {{ s[1] }}</option> }
              </select>
            </div>
          </div>
          @if (paid() && result()?.lots?.length) {
            <!-- the default order is the only one sellers can pay to be higher in, so it says so (register section 119) -->
            <p class="srch-paid" data-testid="paid-order">{{ w.paid }} <a routerLink="/help" fragment="h-buying">{{ w.paidHow }} ›</a></p>
          }
          @if (failed()) { <div class="notice bad" role="alert">We couldn't load listings just now. Refresh to try again.</div> }
          @if (saveError()) { <div class="notice bad" role="alert">{{ saveError() }}</div> }
          <div class="grid list" [attr.aria-busy]="!result()">
            @if (result(); as r) {
              @for (l of drawn.of(r.lots); track l.id) { <tb-lot-card [lot]="l" [wide]="true" [mark]="mark(l)" /><tb-feed-ad [i]="$index" [count]="r.lots.length" [list]="true" [ctx]="adCtx()" /> }
            } @else if (!failed()) {
              @for (i of skeleton; track i) { <div class="card" style="min-height:240px;background:var(--panel);border-radius:28px"></div> }
            }
          </div>
          @if (result(); as r) {
            @if (!r.lots.length) {
              <div class="empty"><b>{{ w.none }}</b><span class="muted">{{ w.noneLine }}</span></div>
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
        @if (rail()) { <div class="srch-rail"><tb-ad-slot spot="rail" screen="desk" [ctx]="adCtx()" /></div> }
      </div>
    </div>
  `,
  styles: `
    .pn{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:16px 20px;margin-bottom:20px;border-radius:24px;background:var(--panel)}
    .pn-thumb{width:56px;height:56px;object-fit:cover;border-radius:14px;flex-shrink:0}
    .pn-words{display:flex;flex-direction:column;gap:4px;flex:1;min-width:220px;font-size:15px;line-height:1.45}
    .pn .btn{background:#FFFFFF}
    .srch-paid{margin:-6px 0 18px;font-size:14px;line-height:1.5;color:var(--muted)}
    .srch-paid a{color:var(--blue);font-weight:700}
    .srch-also{display:flex;flex-wrap:wrap;gap:6px 16px;margin:0 0 20px;font-size:15px;font-weight:700}
    .srch-also span{color:var(--muted)}
    .srch-also a{color:var(--blue)}
  `,
})
export class SearchPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  // every filtered search points search engines at the one search page (both websites: src/lib/seo.ts)
  private readonly setMeta = pageMeta();
  readonly count = count;
  readonly w = FILTER_WORDS;
  readonly saveWords = SAVE_SEARCH;
  private readonly session = inject(Session);
  private readonly injector = inject(Injector);
  /** which of their saved searches these results are of (migration 153): the address's `saved`, never sent with the search,
   *  and gone once the search is changed (its order or its page is still the same search) */
  readonly sw = SAVED_SEARCHES;
  readonly newLine = newLine;
  private readonly savedOf = toSignal(this.route.queryParamMap.pipe(map((m) => savedId(m.get(SAVED_PARAM)))), { initialValue: null });
  /** when they looked at it before, and how many are new since */
  private readonly seen = signal<{ id: string; since: string; new_count: number | null } | null>(null);
  readonly ofSaved = computed(() => { const s = this.seen(); return s && s.id === this.savedOf() ? s : null; });
  /** saving this search for an alert when something new matches: idle, saving, saved (for this search only, or it's one they saved) */
  private readonly saved = signal<string | null>(null);
  readonly saveBusy = signal(false);
  readonly saveError = signal('');
  readonly saving = computed(() => (this.saveBusy() ? 'saving' : this.ofSaved() || this.saved() === JSON.stringify(this.filters()) ? 'saved' : 'idle'));
  /** Anything to save: a category, words or a filter (never just the order). */
  readonly canSave = computed(() => Object.keys(this.filters()).some((k) => k !== 'sort' && k !== 'view'));
  readonly skeleton = [1, 2, 3, 4, 5, 6, 7, 8];
  readonly failed = signal(false);
  /** what's open under the Refine bar: the whole Refine list, one chip's choices, or nothing */
  readonly panel = signal<FilterGroup | 'all' | null>(null);
  /** the rail beside the results on wide screens: the page makes room only while the spot has something to show */
  private readonly ads = inject(Ads);
  readonly rail = computed(() => this.ads.shows('rail', this.adCtx()));
  /** whether these results are in the order sellers can pay to be higher in */
  readonly paid = computed(() => paidOrder(this.filters()));
  /** what this search is about, as a campaign can be aimed at it: its category, state and price range */
  readonly adCtx = computed(() => searchContext(this.filters()));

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
      // once its results are here (never when they couldn't be loaded), they've looked at it
      return this.api.search(q).pipe(catchError(() => { this.failed.set(true); return of(null); }), tap((r) => { if (r) this.look(savedId(m.get(SAVED_PARAM))); }));
    }),
    tap((r) => this.setMeta({ title: r ? this.headingFor(r.filters) : MARKET_PAGE_META.search.title, description: MARKET_PAGE_META.search.description, path: MARKET_PAGE_META.search.path })),
  ), { initialValue: null });

  /** what the API understood (it reads plain words into filters), else what's in the address bar */
  readonly filters = computed<SearchFilters>(() => this.result()?.filters || (this.query() as SearchFilters));
  /** the photo search that brought them here (register section 82: the router's state, never the address), until the
   *  search changes */
  readonly pw = PHOTO_SEARCH;
  readonly photo = toSignal(this.route.queryParamMap.pipe(map(() => this.photoNote())), { initialValue: null });
  readonly facets = computed(() => this.result()?.facets || null);

  // What was searched and how many matched (none: demand we can't meet yet), for Insights and the dealer dashboard: the
  // filters in words, never the typed words, once they've settled; only from the first page of results
  private readonly counters = inject(Counters);
  /** the server draws the top of the results, the browser the rest */
  readonly drawn = inject(FirstDraw);

  constructor() {
    effect(() => {
      const r = this.result();
      if (!r || r.page > 1) return;
      const q = countedSearch(r.filters);
      const n = r.facets?.total ?? null;
      if (q && n != null) this.counters.search(q, n);
    });
  }
  readonly heading = computed(() => this.headingFor(this.filters()));
  /** the orders this category offers (the reference site's list; no vehicle's year or kilometres for parts; nearest first only
   *  while the search is near a place) */
  readonly sorts = computed(() => sortsFor(this.filters().cat, !!this.filters().near));
  /** the filters beside Refine as chips, and the category's kinds with their counts */
  readonly quick = computed(() => quickGroups(this.filters().cat));
  readonly kinds = computed(() => quickKinds(this.filters(), this.facets()?.types));
  /** how many filters are chosen (beside Refine), never the category, the order or what's shown */
  readonly setCount = computed(() => Object.keys(this.filters()).filter((k) => !['cat', 'sort', 'view', 'q'].includes(k)).length);
  /** the search box's hint: "Search within Cars" on a category, as the reference site's */
  readonly within = computed(() => { const c = this.filters().cat; return c && c !== 'cheap' && CAT[c as CategoryKey] ? this.w.searchWithin(CAT[c as CategoryKey].label) : ''; });
  /** the categories that go with this one, with the make and model a part suits */
  readonly alsoLead = GOES_WITH_LEAD;
  readonly also = computed(() => alsoSee(this.filters()));
  readonly saveText = computed(() => saveLabel(this.filters()));
  readonly countLine = computed(() => {
    const t = this.facets()?.total;
    return t == null ? '' : this.w.count(t);
  });

  @HostListener('document:keydown.escape') closePanel() { this.panel.set(null); }
  toggle(p: FilterGroup | 'all') { this.panel.set(this.panel() === p ? null : p); }
  groupName(g: FilterGroup) { return groupTitle(g, this.filters().cat); }
  isSet(g: FilterGroup) { return GROUP_KEYS[g].some((k) => !!this.filters()[k]); }
  /** a chip's words, as the reference site's: "All locations", "Category: Cars", "Make: All", "Year: Any" */
  chipText(g: FilterGroup) { return g === 'state' ? groupValue(g, this.filters()) : `${groupTitle(g, this.filters().cat)}: ${groupValue(g, this.filters())}`; }
  /** "Clear all refinements": back to the category alone (and the words searched for) */
  cleared() { const f = this.filters(); return { cat: f.cat || null, q: f.q || null }; }
  /** "Search expired listings": what's closed in the last 60 days, the same search */
  expired() { return { ...this.without(), view: 'closed' }; }
  withType(type: string) { return { ...this.without('type'), type: this.filters().type === type ? null : type }; }

  /** The heading, the way the reference site words it (both websites and both apps: searchHeading() in src/lib/search.ts). */
  headingFor(f: SearchFilters): string { return searchHeading(f); }

  /** Save this search for an alert when something new matches (signed out: sign in first, then back here). */
  async save() {
    if (!this.session.hasCookie()) {
      void this.router.navigate(['/signin'], { queryParams: { next: this.router.url } });
      return;
    }
    const f = this.filters();
    this.saveBusy.set(true);
    this.saveError.set('');
    try {
      await firstValueFrom(this.api.post('/api/saved-searches', { label: searchHeading(f), query: f }));
      this.saved.set(JSON.stringify(f));
    } catch (x) {
      this.saveError.set(errorText(x));
    } finally {
      this.saveBusy.set(false);
    }
  }
  /** One of their saved searches opened: when they looked before, so what's listed since is marked (once a visit to the page). */
  private look(id: string | null) {
    if (!id || this.seen()?.id === id || !this.session.hasCookie()) return;
    afterNextRender(async () => {
      try {
        const s = await firstValueFrom(this.api.tell<{ since: string; new_count: number | null }>(`/api/saved-searches/${id}/seen`));
        if (this.savedOf() === id) this.seen.set({ id, since: s.since, new_count: s.new_count });
      } catch {
        // deleted since, someone else's, or it couldn't be reached: the results are the same without it
      }
    }, { injector: this.injector });
  }
  /** "New listing" on what went live since they last looked at this saved search. */
  mark(l: { published_at?: string | null }): string | null { return isNew(l.published_at, this.ofSaved()?.since) ? this.sw.tag : null; }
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
  /** every category: changing it clears what only some categories have */
  allCats() { return this.without('cat', ...CATEGORY_CLEARS); }
  /** another page of the same search, as it was understood (the words typed are read once) */
  pageParams(page: number) { return { ...this.without(), [SAVED_PARAM]: this.savedOf(), page: page > 1 ? String(page) : null }; }
  /** a filter changed: the new search, from the first page */
  apply(patch: SearchFilters) {
    const q: Record<string, string | null> = { ...this.without() };
    for (const [k, v] of Object.entries(patch)) q[k] = v ? String(v) : null;
    void this.router.navigate(['/auctions'], { queryParams: q });
  }
  /** What a photo search left for this page. */
  private photoNote(): PhotoNote | null {
    // a navigation's own state (a refined search has none, so the line goes); with none under way, the history entry's
    const nav = this.router.getCurrentNavigation();
    const state = nav ? nav.extras.state : typeof history === 'object' ? history.state : null;
    const p = (state as { photo?: unknown } | null)?.photo as Partial<PhotoNote> | undefined;
    if (!p || !Array.isArray(p.parts) || !p.parts.every((x) => typeof x === 'string')) return null;
    const thumb = typeof p.thumb === 'string' && p.thumb.startsWith('data:image/jpeg;base64,') ? p.thumb : '';
    return { thumb, parts: p.parts, widened: typeof p.widened === 'string' ? p.widened : null };
  }
  photoAgain() { openPhotoSearch(this.injector); }
  sort(v: string) { void this.router.navigate(['/auctions'], { queryParams: { ...this.without('sort'), [SAVED_PARAM]: this.savedOf(), sort: v === 'featured' ? null : v } }); }
}
