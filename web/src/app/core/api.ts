import type { Background } from '@/lib/background';
import type { CarRatings } from '@/lib/carRatings';
import type { ListingOffers } from '@/lib/listingOffers';
import type { DeliveryChoice } from '@/lib/shipping';
import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { Injectable, InjectionToken, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import type { Fees, Lot } from '@/lib/types';
import type { ListLot } from '@/lib/cardFields';
import type { SearchFilters, Facets } from '@/lib/search';
import type { SellerCard } from '@/lib/feedback';
import type { ListingSpin } from '@/lib/spins';
import { Site } from './site';
import { EXTRA, POLL } from './steady';

/** A whole listing as the API sends it, with its cover photo's address: its own page, Compare, the watchlist, My listings. */
export type CardLot = Lot & { cover_url?: string | null };

/** A listing in a list of them (search, the home page, a store's page): only what its card shows. */
export type { ListLot };

export interface HomeData {
  ending: ListLot[];
  featured: ListLot | null;
  fresh: ListLot[];
  /** listings whose sellers paid for Premium (migration 47) */
  promoted: ListLot[];
  cats: Record<string, number>;
  total: number;
}

export interface SearchResult {
  lots: ListLot[];
  hasMore: boolean;
  page: number;
  facets: Facets | null;
  filters: SearchFilters;
  parts: string[];
  fees: Fees;
}

export interface LotPhoto { id: number; path: string; url: string; position: number; credit?: string | null; credit_url?: string | null }
export interface LotQuestion { question: string; answer: string | null; answered_at?: string | null }
export interface LotCorrection { label: string; before: string; after: string; created_at: string }

/** Everything public about one listing (the same bundle the apps get). */
export interface LotBundle {
  lot: CardLot;
  photos: LotPhoto[];
  questions: LotQuestion[];
  corrections: LotCorrection[];
  watchers: number;
  similar: ListLot[];
  /** the seller's other live listings, while they have a store on show (migration 85: the reference site's dealer's other listings) */
  more?: ListLot[];
  /** its 360° spin, while it shows one (migration 88: second in its photos) */
  spin?: ListingSpin | null;
  seller: SellerCard | null;
  history: { amount: number; created_at: string; bidder_mask?: string; bidder_tag?: string; is_auto: boolean }[];
  fees: Fees;
  /** the listing it was relisted as, once that one's live */
  relist?: { id: number } | null;
  /** the lender-neutral repayment estimate on an open listing (Finance.ListingEstimate in the API), else null */
  finance?: { weekly: number; amount: number; months: number; rate: number; comparison_rate: number; basis: string; buyNow: boolean } | null;
  /** whether there are insurers to compare */
  insurers?: boolean;
  /** the ways a buyer can get it, in the listing's order (migration 90: lot_delivery_choices()) */
  delivery?: DeliveryChoice[];
  /** a vehicle's background check as buyers see it (migration 157: lot_background()); null for anything else */
  background?: Background | null;
  /** what its vehicle history report costs, while one can be bought (migration 160: lot_report()) */
  report?: { price: number } | null;
  /** a company covers it for a pre-purchase inspection (migration 160) */
  inspect?: boolean;
  /** a car's safety and fuel ratings (migration 158: lot_ratings()); null for anything else */
  ratings?: CarRatings | null;
  /** its business's special offer and finance offer, said as buyers read them (migration 163); null when it shows neither */
  offers?: ListingOffers | null;
}

/**
 * The edge secret, on the server only (Cloud Run's environment, from Secret Manager): the API refuses requests without
 * it, so the server sends it when it calls the API directly. Never in the browser.
 */
export const EDGE_SECRET = new InjectionToken<string>('EDGE_SECRET');

/**
 * The Tyrebiter API, one contract for the website and both apps. The server calls the API directly (its own address);
 * the browser calls the page's own origin, where Fastly sends /api to the API. Both use the same full address for each
 * request, so what the server fetched is handed to the browser and not fetched twice (HTTP_TRANSFER_CACHE_ORIGIN_MAP
 * maps the server's API address to the public one).
 */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private readonly site = inject(Site);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly headers = (() => {
    const secret = inject(EDGE_SECRET, { optional: true });
    return !this.browser && secret ? new HttpHeaders({ 'X-Edge-Secret': secret }) : undefined;
  })();

  url(path: string): string {
    if (this.browser) return `${location.origin}${path}`;
    return `${this.site.config.apiOrigin}${path}`;
  }

  home() { return this.http.get<HomeData>(this.url('/api/home'), { headers: this.headers }); }

  /** A member's own request, from the browser (signed in by the cookie the API set). Asked for again until it comes (core/steady.ts). */
  get<T>(path: string, params?: Record<string, string>) { return this.http.get<T>(this.url(path), { params, headers: this.headers }); }
  /** Something a page does without when it doesn't come: asked once, and never waited for. */
  extra<T>(path: string, params?: Record<string, string>) { return this.http.get<T>(this.url(path), { params, headers: this.headers, context: new HttpContext().set(EXTRA, true) }); }
  /** Something asked again every few seconds anyway (a live price). */
  poll<T>(path: string, params?: Record<string, string>) { return this.http.get<T>(this.url(path), { params, headers: this.headers, context: new HttpContext().set(POLL, true) }); }
  /** Something the page sends by itself (what a title could be, that they've looked): nobody pressed it, so it's sent once and has no name. */
  tell<T>(path: string, body: unknown = {}) { return this.http.post<T>(this.url(path), body, { headers: this.headers, context: new HttpContext().set(EXTRA, true) }); }
  /** Something somebody pressed. Sent again under the same name when there's no answer, so it's done once (core/steady.ts). */
  post<T>(path: string, body: unknown = {}) { return this.http.post<T>(this.url(path), body, { headers: this.headers }); }
  request<T>(method: 'DELETE' | 'PUT' | 'PATCH', path: string, body: unknown = {}) { return this.http.request<T>(method, this.url(path), { body, headers: this.headers }); }
  /** A form with files, from the browser, telling how much has been sent as it goes (a 360° spin's pictures). */
  upload<T>(path: string, body: FormData) { return this.http.post<T>(this.url(path), body, { headers: this.headers, reportProgress: true, observe: 'events' }); }
  /** A picture only the member can see, from the browser (a pass that ran out is refreshed first, as an address in the page couldn't be). */
  picture(path: string, params: Record<string, string>) { return this.http.get(this.url(path), { params, headers: this.headers, responseType: 'blob', context: new HttpContext().set(EXTRA, true) }); }
  /** `extra`: beside what a page is about (what sold lately, under what's for sale now) */
  search(query: Record<string, string>, extra = false) {
    return this.http.get<SearchResult>(this.url('/api/lots/search'), { params: query, headers: this.headers, context: new HttpContext().set(EXTRA, extra) });
  }
  lot(id: number) { return this.http.get<LotBundle>(this.url(`/api/lots/${id}`), { headers: this.headers }); }
}
