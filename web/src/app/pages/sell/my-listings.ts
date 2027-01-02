import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { DOCUMENT, Location, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { askingText } from '@/lib/priceWays';
import { MARKET_RELIST_LINE } from '@/lib/marketplace';
import { EDIT_WORDS, editState, isPartsCategory } from '@/lib/listItem';
import { classifiedDays, planName, renewDays, renewWindowDays, runLine } from '@/lib/listingPlans';
import { DECIDE, LIST_DONE, MY_STATUS, MY_STATUS_ASKING, MY_TABS, MY_WORDS, myListingsTab } from '@/lib/sellWords';
import { leftOf, olderCopy } from '@/lib/buyWords';
import { bidsNow, livePick, type LiveDoc } from '@/lib/livePrices';
import { ACCOUNT_PAY } from '@/lib/billing';
import { TEMPLATES_PAGE } from '@/lib/shipTemplates';
import { sendByLine, toSendList, type ToSend } from '@/lib/shipping';
import { Api, type CardLot } from '../../core/api';
import { Live } from '../../core/live';
import { Session } from '../../core/session';
import { Site } from '../../core/site';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';
import { PlanPicker } from '../../shared/plan-picker';
import { FeedbackBox, type SaleFeedbackView } from '../../shared/feedback-box';
import { MarketSale, SellerQuestions, SellerReserve, type SaleView, type SellerQuestion } from '../../shared/seller-parts';
import { SalePrice } from '../../shared/sale-price';
import { FixedOfferSend, type FixedOfferBrief } from '../../shared/fixed-offer-send';
import { SellerOffersBox } from '../../shared/seller-offers';
import { SellerBackgroundBox } from '../../shared/seller-background';
import type { ServiceBought } from '../../shared/service-pay';
import type { SellerBackground } from '@/lib/background';
import { SELL_OFFERS, offersToAnswer, type SellerOffers } from '@/lib/makeOffer';

/** GET /api/seller/listings: one of the seller's listings with their side of it. */
export type MyListing = CardLot & {
  watchers: number; bids: { amount: number; created_at: string; bidder_mask: string; is_auto: boolean }[] | null;
  offers: { id: string; amount: number; status: string; created_at: string }[] | null; sale: SaleView | null; fee_paid: boolean;
  fees: { id: number; status: string; raised: boolean; account?: boolean; invoice?: string | null }[]; feedback: { invoice: string; view: SaleFeedbackView } | null;
  relist: { id: number; status: string } | null;
  /** a listing that came down (migration 64): its seller marked it sold or took it down, or our team did */
  ended?: 'sold' | 'taken' | 'staff' | 'package' | null;
  /** an asking price that's live and not on sale: when it can go on sale (migration 67) */
  sale_from?: string | null;
  /** promotions our team gave it, free (migration 83) */
  given?: { name: string; why: string }[];
  /** every purchase from a Buy Now only listing, newest first (migration 89) */
  sales?: { invoice: string; ref: string; quantity: number; price: number; status: string; at: string; sale: SaleView | null;
    feedback: { invoice: string; view: SaleFeedbackView } | null }[] | null;
  /** a closed auction or Buy Now listing: its Fixed Price Offer, whether one can go, and how many asked (migration 131) */
  fixed_offer?: FixedOfferBrief | null;
  /** the offers on one that takes them, or has had one (migration 150) */
  price_offers?: SellerOffers | null;
  /** a vehicle's background check, with its seller's side of it (migration 157) */
  background?: SellerBackground | null;
};
type Ask = { lot: number; action: string; offerId?: string; text: string };
type Prices = Parameters<typeof classifiedDays>[0];

/**
 * My listings, the reference site's way (the first website's seller dashboard, marketplace branch): questions to answer, then the
 * seller's listings by where they're at (pending, active, a decision needed, sold, unsold), each with what it needs next:
 * finishing or paying to list, editing until the first bid, promoting, the reserve, the bids, a decision below the
 * reserve, the sale and the buyer's details, feedback, listing it again. An asking price (migration 64) shows its price,
 * is marked sold or taken down by its seller, and is renewed when it runs its time; a store's goes on sale (migration
 * 67). Read and changed through the API.
 */
@Component({
  selector: 'tb-my-listings-page',
  imports: [RouterLink, NgTemplateOutlet, PlanPicker, FeedbackBox, MarketSale, SellerQuestions, SellerReserve, SalePrice, FixedOfferSend, SellerOffersBox, SellerBackgroundBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:980px;padding:clamp(40px,6vw,72px) 16px;display:flex;flex-direction:column;gap:24px">
      <span class="eyebrow" style="color:var(--grape)">{{ w.eyebrow }}</span>
      <h1 class="d2">{{ w.title }}</h1>
      <!-- shipping templates (migration 92): the seller's pick-up and shipping, set once for many listings -->
      <a routerLink="/sell/shipping-templates" style="font-weight:700;align-self:flex-start" data-testid="my-templates">{{ tw.manage }}</a>
      @if (listings(); as all) {
        @if (questions().length || hasLive()) {
          <tb-seller-questions [questions]="questions()" (answered)="loadQuestions()" />
        }
        <!-- offers waiting on the seller (migration 150), the one that runs out soonest first -->
        @if (offers().length) {
          <div class="soft" style="gap:10px" role="region" [attr.aria-label]="ow.toAnswer" data-testid="my-offers">
            <h2 class="boxh" style="font-size:20px;letter-spacing:-0.01em">{{ ow.toAnswer }} ({{ offers().length }})</h2>
            <span class="hint" style="margin:0">{{ ow.toAnswerLead }}</span>
            @for (t of offers(); track t.offer.id) {
              <div style="display:flex;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;align-items:baseline" [attr.data-testid]="'to-answer-' + t.offer.id">
                <span style="min-width:0;flex:1 1 280px"><b>{{ t.title }}</b>&nbsp;<span>{{ t.line }}</span></span>
                <button type="button" class="linkbtn" (click)="showSale(t.lot)" [attr.data-testid]="'to-answer-show-' + t.offer.id">{{ w.showIt }}</button>
              </div>
            }
          </div>
        }
        <!-- sending it on time (migration 95): what's paid for and still to send, late first (the reference site's sold items by status) -->
        @if (toSend().length) {
          <div class="soft" style="gap:10px" role="region" [attr.aria-label]="w.toSend" data-testid="my-to-send">
            <h2 class="boxh" style="font-size:20px;letter-spacing:-0.01em">{{ w.toSend }} ({{ toSend().length }})</h2>
            <span class="hint" style="margin:0">{{ w.toSendLead }}</span>
            @for (t of toSend(); track t.invoice) {
              <div style="display:flex;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;align-items:baseline" [attr.data-testid]="'to-send-' + t.invoice">
                <span style="min-width:0;flex:1 1 280px"><b>{{ t.what }}</b>&nbsp;<span [style.color]="t.state === 'late' ? 'var(--urgent)' : null" [style.font-weight]="t.state === 'due' ? null : 700" [attr.data-testid]="'to-send-line-' + t.invoice">{{ sendLine(t) }}</span></span>
                <button type="button" class="linkbtn" (click)="showSale(t.lot)" [attr.data-testid]="'to-send-show-' + t.invoice">{{ w.showIt }}</button>
              </div>
            }
          </div>
        }
        @if (all.length) {
          <nav class="seg" aria-label="Your listings" style="align-self:flex-start" data-testid="my-tabs">
            @for (t of tabs; track t[0]) {
              <button type="button" [class.on]="t[0] === tab()" [attr.aria-current]="t[0] === tab() ? 'page' : null" (click)="pickTab(t[0])" [attr.data-testid]="'tab-' + t[0]">{{ t[1] }} ({{ counts()[t[0]] }})</button>
            }
          </nav>
          @if (!shown().length) { <div class="empty"><b>{{ w.noneInTab(tabLabel()) }}</b></div> }
        } @else {
          <div class="empty" data-testid="my-empty"><b style="font-size:22px">{{ w.empty }}</b><span class="muted">{{ w.emptyLine }}</span><a class="btn btn-blue" routerLink="/sell/new">{{ w.emptyGo }}</a></div>
        }
        @if (paidNote()) { <div class="notice ok" role="status" data-testid="fee-paid-note">{{ paidNote() }}</div> }

        @for (l of shown(); track l.id) {
          @let st = status(l);
          <div class="soft white" style="border:1px solid var(--line);gap:14px;scroll-margin-top:96px" [attr.id]="'mine-' + l.id" [attr.data-testid]="'mine-' + l.id">
            <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline">
              <h2 style="font-size:24px;font-weight:800;letter-spacing:-0.02em;line-height:inherit"><a [routerLink]="['/lot', l.id]">{{ l.title }}</a></h2>
              <span class="tag" [style.background]="st[1]" [attr.data-testid]="'mine-status-' + l.id">{{ st[0] }}</span>
            </div>
            @if (asking(l)) {
              <div class="facts" [attr.data-testid]="'asking-facts-' + l.id">
                @if (l.status === 'sold' && l.sale?.price) { <div class="fact"><span class="k">{{ w.soldFor }}</span><span class="v">{{ money(l.sale!.price) }}</span></div> }
                <div class="fact"><span class="k">{{ w.asking }}</span><span class="v" [attr.data-testid]="'mine-asking-' + l.id">{{ askingText(l) }}</span></div>
                <div class="fact"><span class="k">{{ w.watching }}</span><span class="v" [attr.data-testid]="'mine-watchers-' + l.id">{{ l.watchers }}</span></div>
                <div class="fact"><span class="k">{{ w.views }}</span><span class="v">{{ views(l) }}</span></div>
                <div class="fact"><span class="k">{{ l.status === 'live' ? w.runsUntil : w.endedOn }}</span><span class="v">{{ dateTime(l.status === 'cancelled' ? l.withdrawn_at || l.ends_at : l.ends_at) }}</span></div>
              </div>
            } @else if (buyOnly(l)) {
              <!-- Buy Now only (migration 89): its price each, and how many have sold -->
              <div class="facts">
                <div class="fact"><span class="k">{{ w.buyOnly }}</span><span class="v">{{ money(l.buy_now_price ?? l.start_price) }}</span></div>
                <div class="fact"><span class="k">{{ w.quantity }}</span><span class="v" [attr.data-testid]="'mine-sold-' + l.id">{{ w.soldOf(l.quantity_sold || 0, l.quantity || 1) }}</span></div>
                <div class="fact"><span class="k">{{ w.watching }}</span><span class="v" [attr.data-testid]="'mine-watchers-' + l.id">{{ l.watchers }}</span></div>
                <div class="fact"><span class="k">{{ w.views }}</span><span class="v">{{ views(l) }}</span></div>
                <div class="fact"><span class="k">{{ l.status === 'live' ? w.ends : w.endedOn }}</span><span class="v">{{ dateTime(l.status === 'cancelled' ? l.withdrawn_at || l.ends_at : l.ends_at) }}</span></div>
              </div>
            } @else {
            <div class="facts">
              <div class="fact"><span class="k">{{ l.status === 'sold' ? w.soldFor : l.bid_count ? w.currentBid : w.startingPrice }}</span><span class="v">{{ money(l.status === 'sold' ? l.sold_price ?? l.sale?.price : l.bid_count ? l.current_bid : l.start_price) }}</span></div>
              <div class="fact"><span class="k">{{ w.bids }}</span><span class="v">{{ l.bid_count }}</span></div>
              <div class="fact"><span class="k">{{ w.watching }}</span><span class="v" [attr.data-testid]="'mine-watchers-' + l.id">{{ l.watchers }}</span></div>
              <div class="fact"><span class="k">{{ w.views }}</span><span class="v">{{ views(l) }}</span></div>
              <div class="fact"><span class="k">{{ l.status === 'live' ? w.ends : w.reserve }}</span><span class="v">{{ l.status === 'live' ? dateTime(l.ends_at) : w.reserveMet(l.has_reserve ? !!l.reserve_met : null) }}</span></div>
            </div>
            }
            @for (f of l.fees; track f.id; let k = $index) {
              @if (f.account && !f.invoice) {
                <span class="muted" style="font-size:14px;font-weight:700" [attr.data-testid]="'fee-invoice-' + l.id + (k ? '-' + k : '')">{{ a.nextInvoice }}</span>
              } @else {
                <a class="blue" style="font-size:14px;font-weight:700" [href]="'/api/listing-fee/' + f.id" target="_blank" rel="noreferrer" [attr.data-testid]="'fee-invoice-' + l.id + (k ? '-' + k : '')">{{ f.account ? a.onInvoice(f.invoice!) : w.feeInvoice(f.raised, k > 0, f.status === 'refunded') }}</a>
              }
            }
            @for (g of l.given ?? []; track $index) {
              <span style="font-size:14px;font-weight:700" [attr.data-testid]="'given-' + l.id + ($index ? '-' + $index : '')">{{ w.given(g.name, g.why) }}</span>
            }
            @if ((l.status === 'live' || l.status === 'scheduled') && l.has_reserve) {
              <tb-seller-reserve [lotId]="l.id" [currentBid]="+l.current_bid || 0" [bidCount]="l.bid_count" (changed)="load()" />
            }

            <!-- the offers on it (migration 150): whether it takes them, the ones to answer, and the earlier ones -->
            @if (l.price_offers; as po) { <tb-seller-offers [lotId]="l.id" [view]="po" [state]="l.state" [left]="buyOnly(l) ? left(l) : 1" [check]="l.background" (changed)="load()" (sold)="soldTo(l.id)" /> }

            <!-- a vehicle's background check (migration 157): what buyers see, and what its seller can do about it -->
            @if (l.background && (l.status === 'live' || l.status === 'scheduled')) {
              <tb-seller-background [lotId]="l.id" [view]="l.background" [paid]="checkPaid() === l.id" (add)="addOwing(l.id)" (changed)="load()" />
            }

            @switch (l.status) {
              @case ('draft') {
                <div class="soft" style="gap:10px" data-testid="draft-finish">
                  <b>{{ l.fee_paid ? w.draftPaid : w.draftNew }}</b>
                  <span class="muted">{{ l.fee_paid ? w.draftPaidLine : w.draftNewLine }}</span>
                  <span style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
                    <a class="btn btn-blue" style="height:44px" routerLink="/sell/new" [queryParams]="{ id: l.id, step: l.fee_paid ? 'confirm' : 'details' }" [attr.data-testid]="'finish-' + l.id">{{ l.fee_paid ? w.checkAndList : w.finish }}</a>
                    @if (!l.fee_paid) {
                      @if (deleting() === l.id) {
                        <span class="muted">{{ w.deleteAsk }}</span>
                        <button type="button" class="btn btn-dark" style="height:44px" [disabled]="busy()" (click)="deleteDraft(l)" [attr.data-testid]="'delete-yes-' + l.id">{{ busy() ? w.deleting : w.deleteYes }}</button>
                        <button type="button" class="linkbtn" (click)="deleting.set(null)">{{ w.keep }}</button>
                      } @else {
                        <button type="button" class="btn btn-soft" style="height:44px" (click)="deleting.set(l.id)" [attr.data-testid]="'delete-' + l.id">{{ w.deleteDraft }}</button>
                      }
                    }
                  </span>
                </div>
              }
              @case ('scheduled') {
                @if (l.fee_paid) {
                  <div data-testid="fee-paid">
                    <button type="button" class="linkbtn" style="text-align:left" (click)="flip(l.id)"><span class="muted">{{ w.paidFor(plan(l), run(l)) }}&nbsp;</span><span class="blue" style="font-weight:700">{{ w.change }}</span></button>
                    @if (open().includes(l.id)) { <div style="margin-top:12px"><tb-plan-picker [lotId]="l.id" (done)="load()" /></div> }
                  </div>
                } @else {
                  <div class="notice" style="display:flex;flex-direction:column;gap:10px" data-testid="fee-due">
                    <b>{{ l.relisted_from ? w.relisting : w.oneStep }}</b>
                    <span>{{ w.oneStepLine }}</span>
                    <tb-plan-picker [lotId]="l.id" (done)="load()" />
                  </div>
                }
              }
              @case ('live') {
                @let es = edit(l);
                @if (es === 'open') {
                  <a class="btn btn-soft" style="align-self:flex-start;height:44px" routerLink="/sell/new" [queryParams]="{ id: l.id, step: 'details' }" [attr.data-testid]="'edit-' + l.id">{{ w.edit }}</a>
                } @else if (es === 'bids' || es === 'sold') {
                  <span class="muted" [attr.data-testid]="'edit-locked-' + l.id">{{ es === 'sold' ? editSold : editBids }}</span>
                }
                <div data-testid="promote" [id]="'upgrade-' + l.id" style="scroll-margin-top:96px">
                  <button type="button" class="linkbtn" style="text-align:left" (click)="flip(l.id)" [attr.data-testid]="'promote-' + l.id"><span class="muted">{{ plan(l) }}.&nbsp;</span><span class="blue" style="font-weight:700">{{ w.promote }}</span></button>
                  @if (open().includes(l.id)) { <div style="margin-top:12px"><tb-plan-picker [lotId]="l.id" [want]="owingFor() === l.id ? 'owing' : null" (done)="load()" /></div> }
                </div>
                @if (asking(l) && l.price_type !== 'poa' && (store() || l.was_price != null)) { <tb-sale-price [lot]="l" (done)="load()" /> }
                @if (asking(l)) { <span class="muted" [attr.data-testid]="'enquiries-' + l.id">{{ w.enquiriesNote }}</span> }
                @if (asking(l) || !l.bid_count) {
                  @if (ending()?.lot === l.id) {
                    <div class="notice" style="display:flex;flex-direction:column;gap:10px" [attr.data-testid]="'end-ask-' + l.id">
                      <span>{{ ending()!.reason === 'sold' ? w.soldAsk : asking(l) || buyOnly(l) ? w.takeDownAsk : w.takeDownAuction }}</span>
                      <span style="display:flex;gap:10px;flex-wrap:wrap">
                        <button type="button" class="btn btn-blue" style="height:44px" [disabled]="busy()" (click)="end(l, ending()!.reason)" [attr.data-testid]="'end-yes-' + l.id">{{ busy() ? '…' : ending()!.reason === 'sold' ? w.soldIt : w.takeDown }}</button>
                        <button type="button" class="btn btn-soft" style="height:44px" [disabled]="busy()" (click)="ending.set(null)">{{ decideWords.no }}</button>
                      </span>
                    </div>
                  } @else {
                    <span style="display:flex;gap:10px;flex-wrap:wrap">
                      @if (asking(l)) { <button type="button" class="btn btn-blue" style="height:44px" (click)="ending.set({ lot: l.id, reason: 'sold' })" [attr.data-testid]="'sold-it-' + l.id">{{ w.soldIt }}</button> }
                      <button type="button" class="btn btn-soft" style="height:44px" (click)="ending.set({ lot: l.id, reason: 'not_selling' })" [attr.data-testid]="'take-down-' + l.id">{{ w.takeDown }}</button>
                    </span>
                  }
                }
              }
              @case ('referred') {
                <div class="notice" style="display:flex;flex-direction:column;gap:10px">
                  <b>{{ w.referred(+l.current_bid, l.decision_by) }}</b>
                  <span>{{ w.referredLine }}</span>
                  <ng-container *ngTemplateOutlet="decide; context: { $implicit: l, kind: 'referral', amount: +l.current_bid }" />
                </div>
              }
              @case ('offers') {
                <div class="notice" style="display:flex;flex-direction:column;gap:10px">
                  <b>{{ w.offers(l.decision_by) }}</b>
                  @if (!pending(l).length) { <span class="muted">{{ w.noOffers }}</span> }
                  @for (o of pending(l); track o.id) {
                    <ng-container *ngTemplateOutlet="decide; context: { $implicit: l, kind: 'offer', amount: +o.amount, offer: o }" />
                  }
                </div>
              }
              @case ('passed') {
                @if (asking(l)) {
                  <!-- sold by an offer, then cancelled (migrations 142 and 150): the refund owed, then listing it again -->
                  @if (l.sale; as s) { <tb-market-sale [sale]="s" [parts]="isParts(l.category)" (changed)="load()" /> }
                  <div style="display:flex;flex-direction:column;gap:8px" data-testid="asking-ended">
                    @if (l.relist; as again) {
                      <span>{{ w.listedAgain[0] }}@if (again.status === 'draft') {<button type="button" class="linkbtn" (click)="pickTab('pending')">{{ w.listedAgain[1] }}</button>} @else {<a class="blue" [routerLink]="['/lot', again.id]">{{ w.listedAgain[1] }}</a>}{{ w.listedAgain[2] }}</span>
                    } @else {
                      <span class="muted">{{ inTime(l) ? w.ended(renewWindow(), renewFor()) : w.endedLate }}</span>
                      <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy()" (click)="relist(l)" [attr.data-testid]="'list-again-' + l.id">{{ inTime(l) ? w.renew : w.listAgain }}</button>
                    }
                  </div>
                } @else if (buyOnly(l)) {
                  <ng-container *ngTemplateOutlet="relistRest; context: { $implicit: l }" />
                } @else {
                <!-- a sale the buyer or our team cancelled (migration 96): the refund owed, then relisting it -->
                @if (l.sale; as s) { <tb-market-sale [sale]="s" [parts]="isParts(l.category)" (changed)="load()" /> }
                <div style="display:flex;flex-direction:column;gap:8px" data-testid="passed-next">
                  @if (!l.sale) { <span class="muted">{{ l.bid_count ? w.passedBids(+l.current_bid) : w.passedNone }} {{ l.relist ? '' : relistLine }}</span> }
                  @if (l.relist; as again) {
                    <span>{{ w.listedAgain[0] }}@if (again.status === 'draft') {<button type="button" class="linkbtn" (click)="pickTab('pending')">{{ w.listedAgain[1] }}</button>} @else {<a class="blue" [routerLink]="['/lot', again.id]">{{ w.listedAgain[1] }}</a>}{{ w.listedAgain[2] }}</span>
                  } @else {
                    <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy()" (click)="relist(l)" [attr.data-testid]="'list-again-' + l.id">{{ w.listAgain }}</button>
                  }
                </div>
                }
              }
              @case ('cancelled') {
                @if (l.ended; as by) { <span class="muted" [attr.data-testid]="'ended-by-' + l.id">{{ by === 'sold' ? w.endedSold : by === 'taken' ? w.endedTaken : by === 'package' ? w.endedPackage : w.endedStaff }}</span> }
              }
              @case ('sold') {
                @if (buyOnly(l)) {
                  @if (left(l) > 0) { <ng-container *ngTemplateOutlet="relistRest; context: { $implicit: l }" /> }
                } @else if (l.sale; as s) { <tb-market-sale [sale]="s" [parts]="isParts(l.category)" (changed)="load()" /> }
              }
            }
            <!-- a closed auction or Buy Now listing: its Fixed Price Offer to the members who bid or watched (migration 131) -->
            @if (l.fixed_offer; as fo) { <tb-fixed-offer-send [lotId]="l.id" [brief]="fo" [state]="l.state" [buyOnly]="buyOnly(l)" (changed)="load()" /> }
            @if (buyOnly(l) && l.sales?.length) {
              <!-- each purchase is a sale of its own: the buyer, their payment and the feedback both ways -->
              <div style="display:flex;flex-direction:column;gap:12px" [attr.data-testid]="'sales-' + l.id">
                <h3 class="boxh" style="font-size:17px">{{ w.salesTitle(l.sales!.length) }}</h3>
                @for (x of l.sales!; track x.invoice) {
                  <div class="soft white" style="gap:10px;border:2px solid var(--line)" [attr.data-testid]="'sale-' + x.invoice">
                    <b>{{ w.saleLine(x.quantity, x.price, x.at) }}</b>
                    @if (x.sale; as s) { <tb-market-sale [sale]="s" [parts]="isParts(l.category)" (changed)="load()" /> } @else { <span class="muted">{{ w.saleCancelled }}</span> }
                    @if (x.feedback; as fb) { <tb-feedback-box [invoiceId]="fb.invoice" [view]="fb.view" other="the buyer" (changed)="load()" /> }
                  </div>
                }
              </div>
            }

            @if (l.bids?.length) {
              <details [open]="l.status === 'live'">
                <summary style="cursor:pointer;font-weight:700">{{ w.bidsTitle(l.bids!.length) }}</summary>
                <div class="bidlist" style="margin-top:8px">
                  @for (b of l.bids!; track $index) {
                    <div><span><span class="blurname" aria-hidden="true">{{ b.bidder_mask }}</span><span class="sr-only">Bidder (name hidden)</span>@if (b.is_auto) {<span class="muted" style="font-size:13px"> · auto</span>}</span><b>{{ money(b.amount) }}</b><span class="muted" style="text-align:right;font-size:14px">{{ dateTime(b.created_at) }}</span></div>
                  }
                </div>
                <span class="hint">{{ w.bidsHint }}</span>
              </details>
            }
            @if (!buyOnly(l)) { @if (l.feedback; as fb) { <tb-feedback-box [invoiceId]="fb.invoice" [view]="fb.view" other="the buyer" (changed)="load()" /> } }
            @if (err()[l.id]; as e) { <div class="notice bad" role="alert">{{ e }}</div> }
          </div>
        }

        @if (all.length) { <p class="hint"><a class="blue" href="/api/seller/report" data-testid="seller-report">{{ w.report }}</a></p> }
        <p class="hint">@if (phone) { <span>{{ w.help(phone) }} </span> }<a class="blue" routerLink="/seller-agreement">{{ w.terms }}</a></p>
      } @else {
        <div class="card" style="min-height:320px;background:var(--panel);border-radius:32px" aria-busy="true"></div>
      }
    </div>

    <!-- Buy Now only (migration 89): what's left once it's closed, relisted with that many -->
    <ng-template #relistRest let-l>
      <div style="display:flex;flex-direction:column;gap:8px" [attr.data-testid]="'relist-rest-' + l.id">
        @if (!l.quantity_sold) { <span class="muted">{{ w.noneBought }}</span> }
        @if (l.relist; as again) {
          <span>{{ w.listedAgain[0] }}@if (again.status === 'draft') {<button type="button" class="linkbtn" (click)="pickTab('pending')">{{ w.listedAgain[1] }}</button>} @else {<a class="blue" [routerLink]="['/lot', again.id]">{{ w.listedAgain[1] }}</a>}{{ w.listedAgain[2] }}</span>
        } @else {
          <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy()" (click)="relist(l)" [attr.data-testid]="'list-again-' + l.id">{{ w.relistLeft(left(l)) }}</button>
        }
      </div>
    </ng-template>

    <ng-template #decide let-l let-kind="kind" let-amount="amount" let-offer="offer">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        @if (kind === 'offer') { <span><b>{{ decideWords.offerAt(amount, offer?.created_at) }}</b></span> }
        <button class="btn btn-blue" style="height:42px;font-size:14px" [disabled]="busy()" (click)="ask.set({ lot: l.id, action: 'accept_' + kind, offerId: offer?.id, text: decideWords.acceptAsk(amount) })" [attr.data-testid]="'accept-' + l.id">{{ decideWords.accept(amount, kind === 'referral') }}</button>
        <button class="btn btn-soft" style="height:42px;font-size:14px" [disabled]="busy()" (click)="ask.set({ lot: l.id, action: 'decline_' + kind, offerId: offer?.id, text: decideWords.declineAsk(amount) })" [attr.data-testid]="'decline-' + l.id">{{ decideWords.decline }}</button>
      </div>
      @if (ask(); as a) {
        @if (a.lot === l.id && (a.offerId ?? null) === (offer?.id ?? null)) {
          <div style="display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:14px;background:#FFFFFF" data-testid="decide-ask">
            <span>{{ a.text }}</span>
            <span style="display:flex;gap:10px"><button class="btn btn-dark" style="height:42px;font-size:14px" [disabled]="busy()" (click)="decideNow(a)" data-testid="decide-yes">{{ decideWords.yes }}</button><button class="btn btn-soft" style="height:42px;font-size:14px" (click)="ask.set(null)">{{ decideWords.no }}</button></span>
          </div>
        }
      }
    </ng-template>
  `,
})
export class MyListingsPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly doc = inject(DOCUMENT);
  readonly phone = inject(Site).config.phone;

  readonly w = MY_WORDS;
  readonly isParts = isPartsCategory;
  readonly ow = SELL_OFFERS;
  readonly tw = TEMPLATES_PAGE;
  /** a fee on the business's monthly invoice (migration 82) */
  readonly a = ACCOUNT_PAY;
  readonly decideWords = DECIDE;
  readonly tabs = MY_TABS;
  readonly relistLine = MARKET_RELIST_LINE;
  readonly editBids = EDIT_WORDS['edit_bids'];
  readonly editSold = EDIT_WORDS['edit_sold'];
  readonly money = money;
  readonly askingText = askingText;
  readonly dateTime = dateTime;

  readonly listings = signal<MyListing[] | null>(null);
  /** whether the seller has a store on show: sale prices are a store's (migration 67) */
  readonly store = signal(false);
  readonly questions = signal<SellerQuestion[]>([]);
  readonly asked = signal(this.query.get('tab'));
  readonly busy = signal(false);
  readonly err = signal<Record<number, string>>({});
  readonly deleting = signal<number | null>(null);
  readonly ask = signal<Ask | null>(null);
  readonly open = signal<number[]>([]);
  readonly paidNote = signal('');
  /** taking a live listing down (migration 64), asked on the page */
  readonly ending = signal<{ lot: number; reason: 'sold' | 'not_selling' } | null>(null);
  /** the listing prices (/api/app/config): how long an asking price runs and its free renewal */
  private readonly prices = signal<Prices>(null);
  readonly renewWindow = computed(() => renewWindowDays(this.prices()));
  readonly renewFor = computed(() => renewDays(this.prices()));

  readonly counts = computed(() => {
    const all = this.listings() || [];
    return Object.fromEntries(MY_TABS.map(([k, , st]) => [k, all.filter((l) => st.includes(l.status)).length])) as Record<string, number>;
  });
  readonly tab = computed(() => myListingsTab(this.asked(), this.counts()));
  readonly tabLabel = computed(() => MY_TABS.find(([k]) => k === this.tab())?.[1] || '');
  readonly shown = computed(() => {
    const st = MY_TABS.find(([k]) => k === this.tab())?.[2] || [];
    return (this.listings() || []).filter((l) => st.includes(l.status));
  });
  readonly hasLive = computed(() => (this.listings() || []).some((l) => l.status === 'live'));
  /** what's paid for and still to send (migration 95): late, then due today, then by its day */
  readonly toSend = computed(() => toSendList(this.listings() || []));
  /** the offers still to answer (migration 150), the soonest to run out first */
  readonly offers = computed(() => offersToAnswer(this.listings() || []));

  constructor() {
    privatePage('My listings');
    const gone = inject(DestroyRef), prices = inject(Live);
    afterNextRender(() => {
      this.following = prices.follow({ lots: () => this.listings() || [], own: true, bids: true, news: (docs) => this.apply(docs) });
      void this.start();
      gone.onDestroy(() => { this.following?.stop(); clearTimeout(this.reading); });
    });
  }

  // ---- bids as they come in (core/live.ts)
  private following: { changed: () => void; stop: () => void } | null = null;
  private reading: ReturnType<typeof setTimeout> | undefined;
  private apply(docs: LiveDoc[]) {
    let more = false;
    this.listings.update((all) => all?.map((l) => {
      const next = docs.find((d) => d.id === l.id);
      if (!next || olderCopy(next, l)) return l;
      // it's closed, some have sold, or a bid's gone past an offer: who to, and what's next, are read with the rest of the page
      more ||= next.status !== l.status || next.quantity_sold !== (Number(l.quantity_sold) || 0) || (!!l.price_offers?.open?.length && next.bid_count !== l.bid_count);
      return { ...l, ...livePick(next), bids: next.bids ? bidsNow(next.bids, l.bids ?? []) : l.bids };
    }) ?? null);
    if (more) {
      clearTimeout(this.reading);
      this.reading = setTimeout(() => void this.load(), 500);
    }
  }

  private async start() {
    const me = await this.session.member('/sell/dashboard');
    if (!me) return;
    // back from paying to list on Stripe's page: confirmed here too (the webhook records it as well; it counts once)
    // or back from the bank's check on a saved card's payment (migration 132): Stripe's payment_intent
    const session = this.query.get('session'), intent = this.query.get('payment_intent'), fee = Number(this.query.get('fee')) || null;
    const back = session && /^cs_[A-Za-z0-9_]+$/.test(session) ? { sessionId: session } : intent && /^pi_[A-Za-z0-9_]+$/.test(intent) ? { intentId: intent } : null;
    if (back && fee) {
      await firstValueFrom(this.api.post('/api/listing-fee', { ...back, lotId: fee })).catch(() => undefined);
      this.location.replaceState('/sell/dashboard', 'tab=active');
      this.asked.set('active');
      this.paidNote.set(this.w.paidNote);
    }
    // or back from paying for another background check (migration 159): confirmed, and said on its listing
    if (back && this.query.get('service')) {
      try {
        const d = await firstValueFrom(this.api.post<ServiceBought>('/api/services/confirm', back));
        this.checkPaid.set(d.sale.lot);
      } catch (x) {
        this.err.update((e) => ({ ...e, 0: errorText(x) }));
      }
      this.location.replaceState('/sell/dashboard', 'tab=active');
      this.asked.set('active');
    }
    await Promise.all([this.load(), this.loadQuestions(), this.loadPrices()]);
    // just listed: said once it's here to see (pages/sell/list-item.ts)
    const listed = Number(this.query.get('listed')) || null, it = listed && this.listings()?.find((l) => l.id === listed);
    if (listed) this.location.replaceState('/sell/dashboard', 'tab=active');
    if (it && (it.status === 'live' || it.status === 'scheduled')) this.paidNote.set(`${LIST_DONE.live} ${this.asking(it) ? LIST_DONE.liveLineAsking : this.buyOnly(it) ? '' : LIST_DONE.liveLine}`.trim());
  }

  private async loadPrices() {
    const d = await firstValueFrom(this.api.get<{ prices?: Prices }>('/api/app/config')).catch(() => null);
    this.prices.set(d?.prices ?? null);
  }

  async load() {
    try {
      const d = await firstValueFrom(this.api.get<{ listings: MyListing[]; store?: boolean }>('/api/seller/listings'));
      this.listings.set(d.listings);
      this.following?.changed();
      this.store.set(d.store === true);
    } catch (x) {
      this.listings.set(this.listings() ?? []);
      this.err.update((e) => ({ ...e, 0: errorText(x) }));
    }
  }

  async loadQuestions() {
    const d = await firstValueFrom(this.api.get<{ questions: SellerQuestion[] }>('/api/seller/questions')).catch(() => null);
    this.questions.set(d?.questions || []);
  }

  pickTab(k: string) {
    this.asked.set(k);
    this.location.replaceState('/sell/dashboard', `tab=${k}`);
  }

  /** a sale still to send, said as the seller's line for it ("Send it today, …") */
  sendLine(t: ToSend) { return t.courier ?? sendByLine(t.sendBy, true, t.state); }
  /** to the listing a sale still to send is on: its tab, then the listing itself */
  showSale(lot: number) {
    const l = (this.listings() || []).find((x) => x.id === lot);
    const k = MY_TABS.find(([, , st]) => !!l && st.includes(l.status))?.[0];
    if (k) this.pickTab(k);
    setTimeout(() => this.doc.getElementById('mine-' + lot)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }

  /** the listing another background check has just been paid for, back from Stripe's page (migration 159) */
  readonly checkPaid = signal<number | null>(null);
  /** a money owing check on a vehicle (migration 157) is one of the plan picker's extras: opened, and brought into sight */
  readonly owingFor = signal<number | null>(null);
  addOwing(lot: number) {
    this.owingFor.set(lot);
    this.open.update((o) => (o.includes(lot) ? o : [...o, lot]));
    setTimeout(() => this.doc.getElementById('upgrade-' + lot)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }

  /** an offer accepted: the listing read again and shown where it is now, with the buyer's details */
  async soldTo(lot: number) {
    await this.load();
    this.showSale(lot);
  }

  status(l: MyListing) { return (this.asking(l) && MY_STATUS_ASKING[l.status]) || MY_STATUS[l.status] || [l.status, 'var(--panel)']; }
  asking(l: MyListing) { return l.method === 'classified'; }
  /** Buy Now only (migration 89), and how many of it are left unsold */
  buyOnly(l: MyListing) { return l.method === 'buynow'; }
  left(l: MyListing) { return leftOf(l); }
  /** an asking price that ran its time is renewed free within the window */
  inTime(l: MyListing) { return !!l.ends_at && Date.parse(l.ends_at) > Date.now() - this.renewWindow() * 86_400_000; }
  views(l: MyListing) { return Number((l as { views?: number }).views || 0).toLocaleString('en-AU'); }
  edit(l: MyListing) { return editState(l as Parameters<typeof editState>[0]); }
  plan(l: MyListing) { const x = l as { package?: unknown; extras?: unknown }; return planName({ package: x.package, extras: x.extras }); }
  run(l: MyListing) {
    if (this.asking(l)) return MY_WORDS.listedFor(classifiedDays(this.prices()));
    const x = l as { run_days?: number | null; end_hour?: number | null };
    return runLine(x.run_days, x.end_hour);
  }
  pending(l: MyListing) { return (l.offers || []).filter((o) => o.status === 'pending'); }
  flip(id: number) { this.open.update((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id])); }

  private async act(id: number, work: () => Promise<unknown>) {
    this.busy.set(true);
    this.err.update((e) => ({ ...e, [id]: '' }));
    try {
      await work();
      await this.load();
    } catch (x) {
      this.err.update((e) => ({ ...e, [id]: errorText(x) }));
    } finally {
      this.busy.set(false);
    }
  }

  deleteDraft(l: MyListing) {
    return this.act(l.id, async () => {
      await firstValueFrom(this.api.post('/api/listings', { op: 'delete', id: l.id }));
      this.deleting.set(null);
    });
  }

  end(l: MyListing, reason: 'sold' | 'not_selling') {
    return this.act(l.id, async () => {
      await firstValueFrom(this.api.post('/api/seller/sale', { action: 'end', lotId: l.id, reason }));
      this.ending.set(null);
    });
  }

  relist(l: MyListing) {
    return this.act(l.id, async () => {
      await firstValueFrom(this.api.post('/api/seller/sale', { action: 'relist', lotId: l.id }));
      this.pickTab('pending');
    });
  }

  decideNow(a: Ask) {
    return this.act(a.lot, async () => {
      await firstValueFrom(this.api.post('/api/seller/decide', { lotId: a.lot, action: a.action, offerId: a.offerId }));
      this.ask.set(null);
    });
  }
}
