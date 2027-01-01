import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { askingText, type PricedLot } from '@/lib/priceWays';
import { CAT } from '@/lib/vehicles';
import { whenLabel } from '@/lib/viewings';
import { formFromRow } from '@/lib/listItem';
import { listingStatus, saleState } from '@/lib/adminActions';
import { planName } from '@/lib/listingPlans';
import { FAILED_SALE_REASONS } from '@/lib/marketplace';
import { LISTING_PAGE } from '@/lib/staffWords';
import { youtubeId, youtubeWatch } from '@/lib/listingVideo';
import { SPOT_KINDS, type SpotKind } from '@/lib/spinSpots';
import { offerMoney, type PriceOffer } from '@/lib/makeOffer';
import { Api } from '../../core/api';
import { Site } from '../../core/site';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { Shown } from '../../shared/shown';
import { StaffState } from '../../shared/staff-state';
import { ListingCorrect } from './listing-correct';
import { ListingGive } from './listing-give';
import { ListingChecks } from './listing-checks';
import { ListingBackground, type StaffBackground } from './listing-background';
import { ListingRatings, type StaffRatings } from './listing-ratings';
import { FeeRefunds, type FeeRefundsData } from '../../shared/fee-refunds';
import { Photo } from '../../shared/photo';

type Person = { first_name: string | null; last_name: string | null };
type Plan = { package?: string; extras?: string[] };
/** admin_listing() (migration 58): one listing as staff see it. */
export interface StaffListing {
  lot: Record<string, unknown> & { id: number; title: string; status: string; category: string; state: string | null; seller_id: string | null; withdrawn_at: string | null; fees: { pay_mode?: string } | null };
  private: { reserve_price: number | null; reserve_hidden?: boolean; withdrawn_reason: string | null; withdrawn_by: Person | null };
  seller: (Person & { id: string; email: string | null; mobile: string | null; member_name: string | null; authenticated_at: string | null; suspended: boolean; balance: number; listed_year: number;
    store: { slug: string; name: string; status: string } | null }) | null;
  photos: { id: number; path: string }[];
  fees: { id: number; kind: string; amount: number; gst: number; status: string; reason: string | null; paid_at: string; refunded_at: string | null; paid_by: string | null;
    plan: (Plan & { raised?: boolean }) | null; dealer?: string | null; given?: boolean; given_by?: Person | null }[];
  balance: { id: number; kind: string; amount: number; note: string | null; created_at: string }[];
  bidders: (Person & { user_id: string; bid: number | null; mobile: string | null; email: string | null; member_name: string | null; leading: boolean; first_set_at: string })[];
  removed: (Person & { bidder: string | null; reason: string; created_at: string })[];
  watchers: number;
  questions: { id: number; question: string; answer: string | null; status: string; created_at: string; asker: string | null }[];
  reports: { id: string; type: string; details: string | null; status: string; created_at: string; email: string | null }[];
  corrections: { label: string; before: string; after: string; created_at: string }[];
  sale: { id: string; ref: string; status: string; price: number; sold_via: string; created_at: string; buyer_says_paid_at: string | null; seller_paid_at: string | null;
    buyer: (Person & { id?: string; email: string | null; mobile: string | null; member_name: string | null }) | null } | null;
  /** every purchase from a Buy Now only listing (migration 89) */
  sales?: { id: string; ref: string; status: string; price: number; quantity: number; created_at: string; buyer_says_paid_at: string | null;
    buyer: (Person & { id?: string; email: string | null; mobile: string | null; member_name: string | null }) | null }[];
  problems: { id: number; reason: string; note: string | null; status: string; created_at: string; decision_note: string | null }[];
  /** the fees we took for it, what's left of each, and the refunds (migration 142: admin_fees()) */
  fee_refunds?: FeeRefundsData | null;
  /** the hotspots on its spin and its inside (migration 144), each for staff to take down */
  spin_spots?: { id: number; place: string; kind: string; label: string; note: string | null; video?: string | null }[];
  /** every offer on it, with who made it (migration 150: admin_price_offers()) */
  price_offers?: (PriceOffer & { buyer: { id: string; first_name: string | null; last_name: string | null; email: string | null; member_name: string | null } | null })[] | null;
  /** a road vehicle's background check, and each time we asked (migration 157: admin_background()) */
  background?: StaffBackground | null;
  /** a car's safety and fuel ratings, and whether our team took them off (migration 158: admin_listing_ratings()) */
  ratings?: StaffRatings | null;
  /** what it has, paid for or given, against what it shows (listing_entitled(), migration 83) */
  has?: { shows: Plan; shows_name: string; has: Plan | null; has_name: string | null; beyond: boolean; given: { id: number; name: string; why: string; value: number; at: string }[] } | null;
}

