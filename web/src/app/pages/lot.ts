import { ChangeDetectionStrategy, Component, DestroyRef, RESPONSE_INIT, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta } from '@angular/platform-browser';
import { catchError, firstValueFrom, map, of, switchMap, tap } from 'rxjs';
import type { Lot } from '@/lib/types';
import { BACKGROUND, BACKGROUND_BRIEF, backgroundBrief, backgroundLook, registrationLine } from '@/lib/background';
import { BEFORE_YOU_BUY } from '@/lib/beforeYouBuy';
import { ratingsView } from '@/lib/carRatings';
import { km } from '@/lib/format';
import { CAT, LICENCES, cardFacts, kindLabel, truckDetails, truckFeatures, type CategoryKey } from '@/lib/vehicles';
import { WRITE_OFF, consumerRights, isElectrified } from '@/lib/listing';
import { closesLine } from '@/lib/listingPlans';
import { deliveryLines, isPartsCategory, partFacts, paymentLines } from '@/lib/listItem';
import { sinceLine, summaryLine } from '@/lib/feedback';
import { MARKET_SAFE_LINE, isMarketLot } from '@/lib/marketplace';
import { breadcrumbJsonLd, lotCrumbs, lotJsonLd, lotSeoDescription, lotSeoTitle } from '@/lib/seo';
import { lotFees, priceBreakdown } from '@/lib/fees';
import { ASKING_WORDS, BID_WORDS, LOT_WORDS, QUESTION, gstLine, listedAgo, locatedLine, moreFromLine, noFeesLine, olderCopy, seeAllLine, watchedLine } from '@/lib/buyWords';
import type { LiveDoc } from '@/lib/livePrices';
import { storePromoHref, textOn, type StorePromo } from '@/lib/stores';
import { FINANCE_BOX } from '@/lib/finance';
import { listingContext } from '@/lib/ads';
import { DEALER_SERVICES, SERVICE_WORDS, type DealerServiceKey } from '@/lib/dealerServices';
import { money } from '@/lib/format';
import { CONDITION_WORDS, conditionWord } from '@/lib/newOrUsed';
import { Api, type LotBundle } from '../core/api';
import { notThere } from '../core/steady';
import { Site } from '../core/site';
import { pageMeta } from '../core/meta';
import { FactIcon, LotCard } from '../shared/lot-card';
import { Gallery } from '../shared/gallery';
import { BidPanel, type LotMe } from '../shared/bid-panel';
import { AskingBox } from '../shared/asking-box';
import { FinanceOffer, SpecialOffer } from '../shared/listing-offer';
import { BackgroundCheck, RecordMark } from '../shared/background-check';
import { BeforeYouBuy } from '../shared/before-you-buy';
import { BuyBox } from '../shared/buy-box';
import { CarRatingsBox } from '../shared/car-ratings';
import { FixedOfferBox } from '../shared/fixed-offer-box';
import { OfferBox } from '../shared/offer-box';
import { QuestionBox } from '../shared/question-box';
import { FavouriteSeller } from '../shared/favourite-seller';
import { ReportButton } from '../shared/report-button';
import { Session } from '../core/session';
import { newest } from '../core/live';
import { AdSlot } from '../shared/ad-slot';
import { CompareTick } from '../shared/compare';
import { DealerBox } from '../shared/dealer-box';
import { StoreMap } from '../shared/store-map';
import { elsewhereLine } from '@/lib/storeMap';
import { storeAddress } from '@/lib/pageWords';
import { StorePromos } from '../shared/store-promos';
import { ChatCard } from '../shared/chat-card';
import { Photo } from '../shared/photo';

/** The details table, by what it is (the reference site shows the same few facts for each kind). What the records say of a
 *  write-off is in its background check, once it has one (`checked`). */
