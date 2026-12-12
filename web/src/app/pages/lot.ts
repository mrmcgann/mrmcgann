import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { catchError, map, of, switchMap, tap } from 'rxjs';
import type { Lot } from '@/lib/types';
import { km, money } from '@/lib/format';
import { CAT, LICENCES, kindLabel, truckDetails, truckFeatures, type CategoryKey } from '@/lib/vehicles';
import { WRITE_OFF, consumerRights, isElectrified } from '@/lib/listing';
import { closeLabel } from '@/lib/listingPlans';
import { deliveryLines, isPartsCategory, paymentLines } from '@/lib/listItem';
import { sinceLine, summaryLine } from '@/lib/feedback';
import { Api, type LotBundle } from '../core/api';
import { Site } from '../core/site';
import { Countdown } from '../shared/countdown';
import { LotCard } from '../shared/lot-card';
import { Gallery } from '../shared/gallery';

const shortDate = (s: string) => new Date(s).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

/** The details table, by what it is (Trade Me Motors shows the same few facts for each kind). */
function details(lot: Lot): [string, string][] {
  const rows: [string, unknown][] = isPartsCategory(lot.category)
    ? [['Condition', lot.condition === 'new' ? 'New' : lot.condition === 'used' ? 'Used' : null], ['Type', kindLabel(lot.category, lot.kind)],
       ['Suits', [lot.make, lot.model].filter(Boolean).join(' ') || null], ['Listing', `#${lot.id}`]]
    : [
      ['Year', lot.year], ['Make', lot.make], ['Model', [lot.model, lot.variant].filter(Boolean).join(' ') || null],
      [lot.category === 'cars' ? 'Body style' : 'Type', kindLabel(lot.category, lot.kind) || CAT[lot.category as CategoryKey]?.label],
      ['Kilometres', lot.odometer != null ? km(lot.odometer) : null],
      [lot.category === 'aircraft' ? 'Airframe hours' : 'Hours', lot.hours != null ? `${lot.hours.toLocaleString('en-AU')} hours` : null],
      ['Transmission', lot.transmission], ['Fuel', lot.fuel],
      ['Engine', [lot.engine, lot.engine_cc ? `${lot.engine_cc.toLocaleString('en-AU')} cc` : null].filter(Boolean).join(' · ') || null],
      ['Drive', lot.drive], ['Colour', lot.colour], ['Seats', lot.seats], ['Sleeps', lot.berths], ['Length', lot.length_m ? `${lot.length_m} m` : null],
      ['GVM', lot.gvm_kg ? `${lot.gvm_kg.toLocaleString('en-AU')} kg` : null],
      ['Licence', lot.licence_class ? LICENCES.find((l) => l[0] === lot.licence_class)?.[1] || lot.licence_class : null],
      ['LAMS approved', lot.lams == null ? null : lot.lams ? 'Yes' : 'No'],
      ['Battery health', isElectrified(lot.fuel) && lot.ev_battery_soh != null ? `${lot.ev_battery_soh}%` : null],
      ['Registration', lot.registration === 'registered' ? `Registered${lot.rego_state ? ` (${lot.rego_state})` : ''}${lot.rego_expiry ? `, until ${shortDate(lot.rego_expiry)}` : ''}` : lot.registration === 'unregistered' ? 'Unregistered' : null],
      ['Write-off', lot.write_off_status && lot.write_off_status !== 'unknown' ? WRITE_OFF[lot.write_off_status as keyof typeof WRITE_OFF] : null],
      ['Listing', `#${lot.id}`],
    ];
  return rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, String(v)]);
}

/**
 * A listing, laid out the way Trade Me lays out a listing: the photos and the price box, then the details, the seller's
 * description, pick-up and shipping, payment, the seller and their feedback, and the questions the seller has answered.
 * The same for every visitor (cached at the edge); bidding, watching and asking arrive with sign-in.
 */