const nameOf = (p: Person | null | undefined) => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || 'Member' : 'Member');

/**
 * One marketplace listing for staff (/admin/listings/:id = GET /api/admin/listings/{id}, admin_listing()): its seller,
 * fees, bidders, questions, reports and sale, what the automatic checks found (ListingChecks), and the staff's tools
 * for it: take it down, correct it on the seller's word, refund its fees to the seller's balance, remove a bidder's
 * bids, mark a report reviewed, hide a question.
 */
@Component({
  selector: 'tb-admin-listing',
  imports: [RouterLink, StaffAction, StaffState, ListingCorrect, ListingGive, ListingChecks, ListingBackground, ListingRatings, FeeRefunds, Photo, Shown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tb-staff-state [loading]="!one.data() && !missing()" [failed]="one.failed() && !missing()" (again)="one.load()" />
    @if (missing()) { <div class="empty" data-testid="admin-listing-missing"><b>{{ w.missing(id()) }}</b><a class="btn btn-dark" routerLink="/admin/listings">{{ w.back }}</a></div> }
    @if (one.data(); as d) {
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
        <div style="display:flex;flex-direction:column;gap:10px">
          <span class="muted"><a class="blue" routerLink="/admin/listings">{{ w.back }}</a> · #{{ d.lot.id }}</span>
          <h1 class="d2" style="font-size:40px">{{ d.lot.title }}</h1>
          <span class="pill-row"><span class="status-pill" data-testid="admin-listing-status">{{ status(d) }}</span>
            <span class="muted">{{ where(d) }} · {{ w.watching(d.watchers) }} · {{ w.views(num(d.lot['views']) ?? 0) }}</span></span>
        </div>
        <a class="btn btn-soft" [routerLink]="['/lot', d.lot.id]">{{ w.view }}</a>
      </div>
      @if (notice(); as n) { <div class="notice ok" role="status" data-testid="admin-listing-notice">{{ n }}</div> }
      @if (d.lot.withdrawn_at) { <div class="notice bad" data-testid="admin-listing-withdrawn">{{ w.takenDown(name(d.private.withdrawn_by), when(d.lot.withdrawn_at), d.private.withdrawn_reason || '') }}</div> }
      @if (d.has?.beyond) { <div class="notice bad" role="status" data-testid="admin-listing-beyond">{{ w.beyond(d.has!.shows_name, d.has!.has_name) }}</div> }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px">
        <h2 style="font-size:22px;font-weight:800">{{ w.listing }}</h2>
        <div class="rows">
          @if (d.lot['method'] === 'classified') { <div><span>{{ w.asking }}</span><b data-testid="admin-listing-asking">{{ asking(d.lot) }}</b></div> }
          @else { <div><span>{{ w.start }}</span><b>{{ money(num(d.lot['start_price'])) }}</b></div> }
          <div><span>{{ w.reserve }}</span><b data-testid="admin-listing-reserve">{{ d.private.reserve_hidden ? w.reserveHidden : d.private.reserve_price != null ? money(d.private.reserve_price) : w.none }}</b></div>
          @if (num(d.lot['buy_now_price'])) { <div><span>{{ w.buyNow }}</span><b data-testid="admin-listing-buynow">{{ money(num(d.lot['buy_now_price'])) }}</b></div> }
          @else if (num(d.lot['buy_now_was'])) { <div><span>{{ w.buyNow }}</span><b data-testid="admin-listing-buynow">{{ w.buyNowGone(money(num(d.lot['buy_now_was'])), !!d.lot['has_reserve']) }}</b></div> }
          <div><span>{{ d.lot.status === 'sold' ? w.soldFor : w.currentBid }}</span><b>{{ money(d.lot.status === 'sold' ? num(d.lot['sold_price']) ?? d.sale?.price : num(d.lot['current_bid'])) }} {{ w.bids(num(d.lot['bid_count']) ?? 0) }}</b></div>
          <div><span>{{ open(d) ? w.closes : w.closed }}</span><b>{{ d.lot['ends_at'] ? closes(d) : w.notSet }}</b></div>
          <div><span>{{ w.package }}</span><b>{{ plan(d) }}</b></div>
          <div><span>{{ w.listed }}</span><b>{{ d.lot['published_at'] ? when(str(d.lot['published_at'])) : w.notYet }}</b></div>
        </div>
        @if (d.photos.length) {
          <div class="pill-row">@for (p of d.photos.slice(0, 12); track p.id) { <img [tbPhoto]="photo(p.path)" photoSizes="96px" alt="" style="width:96px;height:72px;object-fit:cover;border-radius:8px" /> }</div>
        }
        @if (videoId(str(d.lot['youtube'])); as v) {
          <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center" data-testid="admin-listing-video">
            <span><b>{{ w.video }}</b>&nbsp;<a class="blue" [href]="watch(v)" target="_blank" rel="noopener noreferrer">{{ watch(v) }}</a></span>
            @if (staff.can('listing-video-off')) { <tb-staff-action action="listing-video-off" [payload]="{ lotId: d.lot.id }" [label]="w.videoOff" tone="bad" [field]="{ name: 'why', placeholder: w.videoOffWhy }" [confirmText]="w.videoOffConfirm" testid="video-off" (done)="after($event)" /> }
          </div>
        }
        @if (d.spin_spots?.length) {
          <div style="display:flex;flex-direction:column;gap:8px" data-testid="admin-listing-spots">
            <b>{{ w.spots }}</b>
            @for (h of d.spin_spots; track h.id) {
              <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center" [attr.data-testid]="'admin-spot-' + h.id">
                <span>{{ w.spotPlace(h.place) }} · {{ kindName(h.kind) }}: <b>{{ h.label }}</b>@if (h.note) { · {{ h.note }}}</span>
                @if (spotVideo(h.video); as v) { <a [href]="v" target="_blank" rel="noopener noreferrer" [attr.data-testid]="'admin-spot-video-' + h.id">{{ w.spotVideo }}</a> }
                @if (staff.can('spin-spot-off')) { <tb-staff-action action="spin-spot-off" [payload]="{ lotId: d.lot.id, spotId: h.id }" [label]="w.spotOff" tone="bad" [field]="{ name: 'why', placeholder: w.spotOffWhy }" [confirmText]="w.spotOffConfirm" [testid]="'spot-off-' + h.id" (done)="after($event)" /> }
              </div>
            }
          </div>
        }
        <details><summary style="cursor:pointer;font-weight:700">{{ w.description }}</summary><p style="white-space:pre-wrap">{{ str(d.lot['take']) }}</p></details>
      </div>

      @if (staff.can('screen')) { <tb-listing-checks [lotId]="d.lot.id" [photos]="d.photos" /> }
      @if (d.background; as bg) { <tb-listing-background [lotId]="d.lot.id" [view]="bg" (done)="after($event)" /> }
      @if (d.ratings; as rt) { <tb-listing-ratings [lotId]="d.lot.id" [ratings]="rt" (done)="after($event)" /> }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-tools">
        <h2 style="font-size:22px;font-weight:800">{{ w.tools }}</h2>
        <span class="pill-row">
          @if (d.lot.status !== 'sold' && d.lot.status !== 'cancelled' && staff.can('listing-withdraw')) {
            <tb-staff-action action="listing-withdraw" [payload]="{ lotId: d.lot.id }" [label]="w.takeDown" tone="bad" [field]="{ name: 'reason', placeholder: w.takeDownWhy }" [confirmText]="w.takeDownConfirm" testid="take-down" (done)="after($event)" />
          }
          @if (open(d) && market(d) && staff.can('listing-correct')) { <tb-listing-correct [lotId]="d.lot.id" [category]="d.lot.category" [form]="form(d)" (done)="after($event)" /> }
          @if (givable(d) && staff.can('listing-give')) { <tb-listing-give [lotId]="d.lot.id" [has]="d.has!.has" [shows]="d.has!.shows" [owing]="!!d.background?.state?.owing" (done)="after($event)" /> }
          @if (refundable(d) > 0 && staff.can('listing-fee-refund')) {
            <tb-staff-action action="listing-fee-refund" [payload]="{ lotId: d.lot.id }" [label]="w.refund" tone="soft" [field]="{ name: 'reason', placeholder: w.refundWhy }" [confirmText]="w.refundConfirm(money(refundable(d), true))" testid="refund-fees" (done)="after($event)" />
          }
        </span>
        <span class="hint" style="margin:0">{{ w.toolsNote }}</span>
      </div>

      @if (d.seller; as s) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-seller">
          <h2 style="font-size:22px;font-weight:800">{{ w.seller }}</h2>
          <span><b>{{ name(s) }}</b>@if (s.member_name) { · <a class="blue" [routerLink]="['/members', s.member_name]">{{ s.member_name }}</a> } @else { · {{ w.noMemberName }} }@if (s.suspended) {<b style="color:var(--urgent)"> · {{ w.suspended }}</b>}</span>
          <span class="muted">@if (s.email) {<tb-shown [value]="s.email" [about]="s.id" what="email" [page]="at(d)" />&nbsp;·&nbsp;@if (s.mobile) {<tb-shown [value]="s.mobile" [about]="s.id" what="mobile" [page]="at(d)" />} @else {{{ w.noMobile }}}&nbsp;·&nbsp;}{{ s.authenticated_at ? w.authenticated : w.notAuthenticated }}@if (s.balance != null) { · {{ w.balance(money(s.balance, true)) }}} · {{ w.listedYear(s.listed_year) }}@if (s.store; as st) { · {{ w.store }} <a class="blue" [routerLink]="['/stores', st.slug]">{{ st.name }}</a> ({{ st.status }})}</span>
        </div>
      }

      @if (d.bidders.length || d.removed.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-bidders">
          <h2 style="font-size:22px;font-weight:800">{{ w.bidders }}</h2>
          <p class="hint" style="margin:0">{{ w.biddersNote }}</p>
          @for (m of d.bidders; track m.user_id) {
            <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between" [attr.data-testid]="'bidder-' + m.user_id">
              <span><b>{{ name(m) }}</b>{{ m.member_name ? ' (' + m.member_name + ')' : '' }} <span class="muted"><tb-shown [value]="m.mobile || m.email" [about]="m.user_id" [what]="m.mobile ? 'mobile' : 'email'" [page]="at(d)" />&nbsp;· {{ m.bid ? w.hasBid(money(m.bid)) : w.noBid }}@if (m.leading) { · {{ w.leading }}}</span></span>
              @if (d.lot.status === 'live' && staff.can('remove-bidder')) {
                <tb-staff-action action="remove-bidder" [payload]="{ lotId: d.lot.id, userId: m.user_id }" [label]="w.removeBids" [field]="{ name: 'reason', placeholder: w.removeWhy }" tone="bad" testid="remove-bids" (done)="after($event)" />
              }
            </div>
          }
          @for (r of d.removed; track $index) { <span class="muted" style="font-size:14px" data-testid="bidder-removed">{{ w.removed(name(r), when(r.created_at), r.reason) }}</span> }
        </div>
      }

      @if (d.price_offers?.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-offers">
          <h2 style="font-size:22px;font-weight:800">{{ w.offers }}</h2>
          <p class="hint" style="margin:0">{{ w.offersNote }}</p>
          @for (o of d.price_offers; track o.id) {
            <span [attr.data-testid]="'admin-offer-' + o.id"><b>{{ offerLine(o) }}</b>@if (o.counter) { {{ w.offerCounter(offerMoney(o.counter, o.quantity)) }}}@if (o.buyer; as b) {&nbsp;<span class="muted">{{ w.buyer }} <a class="blue" [routerLink]="['/admin/users', b.id]">{{ name(b) }}</a>{{ b.member_name ? ' (' + b.member_name + ')' : '' }}@if (b.email) { · <tb-shown [value]="b.email" [about]="b.id" what="email" [page]="at(d)" />}</span>}</span>
          }
        </div>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px;overflow-x:auto" data-testid="admin-listing-fees">
        <h2 style="font-size:22px;font-weight:800">{{ w.fees }}</h2>
        @if (!d.fees.length && !d.balance.length) { <span class="muted">{{ w.noFees }}</span> } @else {
          <table class="table"><thead><tr>@for (c of w.feeColumns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>
              @for (f of d.fees; track f.id) {
                <tr [attr.data-testid]="'fee-' + f.id"><td>{{ feeKind(f) }}@if (f.given && givenWhy(f)) {<br /><span class="muted">{{ givenWhy(f) }}</span>}</td><td>{{ money(f.amount, true) }} <span class="muted">{{ w.gst(money(f.gst, true)) }}</span></td><td>{{ f.paid_by === 'balance' ? w.byBalance : f.paid_by === 'card' ? w.byCard : '' }}</td>
                  <td>{{ when(f.paid_at) }}</td><td>{{ f.status === 'refunded' ? w.refunded(when(f.refunded_at), f.reason || '') : w.paid }}</td></tr>
              }
              @for (e of otherEntries(d); track e.id) { <tr><td>{{ e.note || e.kind }}</td><td>{{ money(e.amount, true) }}</td><td>{{ w.byBalance }}</td><td>{{ when(e.created_at) }}</td><td></td></tr> }
            </tbody></table>
        }
      </div>

      <tb-fee-refunds [data]="d.fee_refunds" (done)="after($event)" />

      @if (d.lot.method === 'buynow' && d.sales?.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-sales">
          <h2 style="font-size:22px;font-weight:800">{{ w.salesMany(d.sales!.length) }}</h2>
          @for (s of d.sales!; track s.id) {
            <span><b>{{ w.saleMany(s.ref, s.quantity, money(s.price), when(s.created_at)) }}</b> {{ state(s) }}.@if (s.buyer; as b) { <span class="muted">{{ w.buyer }} {{ name(b) }}@if (b.member_name) { ({{ b.member_name }})} ·&nbsp;<tb-shown [value]="b.email" [about]="b.id" what="email" [page]="at(d)" />&nbsp;·&nbsp;@if (b.mobile) {<tb-shown [value]="b.mobile" [about]="b.id" what="mobile" [page]="at(d)" />} @else {{{ w.noMobile }}}</span>}</span>
          }
          @for (p of d.problems; track p.id) {
            <span class="notice">{{ w.fellThrough(reason(p.reason), when(p.created_at), p.status) }}{{ p.decision_note ? ', ' + p.decision_note : '' }}. <a class="blue" routerLink="/admin/sales-problems">{{ w.problems }}</a></span>
          }
        </div>
      } @else if (d.sale; as s) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-sale">
          <h2 style="font-size:22px;font-weight:800">{{ w.sale }}</h2>
          <span><b>{{ w.saleLine(s.ref, money(s.price), via(s.sold_via), when(s.created_at)) }}</b> {{ state(s) }}.</span>
          @if (s.buyer; as b) { <span class="muted">{{ w.buyer }} {{ name(b) }}@if (b.member_name) { ({{ b.member_name }})} ·&nbsp;<tb-shown [value]="b.email" [about]="b.id" what="email" [page]="at(d)" />&nbsp;·&nbsp;@if (b.mobile) {<tb-shown [value]="b.mobile" [about]="b.id" what="mobile" [page]="at(d)" />} @else {{{ w.noMobile }}}</span> }
          @for (p of d.problems; track p.id) {
            <span class="notice">{{ w.fellThrough(reason(p.reason), when(p.created_at), p.status) }}{{ p.decision_note ? ', ' + p.decision_note : '' }}. <a class="blue" routerLink="/admin/sales-problems">{{ w.problems }}</a></span>
          }
        </div>
      }

      @if (d.reports.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-reports">
          <h2 style="font-size:22px;font-weight:800">{{ w.reportsHeading }}</h2>
          @for (r of d.reports; track r.id) {
            <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <span>{{ w.reportFrom(r.type, r.email || w.aMember, when(r.created_at)) }}{{ r.details ? ': ' + r.details : '' }} <span class="muted">({{ r.status }})</span></span>
              @if (r.status === 'open' && staff.can('report')) { <tb-staff-action action="report" [payload]="{ reportId: r.id }" [label]="w.reviewed" tone="soft" (done)="after($event)" /> }
            </span>
          }
        </div>
      }

      @if (d.questions.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-questions">
          <h2 style="font-size:22px;font-weight:800">{{ w.questions }}</h2>
          @for (q of d.questions; track q.id) {
            <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <span><b>{{ q.question }}</b>&nbsp;<span class="muted">({{ q.asker || w.aMember }}, {{ when(q.created_at) }}{{ q.status === 'hidden' ? ', ' + w.hidden : '' }})</span>@if (q.answer) {<br />{{ q.answer }}}</span>
              @if (q.status !== 'hidden' && staff.can('hide-question')) { <tb-staff-action action="hide-question" [payload]="{ questionId: q.id }" [label]="w.hide" tone="soft" [confirmText]="w.hideConfirm" (done)="after($event)" /> }
            </span>
          }
        </div>
      }

      @if (d.corrections.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-changes">
          <h2 style="font-size:22px;font-weight:800">{{ w.changes }}</h2>
          @for (c of d.corrections; track $index) { <span style="font-size:14px"><b>{{ c.label }}</b>: {{ c.before }} → {{ c.after }} <span class="muted">{{ when(c.created_at) }}</span></span> }
        </div>
      }
    }
  `,
})
export class AdminListingPage {
  private readonly api = inject(Api);
  /** what their roles include (migration 128): each tool is its role's */
  readonly staff = inject(Staff);
  private readonly site = inject(Site);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  readonly w = LISTING_PAGE;
  readonly id = computed(() => { const n = Number(this.params()?.get('id')); return Number.isSafeInteger(n) && n > 0 ? n : 0; });
  readonly missing = signal(false);
  readonly notice = signal<string | null>(null);
  readonly one = staffData(async () => {
    try {
      const d = await firstValueFrom(this.api.get<StaffListing>(`/api/admin/listings/${this.id()}`));
      this.missing.set(false);
      return d;
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 404) this.missing.set(true);
      throw e;
    }
  });
  readonly money = (n: number | null | undefined, cents = false) => money(n, cents);
  readonly when = (iso: string | null | undefined) => dateTime(iso);
  readonly name = nameOf;
  readonly state = saleState;
  readonly offerMoney = offerMoney;
  /** an offer on it (migration 150): how much, how it ended and when */
  offerLine(o: PriceOffer) { return this.w.offerLine(offerMoney(o.amount, o.quantity), this.w.offerStatus[o.status] ?? o.status, dateTime(o.decided_at ?? o.sent_at)); }

  constructor() {
    privatePage(`${LISTING_PAGE.back} · Admin`);
    effect(() => {
      if (!this.id()) { this.missing.set(true); return; }
      this.notice.set(null);
      void this.one.load();
    });
  }

  /** its asking price, as buyers see it */
  asking(l: unknown): string { return askingText(l as PricedLot, true); }

  /** this page, for the record of who looked at whom */
  at(d: StaffListing): string { return `listings/${d.lot.id}`; }

  num(v: unknown): number | null {
    return v == null || v === '' ? null : Number(v);
  }

  str(v: unknown): string {
    return v == null ? '' : String(v);
  }
  /** a hotspot's kind, as its dot says it (migration 144) */
  kindName(kind: string) { return SPOT_KINDS[kind as SpotKind]?.name ?? kind; }
  /** a hotspot's video, on YouTube (only a YouTube video's id makes a link) */
  spotVideo(id: string | null | undefined) { const v = youtubeId(id ?? ''); return v ? youtubeWatch(v) : null; }
  /** its YouTube video (migration 124): only as YouTube's ids are written, and its page there */
  videoId(v: string) { return youtubeId(v); }
  watch(id: string) { return youtubeWatch(id); }

  open(d: StaffListing): boolean {
    return ['live', 'referred', 'offers'].includes(d.lot.status);
  }

  /** a marketplace listing (the agent model's are corrected in its own editor) */
  market(d: StaffListing): boolean {
    return d.lot.fees?.pay_mode === 'direct';
  }

  status(d: StaffListing): string {
    return listingStatus(d.lot.status, d.lot.withdrawn_at);
  }

  where(d: StaffListing): string {
    return `${CAT[d.lot.category]?.label || d.lot.category} · ${this.str(d.lot['suburb'])} ${d.lot.state || ''}`.trim();
  }

  closes(d: StaffListing): string {
    return whenLabel(this.str(d.lot['ends_at']), d.lot.state);
  }

  plan(d: StaffListing): string {
    return planName({ package: d.lot['package'], extras: d.lot['extras'] });
  }

  /** a listing a member is selling that isn't sold or taken down can be given a promotion (admin_give_listing()), unless
   *  it already has everything (Premium includes every extra) */
  givable(d: StaffListing): boolean {
    return !!d.has && !!d.lot.seller_id && ['draft', 'scheduled', 'live'].includes(d.lot.status) && d.has.has?.package !== 'premium';
  }

  form(d: StaffListing) {
    return formFromRow(d.lot, d.private.reserve_price);
  }

  /** what a refund would put back on the seller's balance: the fees paid on a draft, or on one that never went live or was taken down */
  refundable(d: StaffListing): number {
    if (!['draft', 'scheduled', 'cancelled'].includes(d.lot.status)) return 0;
    return d.fees.filter((f) => f.kind === 'fee' && f.status === 'paid' && Number(f.amount) > 0).reduce((a, f) => a + Number(f.amount), 0);
  }

  feeKind(f: StaffListing['fees'][number]): string {
    // a credit is a free promotion staff gave (with who), a dealer package's cover, a free relist (after a sale that
    // fell through, or within the free relist days) or a free listing (parts)
    const credit = f.given ? this.w.given(f.given_by ? nameOf(f.given_by) : '') : f.dealer ? this.w.covered
      : /^Free relist/.test(f.reason ?? '') ? this.w.freeRelist : this.w.freeListing;
    return `${f.kind === 'credit' ? credit : f.plan?.raised ? this.w.higherBand : this.w.feeOrUpgrade}${f.plan?.package ? ` (${planName(f.plan)})` : ''}`;
  }

  /** why it was given, as the seller was told */
  givenWhy(f: StaffListing['fees'][number]): string {
    return (f.reason ?? '').replace(/^Given by Tyrebiter: /, '');
  }

  otherEntries(d: StaffListing) {
    return d.balance.filter((e) => e.kind !== 'listing_fee');
  }

  via(v: string): string {
    return this.w.via[v] ?? this.w.via['auction'];
  }

  reason(r: string): string {
    return FAILED_SALE_REASONS.find(([k]) => k === r)?.[1] ?? r;
  }

  photo(path: string): string {
    return this.site.photo(path) ?? '';
  }

  /** an action was done: what it said, and the listing as it is now */
  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.one.load();
  }
}