function details(lot: Lot, checked: boolean): [string, string][] {
  const rows: [string, unknown][] = isPartsCategory(lot.category)
    ? [...partFacts(lot), ['Listing', `#${lot.id}`]]
    : [
      ['Year', lot.year], ['Make', lot.make], ['Model', [lot.model, lot.variant].filter(Boolean).join(' ') || null],
      [lot.category === 'cars' ? 'Body style' : 'Type', kindLabel(lot.category, lot.kind) || CAT[lot.category as CategoryKey]?.label],
      [CONDITION_WORDS.label, conditionWord(lot.condition)],
      ['Kilometres', lot.odometer != null ? km(lot.odometer) : null],
      [lot.category === 'aircraft' ? 'Airframe hours' : 'Hours', lot.hours != null ? `${lot.hours.toLocaleString('en-AU')} hours` : null],
      ['Transmission', lot.transmission], ['Fuel', lot.fuel],
      ['Engine', [lot.engine, lot.engine_cc ? `${lot.engine_cc.toLocaleString('en-AU')} cc` : null].filter(Boolean).join(' · ') || null],
      ['Drive', lot.drive], ['Colour', lot.colour], ['Seats', lot.seats], ['Sleeps', lot.berths], ['Length', lot.length_m ? `${lot.length_m} m` : null],
      ['GVM', lot.gvm_kg ? `${lot.gvm_kg.toLocaleString('en-AU')} kg` : null],
      ['Licence', lot.licence_class ? LICENCES.find((l) => l[0] === lot.licence_class)?.[1] || lot.licence_class : null],
      ['LAMS approved', lot.lams == null ? null : lot.lams ? 'Yes' : 'No'],
      ['Battery health', isElectrified(lot.fuel) && lot.ev_battery_soh != null ? `${lot.ev_battery_soh}%` : null],
      ['Registration', registrationLine(lot)],
      ['Number plate', lot.registration === 'registered' ? lot.rego_plate : null], ['VIN', lot.vin],
      ['Write-off', !checked && lot.write_off_status && lot.write_off_status !== 'unknown' ? WRITE_OFF[lot.write_off_status as keyof typeof WRITE_OFF] : null],
      ['Listing', `#${lot.id}`],
    ];
  return rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, String(v)]);
}

/**
 * A listing, laid out the way the reference site lays out a listing: the photos and the price box, then the details, the seller's
 * description, pick-up and shipping, payment, the seller and their feedback, and the questions the seller has answered.
 * The same for every visitor (cached at the edge); bidding, watching and asking arrive with sign-in.
 */