@Component({
  selector: 'tb-lot',
  imports: [RouterLink, Countdown, LotCard, Gallery],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bundle(); as b) {
      @let lot = b.lot;
      <div class="localnav"><div class="wrap">
        <span class="n">{{ lot.title }}</span>
        <span style="display:flex;gap:18px;align-items:center;font-size:14px;flex-shrink:0">
          <span class="muted hide-sm">#{{ lot.id }}</span>
          <a class="pill" href="#bid" style="background:var(--blue);color:#FFFFFF;height:34px">{{ lot.status === 'live' ? 'Place bid' : 'Details' }}</a>
        </span>
      </div></div>
      <div class="wrap mlot">
        <div class="mlot-head">
          <nav aria-label="Breadcrumb" class="crumbs left" data-testid="crumbs">
            <a routerLink="/">Home</a><span aria-hidden="true">&nbsp;›&nbsp;</span>
            @if (category(); as c) { <a routerLink="/auctions" [queryParams]="{ cat: c.key }">{{ c.label }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span> }
            <span>#{{ lot.id }}</span>
          </nav>
          <h1 class="mlot-title">{{ lot.title }}</h1>
          @if (lot.subtitle) { <p class="mlot-sub">{{ lot.subtitle }}</p> }
          <div class="mlot-meta" data-testid="lot-meta">
            @if (where()) { <span>{{ where() }}</span> }
            @if (open() && lot.ends_at) { <span>Closes {{ closes() }}</span> }
            <span>{{ b.watchers }} {{ b.watchers === 1 ? 'watcher' : 'watchers' }}</span>
          </div>
        </div>

        <tb-gallery [photos]="b.photos" [backdrop]="lot.backdrop" [type]="lot.vehicle_type" [title]="lot.title" />

        <div class="lotgrid">
          <div class="lotmain">
            <div class="lotsec mlot-sec" data-testid="lot-details">
              <h2 class="mlot-h">Details</h2>
              <div class="mlot-facts">@for (f of facts(); track f[0]) { <div><span class="muted">{{ f[0] }}</span><b>{{ f[1] }}</b></div> }</div>
              @if (truck().length) {
                <div class="tspec" data-testid="truck-details">
                  @for (g of truck(); track g.key) {
                    <div class="tspec-g" [attr.data-group]="g.key"><h3>{{ g.title }}</h3>
                      <div class="rows">@for (r of g.rows; track r[0]) { <div><span class="muted">{{ r[0] }}</span><b style="text-align:right">{{ r[1] }}</b></div> }</div></div>
                  }
                </div>
              }
              @if (features().length) { <div class="tfeat" data-testid="truck-features">@for (f of features(); track f) { <span>{{ f }}</span> }</div> }
            </div>

            <div class="lotsec mlot-sec" data-testid="lot-description">
              <h2 class="mlot-h">Description</h2>
              @if (lot.take) { <p class="mlot-desc">{{ lot.take }}</p> } @else { <p class="muted">The seller hasn't added a description. Ask them below.</p> }
              @if (lot.owner_note) { <p class="mlot-desc">{{ lot.owner_note }}</p> }
              @if (lot.known_faults) { <p class="mlot-desc"><b>Known faults:</b> {{ lot.known_faults }}</p> }
              <span class="hint" style="margin:0">Written by the seller, who is responsible for it.</span>
            </div>

            @if (b.corrections.length) {
              <div class="lotsec mlot-sec" id="changes" data-testid="corrections">
                <h2 class="mlot-h">Changes to this listing</h2>
                <p class="muted" style="margin:0">Everyone bidding on or watching it was told about each change.</p>
                <div class="rows">@for (c of b.corrections; track $index) { <div><span class="muted">{{ c.label }}</span><b style="text-align:right"><s style="color:var(--muted);font-weight:500">{{ c.before }}</s> → {{ c.after }}</b></div> }</div>
              </div>
            }

            <div class="lotsec mlot-sec" id="shipping" data-testid="lot-shipping">
              <h2 class="mlot-h">Pick-up and shipping</h2>
              <ul class="mlot-list">@for (l of delivery(); track l) { <li>{{ l }}</li> }</ul>
              @if (!parts() && lot.registration === 'unregistered') { <span class="hint" style="margin:0">It's unregistered, so it can't be driven on the road until it's registered: bring a trailer or a carrier, or get a permit.</span> }
            </div>

            <div class="lotsec mlot-sec" id="payment" data-testid="lot-payment">
              <h2 class="mlot-h">Payment</h2>
              <ul class="mlot-list">@for (l of payment(); track l) { <li>{{ l }}</li> }</ul>
              <span class="muted" style="font-size:15px">No buyer fees. If you win, you pay the seller directly, and their details are on your purchase page. @if (lot.gst_status === 'inc') {The seller is registered for GST: the price includes it, and they give you a tax invoice.}</span>
              <span class="hint" style="margin:0" data-testid="lot-rights">{{ rights() }} <a class="blue" routerLink="/terms" fragment="m-rights" style="font-weight:700">Your rights ›</a></span>
            </div>

            @if (b.seller; as s) {
              <div class="lotsec mlot-sec" id="seller" data-testid="lot-seller">
                <h2 class="mlot-h">About the seller</h2>
                <div class="stat-row" data-testid="seller-card" style="flex-wrap:wrap;justify-content:center">
                  <span>Sold by @if (s.name) {<a class="blue" [routerLink]="['/members', s.name]" style="font-weight:800" data-testid="seller-name">{{ s.name }}</a> <span class="muted">({{ s.business ? 'business' : 'private seller' }})</span>} @else {<b>{{ s.business ? 'A business seller' : 'A private seller' }}</b>}</span>
                  <span>{{ summary(s.summary) }}</span>
                  @if (s.id_verified) { <span>ID verified</span> }
                  <span class="muted">{{ since(s) }}</span>
                </div>
              </div>
            }

            <div id="questions" class="lotsec mlot-sec">
              <h2 class="mlot-h">Questions and answers</h2>
              @if (!b.questions.length) { <p class="muted" style="margin:0">No questions yet. Ask the seller anything before you bid.</p> }
              @for (q of b.questions; track $index) { <div class="qa"><b>{{ q.question }}</b><span>{{ q.answer }}</span></div> }
            </div>
          </div>

          <aside class="bidcard" id="bid">
            <div class="soft bidbox" data-testid="price-box">
              @if (lot.status === 'live') {
                <span class="muted">{{ lot.bid_count ? 'Current bid' : 'Starting price' }}</span>
                <b class="big" style="font-size:clamp(34px,4vw,48px);letter-spacing:-0.03em">{{ price() }}</b>
                <span class="muted">{{ lot.bid_count ? lot.bid_count + (lot.bid_count === 1 ? ' bid' : ' bids') : 'No bids yet' }} · {{ reserve() }}</span>
                @if (buyNow()) { <span><b>Buy Now {{ buyNow() }}</b></span> }
                <span class="muted">Closes in <b><tb-countdown [endsAt]="lot.ends_at" /></b></span>
                <a class="btn btn-blue" [routerLink]="'/signin'" [queryParams]="{ next: '/lot/' + lot.id }">Sign in to bid</a>
                <span class="hint" style="margin:0">No buyer fees: what you bid is what you pay the seller.</span>
              } @else {
                <span class="muted">{{ lot.status === 'sold' ? 'Sold for' : 'Closed' }}</span>
                @if (lot.status === 'sold') { <b class="big" style="font-size:40px">{{ soldFor() }}</b> }
              }
            </div>
            <div class="soft" style="gap:6px">
              <b style="font-size:17px">Buying safely.</b>
              <span class="muted" style="font-size:14px">Pay only in a way the listing offers, into the account on your purchase page, in the seller's name. Never use bank details sent by email or text.</span>
            </div>
          </aside>
        </div>

        @if (b.similar.length) {
          <div class="mlot-similar">
            <div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;flex-wrap:wrap;margin-bottom:24px">
              <h2 class="d3">More like this.</h2>
              @if (category(); as c) { <a class="more" routerLink="/auctions" [queryParams]="{ cat: c.key }">All {{ c.label.toLowerCase() }} ›</a> }
            </div>
            <div class="grid">@for (l of b.similar; track l.id) { <tb-lot-card [lot]="l" /> }</div>
          </div>
        }
      </div>
    } @else if (missing()) {
      <div class="wrap" style="padding:80px 16px"><div class="empty"><b>We can't find that listing.</b><span class="muted">It may have been taken down, or the number is wrong.</span><a class="btn btn-blue" routerLink="/auctions">Search everything</a></div></div>
    } @else {
      <div class="wrap" style="padding:80px 16px" aria-busy="true"><div class="card" style="min-height:420px;background:var(--panel);border-radius:32px"></div></div>
    }
  `,
})
export class LotPage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  readonly missing = signal(false);

  readonly bundle = toSignal<LotBundle | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => Number(p.get('id'))),
    switchMap((id) => {
      this.missing.set(false);
      if (!Number.isSafeInteger(id) || id <= 0) { this.notFound(); return of(null); }
      return this.api.lot(id).pipe(catchError(() => { this.notFound(); return of(null); }));
    }),
    tap((b) => {
      if (!b) return;
      this.title.setTitle(`${b.lot.title} · Tyrebiter`);
      this.meta.updateTag({ name: 'description', content: (b.lot.take || b.lot.title).slice(0, 160) });
      this.meta.updateTag({ property: 'og:title', content: b.lot.title });
      if (b.photos[0]) this.meta.updateTag({ property: 'og:image', content: b.photos[0].url });
    }),
  ), { initialValue: null });

  readonly lot = computed(() => this.bundle()?.lot as Lot);
  readonly category = computed(() => CAT[this.lot()?.category as CategoryKey] || null);
  readonly open = computed(() => ['live', 'scheduled', 'referred', 'offers'].includes(this.lot()?.status));
  readonly where = computed(() => [this.lot()?.suburb, this.lot()?.state].filter(Boolean).join(', '));
  readonly closes = computed(() => (this.lot()?.ends_at ? closeLabel(this.lot().ends_at!, this.lot().state) : ''));
  readonly parts = computed(() => isPartsCategory(this.lot()?.category));
  readonly facts = computed(() => (this.lot() ? details(this.lot()) : []));
  readonly truck = computed(() => (this.lot()?.category === 'trucks' ? truckDetails(this.lot(), this.where() || null, 'Where it is') : []));
  readonly features = computed(() => (this.lot()?.category === 'trucks' ? truckFeatures(this.lot().features) : []));
  readonly delivery = computed(() => (this.lot() ? deliveryLines(this.lot()) : []));
  readonly payment = computed(() => (this.lot() ? paymentLines(this.lot()) : []));
  readonly rights = computed(() => consumerRights('market', this.lot()?.seller_type));
  readonly price = computed(() => money(Math.max(this.lot()?.current_bid || 0, this.lot()?.start_price || 0)));
  readonly soldFor = computed(() => money(this.lot()?.sold_price));
  readonly buyNow = computed(() => { const l = this.lot(); return l?.buy_now_price && (l.current_bid || 0) < l.buy_now_price ? money(l.buy_now_price) : null; });
  readonly reserve = computed(() => { const l = this.lot(); return !l?.has_reserve ? 'No reserve' : l.reserve_met ? 'Reserve met' : 'Reserve not met'; });
  readonly summary = summaryLine;
  readonly since = (s: { since: string }) => sinceLine(s.since);

  private notFound() {
    this.missing.set(true);
    if (this.response) this.response.status = 404;
    this.title.setTitle('Listing not found · Tyrebiter');
  }

  constructor() { void this.site; }
}
