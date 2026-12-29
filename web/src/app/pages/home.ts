import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { CAT, type CategoryKey } from '@/lib/vehicles';
import { ALL_CATEGORIES, DISCOVER_ORDER, HEADER_WORDS, HOME_TILES } from '@/lib/marketplace';
import { FEATURED_NOTE } from '@/lib/listingPlans';

import { HOME_WORDS, MARKET_PAGE_META, siteJsonLd } from '@/lib/seo';
import { Api, type HomeData } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { LotCard } from '../shared/lot-card';
import { CarArt } from '../shared/car-art';
import { SearchBox } from '../shared/search-box';
import { count } from '../shared/links';
import { AdSlot } from '../shared/ad-slot';
import { HomeFinder } from '../shared/home-finder';
import { LookAgain } from '../shared/look-again';
import { LatestReading } from '../shared/latest-reading';
import { SavedSearchesRow } from '../shared/saved-searches';
import { YouMightLike } from '../shared/you-might-like';

/**
 * The home page, laid out like the reference site: search first, then every category with how many are listed now, the
 * home page's ad spot, a member's own saved searches with what's new on each (migration 153) and Look again (the latest
 * they've looked at, still for sale), the featured listings
 * sellers paid for, a member's Listings you might like (migration 134: after what sellers paid for, never above it),
 * what's closing soon and what's just listed, the newest from Reviews & advice (migration 168), and selling.
 */
@Component({
  selector: 'tb-home',
  imports: [RouterLink, LotCard, CarArt, SearchBox, AdSlot, HomeFinder, SavedSearchesRow, LookAgain, YouMightLike, LatestReading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="center hero mh-hero">
        <h1 class="d1">Anything with tyres.<br />Bought and <span class="serif" style="color:var(--blue)">sold.</span></h1>
        <p class="lede">{{ words.lede }}</p>
        <div style="width:min(780px,100%);margin-top:8px"><tb-search-box variant="hero" /></div>
        <div class="ctas"><a class="more" routerLink="/sell/new">{{ startListing }} ›</a><a class="more" routerLink="/auctions" [queryParams]="{ sort: 'ending' }">Closing soon ›</a><a class="more" routerLink="/stores">Stores ›</a>@if (value) {<a class="more" routerLink="/value-my-car" data-testid="home-value">Value my car ›</a>}</div>
      </div>
    </div>

    @let h = home();
    <section class="wrap mh-finder" aria-labelledby="hf-h"><tb-home-finder /></section>

    <section class="wrap mh-cats" aria-labelledby="mh-cats-h" data-testid="home-categories">
      <div class="mh-rowhead">
        <h2 class="d3" id="mh-cats-h">Browse by category</h2>
        <a class="more" routerLink="/auctions">All {{ count(h?.total) }} listings ›</a>
      </div>
      <ul class="mh-catlist" [class.all]="allCats()" id="mh-catlist">
        @for (c of cats; track c.key; let i = $index) {
          <li [class.more]="i >= tiles">
            <a routerLink="/auctions" [queryParams]="{ cat: c.key }" [attr.data-testid]="'home-cat-' + c.key">
              <span [class]="'stage bg-' + c.backdrop" aria-hidden="true"><tb-car-art [type]="c.silhouette" /></span>
              <span class="mh-catname">{{ c.label }}</span>
              <span class="mh-catcount">{{ count(h?.cats?.[c.key]) }}</span>
            </a>
          </li>
        }
      </ul>
      <button type="button" class="linkbtn mh-allcats" (click)="allCats.set(!allCats())" [attr.aria-expanded]="allCats()" aria-controls="mh-catlist" data-testid="home-all-categories">{{ allCats() ? fewer : allCategories }}</button>
    </section>

    <div class="wrap"><tb-ad-slot spot="home" extra="ad-band" /></div>
    <tb-saved-searches />
    <tb-look-again />

    @if (h?.promoted?.length) {
      <section class="wrap mh-row" data-testid="home-featured">
        <div class="mh-rowhead"><h2 class="d3">Featured</h2><a class="more" routerLink="/auctions">See everything ›</a></div>
        <p class="muted" style="margin:-10px 0 18px;font-size:14px">{{ featuredNote }}</p>
        <div class="grid">@for (l of h!.promoted; track l.id) { <tb-lot-card [lot]="l" /> }</div>
      </section>
    }
    <tb-you-might-like />

    @if (h) {
      @if (h.ending.length) {
        <section class="wrap mh-row" data-testid="home-ending">
          <div class="mh-rowhead"><h2 class="d3">Closing soon</h2><a class="more" routerLink="/auctions" [queryParams]="{ sort: 'ending' }">Everything closing soon ›</a></div>
          <div class="grid">@for (l of h.ending.slice(0, 8); track l.id) { <tb-lot-card [lot]="l" /> }</div>
        </section>
      }
      @if (h.fresh.length) {
        <section class="wrap mh-row" data-testid="home-fresh">
          <div class="mh-rowhead"><h2 class="d3">Just listed</h2><a class="more" routerLink="/auctions" [queryParams]="{ sort: 'newest' }">Everything new ›</a></div>
          <div class="grid">@for (l of h.fresh; track l.id) { <tb-lot-card [lot]="l" /> }</div>
        </section>
      }
    } @else if (failed()) {
      <div class="wrap"><div class="notice bad">We couldn't load the listings just now. Refresh to try again.</div></div>
    }
    @if (reading) { <tb-latest-reading /> }

    <section class="wrap">
      <div class="mh-sell bg-sun" data-testid="home-sell">
        <div class="copy">
          <h2 class="d2">{{ words.sell }}</h2>
          <p class="lede" style="margin:0">{{ words.sellLine(null) }}</p>
          <div style="display:flex;gap:12px;flex-wrap:wrap">
            <a class="btn btn-dark" routerLink="/sell/new">{{ words.list }}</a>
            <a class="btn btn-soft" style="background:rgba(255,255,255,.7)" routerLink="/sell" fragment="fees">{{ words.fees }}</a>
          </div>
        </div>
        <div class="mh-sell-art" aria-hidden="true"><tb-car-art type="ute" /></div>
      </div>
    </section>
  `,
})
export class HomePage {
  readonly count = count;
  readonly featuredNote = FEATURED_NOTE;
  readonly words = HOME_WORDS;
  /** the reference site's six home tiles, then (under "All categories") the rest in its order */
  readonly cats = [...HOME_TILES, ...DISCOVER_ORDER.filter((k) => !HOME_TILES.includes(k))].map((k) => CAT[k as CategoryKey]).filter(Boolean);
  readonly tiles = HOME_TILES.length;
  readonly allCategories = ALL_CATEGORIES;
  readonly fewer = 'Fewer categories';
  readonly allCats = signal(false);
  readonly startListing = HEADER_WORDS.list;
  /** Value my car, once it can price enough (migration 161) */
  readonly value = inject(Site).config.value;
  /** Reviews & advice, once there's something in it (migration 168) */
  readonly reading = inject(Site).config.reading;
  readonly failed = signal(false);
  readonly home = toSignal<HomeData | null>(inject(Api).home().pipe(catchError(() => { this.failed.set(true); return of(null); })), { initialValue: null });

  constructor() {
    // the marketplace's own search details (both websites': src/lib/seo.ts), with who we are and the site's search box
    // for search engines
    const site = inject(Site).config;
    const m = MARKET_PAGE_META.home;
    pageMeta()({ title: m.title, titleAsIs: true, description: m.description, path: m.path,
      data: siteJsonLd(site.publicOrigin, { legalName: site.legalName, phone: site.phone, email: site.email }) });
  }
}