@Component({
  selector: 'tb-lot',
  imports: [NgTemplateOutlet, RouterLink, LotCard, FactIcon, Gallery, BidPanel, AskingBox, BuyBox, FixedOfferBox, OfferBox, QuestionBox, FavouriteSeller, ReportButton, AdSlot, CompareTick, DealerBox, StoreMap, StorePromos, ChatCard, Photo, BackgroundCheck, FinanceOffer, SpecialOffer, BeforeYouBuy, RecordMark, CarRatingsBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bundle(); as b) {
      @let lot = b.lot;
      <div class="localnav"><div class="wrap">
        <span class="n">{{ lot.title }}</span>
        <span style="display:flex;gap:18px;align-items:center;font-size:14px;flex-shrink:0">
          <span class="muted hide-sm">#{{ lot.id }}</span>
          <a class="pill" href="#bid" style="background:var(--blue-fill);color:#FFFFFF;height:34px">{{ lot.status !== 'live' || stolen() ? 'Details' : asking() ? askingWords.contactSeller : lot.method === 'buynow' ? bidWords.buyNow : bidWords.placeBid }}</a>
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
            @if (open() && listed()) { <span data-testid="lot-listed">{{ listed() }}</span> }
            <span data-testid="lot-located">{{ located() }}</span>
            @if (watched()) { <span data-testid="lot-watched">{{ watched() }}</span> }
            @if (open() && lot.ends_at && !asking()) { <span>{{ closes() }}</span> }
            @if (!parts()) { <tb-compare-tick [id]="lot.id" [title]="lot.title" /> }
          </div>
        </div>

        <tb-gallery [photos]="b.photos" [spin]="b.spin" [video]="lot.youtube" [backdrop]="lot.backdrop" [type]="lot.vehicle_type" [title]="lot.title" />

        <div class="lotgrid">
          <!-- what it costs and how to get it: first for whoever goes through the page in order, beside the rest of it where there's room -->
          <section class="bidcard" id="bid" aria-labelledby="bid-h">
            <h2 class="sr-only" id="bid-h">{{ stolen() ? bgWords.title : asking() ? lotWords.priceAsking : buyOnly() ? lotWords.priceBuy : lotWords.price }}</h2>
            <!-- a seller's Fixed Price Offer sent to this member, or asking the seller for one (migration 131) -->
            @if (me()?.fixed_offer || me()?.fixed_ask) { <tb-fixed-offer-box [lot]="lot" [me]="me()" [choices]="b.delivery ?? []" (changed)="reload()" /> }
            <!-- what its background check says, where they're about to bid or buy (on a phone the check itself is further down) -->
            @if (open() && !stolen() && b.background?.state === 'done') {
              <a class="mlot-check" [routerLink]="['/lot', lot.id]" fragment="background" data-testid="lot-check">
                <tb-record-mark [look]="checkLook()" />
                <span class="t"><span class="muted">{{ bgWords.title }}</span><b>{{ checkBrief() }}</b></span>
                <span class="blue">{{ brief.see }}</span>
              </a>
            }
            <!-- recorded as stolen (migration 157): nobody bids on it, buys it or is put in touch with its seller -->
            @if (stolen()) {
              <div class="notice bad" style="display:flex;flex-direction:column;gap:8px;padding:22px 24px" data-testid="lot-stolen">
                <h3 class="boxh" style="font-size:22px;letter-spacing:-0.02em">{{ bgWords.stolenYes }}</h3>
                <span>{{ bgWords.stolenHelp }}</span>
              </div>
            } @else if (asking()) {
              <tb-asking-box [lot]="lot" [me]="me()" [listed]="listed()" [forms]="b.seller?.store?.forms ?? null" [finance]="!!b.offers?.finance" (changed)="onChanged()"><ng-container [ngTemplateOutlet]="special" /></tb-asking-box>
            } @else if (buyOnly()) {
              <tb-buy-box [lot]="lot" [me]="me()" [member]="session.me()" [choices]="b.delivery ?? []" (changed)="onChanged()" (news)="news.set($event)" (statusChanged)="onStatus()" />
            } @else {
              <tb-bid-panel [lot]="lot" [history]="b.history" [me]="me()" [member]="session.me()" [relist]="b.relist ?? null" [choices]="b.delivery ?? []" (changed)="onChanged()" (news)="news.set($event)" (statusChanged)="onStatus()" />
            }
            <!-- something extra from its business for whoever buys it while it's on (migration 163): with its price, whichever way it's sold -->
            @if (!asking()) { <ng-container [ngTemplateOutlet]="special" /> }
            <ng-template #special>@if (open() && !stolen() && b.offers?.special; as so) { <tb-special-offer [offer]="so" [ask]="canAsk()" (asked)="askAbout($event)" /> }</ng-template>
            <!-- making an offer on a private seller's listing that takes them, and where theirs is up to (migration 150) -->
            @if (!stolen() && !me()?.is_seller && (lot.takes_offers || me()?.price_offer)) {
              <tb-offer-box [lot]="current()" [me]="me()" [check]="b.background" [member]="session.me()" [choices]="b.delivery ?? []" (changed)="onChanged()" (look)="lookAgain()" (stopped)="reload()" />
            }
            <!-- live chat with the business while the listing's live and it has it on (migration 137) -->
            @if (b.seller?.store; as cs) { @if (cs.chat && !stolen()) { <tb-chat-card [lotId]="lot.id" [store]="cs" /> } }
            @if (open() && !parts() && !stolen()) {
              <div class="soft finbox" data-testid="lot-finance">
                <h3 class="boxh">{{ fin.title }}</h3>
                <!-- the business's own finance offer (migration 163), in place of our lenders' estimate -->
                @if (b.offers?.finance; as fo) {
                  <tb-finance-offer [offer]="fo" [ask]="canAsk()" (asked)="askFinance()" />
                } @else if (b.finance; as est) {
                  <div class="figs">
                    <div class="fig"><span>{{ fin.repayments }}</span><b>{{ money(est.weekly) }} {{ fin.weekly }}*</b></div>
                    <div class="fig"><span>{{ fin.comparisonFrom }}</span><b>{{ est.comparison_rate }}% p.a.*</b></div>
                  </div>
                  <span class="hint">{{ fin.note(est, !!lot.buy_now_price, asking(), lot.price_type) }}</span>
                } @else {
                  <span class="muted" style="font-size:15px">{{ fin.none }}</span>
                }
                <a class="btn" style="height:46px;font-size:15px" routerLink="/finance" [queryParams]="{ lot: lot.id }" [class.btn-dark]="!b.offers?.finance" [class.btn-soft]="!!b.offers?.finance" [style.background]="b.offers?.finance ? '#FFFFFF' : null" data-testid="lot-finance-compare">{{ b.offers?.finance?.compare ?? fin.compare }}</a>
                <a class="btn btn-soft" style="height:46px;font-size:15px;background:#FFFFFF" routerLink="/insurance" [queryParams]="{ lot: lot.id }">{{ fin.insurance }}</a>
              </div>
            }
            @if (!asking() || stolen()) {
              <div class="soft" style="gap:6px">
                @if (!stolen()) { <span class="muted" style="font-size:14px" data-testid="safe-market">{{ safeLine }}</span> }
                <a class="blue" routerLink="/help" fragment="h-scams" style="font-weight:700;font-size:15px" data-testid="safe-advice">{{ lotWords.safe }}</a>
                <tb-report-button [lotId]="lot.id" />
              </div>
            }
          </section>
          <div class="lotmain">
            @if (keyFacts().length) {
              <ul role="list" class="mlot-keyfacts" data-testid="lot-keyfacts">@for (f of keyFacts(); track f.icon) {<li class="mlot-chip"><tb-fact-icon [icon]="f.icon" />{{ f.text }}</li>}</ul>
            }
            <!-- its background check, right under what it is, as the reference site shows one (migration 157) -->
            @if (b.background; as bg) {
              <div class="lotsec mlot-sec" id="background" style="scroll-margin-top:140px" data-testid="lot-background">
                <h2 class="mlot-h">{{ bgWords.title }}</h2>
                <!-- recorded as stolen: what that means is said where they'd bid or buy -->
                <tb-background-check [check]="bg" [notes]="stolen() ? { stolen: '' } : {}" />
                @if (beside()) { <tb-before-you-buy [lotId]="lot.id" [inspect]="!!b.inspect" [report]="b.report" /> }
              </div>
            } @else if (beside()) {
              <!-- booking an inspection and buying its history report, on one whose check isn't shown (migration 160) -->
              <div class="lotsec mlot-sec" data-testid="lot-beside">
                <h2 class="mlot-h">{{ besideTitle }}</h2>
                <tb-before-you-buy [lotId]="lot.id" [inspect]="!!b.inspect" [report]="b.report" />
              </div>
            }
            <div class="lotsec mlot-sec" data-testid="lot-details">
              <h2 class="mlot-h">{{ lotWords.details }}</h2>
              <dl class="mlot-facts">@for (f of facts(); track f[0]) { <div><dt class="muted">{{ f[0] }}</dt><dd>{{ f[1] }}</dd></div> }</dl>
              @if (truck().length) {
                <div class="tspec" data-testid="truck-details">
                  @for (g of truck(); track g.key) {
                    <div class="tspec-g" [attr.data-group]="g.key"><h3>{{ g.title }}</h3>
                      <dl class="rows">@for (r of g.rows; track r[0]) { <div><dt class="muted">{{ r[0] }}</dt><dd style="text-align:right">{{ r[1] }}</dd></div> }</dl></div>
                  }
                </div>
              }
              @if (features().length) { <ul role="list" class="tfeat" data-testid="truck-features">@for (f of features(); track f) { <li>{{ f }}</li> }</ul> }
            </div>

            <!-- a car's safety stars and what it uses (migration 158) -->
            @if (ratings(); as rv) {
              <div class="lotsec mlot-sec" id="ratings" style="scroll-margin-top:140px" data-testid="lot-ratings">
                <h2 class="mlot-h">{{ rv.title }}</h2>
                <tb-car-ratings [view]="rv" />
              </div>
            }

            <div class="lotsec mlot-sec" data-testid="lot-description">
              <h2 class="mlot-h">{{ lotWords.description }}</h2>
              @if (lot.take) { <p class="mlot-desc">{{ lot.take }}</p> } @else { <p class="muted">The seller hasn't added a description. Ask them below.</p> }
              @if (lot.owner_note) { <p class="mlot-desc">{{ lot.owner_note }}</p> }
              @if (lot.known_faults) { <p class="mlot-desc"><b>Known faults:</b> {{ lot.known_faults }}</p> }
              @if (b.seller?.store?.standard_text; as std) { <p class="mlot-desc mlot-std" data-testid="lot-standard">{{ std }}</p> }
              <span class="hint" style="margin:0">Written by the seller, who is responsible for it.</span>
            </div>

            @if (b.corrections.length) {
              <div class="lotsec mlot-sec" id="changes" data-testid="corrections">
                <h2 class="mlot-h">Changes to this listing</h2>
                <p class="muted" style="margin:0">{{ asking() ? askingWords.changes : 'Everyone bidding on or watching it was told about each change.' }}</p>
                <div class="rows">@for (c of b.corrections; track $index) { <div><span class="muted">{{ c.label }}</span><b style="text-align:right"><s style="color:var(--muted);font-weight:500">{{ c.before }}</s> → {{ c.after }}</b></div> }</div>
              </div>
            }

            <div class="lotsec mlot-sec" id="shipping" data-testid="lot-shipping">
              <h2 class="mlot-h">{{ lotWords.shipping }}</h2>
              <ul class="mlot-list">@for (l of delivery(); track l) { <li>{{ l }}</li> }</ul>
              @if (!parts() && lot.registration === 'unregistered') { <span class="hint" style="margin:0">{{ lotWords.unregistered }}</span> }
            </div>

            <div class="lotsec mlot-sec" id="payment" data-testid="lot-payment">
              <h2 class="mlot-h">{{ lotWords.payment }}</h2>
              <b style="font-size:15px">{{ lotWords.accepts }}</b>
              <ul class="mlot-list">@for (l of payment(); track l) { <li>{{ l }}</li> }</ul>
              <span class="muted" style="font-size:15px">{{ payLine(lot) }}</span>
              <span class="hint" style="margin:0" data-testid="lot-rights">{{ rights() }} <a class="blue" routerLink="/terms" fragment="m-rights" style="font-weight:700">Your rights ›</a></span>
            </div>

            @if (b.seller; as s) {
              <div class="lotsec mlot-sec" id="seller" data-testid="lot-seller">
                <h2 class="mlot-h">{{ s.store?.branded ? lotWords.dealer : lotWords.seller }}</h2>
                @if (s.store?.branded && s.store; as st) {
                  <tb-dealer-box [store]="st" [summary]="summary(s.summary)" [ask]="canAsk()" (asked)="askService($event)" />
                } @else if (s.store; as st) {
                  <a [routerLink]="['/stores', st.slug]" class="stat-row" data-testid="seller-store"
                     style="border-radius:22px;padding:10px 16px;flex-wrap:wrap;justify-content:center;gap:12px" [style.background]="st.colour" [style.color]="textOn(st.colour)">
                    @if (st.logo_url || (st.logo_path ? site.storeImage(st.logo_path) : ''); as logo) { <img [tbPhoto]="logo" photoSizes="32px" alt="" style="width:32px;height:32px;border-radius:8px;object-fit:cover;background:#FFFFFF" /> }
                    <span>Sold by <b>{{ st.name }}</b></span>
                    <span>{{ summary(s.summary) }}</span>
                    @if (st.licence) { <span>{{ st.licence }}</span> }
                    <span style="font-weight:700">{{ lotWords.sellerOther }}</span>
                  </a>
                } @else {
                  <div class="stat-row" data-testid="seller-card" style="flex-wrap:wrap;justify-content:center">
                    <span>Sold by @if (s.name) {<a class="blue" [routerLink]="['/members', s.name]" style="font-weight:800" data-testid="seller-name">{{ s.name }}</a><span class="muted">&nbsp;({{ s.business ? 'business' : 'private seller' }})</span>} @else {<b>{{ s.business ? 'A business seller' : 'A private seller' }}</b>}</span>
                    <span>{{ summary(s.summary) }}</span>
                    @if (s.id_verified) { <span>ID verified</span> }
                    <span class="muted">{{ since(s) }}</span>
                  </div>
                  @if (s.name) { <a class="blue" [routerLink]="['/members', s.name]" style="font-weight:700;align-self:center" data-testid="seller-other">{{ lotWords.sellerOther }}</a> }
                }
                @if (s.store?.map; as where) {
                  <!-- where the business is on our own map (migration 166), with directions; and that this listing's somewhere else, when it is -->
                  <tb-store-map [map]="where" [name]="s.store!.name" [address]="storeAddress(s.store!.pin ?? {})" [elsewhere]="elsewhere(b.lot, s.store!.pin ?? {})" data-testid="lot-map" />
                }
                @if (s.name) { <tb-favourite-seller [name]="s.name" [hint]="true" /> }
              </div>
            }

            <div id="questions" class="lotsec mlot-sec">
              <h2 class="mlot-h">{{ lotWords.questions }}</h2>
              @if (!b.questions.length) { <p class="muted" style="margin:0">{{ asking() ? noQuestionsAsking : noQuestions }}</p> }
              @if (b.questions.length) {<ul role="list" class="qas">@for (q of b.questions; track $index) { <li class="qa"><b>{{ q.question }}</b><span>{{ q.answer }}</span></li> }</ul>}
              <tb-question-box [lotId]="lot.id" [open]="open()" [mine]="me()?.questions || []" (asked)="loadMe()" />
            </div>
            @if (b.seller?.store?.branded && b.seller?.store; as st) {
              <!-- the reference site's branded listing page, ad-free: the dealer's own banners in the site's ad spot (migration 85) -->
              @if (st.promos?.length) {
                <div class="mlot-own" data-testid="dealer-promos">
                  <span class="ad-tag">{{ lotWords.from }} {{ st.name }}</span>
                  <tb-store-promos [promos]="st.promos ?? []" [slug]="st.slug" (picked)="openPromo(st.slug, $event)" />
                </div>
              }
            } @else {
              <tb-ad-slot spot="lot" [ctx]="adCtx()" />
            }
          </div>
        </div>

        @if (b.more?.length && b.seller?.store; as st) {
          <div class="mlot-similar" data-testid="lot-more">
            <div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;flex-wrap:wrap;margin-bottom:24px">
              <h2 class="d3">{{ moreFrom(st.name) }}</h2>
              <a class="more" [routerLink]="['/stores', st.slug]">{{ st.listings ? seeAll(st.listings) : lotWords.sellerOther }}</a>
            </div>
            <div class="grid">@for (l of b.more; track l.id) { <tb-lot-card [lot]="l" [brand]="false" /> }</div>
          </div>
        }
        @if (b.similar.length) {
          <div class="mlot-similar">
            <div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;flex-wrap:wrap;margin-bottom:24px">
              <h2 class="d3">{{ lotWords.similar }}</h2>
              @if (category(); as c) { <a class="more" routerLink="/auctions" [queryParams]="{ cat: c.key }">All {{ c.label.toLowerCase() }} ›</a> }
            </div>
            <div class="grid">@for (l of b.similar; track l.id) { <tb-lot-card [lot]="l" /> }</div>
          </div>
        }
      </div>
    } @else if (missing()) {
      <div class="wrap" style="padding:80px 16px"><div class="empty"><h1 class="boxh">We can't find that listing.</h1><span class="muted">It may have been taken down, or the number is wrong.</span><a class="btn btn-blue" routerLink="/auctions">Search everything</a></div></div>
    } @else {
      <div class="wrap" style="padding:80px 16px" aria-busy="true"><div class="card" style="min-height:420px;background:var(--panel);border-radius:32px"></div></div>
    }
  `,
  styles: `.mlot-check{display:flex;gap:4px 12px;align-items:center;flex-wrap:wrap;padding:14px 18px;border-radius:22px;background:var(--panel)}
    .mlot-check .t{display:flex;flex-direction:column;flex:1 1 180px;min-width:0;line-height:1.3}
    .mlot-check .muted{font-size:13px;font-weight:600}
    .mlot-check .blue{font-weight:700;font-size:15px}
    .mlot-own{display:flex;flex-direction:column;gap:8px}.mlot-std{padding-top:14px;border-top:1px solid var(--line)}`,
})
export class LotPage {
  private readonly api = inject(Api);
  readonly site = inject(Site);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly meta = inject(Meta);
  private readonly setMeta = pageMeta();
  readonly missing = signal(false);

  readonly session = inject(Session);
  readonly safeLine = MARKET_SAFE_LINE;
  readonly noQuestions = QUESTION.none;
  readonly noQuestionsAsking = QUESTION.noneAsking;
  readonly lotWords = LOT_WORDS;
  readonly storeAddress = storeAddress;
  readonly elsewhere = elsewhereLine;
  readonly askingWords = ASKING_WORDS;
  readonly bidWords = BID_WORDS;
  /** No buyer fees, and the GST line for a GST-registered seller. */
  payLine(l: Pick<Lot, 'method' | 'gst_status' | 'price_type'>) { return `${noFeesLine(l.method)} ${gstLine(l)}`.trim(); }
  readonly textOn = textOn;
  /** the member's own side of this listing (their bid, watch, questions), asked for in the browser */
  readonly me = signal<LotMe | null>(null);
  /** the listing read again after it changed state (closed, sold) */
  private readonly fresh = signal<LotBundle | null>(null);
  private readonly ready = signal(false);
  private readonly viewed = new Set<number>();

  private readonly loaded = toSignal<LotBundle | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => Number(p.get('id'))),
    switchMap((id) => {
      this.missing.set(false);
      this.fresh.set(null);
      this.me.set(null);
      if (!Number.isSafeInteger(id) || id <= 0) { this.notFound(); return of(null); }
      return this.api.lot(id).pipe(catchError((e) => { if (notThere(e)) this.notFound(); return of(null); }));
    }),
    tap((b) => {
      if (!b) return;
      // what search engines and link previews show: the first website's words and structured data, the marketplace's way
      const l = b.lot;
      const market = isMarketLot(l);
      const price = l.method === 'classified' ? Number(l.asking_price ?? l.start_price ?? 0) : Math.max(l.current_bid || 0, l.start_price || 0);
      const total = (n: number) => priceBreakdown(n, lotFees(b.fees, l)).total;
      const origin = this.site.config.publicOrigin;
      this.setMeta({
        title: lotSeoTitle(l), description: lotSeoDescription(l, price ? total(price) : null, market), path: `/lot/${l.id}`,
        // cancelled listings drop out of search; sold ones stay as a record of the result
        noindex: !['live', 'referred', 'offers', 'sold', 'passed', 'scheduled'].includes(l.status),
        data: [
          lotJsonLd(l, { url: `${origin}/lot/${l.id}`, images: b.photos.map((p) => p.url), siteUrl: origin, buyNowAllIn: l.buy_now_price ? total(Number(l.buy_now_price)) : null, market }),
          breadcrumbJsonLd([...lotCrumbs(l), [l.title, `/lot/${l.id}`]], origin),
        ],
      });
      if (b.photos[0]) this.meta.updateTag({ property: 'og:image', content: b.photos[0].url });
    }),
  ), { initialValue: null });

  readonly bundle = computed(() => this.fresh() ?? this.loaded());
  readonly lot = computed(() => this.bundle()?.lot as Lot);
  readonly category = computed(() => CAT[this.lot()?.category as CategoryKey] || null);
  /** what this listing is, as a campaign can be aimed at it: its category, state and price now */
  readonly adCtx = computed(() => (this.lot() ? listingContext(this.lot()) : null));
  readonly open = computed(() => ['live', 'scheduled', 'referred', 'offers'].includes(this.lot()?.status));
  readonly where = computed(() => [this.lot()?.suburb, this.lot()?.state].filter(Boolean).join(', '));
  /** (a late bid moves it) */
  readonly closes = computed(() => (this.current()?.ends_at ? closesLine(this.current().ends_at!, this.current().state) : ''));
  /** "Seller located in Dandenong, VIC · 40 views", the reference site's line above a listing */
  readonly located = computed(() => locatedLine(this.where(), this.lot()?.views));
  /** "18 others watchlisted": everyone watching it but this member */
  readonly watched = computed(() => watchedLine(this.bundle()?.watchers, !!this.me()?.watched));
  /** the reference site's key facts as chips under the photos: what it is, its kilometres, fuel, gearbox and the rest (not where: that's above) */
  readonly keyFacts = computed(() => (this.lot() ? cardFacts(this.lot(), true).filter((f) => f.icon !== 'place') : []));
  readonly parts = computed(() => isPartsCategory(this.lot()?.category));
  /** an asking price (migration 64): contacted, not bid on; it runs its days and its seller takes it down once it's sold */
  readonly asking = computed(() => this.lot()?.method === 'classified');
  readonly bgWords = BACKGROUND;
  readonly brief = BACKGROUND_BRIEF;
  readonly checkBrief = computed(() => backgroundBrief(this.bundle()?.background));
  readonly checkLook = computed(() => backgroundLook(this.bundle()?.background));
  readonly besideTitle = BEFORE_YOU_BUY.title;
  /** something to book or buy before buying it (migration 160): while it's for sale, and not recorded as stolen */
  readonly beside = computed(() => { const b = this.bundle(); return !!b && this.open() && !this.stolen() && (!!b.inspect || !!b.report); });
  /** the records say it's stolen (migration 157), while it's still for sale */
  readonly stolen = computed(() => this.open() && !!this.bundle()?.background?.stolen);
  /** Buy Now only, one or several the same (migration 89): bought, not bid on */
  readonly buyOnly = computed(() => this.lot()?.method === 'buynow');
  /** what the bid box or the Buy Now box, which follow it, last heard of the listing; and the listing with that in it: when it
   *  closes, what an offer can be and whether it still takes one (migration 150) */
  readonly news = signal<LiveDoc | null>(null);
  readonly current = computed(() => (this.lot() ? newest(this.lot(), this.news()) : this.lot()));
  private readonly bidPanel = viewChild(BidPanel);
  /** the asking box, so a business's services can fill in the email to it (migration 107) */
  private readonly askingBox = viewChild(AskingBox);
  /** a business's services can be asked about here: an asking price that's live, to a member who isn't its seller */
  readonly canAsk = computed(() => this.asking() && this.lot()?.status === 'live' && !this.stolen() && !this.me()?.is_seller);
  /** "Ask about finance": the email to the business, about it (its trade-in form for trade-ins, when it takes them) */
  askService(key: DealerServiceKey) {
    const s = DEALER_SERVICES.find((x) => x.key === key);
    if (s) this.askingBox()?.askService(key, SERVICE_WORDS.askText(s.about));
  }
  /** "Ask about this offer", and about finance: the email to the business, about that (migration 163) */
  askAbout(text: string) { this.askingBox()?.askAbout(text); }
  askFinance() { this.askingBox()?.askFinance(); }
  readonly listed = computed(() => (this.asking() ? listedAgo(this.lot()?.starts_at) : ''));
  readonly fin = FINANCE_BOX;
  readonly money = money;
  readonly facts = computed(() => (this.lot() ? details(this.lot(), this.bundle()?.background?.state === 'done') : []));
  readonly ratings = computed(() => ratingsView(this.bundle()?.ratings));
  /** a truck's own groups (its driveline, weights and cab), without what the details above them have already said */
  readonly truck = computed(() => {
    if (this.lot()?.category !== 'trucks') return [];
    const said = new Set(this.facts().map(([k]) => k));
    return truckDetails(this.lot()).filter((g) => g.key !== 'listing').map((g) => ({ ...g, rows: g.rows.filter(([k]) => !said.has(k)) })).filter((g) => g.rows.length);
  });
  readonly features = computed(() => (this.lot()?.category === 'trucks' ? truckFeatures(this.lot().features) : []));
  readonly delivery = computed(() => (this.lot() ? deliveryLines(this.lot()) : []));
  readonly payment = computed(() => (this.lot() ? paymentLines(this.lot()) : []));
  readonly rights = computed(() => consumerRights('market', this.lot()?.seller_type));
  readonly summary = summaryLine;
  readonly since = (s: { since: string }) => sinceLine(s.since);
  readonly moreFrom = moreFromLine;
  readonly seeAll = seeAllLine;
  private readonly router = inject(Router);

  /** A dealer's own banner on its listing: on to its store, narrowed to what the banner shows. */
  openPromo(slug: string, p: StorePromo) {
    void this.router.navigateByUrl(storePromoHref(slug, p) ?? `/stores/${slug}`);
  }

  private notFound() {
    this.missing.set(true);
    if (this.response) this.response.status = 404;
    this.setMeta({ title: 'Listing not found', noindex: true });
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
    // in the browser, once the page is on screen: the view counted (once a page view) and the member's own side asked for
    afterNextRender(() => this.ready.set(true));
    // (once for each listing the page shows, not each time there's more of it to show)
    const showing = computed(() => this.lot()?.id ?? null);
    effect(() => {
      const id = showing();
      if (!id || !this.ready()) return;
      untracked(() => {
        const me = this.loadMe();
        if (!this.viewed.has(id)) {
          this.viewed.add(id);
          // after the member's own side, where a logged-in pass that ran out is refreshed: a member's look is kept in
          // their Recently viewed (migration 122)
          void me.then(() => firstValueFrom(this.api.post(`/api/lots/${id}/view`))).catch(() => undefined);
        }
      });
    });
  }

  /** The member's own side of it: their maximum, watch, questions and purchase (signed in only). */
  async loadMe() {
    const id = this.lot()?.id;
    if (!id || !this.session.hasCookie()) { this.me.set(null); return; }
    this.askingMe++;
    try {
      const d = await firstValueFrom(this.api.get<{ state: LotMe | null }>(`/api/lots/${id}/me`));
      if (this.lot()?.id === id) this.me.set(d.state);
    } catch { /* signed out: the page works without it */ } finally {
      this.askingMe--;
    }
  }
  /** how many of those haven't been answered yet: while one hasn't, nothing's asked for by itself again */
  private askingMe = 0;

  /** They bid, watched or asked: their side read again, and the header's counts (the watchlist's heart). */
  onChanged() {
    void this.session.load(true).catch(() => undefined);
    void this.loadMe();
  }

  /** An offer of theirs waiting on someone: their side of it read again, and the listing too once it's been answered. */
  async lookAgain() {
    if (this.askingMe) return;
    const was = this.me()?.price_offer?.offer?.status;
    await this.loadMe();
    const now = this.me()?.price_offer?.offer?.status;
    if (was !== now && now === 'accepted') void this.reload();
  }

  /**
   * It closed, sold or changed state: shown so everywhere on the page at once, and read again once the edge has caught up (it keeps a
   * copy a little while). Everyone who's looking hears of it in the same moment, so whoever it's about asks for their own side of it
   * straight away, a member watching it a while later, and nobody else at all.
   */
  async onStatus() {
    const id = this.lot()?.id, b = this.bundle(), m = this.me();
    if (!id || !b) return;
    this.fresh.set({ ...b, lot: this.current(), history: this.bidPanel()?.hist().rows ?? b.history });
    const theirs = !!m?.is_seller || m?.my_max != null;
    if (theirs) void this.loadMe();
    const still = () => !this.gone && this.lot()?.id === id;
    const later = (seconds: number) => new Promise((ok) => setTimeout(ok, seconds * (1 + Math.random()) * 1000));
    for (const wait of [theirs ? 0 : 1, 4, 10, 20, 40]) {
      await later(wait);
      if (!still()) return;
      const next = await firstValueFrom(this.api.extra<LotBundle>(`/api/lots/${id}`)).catch(() => null);
      if (!still()) return;
      if (next && !olderCopy(next.lot, this.current())) { this.fresh.set(next); break; }
    }
    if (theirs || !(m?.watched || m?.price_offer)) return;
    await later(10);
    if (still()) void this.loadMe();
  }
  private gone = false;

  /** Something they did changed it: the listing read again (the edge keeps it 15 seconds). */
  async reload() {
    const id = this.lot()?.id;
    if (!id) return;
    try {
      const b = await firstValueFrom(this.api.lot(id));
      if (this.lot()?.id === id) this.fresh.set(b);
    } catch { /* keep what we have */ }
    void this.loadMe();
  }
}
