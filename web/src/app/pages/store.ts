import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap, tap } from 'rxjs';
import { STORE_PAGE, storeMeta, storeRecord } from '@/lib/pageWords';
import { HOURS_DAYS, hasHours, hoursLine, zoneCity } from '@/lib/enquiries';
import { STORE_SEARCH_FROM, storeCategories, storePromoHref, storeSearch, storeStart, textOn, type StorePage as StoreData, type StorePromo } from '@/lib/stores';
import { CAT } from '@/lib/vehicles';
import { summaryLine } from '@/lib/feedback';
import { SERVICE_WORDS } from '@/lib/dealerServices';
import { Api, type CardLot } from '../core/api';
import { pageMeta } from '../core/meta';
import { LotCard } from '../shared/lot-card';
import { StorePromos } from '../shared/store-promos';
import { DealerServices } from '../shared/dealer-services';

/** A store's page as the API serves it (GET /api/stores/{slug}): store_page(), its pictures' addresses, what it has live, and
 *  its top picks (migration 108) as cards in its own order. */
type Served = StoreData & { store: StoreData['store'] & { logo_url: string | null; banner_url: string | null; promos?: StorePromo[] }; lots: CardLot[]; picks?: CardLot[] };

/**
 * A business's store (the first website's /stores/[slug]): its banner, logo and colours, what it says about itself, how
 * to reach it, its own pages (migration 65) and its record, its dealer services (migration 107, with an Enhanced, Premium
 * or Ultimate dealer package), then its banners taking turns (migration 66), its top picks (migration 108: the listings
 * it chose to show first, in its order, side by side) and every listing it has live, with a search box and its
 * categories once it has more than 6 (or a banner's search, from ?cat= or ?q=).
 * What the store says is the business's own; buying works as it does everywhere else.
 */
