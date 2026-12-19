import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Lot } from '@/lib/types';
import { money } from '@/lib/format';
import { specLine, kindLabel } from '@/lib/vehicles';
import { cardLook, FEATURED_LABEL, isParts } from '@/lib/listingPlans';
import { ASKING_WORDS, ON_SALE, listedAgo, saleLines } from '@/lib/buyWords';
import { Site } from '../core/site';
import { CarArt } from './car-art';
import { Countdown } from './countdown';
import { CompareTick } from './compare';

/**
 * A listing's card, the Trade Me way (the first website's LotCard, marketplace branch): the photo with the time left,
 * the reserve, where it is, the title and what it is, then the price the buyer pays and Buy Now (no buyer fees, so no
 * all-in line), and the tick to compare it. An asking price (migration 64) shows its price and when it was listed, never
 * a countdown, a reserve or bids; on a store's sale (migration 67), how much off and the price it was.
 */
@Component({
  selector: 'tb-lot-card',
  imports: [RouterLink, CarArt, Countdown, CompareTick],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let l = lot();
    <article class="card mcard" [class.hl]="look().highlighted" [attr.data-testid]="look().featured ? 'card-featured' : look().highlighted ? 'card-highlighted' : 'card-market'">
      <a [routerLink]="['/lot', l.id]" [class]="'stage bg-' + l.backdrop" [attr.aria-label]="l.title" style="display:block">
        @if (cover(); as src) { <img class="lotimg" [src]="src" alt="" loading="lazy" /> } @else { <tb-car-art [type]="l.vehicle_type" /> }
        @if (listed(); as text) {
          <span class="time" data-testid="card-listed">{{ text }}</span>
        } @else if (label(); as text) {
          <span class="time ended">{{ text }}</span>
        } @else {
          <span class="time" [class.soon]="soon()"><tb-countdown [endsAt]="l.ends_at" /></span>
        }
        @if (reserve(); as r) {
          <span class="status-tag" data-testid="card-reserve" [style.background]="r === 'No reserve' ? 'var(--lime)' : 'var(--mint)'" style="color:var(--ink)">{{ r }}</span>
        }
        @if (sale(); as s) { <span class="status-tag" data-testid="card-sale" style="background:var(--sun);color:var(--ink)">{{ s.off || onSale }}</span> }
      </a>
      <a [routerLink]="['/lot', l.id]" class="meta">
        <span class="loc">{{ l.suburb }} {{ l.state }}@if (look().featured) {<span class="feat-tag" title="The seller paid for Premium, so it comes first in the default order">{{ featured }}</span>}</span>
        <span class="ttl">{{ l.title }}</span>
        @if (look().subtitle && l.subtitle) { <span class="cardsub">{{ l.subtitle }}</span> }
        @if (spec()) { <span class="muted">{{ spec() }}</span> }
        <span class="pricerows" [attr.data-testid]="asking() ? 'card-asking' : null">
          <span><span>{{ priceLabel() }}</span><b>{{ price() }}</b></span>
          @if (buyNow(); as bn) { <span><span>Buy Now</span><b data-testid="card-buynow">{{ bn }}</b></span> }
          @if (sale(); as s) { <span class="was-price" data-testid="card-was">{{ s.was }}</span> }
        </span>
      </a>
      @if (l.status !== 'sold' && !parts()) { <tb-compare-tick [id]="l.id" [title]="l.title" [small]="true" /> }
    </article>
  `,
})
export class LotCard {
  readonly lot = input.required<Lot & { cover_url?: string | null }>();
  private readonly site = inject(Site);
  readonly featured = FEATURED_LABEL;

  readonly parts = computed(() => isParts(this.lot().category));
  readonly asking = computed(() => this.lot().method === 'classified');
  readonly listed = computed(() => (this.asking() && this.lot().status === 'live' ? listedAgo(this.lot().starts_at) : null));
  /** a store's sale (migration 67): how much off on the photo, the price it was under the price */
  readonly sale = computed(() => (this.asking() && this.lot().status === 'live' ? saleLines(this.lot()) : null));
  readonly onSale = ON_SALE;
  readonly look = computed(() => (this.lot().status === 'live' ? cardLook(this.lot()) : { featured: false, highlighted: false, subtitle: false }));
  readonly cover = computed(() => this.lot().cover_url || this.site.photo(this.lot().cover_path));
  readonly label = computed(() => {
    const l = this.lot();
    if (l.status === 'live') return null;
    return l.status === 'sold' ? 'Sold' : l.status === 'offers' ? 'Make an offer' : l.status === 'referred' ? 'Under offer' : 'Closed';
  });
  readonly soon = computed(() => {
    const l = this.lot();
    return l.status === 'live' && !!l.ends_at && new Date(l.ends_at).getTime() - Date.now() < 86_400_000;
  });
  readonly reserve = computed(() => {
    const l = this.lot();
    if (l.status !== 'live' || this.asking()) return null;
    return !l.has_reserve ? 'No reserve' : l.reserve_met ? 'Reserve met' : null;
  });
  readonly spec = computed(() => {
    const l = this.lot();
    // car parts and stereos (isParts, not List an item's rules, so the cards don't carry them into every page)
    if (isParts(l.category)) return [l.condition === 'new' ? 'New' : l.condition === 'used' ? 'Used' : null, kindLabel(l.category, l.kind)].filter(Boolean).join(' · ');
    return [specLine(l) || [l.year, l.make].filter(Boolean).join(' '), l.registration === 'unregistered' ? 'Unregistered' : null].filter(Boolean).join(' · ');
  });
  readonly priceLabel = computed(() => {
    const l = this.lot();
    if (this.asking()) return l.near_offer ? `${ASKING_WORDS.label}, ${ASKING_WORDS.nearOffer}` : ASKING_WORDS.label;
    return l.status === 'sold' ? 'Sold for' : l.bid_count ? `Current bid · ${l.bid_count} bid${l.bid_count === 1 ? '' : 's'}` : 'Starting price';
  });
  readonly price = computed(() => {
    const l = this.lot();
    if (this.asking()) return money(l.asking_price ?? l.start_price);
    return money(l.status === 'sold' ? l.sold_price : Math.max(l.current_bid || 0, l.start_price || 0));
  });
  readonly buyNow = computed(() => {
    const l = this.lot();
    return !this.asking() && l.status === 'live' && l.buy_now_price && (l.current_bid || 0) < l.buy_now_price ? money(l.buy_now_price) : null;
  });
}
