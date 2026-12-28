import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { Location, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { specLine } from '@/lib/vehicles';
import { nextBid } from '@/lib/live';
import { summaryLine, type FeedbackSummary } from '@/lib/feedback';
import { FAVOURITE_HINT } from '@/lib/reminders';
import {
  BID_WORDS, BUY_ONLY, SOLD_BY_OFFER, availableLine, leftOf,
  ASKING_WORDS, SEARCHES_EMPTY, SEE_PURCHASE, SELLERS_EMPTY, WATCH_EMPTY, WATCH_SORTS, WATCH_TABS, WATCH_TOAST, olderCopy, outbidOn,
  reserveOpen, reserveTag, watchResult, watchState, watchSummary, type WatchState,
} from '@/lib/buyWords';
import { PRICE_WAYS, askingText, askingView } from '@/lib/priceWays';
import { bidButton, bidDone, bidYours, type BidSide } from '@/lib/bidding';
import { fixedOfferWatchLine, type FixedOfferView } from '@/lib/fixedOffers';
import { offerWatchLine, type PriceOffer } from '@/lib/makeOffer';
import { Api, type CardLot } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';
import { AccountNav } from '../../shared/account-nav';
import { CarArt } from '../../shared/car-art';
import { Countdown } from '../../shared/countdown';
import { Modal } from '../../shared/modal';
import { BidAmount, BidDraft } from '../../shared/bid-amount';
import { BidConfirm } from '../../shared/bid-confirm';
import type { BidAnswer } from '../../shared/bid-panel';
import { RemindPicker } from '../../shared/remind-picker';
import { WatchNote } from '../../shared/watch-note';
import { SAVED_SEARCHES, newCount, savedParams, type SavedSearch } from '@/lib/savedSearches';
import { AdSlot } from '../../shared/ad-slot';
import { Photo } from '../../shared/photo';

/** A listing on the watchlist, with the member's side of it (GET /api/watchlist). */
export type WatchItem = CardLot & {
  watched: boolean; remind: boolean; remind_hours: number | null; note: string | null; added_at: string | null;
  my_max: number | null; my_auto?: boolean | null; is_seller: boolean; invoice_id: string | null;
  /** a seller's Fixed Price Offer sent to them on a listing that closed without selling (migration 131) */
  fixed_offer?: FixedOfferView | null;
  /** their offer on it that's still going, or the seller's counter-offer (migration 150) */
  price_offer?: PriceOffer | null;
};
type Fav = { name: string; added: string; summary: FeedbackSummary; live: number };
type Watchlist = { items: WatchItem[]; searches: SavedSearch[]; sellers: Fav[] };
type Live = Partial<Pick<WatchItem, 'status' | 'ends_at' | 'current_bid' | 'bid_count' | 'reserve_met' | 'leader_id' | 'winner_id' | 'sold_price' | 'decision_by' | 'buy_now_price' | 'rev'>>;
type Status = { k: WatchState; t: string; tone: string };

const LIVE_KEYS = ['status', 'ends_at', 'current_bid', 'bid_count', 'reserve_met', 'leader_id', 'winner_id', 'sold_price', 'decision_by', 'buy_now_price', 'rev'] as const;
const COLOURS = ['sun', 'sky', 'lime', 'berry', 'mint', 'lilac'];
const endsMs = (i: WatchItem) => (i.ends_at ? new Date(i.ends_at).getTime() : 0);

/**
 * The watchlist, the reference site's way (the first website's /watchlist, marketplace branch): everything the member watches or
 * has bid on, with prices and times kept up to date, the listing closing next in the big card, outbids pulled to the top,
 * a bid or an auto-bid without leaving the page, each listing's reminder and private note, then their saved
 * searches and favourite sellers. Everything is read and written through the API.
 */
@Component({
  selector: 'tb-watchlist-page',
  imports: [RouterLink, NgTemplateOutlet, AccountNav, CarArt, Countdown, Modal, BidAmount, BidConfirm, RemindPicker, WatchNote, AdSlot, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="watchlist" [profile]="me()?.profile ?? null" [count]="data() ? visible().length : null" />
        <div style="display:flex;flex-direction:column;gap:28px;min-width:0">
          <div class="wl" data-testid="watchboard">
            <div class="wl-head">
              <div style="display:flex;flex-direction:column;gap:10px">
                <h1 class="d2">Watchlist.</h1>
                <p class="muted" style="margin:0;font-size:17px" data-testid="wl-summary">{{ data() ? summary() : 'Loading…' }}</p>
              </div>
              <label class="wl-sort"><span class="muted">Sort</span>
                <select class="input" (change)="pickSort($any($event.target).value)" aria-label="Sort the watchlist">
                  @for (s of sorts; track s[0]) { <option [value]="s[0]" [selected]="sort() === s[0]">{{ s[1] }}</option> }
                </select>
              </label>
            </div>

            @if (outbid().length) {
              <div class="wl-out" role="region" aria-label="Listings you've been outbid on" data-testid="wl-outbid">
                <b style="font-size:17px">{{ outbidLine() }}</b>
                @for (i of outbid().slice(0, 3); track i.id) {
                  <div class="wl-out-row">
                    <a [routerLink]="['/lot', i.id]" class="t">{{ i.title }}</a>
                    <span class="muted">Now {{ money(i.current_bid) }} · {{ yours(i) }} · <tb-countdown [endsAt]="i.ends_at" /></span>
                    <ng-container *ngTemplateOutlet="bidButton; context: { $implicit: i, small: true }" />
                  </div>
                }
                @if (outbid().length > 3) { <button class="linkbtn" style="align-self:flex-start;font-size:14px" (click)="pickTab('outbid')">See all {{ outbid().length }}</button> }
              </div>
            }

            <div class="seg" role="tablist" aria-label="Show" style="align-self:flex-start">
              @for (t of tabs; track t[0]) {
                <button role="tab" [attr.aria-selected]="tab() === t[0]" [class.on]="tab() === t[0]" (click)="pickTab(t[0])" [attr.data-testid]="'wl-tab-' + t[0]">{{ t[1] }} <span class="wl-n">{{ counts()[t[0]] }}</span></button>
              }
            </div>

            @if (data() && !shown().length) {
              <div class="empty">
                <b style="font-size:22px">{{ tab() === 'all' ? empty[0] : 'Nothing here right now.' }}</b>
                <span class="muted">{{ tab() === 'all' ? empty[1] : 'Try another tab.' }}</span>
                @if (tab() === 'all') { <a class="btn btn-blue" routerLink="/auctions">Browse listings</a> }
              </div>
            }

            @if (next(); as n) {
              <article class="wl-next" data-testid="wl-next" [attr.aria-label]="'Closing next: ' + n.title">
                <a [routerLink]="['/lot', n.id]" [class]="'stage bg-' + n.backdrop" [attr.aria-label]="n.title" tabindex="-1">
                  @if (n.cover_url) { <img class="lotimg" [tbPhoto]="n.cover_url" photoSizes="(max-width: 900px) calc(100vw - 60px), 640px" alt="" /> } @else { <tb-car-art [type]="n.vehicle_type" /> }
                </a>
                <div class="wl-next-body">
                  <span class="muted" style="font-weight:700">Closing next</span>
                  <a [routerLink]="['/lot', n.id]" class="wl-next-title">{{ n.title }}</a>
                  <span class="muted">{{ placeSpec(n) }}</span>
                  <span class="wl-clock" [class.soon]="endsMs(n) - now() < 3600000"><tb-countdown [endsAt]="n.ends_at" /></span>
                  <span class="muted" style="font-size:14px">Ends {{ dateTime(n.ends_at) }}</span>
                  <ng-container *ngTemplateOutlet="priceBlock; context: { $implicit: n, big: true }" />
                  <div class="wl-chips"><ng-container *ngTemplateOutlet="chips; context: { $implicit: n }" /></div>
                  <div class="wl-next-act">
                    <ng-container *ngTemplateOutlet="bidButton; context: { $implicit: n, small: false }" />
                    @if (n.watched) { <tb-remind-picker [lotId]="n.id" [initial]="n.remind ? n.remind_hours ?? 1 : null" (changed)="setRemind(n, $event)" /> }
                  </div>
                  @if (n.watched) { <tb-watch-note [lotId]="n.id" [initial]="n.note || ''" (saved)="setNote(n, $event)" /> }
                </div>
              </article>
            }

            @if (rest().length) {
              <section class="wl-list" aria-label="Live">
                @for (i of rest(); track i.id) {
                  <article class="wl-row" [attr.data-testid]="'wl-row-' + i.id">
                    <a [routerLink]="['/lot', i.id]" [class]="'stage bg-' + i.backdrop" [attr.aria-label]="i.title" tabindex="-1">
                      @if (i.cover_url) { <img class="lotimg" [tbPhoto]="i.cover_url" photoSizes="auto, (max-width: 600px) 260px, 176px" alt="" loading="lazy" /> } @else { <tb-car-art [type]="i.vehicle_type" /> }
                    </a>
                    <div class="wl-main">
                      <span class="muted" style="font-size:13px;font-weight:600">Listing #{{ i.id }}@if (place(i)) {, {{ place(i) }}}</span>
                      <a [routerLink]="['/lot', i.id]" class="wl-title">{{ i.title }}</a>
                      @if (spec(i)) { <span class="muted" style="font-size:14px">{{ spec(i) }}</span> }
                      <div class="wl-chips"><ng-container *ngTemplateOutlet="chips; context: { $implicit: i }" /></div>
                      @if (i.watched) { <tb-watch-note [lotId]="i.id" [initial]="i.note || ''" (saved)="setNote(i, $event)" /> }
                    </div>
                    @if (i.method === 'classified') {
                      <div class="wl-time">
                        <span class="muted" style="font-size:13px;font-weight:600">Listed until</span>
                        <span style="font-weight:700">{{ dateTime(i.ends_at) }}</span>
                      </div>
                    } @else {
                      <div class="wl-time">
                        <span class="muted" style="font-size:13px;font-weight:600">Ends in</span>
                        <span class="wl-clock-sm" [class.soon]="endsMs(i) - now() < 3600000"><tb-countdown [endsAt]="i.ends_at" /></span>
                        <span class="muted" style="font-size:13px">{{ dateTime(i.ends_at) }}</span>
                      </div>
                    }
                    <ng-container *ngTemplateOutlet="priceBlock; context: { $implicit: i, big: false }" />
                    <div class="wl-act">
                      @if (status(i).k === 'winning' && canBid(i)) {
                        <button class="btn btn-white" style="height:46px;font-size:15px" (click)="openBid(i)" [attr.data-testid]="'wl-raise-' + i.id">{{ autoLabel(i) }}</button>
                      } @else {
                        <ng-container *ngTemplateOutlet="bidButton; context: { $implicit: i, small: false }" />
                      }
                      <div class="wl-act-row">
                        @if (i.watched) { <tb-remind-picker [lotId]="i.id" [initial]="i.remind ? i.remind_hours ?? 1 : null" (changed)="setRemind(i, $event)" /> } @else { <span class="hint">{{ i.my_max == null && i.price_offer ? 'You made an offer on this' : 'You bid on this' }}</span> }
                      </div>
                      <div class="wl-act-row">
                        <label class="wl-cmp"><input type="checkbox" [checked]="compare().includes(i.id)" [disabled]="!compare().includes(i.id) && compare().length >= 3" (change)="toggleCompare(i.id)" /> Compare</label>
                        @if (i.watched) { <button class="linkbtn" style="color:var(--muted);font-weight:600;font-size:14px" (click)="remove(i)" [attr.aria-label]="'Remove ' + i.title + ' from watchlist'" [attr.data-testid]="'wl-remove-' + i.id">Remove</button> }
                      </div>
                    </div>
                  </article>
                }
              </section>
            }

            @if (finished().length) {
              <section class="wl-list" aria-label="Finished">
                <h2 class="wl-h2">Finished</h2>
                @for (i of finished(); track i.id) {
                  @let s = status(i);
                  <article class="wl-fin" [attr.data-testid]="'wl-fin-' + i.id">
                    <a [routerLink]="['/lot', i.id]" [class]="'stage bg-' + i.backdrop" [attr.aria-label]="i.title" tabindex="-1">
                      @if (i.cover_url) { <img class="lotimg" [tbPhoto]="i.cover_url" photoSizes="auto, 120px" alt="" loading="lazy" /> } @else { <tb-car-art [type]="i.vehicle_type" /> }
                    </a>
                    <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
                      <a [routerLink]="['/lot', i.id]" class="wl-title" style="font-size:18px">{{ i.title }}</a>
                      <span class="muted" style="font-size:14px">{{ result(i, s.k) }}@if (i.ends_at) {. Ended {{ dateTime(i.ends_at) }}}</span>
                      @if (fixedLine(i); as fl) { <a [routerLink]="['/lot', i.id]" fragment="bid" style="font-size:14px;font-weight:700" [attr.data-testid]="'wl-fixed-' + i.id">{{ fl }}</a> }
                    </div>
                    <span class="tag" [style.background]="s.tone" [attr.data-testid]="'wl-status-' + i.id">{{ s.t }}</span>
                    <span style="display:flex;gap:14px;align-items:center;justify-content:flex-end">
                      @if (s.k === 'won') {
                        @if (i.invoice_id) { <a class="btn btn-dark" style="height:42px;font-size:14px" [routerLink]="['/account/invoices', i.invoice_id]" [attr.data-testid]="'wl-purchase-' + i.id">{{ seePurchase }}</a> }
                        @else { <a class="btn btn-dark" style="height:42px;font-size:14px" routerLink="/account" fragment="invoices">{{ seePurchase }}</a> }
                      } @else if (s.k === 'offers') {
                        <a class="btn btn-blue" style="height:42px;font-size:14px" [routerLink]="['/lot', i.id]">Make an offer</a>
                      } @else {
                        <a class="btn btn-white" style="height:42px;font-size:14px" [routerLink]="['/lot', i.id]">View</a>
                      }
                      @if (i.watched) { <button class="linkbtn" style="color:var(--muted);font-weight:600;font-size:14px" (click)="remove(i)" [attr.aria-label]="'Remove ' + i.title + ' from watchlist'">Remove</button> }
                    </span>
                  </article>
                }
              </section>
            }

            @if (compare().length) {
              <div class="wl-bar" role="region" aria-label="Compare">
                <span><b>{{ compare().length }} {{ compare().length === 1 ? 'listing' : 'listings' }}</b> to compare{{ compare().length >= 3 ? " (that's the most)" : '' }}</span>
                <span style="display:flex;gap:8px">
                  <button class="btn btn-white" style="height:42px;font-size:14px" (click)="compare.set([])">Clear</button>
                  <button class="btn btn-blue" style="height:42px;font-size:14px" [disabled]="compare().length < 2" (click)="compareOpen.set(true)" data-testid="wl-compare-open">Compare</button>
                </span>
              </div>
            }
          </div>

          <!-- the watchlist's ad spot, under the listings and their bid buttons, before the saved searches -->
          <tb-ad-slot spot="watch" />

          <div id="searches" style="display:flex;flex-direction:column;gap:18px;margin-top:28px">
            <div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;flex-wrap:wrap">
              <h2 class="d3" style="font-size:44px">Saved searches.</h2>
              <a class="more" style="font-size:17px" routerLink="/auctions">New saved search ›</a>
              @if (data()?.searches?.length) { <span class="muted" style="flex-basis:100%">{{ savedWords.lede }}</span> }
            </div>
            @if (data()?.searches?.length) {
              <div class="ss" data-testid="saved-searches">
                @for (s of data()!.searches; track s.id; let n = $index) {
                  <div [class]="'bg-' + colours[n % colours.length]">
                    <!-- how many went live since they last opened it (migration 153); opened, the new ones come first, marked -->
                    <span style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><b style="font-size:19px;letter-spacing:-0.02em;min-width:0;overflow-wrap:anywhere">{{ s.label }}</b>
                      @if (newCount(s.new_count); as c) { <b class="new-tag" [attr.data-testid]="'search-new-' + s.id">{{ c }}</b> }</span>
                    @if (s.new_count === 0) { <span style="font-weight:500" [attr.data-testid]="'search-none-' + s.id">{{ savedWords.none }}</span> }
                    <span style="font-weight:500">We'll alert you to new matches.</span>
                    <span style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px">
                      <a class="tag" style="background:var(--ink);color:#FFFFFF;height:32px" routerLink="/auctions" [queryParams]="savedParams(s)">See matches ›</a>
                      <button class="linkbtn" style="font-size:14px" (click)="deleteSearch(s)" [attr.aria-label]="'Delete the saved search ' + s.label">Delete</button>
                    </span>
                  </div>
                }
              </div>
            } @else if (data()) {
              <div class="empty" style="padding:36px"><span class="muted">{{ searchesEmpty }}</span></div>
            }
          </div>

          <div id="sellers" style="display:flex;flex-direction:column;gap:18px;margin-top:28px" data-testid="fav-sellers">
            <div style="display:flex;flex-direction:column;gap:6px">
              <h2 class="d3" style="font-size:44px">Favourite sellers.</h2>
              <span class="muted">{{ favouriteHint }}</span>
            </div>
            @if (data()?.sellers?.length) {
              <div class="ss">
                @for (s of data()!.sellers; track s.name; let n = $index) {
                  <div [class]="'bg-' + colours[(n + 2) % colours.length]">
                    <b style="font-size:19px;letter-spacing:-0.02em;word-break:break-word">{{ s.name }}</b>
                    <span style="font-weight:500">{{ summaryLine(s.summary) }}</span>
                    <span style="font-weight:500">{{ s.live ? s.live + ' listed now' : 'Nothing listed right now' }}</span>
                    <span style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px">
                      <a class="tag" style="background:var(--ink);color:#FFFFFF;height:32px" [routerLink]="['/members', s.name]">See their listings ›</a>
                      <button class="linkbtn" style="font-size:14px" (click)="unfavourite(s)" [attr.aria-label]="'Remove ' + s.name + ' from your favourite sellers'">Remove</button>
                    </span>
                  </div>
                }
              </div>
            } @else if (data()) {
              <div class="empty" style="padding:36px"><span class="muted">{{ sellersEmpty }}</span></div>
            }
          </div>
        </div>
      </div>
    </div>

    <ng-template #priceBlock let-i let-big="big">
      @if (i.method === 'buynow') {
        <!-- Buy Now only (migration 89): its price each, and how many are left -->
        <div class="wl-price" [class.big]="big">
          <span class="muted">{{ buyOnly.label }}</span>
          <span class="wl-pair"><b [attr.data-testid]="'wl-bid-' + i.id">{{ money(i.buy_now_price ?? i.start_price) }}</b></span>
          @if (i.status === 'live' && (i.quantity || 1) > 1) { <span class="muted" style="font-size:13px">{{ available(i) }}</span> }
        </div>
      } @else if (i.method === 'classified') {
        <div class="wl-price" [class.big]="big">
          @let ask = asking(i);
          @if (!ask.poa) { <span class="muted">{{ askingWords.label }}</span> }
          <span class="wl-pair"><b [attr.data-testid]="'wl-bid-' + i.id">{{ ask.price }}</b></span>
          @if (ask.full; as full) { <span class="muted">{{ including }}</span><span class="wl-pair"><b [attr.data-testid]="'wl-full-' + i.id">{{ full }}</b></span> }
          @if (i.near_offer && !ask.poa) { <span class="muted" style="font-size:13px">{{ askingWords.nearOffer }}</span> }
        </div>
      } @else {
        <div class="wl-price" [class.big]="big">
          <span class="muted">{{ i.status === 'sold' ? (i.sold_price ? bidWords.soldFor : soldByOffer.card) : i.bid_count ? bidWords.current : bidWords.start }}</span>
          <span class="wl-pair"><b [attr.data-testid]="'wl-bid-' + i.id">{{ i.status === 'sold' && !i.sold_price ? soldByOffer.title : money(i.status === 'sold' ? i.sold_price : i.bid_count ? i.current_bid : base(i)) }}</b></span>
          <span class="muted" style="font-size:13px">{{ i.bid_count }} {{ i.bid_count === 1 ? 'bid' : 'bids' }}@if (i.my_max != null && i.status !== 'sold') { · {{ yours(i) }}}</span>
        </div>
      }
    </ng-template>

    <ng-template #chips let-i>
      @let s = status(i);
      <span class="tag" [style.background]="s.tone" [style.color]="s.k === 'outbid' ? '#FFFFFF' : null" [attr.data-testid]="'wl-status-' + i.id">{{ s.t }}</span>
      @if (i.status === 'live' && i.method !== 'classified' && i.method !== 'buynow') {
        @let r = reserve(i);
        <span class="tag" [style.background]="r.tone">{{ r.t }}</span>
        @if (i.buy_now_price && i.current_bid < i.buy_now_price) { <span class="tag" style="background:var(--lime)">{{ bidWords.buyNow }} {{ money(i.buy_now_price) }}</span> }
      }
      @if (offerLine(i); as ol) { <a [routerLink]="['/lot', i.id]" fragment="bid" style="flex-basis:100%;font-size:14px;font-weight:700" [attr.data-testid]="'wl-offer-' + i.id">{{ ol }}</a> }
    </ng-template>

    <ng-template #bidButton let-i let-small="small">
      @if (i.is_seller) {
        <span class="hint">Your listing</span>
      } @else if (i.method === 'classified') {
        <a class="btn btn-blue" [style.height.px]="small ? 40 : 48" [style.font-size.px]="small ? 14 : 15" [routerLink]="['/lot', i.id]" fragment="bid" [attr.data-testid]="'wl-contact-' + i.id">{{ askingWords.contact }}</a>
      } @else if (i.method === 'buynow') {
        @if (isLive(i) && left(i) > 0) { <a class="btn btn-blue" [style.height.px]="small ? 40 : 48" [style.font-size.px]="small ? 14 : 15" [routerLink]="['/lot', i.id]" fragment="bid" [attr.data-testid]="'wl-buy-' + i.id">{{ buyOnly.buy }}</a> }
      } @else if (!canBid(i)) {
        <a class="btn btn-blue" [style.height.px]="small ? 40 : 48" [style.font-size.px]="small ? 14 : 15" [routerLink]="['/lot', i.id]">Place bid</a>
      } @else {
        <button class="btn btn-blue" [style.height.px]="small ? 40 : 48" [style.font-size.px]="small ? 14 : 15" [style.padding]="small ? '0 16px' : null" (click)="openBid(i)" [attr.data-testid]="'wl-bidbtn-' + i.id">Bid {{ money(nextBid(i)) }}</button>
      }
    </ng-template>

    @if (compareOpen()) {
      <tb-modal title="Compare" (closed)="compareOpen.set(false)">
        <div style="overflow-x:auto" data-testid="wl-compare">
          <table class="wl-ctable">
            <thead><tr><th scope="col"><span class="hide">Listing</span></th>
              @for (i of comparing(); track i.id) {
                <th scope="col">
                  <a [routerLink]="['/lot', i.id]" [class]="'stage bg-' + i.backdrop" [attr.aria-label]="i.title">@if (i.cover_url) { <img class="lotimg" [tbPhoto]="i.cover_url" photoSizes="200px" alt="" /> } @else { <tb-car-art [type]="i.vehicle_type" /> }</a>
                  <a [routerLink]="['/lot', i.id]" class="blue" style="font-weight:800">{{ i.title }}</a>
                </th>
              }
            </tr></thead>
            <tbody>
              <tr><th scope="row">Current bid</th>@for (i of comparing(); track i.id) { <td>{{ i.method === 'classified' ? (asking(i).poa ? asking(i).price : askingWords.label + ' ' + askingText(i)) : i.method === 'buynow' ? buyOnly.label + ' ' + money(i.buy_now_price ?? i.start_price) : i.status === 'sold' && !i.sold_price ? soldByOffer.title : money(i.status === 'sold' ? i.sold_price : i.current_bid) }}</td> }</tr>
              <tr><th scope="row">Buyer fees</th>@for (i of comparing(); track i.id) { <td>None</td> }</tr>
              <tr><th scope="row">Ends</th>@for (i of comparing(); track i.id) { <td>@if (isLive(i)) { <tb-countdown [endsAt]="i.ends_at" /><br /><span class="muted">{{ dateTime(i.ends_at) }}</span> } @else { Ended }</td> }</tr>
              <tr><th scope="row">Details</th>@for (i of comparing(); track i.id) { <td>{{ spec(i) || '–' }}</td> }</tr>
              <tr><th scope="row">Year</th>@for (i of comparing(); track i.id) { <td>{{ i.year || '–' }}</td> }</tr>
              <tr><th scope="row">Location</th>@for (i of comparing(); track i.id) { <td>{{ place(i) || '–' }}</td> }</tr>
              <tr><th scope="row">Reserve</th>@for (i of comparing(); track i.id) { <td>{{ i.method === 'classified' || i.method === 'buynow' ? '–' : reserve(i).t }}</td> }</tr>
              <tr><th scope="row">Bids</th>@for (i of comparing(); track i.id) { <td>{{ i.bid_count }}</td> }</tr>
              <tr><th scope="row">You</th>@for (i of comparing(); track i.id) { <td>{{ status(i).t }}</td> }</tr>
            </tbody>
          </table>
        </div>
        <button class="btn btn-soft" (click)="compareOpen.set(false)">Close</button>
      </tb-modal>
    }

    @if (bidding(); as b) {
      @if (stage() === 'confirm') {
        <tb-bid-confirm [title]="b.title" [sellerType]="b.seller_type" [typed]="draft.typed()" [auto]="draft.auto()" [side]="side(b)" [busy]="busy()" (place)="placeBid(b)" (makeAuto)="draft.pick(true)" (closed)="unconfirm()" />
      } @else {
        <tb-modal [title]="draft.button()" (closed)="bidId.set(null)">
          <p class="muted" style="margin:0">{{ b.title }}. {{ b.bid_count ? bidWords.current : bidWords.start }} {{ money(b.bid_count ? b.current_bid : base(b)) }}@if (b.my_max != null) {, {{ yours(b) }}}. <tb-countdown [endsAt]="b.ends_at" /> left.</p>
          <form (submit)="review($event)" style="display:flex;flex-direction:column;gap:12px" novalidate>
            <tb-bid-amount [draft]="draft" testid="wl-bid-amount" hintId="qbhelp" />
            @if (err()) { <div class="notice bad" role="status">{{ err() }}</div> }
            <button class="btn btn-blue" data-testid="wl-bid-review">{{ draft.button() }}</button>
            <button type="button" class="btn btn-soft" (click)="bidId.set(null)">Cancel</button>
          </form>
        </tb-modal>
      }
    }

    @if (toast(); as t) {
      <div class="wl-toast" role="status" data-testid="wl-toast" [style.bottom.px]="compare().length ? 96 : null">
        <span>{{ t.text }}</span>
        @if (t.undo) { <button class="linkbtn" style="color:#FFFFFF" (click)="runUndo(t.undo)">Undo</button> }
      </div>
    }
  `,
})
export class WatchlistPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly fragment = inject(ActivatedRoute).snapshot.fragment;

  readonly tabs = WATCH_TABS;
  readonly sorts = WATCH_SORTS;
  readonly empty = WATCH_EMPTY;
  readonly searchesEmpty = SEARCHES_EMPTY;
  readonly savedWords = SAVED_SEARCHES;
  readonly newCount = newCount;
  readonly savedParams = savedParams;
  readonly sellersEmpty = SELLERS_EMPTY;
  readonly favouriteHint = FAVOURITE_HINT;
  readonly seePurchase = SEE_PURCHASE;
  readonly colours = COLOURS;
  readonly money = money;
  readonly dateTime = dateTime;
  readonly summaryLine = summaryLine;
  readonly result = watchResult;
  /** an offer still open to them (migration 131) */
  fixedLine(i: WatchItem) { return fixedOfferWatchLine(i.fixed_offer); }
  /** their offer waiting on its seller, or a counter-offer waiting on them (migration 150) */
  offerLine(i: WatchItem) { return offerWatchLine(i.price_offer, i.state); }
  readonly soldByOffer = SOLD_BY_OFFER;
  readonly reserve = reserveTag;
  readonly askingWords = ASKING_WORDS;
  readonly buyOnly = BUY_ONLY;
  readonly bidWords = BID_WORDS;
  readonly endsMs = endsMs;
  readonly nextBid = (i: WatchItem) => nextBid({ current_bid: Number(i.current_bid) || 0, bid_count: i.bid_count, start_price: Number(i.start_price) || 0 });

  readonly me = signal<Me | null>(null);
  readonly data = signal<Watchlist | null>(null);
  readonly tab = signal(this.pick(this.query.get('f'), WATCH_TABS, 'all'));
  readonly sort = signal(this.pick(this.query.get('sort'), WATCH_SORTS, 'ending'));
  readonly now = signal(Date.now());
  readonly compare = signal<number[]>([]);
  readonly compareOpen = signal(false);
  readonly toast = signal<{ text: string; undo?: () => Promise<void> } | null>(null);
  /** the listing being bid on, as it is now (its price keeps up while the box is open) */
  readonly bidId = signal<number | null>(null);
  readonly bidding = computed(() => this.items().find((i) => i.id === this.bidId()) ?? null);
  readonly draft = new BidDraft(() => this.side(this.bidding()));
  readonly stage = signal<'amount' | 'confirm'>('amount');
  readonly err = signal('');
  readonly busy = signal(false);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly items = computed(() => this.data()?.items ?? []);
  // what they watch, have bid on, or have an offer on that's still going (migration 150)
  readonly visible = computed(() => this.items().filter((i) => i.watched || i.my_max != null || !!i.price_offer));
  private readonly userId = computed(() => this.me()?.user?.id ?? '');

  readonly counts = computed(() => {
    const v = this.visible();
    const c: Record<string, number> = { all: v.length, soon: v.filter((i) => this.soon(i)).length };
    for (const k of ['winning', 'outbid', 'won', 'lost']) c[k] = v.filter((i) => this.status(i).k === k).length;
    return c;
  });
  readonly summary = computed(() => watchSummary({
    total: this.visible().length, live: this.visible().filter((i) => this.isLive(i)).length,
    soon: this.counts()['soon'], winning: this.counts()['winning'], outbid: this.counts()['outbid'],
  }));
  readonly shown = computed(() => {
    const tab = this.tab();
    return this.visible().filter((i) => tab === 'all' || (tab === 'soon' ? this.soon(i) : this.status(i).k === tab));
  });
  private readonly live = computed(() => this.shown().filter((i) => this.isLive(i)).sort((a, b) => this.order(a, b)));
  // what's closing next is an auction (an asking price runs its days, and nobody bids on it)
  readonly next = computed(() => ((this.tab() === 'all' || this.tab() === 'soon') && this.sort() === 'ending' ? this.live().find((i) => i.method !== 'classified' && i.method !== 'buynow') : undefined));
  readonly rest = computed(() => { const n = this.next(); return n ? this.live().filter((i) => i !== n) : this.live(); });
  readonly finished = computed(() => this.shown().filter((i) => !this.isLive(i))
    .sort((a, b) => (this.sort() === 'ending' ? endsMs(b) - endsMs(a) : this.order(a, b))));
  readonly outbid = computed(() => (this.tab() === 'all' ? this.visible().filter((i) => this.status(i).k === 'outbid').sort((a, b) => endsMs(a) - endsMs(b)) : []));
  readonly outbidLine = computed(() => outbidOn(this.outbid().length));
  readonly comparing = computed(() => this.compare().map((id) => this.items().find((i) => i.id === id)).filter((i): i is WatchItem => !!i));

  constructor() {
    privatePage('Watchlist');
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      void this.start();
      // the clock for "ending today" and the closing order, and the prices, kept up to date while the page is open
      let round = 0;
      const tick = setInterval(() => {
        this.now.set(Date.now());
        if (document.visibilityState !== 'visible') return;
        round += 1;
        // the last hour every 15 seconds, everything else every minute
        this.check((i) => round % 4 === 0 || endsMs(i) - Date.now() < 3_600_000);
      }, 15_000);
      const onVis = () => { if (document.visibilityState === 'visible') this.check(() => true); };
      document.addEventListener('visibilitychange', onVis);
      destroy.onDestroy(() => {
        clearInterval(tick);
        document.removeEventListener('visibilitychange', onVis);
        if (this.toastTimer) clearTimeout(this.toastTimer);
      });
    });
  }

  private pick(v: string | null, list: [string, string][], fallback: string) {
    return list.some(([k]) => k === v) ? (v as string) : fallback;
  }

  private async start() {
    const me = await this.session.member('/watchlist');
    if (!me) return;
    this.me.set(me);
    await this.load();
    if (this.fragment) setTimeout(() => document.getElementById(this.fragment!)?.scrollIntoView());
  }

  async load() {
    try {
      this.data.set(await firstValueFrom(this.api.get<Watchlist>('/api/watchlist')));
    } catch (x) {
      this.say(errorText(x));
      this.data.set(this.data() ?? { items: [], searches: [], sellers: [] });
    }
  }

  // ---- what's shown
  isLive(i: WatchItem) { return i.status === 'live' && (!i.ends_at || endsMs(i) > this.now()); }
  private soon(i: WatchItem) { return this.isLive(i) && endsMs(i) - this.now() < 86_400_000; }
  status(i: WatchItem): Status { return watchState(i, this.userId(), this.now()); }
  private price(i: WatchItem) {
    if (i.method === 'buynow') return Number(i.buy_now_price ?? i.start_price ?? 0);
    return i.status === 'sold' ? Number(i.sold_price || 0) : i.method === 'classified' ? Number(i.asking_price ?? i.start_price ?? 0) : Number(i.current_bid || 0);
  }
  /** an asking price as it shows (migration 164): in full, plus GST with the full price too, or on application */
  asking(i: WatchItem) { return askingView(i); }
  readonly askingText = askingText;
  readonly including = PRICE_WAYS.includingLabel;
  private order(a: WatchItem, b: WatchItem) {
    const s = this.sort();
    // one with its price on application has none to sort by: last, dearest or cheapest first
    if (s === 'low' || s === 'high') { const none = (i: WatchItem) => Number(i.method === 'classified' && askingView(i).poa); if (none(a) !== none(b)) return none(a) - none(b); }
    return s === 'added' ? String(b.added_at || '').localeCompare(String(a.added_at || ''))
      : s === 'low' ? this.price(a) - this.price(b) : s === 'high' ? this.price(b) - this.price(a) : endsMs(a) - endsMs(b);
  }
  base(i: WatchItem) { return Math.max(Number(i.current_bid) || 0, Number(i.start_price) || 0); }
  /** a Buy Now only listing's (migration 89): how many are left */
  left(i: WatchItem) { return leftOf(i); }
  available(i: WatchItem) { return availableLine(leftOf(i)); }
  place(i: WatchItem) { return [i.suburb, i.state].filter(Boolean).join(', '); }
  spec(i: WatchItem) { return specLine(i) || [i.year, i.make, i.model].filter(Boolean).join(' '); }
  placeSpec(i: WatchItem) { return [this.place(i), this.spec(i)].filter(Boolean).join(' · '); }
  canBid(i: WatchItem) {
    const m = this.me();
    return !!m?.user && m.missing.length === 0 && m.profile?.terms_current !== false && !i.is_seller;
  }

  pickTab(k: string) { this.tab.set(k); this.remember(); }
  pickSort(k: string) { this.sort.set(this.pick(k, WATCH_SORTS, 'ending')); this.remember(); }
  private remember() {
    const q = new URLSearchParams({ f: this.tab(), sort: this.sort() }).toString();
    this.location.replaceState('/watchlist', q);
  }

  // ---- the prices, from the listing's live endpoint (kept a second at the edge)
  private check(which: (i: WatchItem) => boolean) {
    const ids = this.items().filter((i) => i.status === 'live' && which(i)).sort((a, b) => endsMs(a) - endsMs(b)).slice(0, 40).map((i) => i.id);
    for (const id of ids) {
      void firstValueFrom(this.api.get<Live>(`/api/lots/${id}/live`)).then((v) => this.apply(id, v), () => undefined);
    }
  }
  private apply(id: number, next: Live) {
    this.patch(id, (i) => {
      if (olderCopy(next, i)) return i;   // from before the one shown (the edge keeps a copy a second or two)
      const merged = { ...i } as Record<string, unknown>;
      for (const k of LIVE_KEYS) if (next[k] !== undefined) merged[k] = next[k];
      if (next.current_bid != null) merged['current_bid'] = Number(next.current_bid);
      return merged as unknown as WatchItem;
    });
  }
  private patch(id: number, change: (i: WatchItem) => WatchItem) {
    const d = this.data();
    if (d) this.data.set({ ...d, items: d.items.map((i) => (i.id === id ? change(i) : i)) });
  }

  // ---- actions
  private say(text: string, undo?: () => Promise<void>) {
    this.toast.set({ text, undo });
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), undo ? 8000 : 6000);
  }
  runUndo(undo: () => Promise<void>) { this.toast.set(null); void undo(); }

  async remove(i: WatchItem) {
    try {
      await firstValueFrom(this.api.post('/api/watch', { lotId: i.id, on: false }));
    } catch {
      this.say(WATCH_TOAST.failed);
      return;
    }
    this.patch(i.id, (x) => ({ ...x, watched: false }));
    this.compare.update((c) => c.filter((x) => x !== i.id));
    this.counted();
    this.say(WATCH_TOAST.removed(i.title), async () => {
      await firstValueFrom(this.api.post('/api/watch', {
        lotId: i.id, on: true, remindHours: i.remind ? i.remind_hours ?? 1 : null, ...(i.note ? { note: i.note } : {}),
      })).catch(() => undefined);
      this.patch(i.id, (x) => ({ ...x, watched: true }));
      this.counted();
      this.say(WATCH_TOAST.back);
    });
  }

  /** A reminder or note saved from a row: kept here too, so it's the same wherever the listing shows next. */
  setRemind(i: WatchItem, hours: number | null) {
    this.patch(i.id, (x) => ({ ...x, remind: hours !== null, remind_hours: hours ?? x.remind_hours }));
  }
  setNote(i: WatchItem, note: string | null) {
    this.patch(i.id, (x) => ({ ...x, note }));
  }

  /** The header's heart counts what's watched: asked again after a change. */
  private counted() { void this.session.load(true).catch(() => undefined); }

  toggleCompare(id: number) {
    this.compare.update((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= 3 ? c : [...c, id]));
  }

  async deleteSearch(s: SavedSearch) {
    try {
      await firstValueFrom(this.api.request('DELETE', '/api/saved-searches', { id: s.id }));
      const d = this.data();
      if (d) this.data.set({ ...d, searches: d.searches.filter((x) => x.id !== s.id) });
    } catch (x) {
      this.say(errorText(x));
    }
  }

  async unfavourite(s: Fav) {
    try {
      await firstValueFrom(this.api.post('/api/favourites', { name: s.name, on: false }));
      const d = this.data();
      if (d) this.data.set({ ...d, sellers: d.sellers.filter((x) => x.name !== s.name) });
    } catch (x) {
      this.say(errorText(x));
    }
  }

  // ---- bidding without leaving the page (the listing's own rules: place_bid)
  /** a listing and the member's side of it (bidding.ts) */
  side(i: WatchItem | null): BidSide {
    const buyNow = Number(i?.buy_now_price) || 0, bid = Number(i?.current_bid) || 0;
    return { bid, bids: i?.bid_count ?? 0, start: Number(i?.start_price) || 0, reserve: !!i && reserveOpen(i), buyNow: buyNow > bid ? buyNow : null,
      leading: !!i?.leader_id && i.leader_id === this.userId(), max: i?.my_max ?? null, auto: !!i?.my_auto };
  }
  /** "your bid $505", "your auto-bid $1,000" */
  yours(i: WatchItem) { return i.my_max == null ? '' : bidYours(Number(i.my_max), !!i.my_auto); }
  /** for one who's in front: "Set auto-bid", or "Change auto-bid" */
  autoLabel(i: WatchItem) { return bidButton(this.side(i), true); }
  openBid(i: WatchItem) {
    this.draft.reset();
    this.err.set('');
    this.stage.set('amount');
    this.bidId.set(i.id);
  }
  review(e: Event) {
    e.preventDefault();
    const why = this.draft.review();
    this.err.set(why ?? '');
    if (!why) this.stage.set('confirm');
  }
  unconfirm() {
    this.stage.set('amount');
    this.draft.back();
  }
  async placeBid(i: WatchItem) {
    const max = this.draft.typed(), auto = this.draft.auto();
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<BidAnswer>('/api/bid', { lotId: i.id, max, auto }));
      if (d.live) this.apply(i.id, d.live);
      this.patch(i.id, (x) => ({ ...x, my_max: max, my_auto: auto }));
      this.bidId.set(null);
      this.counted();
      this.say(`${i.title}: ${bidDone({ ...d, current_bid: Number(d.current_bid), max, auto }).text}`);
      this.check((x) => x.id === i.id);
    } catch (x) {
      // the current Terms need accepting first: the listing's page asks for that
      if ((x as { status?: number }).status === 409) { this.bidId.set(null); await this.router.navigate(['/lot', i.id]); return; }
      this.err.set(errorText(x, "That bid didn't go through."));
      this.unconfirm();
    } finally {
      this.busy.set(false);
    }
  }
}