@Component({
  selector: 'tb-store-page',
  imports: [RouterLink, LotCard, StorePromos, DealerServices],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (missing()) {
      <div class="wrap" style="padding:96px 16px">
        <div class="empty" data-testid="store-missing"><b>{{ w.missing }}</b><span class="muted">{{ w.missingSub }}</span><a class="btn btn-blue" routerLink="/stores">{{ w.allStores }}</a></div>
      </div>
    } @else if (data(); as p) {
      @let s = p.store;
      <div class="store-page">
        <div class="store-banner" [style.background]="banner()"></div>
        <div class="wrap" style="display:flex;flex-direction:column;gap:24px;margin-top:-72px">
          <div class="soft store-head" [style.background]="s.colour" [style.color]="ink()" data-testid="store-head">
            @if (s.logo_url) { <img [src]="s.logo_url" [alt]="s.name + ' logo'" width="96" height="96" class="store-logo" /> }
            <span style="display:flex;flex-direction:column;gap:6px;min-width:0;flex:1 1 280px">
              <h1 class="d2" [style.color]="ink()" style="word-break:break-word">{{ s.name }}</h1>
              @if (s.tagline) { <span style="font-size:19px;font-weight:600">{{ s.tagline }}</span> }
              <span style="opacity:.85;font-size:15px">{{ meta() }}</span>
            </span>
          </div>
          <div class="grid2">
            <div class="soft" style="gap:8px">
              <b>{{ w.about }}</b>
              <p style="margin:0;white-space:pre-line">{{ s.about || w.aboutDefault(s.name) }}</p>
            </div>
            <div class="soft" style="gap:8px" data-testid="store-contact">
              <b>{{ w.contact }}</b>
              @if (s.phone) { <span>{{ w.phone }}&nbsp;<b style="user-select:all">{{ s.phone }}</b></span> }
              @if (s.website) { <a class="blue" [href]="s.website" target="_blank" rel="noopener noreferrer nofollow">{{ site() }}</a> }
              <span>{{ summary() }}@if (p.member) {<span> · <a class="blue" [routerLink]="['/members', p.member]">{{ w.feedback }}</a></span>}</span>
              @if (record()) { <span class="muted">{{ record() }}</span> }
              @if (s.trade_ins) { <span style="font-weight:700" data-testid="store-trade-ins">{{ w.tradeIns }}</span> }
              @if (hasHours(s.hours)) {
                <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px" data-testid="store-hours">
                  <b>{{ w.hours }}<span class="muted" style="font-weight:500">&nbsp;· {{ zone() }}</span></b>
                  <dl style="display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0;font-size:15px">
                    @for (d of week; track d[0]) { <dt style="font-weight:600">{{ d[1] }}</dt><dd style="margin:0">{{ hoursLine(s.hours, d[0]) }}</dd> }
                  </dl>
                </div>
              }
              @if (s.pages?.length) {
                <div class="store-info" data-testid="store-pages">
                  @for (pg of s.pages; track pg.title) { <details><summary>{{ pg.title }}</summary><p>{{ pg.body }}</p></details> }
                </div>
              }
              <span class="hint" style="margin:0">{{ w.own }}</span>
            </div>
          </div>
          @if (s.services?.length) {
            <!-- Trade Me's Dealer Services (migration 107): what else the business offers, with its package -->
            <div class="soft" style="gap:14px" data-testid="store-services">
              <b>{{ sw.title }}</b>
              <tb-dealer-services [services]="s.services" />
            </div>
          }
          <tb-store-promos [promos]="s.promos || []" [slug]="s.slug" (picked)="pick($event)" />
          @if (p.picks?.length) {
            <!-- the business's top picks (migration 108), in its own order; each still shows under Selling now -->
            <div class="store-picks-wrap" role="region" aria-labelledby="store-picks-h" data-testid="store-picks">
              <h2 class="d3" id="store-picks-h">{{ w.topPicks }}</h2>
              <div class="store-picks">@for (l of p.picks; track l.id) { <tb-lot-card [lot]="l" [brand]="false" /> }</div>
            </div>
          }
          <h2 class="d3" id="listings">{{ w.selling(p.lots.length) }}</h2>
          @if (p.lots.length >= searchFrom || text() || cat()) {
            <div style="display:flex;flex-direction:column;gap:12px" data-testid="store-search">
              <input class="input" type="search" [value]="text()" (input)="text.set($any($event.target).value)" [placeholder]="w.search" [attr.aria-label]="w.search" />
              @if (cats().length > 1) {
                <div class="pill-row" role="group" [attr.aria-label]="w.search">
                  <button type="button" class="pill" [class.pill-dark]="!cat()" [class.pill-soft]="!!cat()" [attr.aria-pressed]="!cat()" (click)="cat.set(null)">{{ w.all(p.lots.length) }}</button>
                  @for (c of cats(); track c[0]) {
                    <button type="button" class="pill" [class.pill-dark]="cat() === c[0]" [class.pill-soft]="cat() !== c[0]" [attr.aria-pressed]="cat() === c[0]"
                      (click)="cat.set(cat() === c[0] ? null : c[0])">{{ w.category(catName(c[0]), c[1]) }}</button>
                  }
                </div>
              }
            </div>
          }
          <div class="grid" data-testid="store-lots">
            @for (l of shown(); track l.id) { <tb-lot-card [lot]="l" [brand]="false" /> }
            @if (!p.lots.length) { <div class="empty"><b>{{ w.nothing }}</b><span class="muted">{{ w.later }}</span></div> }
            @if (p.lots.length && !shown().length) {
              <div class="empty"><b>{{ w.noMatch }}</b><button type="button" class="btn btn-soft" (click)="text.set(''); cat.set(null)">{{ w.showAll }}</button></div>
            }
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .store-page{display:flex;flex-direction:column;gap:32px;padding-bottom:clamp(40px,6vw,72px)}
    .store-banner{height:clamp(140px,22vw,300px)}
    .store-head{flex-direction:row;gap:20px;align-items:center;flex-wrap:wrap}
    .store-logo{width:96px;height:96px;border-radius:24px;object-fit:cover;background:#FFFFFF}
    .store-picks-wrap{display:flex;flex-direction:column;gap:16px;min-width:0}
    .store-picks{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(270px,300px);gap:24px;overflow-x:auto;padding-bottom:8px;scroll-snap-type:x proximity}
    .store-picks>*{scroll-snap-align:start}
  `,
})
export class StorePage {
  readonly w = STORE_PAGE;
  readonly sw = SERVICE_WORDS;
  readonly week = HOURS_DAYS;
  readonly hasHours = hasHours;
  readonly hoursLine = hoursLine;
  private readonly api = inject(Api);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  /** the store isn't there, or isn't on show */
  readonly missing = signal(false);

  readonly data = toSignal<Served | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => String(p.get('slug') || '').toLowerCase()),
    switchMap((slug) => this.api.get<Served>(`/api/stores/${encodeURIComponent(slug)}`).pipe(
      tap((p) => {
        this.missing.set(false);
        this.setMeta({ title: p.store.name, description: p.store.tagline || `${p.store.name} on Tyrebiter.`, path: `/stores/${p.store.slug}` });
      }),
      catchError(() => {
        this.missing.set(true);
        if (this.response) this.response.status = 404;
        this.setMeta({ title: 'Store', noindex: true });
        return of(null);
      }),
    )),
  ), { initialValue: null });
  readonly ink = computed(() => textOn(this.data()?.store.colour));
  readonly banner = computed(() => { const s = this.data()?.store; return s?.banner_url ? `center/cover url("${s.banner_url}")` : s?.colour || 'var(--ink)'; });
  readonly meta = computed(() => { const s = this.data()?.store; return s ? storeMeta(s) : ''; });
  readonly site = computed(() => (this.data()?.store.website || '').replace(/^https:\/\//, ''));
  /** searching the store (with more than 6 live): the words typed and the category picked, on this page only; a banner's
   *  address starts there (?cat= or ?q=) */
  readonly searchFrom = STORE_SEARCH_FROM;
  private readonly start = storeStart(inject(ActivatedRoute).snapshot.queryParamMap);
  readonly text = signal(this.start.q);
  readonly cat = signal<string | null>(this.start.cat);
  private readonly location = inject(Location);

  /** a banner with a link: its category or search, in the address too, and on to the listings */
  pick(p: StorePromo) {
    const slug = this.data()?.store.slug;
    const href = slug ? storePromoHref(slug, p) : null;
    if (!href) return;
    this.cat.set(p.cat || null);
    this.text.set(p.q || '');
    this.location.replaceState(href.replace(/#.*$/, ''));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('listings')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }
  readonly cats = computed(() => storeCategories(this.data()?.lots || []));
  readonly shown = computed(() => storeSearch(this.data()?.lots || [], this.text(), this.cat()));
  catName(key: string): string {
    return CAT[key]?.short || key;
  }
  readonly summary = computed(() => summaryLine(this.data()?.summary));
  readonly record = computed(() => { const p = this.data(); return p ? storeRecord(p) : ''; });
  /** its opening hours are its own state's clock (migration 79): "Melbourne time" */
  readonly zone = computed(() => this.w.hoursZone.replace('{city}', zoneCity(this.data()?.store.state)));
}
