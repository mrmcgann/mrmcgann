import { ChangeDetectionStrategy, Component, afterNextRender, computed, effect, inject, input, signal, untracked, type Signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { ListLot } from '@/lib/cardFields';
import { money } from '@/lib/format';
import { cardFacts, specLine, kindLabel, type CardFactIcon } from '@/lib/vehicles';
import { SELLER_TYPE } from '@/lib/listing';
import { cardLook, FEATURED_LABEL, FEATURED_WHY, isParts } from '@/lib/listingPlans';
import { SPIN_TAG } from '@/lib/spins';
import { distanceLine } from '@/lib/places';
import { SHIP_WORDS, cardShipping } from '@/lib/shipping';
import { ASKING_WORDS, BUY_ONLY, ON_SALE, SOLD_BY_OFFER, availableLine, leftOf, listedAgo, saleLines } from '@/lib/buyWords';
import { PRICE_WAYS, askingView } from '@/lib/priceWays';
import { Site } from '../core/site';
import { DeliverTo } from '../core/deliver-to';
import { Live, newest } from '../core/live';
import { Tick } from '../core/tick';
import { canMove, type LiveDoc } from '@/lib/livePrices';
import { CarArt } from './car-art';
import { Countdown } from './countdown';
import { CompareTick } from './compare';
import { Photo } from './photo';

/** Our own simple line drawings, one line each: forty-eight results have two hundred of them, on the server and on every phone. */
const FACT_ICONS: Record<CardFactIcon, string> = {
  place: 'M8 14.5s4.8-4.4 4.8-8.1a4.8 4.8 0 0 0-9.6 0C3.2 10.1 8 14.5 8 14.5ZM6.3 6.4a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0',
  odometer: 'M2.4 11.8a5.6 5.6 0 1 1 11.2 0M8 11.8 10.9 8.4',
  hours: 'M2 8a6 6 0 1 0 12 0a6 6 0 1 0-12 0M8 4.6V8l2.4 1.4',
  fuel: 'M3 14V3.6C3 2.7 3.7 2 4.6 2h3.8c.9 0 1.6.7 1.6 1.6V14M2 14h9M3 7h7M10 6.2 12.2 8v3.6a.9.9 0 0 0 1.8 0V6.4L12.4 4.6',
  gearbox: 'M4 3v10M8 3v10M12 3v5H4',
  engine: 'M2.5 6.5h2.2L6 4.5h4l1.3 2h2.2v5.5h-2.2L10 13.5H6L4.7 12H2.5z',
  kind: 'M2.5 8.6V3c0-.3.2-.5.5-.5h5.6l5 5-6 6zM4.6 5.6a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  condition: 'M8 2.2l1.7 3.4 3.7.5-2.7 2.6.6 3.7L8 10.6l-3.3 1.8.6-3.7-2.7-2.6 3.7-.5z',
  lams: 'M4.5 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM6.5 5v6h3.5',
  berths: 'M2 12.5V4M2 9.5h12v3M14 12.5V10a2.5 2.5 0 0 0-2.5-2.5H7v2',
  length: 'M1.9 10.6 10.6 1.9l3.5 3.5-8.7 8.7zM5 9.6l1.2 1.2M7.1 7.5l1.6 1.6M9.2 5.4l1.2 1.2',
  weight: 'M4.4 6.2h7.2l1.6 7.8H2.8zM6.3 4a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0',
  plates: 'M3.3 5h9.4a1.3 1.3 0 0 1 1.3 1.3v3.4a1.3 1.3 0 0 1-1.3 1.3H3.3a1.3 1.3 0 0 1-1.3-1.3V6.3a1.3 1.3 0 0 1 1.3-1.3zM3 13.5 13 2.5',
};

/** A fact's icon on a search result's card (cardFacts()), in the text's colour. */
@Component({
  selector: 'tb-fact-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="line()" /></svg>`,
})
export class FactIcon {
  readonly icon = input.required<CardFactIcon>();
  readonly line = computed(() => FACT_ICONS[this.icon()]);
}

/**
 * A listing's card, the reference site's way (the first website's LotCard, marketplace branch): the photo with the time left,
 * the reserve, where it is, the title and what it is, then the price the buyer pays and Buy Now (no buyer fees, so no
 * all-in line), and the tick to compare it. An asking price (migration 64) shows its price and when it was listed, never
 * a countdown, a reserve or bids; on a store's sale (migration 67), how much off and the price it was. One that's plus GST
 * (migration 164) shows the full price under it, just as big, and one on application says so.
 *
 * `wide` is a search result's card, laid out as the reference site's: the photo beside the details (on top on a phone), and a
 * live Premium listing larger, with its next two photos beside the cover (the reference site's "4x larger photos"), then who's
 * selling, the title, the facts row with its icons (cardFacts()) and the prices. Either card ends with the business's
 * logo and name while its store is on show (`brand`).
 *
 * The whole card is one link, its title's (styles.css stretches it over the card): one stop for a keyboard, and a heading
 * a screen reader goes from card to card by. The title's first as it's read, then everything else, then what's on the photo.
 */
@Component({
  selector: 'tb-lot-card',
  imports: [RouterLink, NgTemplateOutlet, CarArt, Countdown, CompareTick, FactIcon, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let l = lot();
    @if (wide()) {
      <article class="card mcard rcard" [class.big]="big()" [class.hl]="look().highlighted" [attr.data-testid]="look().featured ? 'card-featured' : look().highlighted ? 'card-highlighted' : 'card-market'">
        <div class="rc-body">
          <div class="meta">
            <h3 class="ttl"><a [routerLink]="['/lot', l.id]">{{ l.title }}</a></h3>
            <span class="loc" data-testid="card-seller">{{ seller() }}@if (look().featured) {<span class="feat-tag" [title]="featuredWhy">{{ featured }}</span>}@if (mark(); as m) {<b class="new-tag" data-testid="card-mark">{{ m }}</b>}</span>
            @if (look().subtitle && l.subtitle) { <span class="cardsub">{{ l.subtitle }}</span> }
            @if (facts().length) {
              <span class="rc-facts" data-testid="card-facts">@for (f of facts(); track f.icon) {<span class="rc-fact"><tb-fact-icon [icon]="f.icon" />{{ f.text }}</span>}</span>
            }
            <ng-container *ngTemplateOutlet="prices" />
            <ng-container *ngTemplateOutlet="brandRow" />
          </div>
          @if (l.status !== 'sold' && !parts()) { <tb-compare-tick [id]="l.id" [title]="l.title" [small]="true" /> }
        </div>
        <div class="rc-pics">
          <div [class]="'stage rc-main bg-' + l.backdrop"><ng-container *ngTemplateOutlet="photo" /></div>
          @if (big()) {
            <div class="rc-more">
              @for (src of more(); track src) { <span [class]="'stage bg-' + l.backdrop"><img class="lotimg" [tbPhoto]="src" [photoSizes]="moreSizes" alt="" loading="lazy" /></span> }
            </div>
          }
        </div>
      </article>
    } @else {
    <article class="card mcard" [class.hl]="look().highlighted" [attr.data-testid]="look().featured ? 'card-featured' : look().highlighted ? 'card-highlighted' : 'card-market'">
      <div class="meta">
        <h3 class="ttl"><a [routerLink]="['/lot', l.id]">{{ l.title }}</a></h3>
        <span class="loc">{{ l.suburb }} {{ l.state }}@if (away(); as a) {<span data-testid="card-away"> · {{ a }}</span>}@if (look().featured) {<span class="feat-tag" [title]="featuredWhy">{{ featured }}</span>}</span>
        @if (look().subtitle && l.subtitle) { <span class="cardsub">{{ l.subtitle }}</span> }
        @if (spec()) { <span class="muted">{{ spec() }}</span> }
        <ng-container *ngTemplateOutlet="prices" />
        <ng-container *ngTemplateOutlet="brandRow" />
      </div>
      @if (l.status !== 'sold' && !parts()) { <tb-compare-tick [id]="l.id" [title]="l.title" [small]="true" /> }
      <div [class]="'stage bg-' + l.backdrop"><ng-container *ngTemplateOutlet="photo" /></div>
    </article>
    }

    <ng-template #photo>
      @if (cover(); as src) { <img class="lotimg" [tbPhoto]="src" [photoSizes]="coverSizes()" alt="" loading="lazy" /> } @else { <tb-car-art [type]="lot().vehicle_type" /> }
      @if (listed(); as text) {
        <span class="time" data-testid="card-listed">{{ text }}</span>
      } @else if (label(); as text) {
        <span class="time ended">{{ text }}</span>
      } @else {
        <span class="time" [class.soon]="soon()"><tb-countdown lead="Closes in" [endsAt]="lot().ends_at" /></span>
      }
      @if (reserve(); as r) {
        <span class="status-tag" data-testid="card-reserve" [style.background]="r === 'No reserve' ? 'var(--lime)' : 'var(--mint)'" style="color:var(--ink)">{{ r }}</span>
      }
      @if (sale(); as s) { <span class="status-tag" data-testid="card-sale" style="background:var(--sun);color:var(--ink)">{{ s.off || onSale }}</span> }
      @if (lot().spin) { <span class="spin-tag" data-testid="card-spin">{{ spinTag }}</span> }
    </ng-template>
    <!-- the business's store while it's on show: its logo and name under the listing, as the reference site's dealer logo
         "appears under your vehicles on the search cards" (the logo beside the name, so it says nothing more) -->
    <ng-template #brandRow>
      @if (store(); as st) {
        <span class="card-store" data-testid="card-store">@if (st.logo_url) {<img [tbPhoto]="st.logo_url" photoSizes="auto, 28px" alt="" loading="lazy" width="28" height="28" />}<span>{{ st.name }}</span></span>
      }
    </ng-template>
    <ng-template #prices>
      <span class="pricerows" [attr.data-testid]="asking() ? 'card-asking' : buyOnly() ? 'card-buy' : null">
        <span>@if (priceLabel(); as pl) {<span>{{ pl }}</span>}<b data-testid="card-price">{{ price() }}</b></span>
        @if (ask()?.full; as full) { <span><span>{{ including }}</span><b data-testid="card-full">{{ full }}</b></span> }
        @if (buyNow(); as bn) { <span><span>Buy Now</span><b data-testid="card-buynow">{{ bn }}</b></span> }
        @if (sale(); as s) { <span class="was-price" data-testid="card-was">{{ s.was }}</span> }
      </span>
      <!-- a part's shipping to where the buyer is, and when it's expected (migration 94: the reference site's "$9.99 shipping nationwide",
           "Expected delivery in 3-5 business days"); other kinds keep "Free shipping" (migration 90) -->
      @if (ship(); as s) {
        <span class="hint" style="margin:0;display:block;color:var(--ink)" [style.font-weight]="s.free ? 700 : 600" [attr.data-testid]="s.free ? 'card-free-ship' : 'card-ship'">{{ s.line }}</span>
        @if (s.eta) { <span class="hint" style="margin:0;display:block" data-testid="card-eta">{{ s.eta }}</span> }
      } @else if (!parts() && lot().ship_free && lot().pickup !== 'must') { <span class="hint" style="margin:0;font-weight:700;color:var(--ink)" data-testid="card-free-ship">{{ freeShip }}</span> }
    </ng-template>
  `,
})
export class LotCard {
  /** a card as the API gives it: the cover's address, and on a live Premium listing in search its next two photos (`more`) */
  readonly given = input.required<ListLot>({ alias: 'lot' });
  /** and as it is now: an auction that's closing within the hour changes on the card as people bid (core/live.ts) */
  private readonly news = signal<Signal<LiveDoc | null> | null>(null);
  readonly lot = computed(() => newest(this.given(), this.news()?.()));
  /** a search result's card, laid out as the reference site's (above) */
  readonly wide = input(false);
  /** the business's name and logo under it: not where every card is the same seller's (its store, its member page, "More from") */
  readonly brand = input(true);
  /** a search result's mark, in the words of the page it's on: "New listing" in a saved search's results (migration 153) */
  readonly mark = input<string | null>(null);
  private readonly site = inject(Site);
  readonly featured = FEATURED_LABEL;
  readonly featuredWhy = FEATURED_WHY;
  /** the 360° tag on a listing with a spin (migration 88: the reference site's "360° tag on your listings") */
  readonly spinTag = SPIN_TAG;
  readonly freeShip = SHIP_WORDS.freeTag;

  constructor() {
    const live = inject(Live), drawn = signal(false);
    afterNextRender(() => drawn.set(true));
    const id = computed(() => this.given().id);
    effect((done) => {
      id();
      if (!drawn() || !canMove(untracked(this.given))) return;
      const card = untracked(() => live.card(() => this.given()));
      this.news.set(card.now);
      done(() => { this.news.set(null); card.stop(); });
    });
  }

  readonly parts = computed(() => isParts(this.lot().category));
  private readonly deliverTo = inject(DeliverTo);
  /** what parts and gear cost to ship, for where the buyer's delivering to (the reference site shows it on its Marketplace's cards) */
  readonly ship = computed(() => (this.parts() ? cardShipping(this.lot(), this.deliverTo.state()) : null));
  /** the next two photos, for a live Premium listing's larger card (the API sends them only for those) */
  readonly more = computed(() => (this.lot().more || []).filter((x): x is string => !!x).slice(0, 2));
  readonly big = computed(() => this.wide() && this.look().featured && this.more().length === 2);
  /** its business's store while it's on show (the API's cards carry it), under the listing */
  readonly store = computed(() => (this.brand() ? this.lot().store ?? null : null));
  /** who's selling, where the reference site shows "Private seller" or the dealer */
  readonly seller = computed(() => SELLER_TYPE[this.lot().seller_type === 'business' ? 'business' : 'private']);
  readonly facts = computed(() => cardFacts(this.lot()));
  /** how far it is from the place a search is near (migration 123), on the classic card (the wide one has it in its facts) */
  readonly away = computed(() => distanceLine(this.lot().distance));
  readonly asking = computed(() => this.lot().method === 'classified');
  /** how its asking price shows (migration 164): in full, plus GST with the full price too, or on application */
  readonly ask = computed(() => (this.asking() ? askingView(this.lot()) : null));
  readonly including = PRICE_WAYS.includingLabel;
  /** Buy Now only (migration 89): its price is the Buy Now price, and how many are left while it's listed */
  readonly buyOnly = computed(() => this.lot().method === 'buynow');
  readonly listed = computed(() => (this.asking() && this.lot().status === 'live' ? listedAgo(this.lot().starts_at) : null));
  /** a store's sale (migration 67): how much off on the photo, the price it was under the price */
  readonly sale = computed(() => (this.asking() && this.lot().status === 'live' ? saleLines(this.lot()) : null));
  readonly onSale = ON_SALE;
  readonly look = computed(() => (this.lot().status === 'live' ? cardLook(this.lot()) : { featured: false, highlighted: false, subtitle: false }));
  readonly cover = computed(() => this.lot().cover_url || this.site.photo(this.lot().cover_path));
  /** how wide the cover's drawn (the photo fits inside its box), for the size the browser downloads (photo.ts): a grid's
   *  card, a search result's (the photo beside the details, on a phone 42% of it) or a Premium result's larger photo */
  readonly coverSizes = computed(() => (!this.wide() ? 'auto, (max-width: 640px) calc(100vw - 32px), 340px'
    : this.big() ? 'auto, (max-width: 640px) calc(100vw - 32px), 680px' : 'auto, (max-width: 640px) 42vw, 300px'));
  /** a Premium result's next two photos, beside the cover (under it, side by side, on a phone) */
  readonly moreSizes = 'auto, (max-width: 640px) 50vw, 340px';
  readonly label = computed(() => {
    const l = this.lot();
    if (l.status === 'live') return null;
    if (this.buyOnly() && l.status === 'sold' && leftOf(l) === 0) return BUY_ONLY.soldOut.replace(/\.$/, '');
    return l.status === 'sold' ? 'Sold' : l.status === 'offers' ? 'Make an offer' : l.status === 'referred' ? 'Under offer' : 'Closed';
  });
  private readonly tick = inject(Tick);
  readonly soon = computed(() => {
    const l = this.lot();
    return l.status === 'live' && !!l.ends_at && new Date(l.ends_at).getTime() - this.tick.now() < 86_400_000;
  });
  readonly reserve = computed(() => {
    const l = this.lot();
    if (l.status !== 'live' || this.asking() || this.buyOnly()) return null;
    return !l.has_reserve ? 'No reserve' : l.reserve_met ? 'Reserve met' : null;
  });
  readonly spec = computed(() => {
    const l = this.lot();
    // parts and gear (isParts, not List an item's rules, so the cards don't carry them into every page)
    if (isParts(l.category)) return [l.condition === 'new' ? 'New' : l.condition === 'used' ? 'Used' : null, kindLabel(l.category, l.kind)].filter(Boolean).join(' · ');
    return [specLine(l) || [l.year, l.make].filter(Boolean).join(' '), l.registration === 'unregistered' ? 'Unregistered' : null].filter(Boolean).join(' · ');
  });
  readonly priceLabel = computed(() => {
    const l = this.lot();
    if (this.ask()) return this.ask()!.poa ? '' : l.near_offer ? `${ASKING_WORDS.label}, ${ASKING_WORDS.nearOffer}` : ASKING_WORDS.label;
    if (this.buyOnly()) return l.status === 'live' && (Number(l.quantity) || 1) > 1 ? `${BUY_ONLY.label} · ${availableLine(leftOf(l))}` : BUY_ONLY.label;
    // an auction sold by an offer (migration 150): how, never for how much
    if (l.status === 'sold' && !l.sold_price) return SOLD_BY_OFFER.card;
    return l.status === 'sold' ? 'Sold for' : l.bid_count ? `Current bid · ${l.bid_count} bid${l.bid_count === 1 ? '' : 's'}` : 'Starting price';
  });
  readonly price = computed(() => {
    const l = this.lot();
    if (this.ask()) return this.ask()!.price;
    if (this.buyOnly()) return money(l.buy_now_price ?? l.start_price);
    if (l.status === 'sold' && !l.sold_price) return SOLD_BY_OFFER.title;
    return money(l.status === 'sold' ? l.sold_price : Math.max(l.current_bid || 0, l.start_price || 0));
  });
  readonly buyNow = computed(() => {
    const l = this.lot();
    return !this.asking() && !this.buyOnly() && l.status === 'live' && l.buy_now_price && (l.current_bid || 0) < l.buy_now_price ? money(l.buy_now_price) : null;
  });
}
