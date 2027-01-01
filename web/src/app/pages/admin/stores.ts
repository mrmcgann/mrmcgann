import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateLong } from '@/lib/format';
import { formatAbn } from '@/lib/abn';
import { STORES_ADMIN } from '@/lib/staffWords';
import { dealerName, isDealerTier } from '@/lib/dealers';
import { OFFER_LEVELS } from '@/lib/dealerWords';
import { MAKE_KINDS, type MakeCategory } from '@/lib/dealerMakes';
import type { AdminBoosts } from '@/lib/boosts';
import { LISTING_OFFERS_STAFF } from '@/lib/listingOffers';
import type { PartnerScope } from '@/lib/partnerApi';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import { StoreBoosts } from './store-boosts';
import { storeAddress } from '@/lib/pageWords';
import { placeHref, type StorePin } from '@/lib/storeMap';
import { StoreOffers, lenderDue, type StaffStoreOffers } from './store-offers';

export interface StaffStore {
  id: number; slug: string; name: string; status: string; approval: string; asked_at: string | null; paid_until: string | null; abn: string | null; licence: string | null;
  owner_id: string; created_at: string;
  /** its address, and its pin on the map (migration 166) */
  street?: string | null; suburb?: string | null; state?: string | null; postcode?: string | null; lat?: number | null; lng?: number | null;
  store_private: { dealer_licence: string | null; dealer_licence_state: string | null; licence_checked_at: string | null; cancel_at: string | null; note: string | null;
    declined_why: string | null; plan?: string | null; listing_limit?: number | null; next_plan?: string | null; next_limit?: number | null; next_from?: string | null;
    dealer_ok_at?: string | null; dealer_ok_why?: string | null;
    /** our team stopped its watchlist offers (migration 105) */
    offers_stopped_at?: string | null; offers_stopped_why?: string | null } | null;
  /** how many listings its dealer package covers now (migration 75) */
  dealer_used?: number;
  /** its dealer software's connections (never a secret), and those our team switched off in the last 90 days (migration 106) */
  software?: StaffConnection[];
  /** the other locations it's linked with (migration 109), by name */
  locations?: { id: number; name: string; slug: string }[];
  /** the makes it asked us to show (migration 111): waiting or shown, and those that ended in the last 90 days */
  makes?: StaffMake[];
  /** its lenders and its special and finance offers (migration 163); null when it has neither */
  offers?: StaffStoreOffers | null;
}

/** A make a business asked us to show, as staff see it (migration 111): how it was checked, and when it's due again. */
export interface StaffMake {
  id: number; category: string; make: string; slug: string; status: 'asked' | 'approved' | 'declined' | 'removed'; link: string | null; asked_at: string;
  checked_at: string | null; note: string | null; ended_at: string | null; ours: boolean; why: string | null; due: string | null;
}

/** One connection of a business's dealer software, as staff see it (migration 81; switched off by our team: migration 106). */
export interface StaffConnection {
  id: number; name: string; client_id: string; scopes: PartnerScope[]; made_at: string; used_at: string | null; revoked_at: string | null; revoked_why: string | null;
}

/**
 * Business stores (/admin/stores = GET /api/admin/stores; migrations 49 and 66): the stores asking to be approved (oldest
 * first), the dealer licences waiting to be checked on the state's public register, then shown; suspending and
 * reinstating a store; stopping a business's watchlist offers without suspending it, saying why (migration 105);
 * switching off one connection of its dealer software, saying why (migration 106); taking a store out of its group of
 * other locations, saying why (migration 109); taking its pin off the map when it isn't where the business is, saying why
 * (migration 166); and the makes businesses ask us to show (migration 111), checked on the
 * maker's own dealer list: approved saying how, declined saying why, checked again a year on, or taken off saying why; and
 * the lenders their finance offers come from, checked the same way on ASIC's register, with their special and finance offers
 * (migration 163: StoreOffers). And boosts for dealers (migration 165: StoreBoosts): for sale or not, for cars or not, and who's boosted.
 */
@Component({
  selector: 'tb-admin-stores',
  imports: [NgTemplateOutlet, RouterLink, OnlyOne, StaffAction, StaffState, StoreBoosts, StoreOffers],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="stores-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as rows) {
      @if (only()) {
        @let it = one(rows);
        <tb-only-one [found]="!!it" />
        @if (it) { <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-one"><ng-container *ngTemplateOutlet="row; context: { $implicit: it }" /></div> }
      } @else {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-approve">
        <h2 style="font-size:22px;font-weight:800">{{ w.toApprove(toApprove().length) }}</h2>
        <p class="muted" style="margin:0">{{ w.approveLede }}</p>
        @for (s of toApprove(); track s.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: s }" /> }
        @if (!toApprove().length) { <span class="muted">{{ w.noneToApprove }}</span> }
      </div>
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-licences">
        <h2 style="font-size:22px;font-weight:800">{{ w.toCheck(toCheck().length) }}</h2>
        @for (s of toCheck(); track s.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: s }" /> }
        @if (!toCheck().length) { <span class="muted">{{ w.noneWaiting }}</span> }
      </div>
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-makes">
        <h2 style="font-size:22px;font-weight:800">{{ w.makesToCheck(makesToCheck().length) }}</h2>
        <p class="muted" style="margin:0">{{ w.makesLede }}</p>
        @for (s of makesToCheck(); track s.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: s }" /> }
        @if (!makesToCheck().length) { <span class="muted">{{ w.noneMakes }}</span> }
      </div>
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-lenders">
        <h2 style="font-size:22px;font-weight:800">{{ offersWords.lenders(lendersToCheck().length) }}</h2>
        <p class="muted" style="margin:0">{{ offersWords.lendersLede }}</p>
        @for (s of lendersToCheck(); track s.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: s }" /> }
        @if (!lendersToCheck().length) { <span class="muted">{{ offersWords.lendersNone }}</span> }
      </div>
      @if (boosts(); as b) { <tb-store-boosts [boosts]="b" (done)="after($event)" /> }
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-every">
        <h2 style="font-size:22px;font-weight:800">{{ w.every(rows.length) }}</h2>
        <p class="muted" style="margin:0" data-testid="stores-offers-lede">{{ w.offersLede }}</p>
        <p class="muted" style="margin:0" data-testid="stores-software-lede">{{ w.softwareLede }}</p>
        <p class="muted" style="margin:0" data-testid="stores-locations-lede">{{ w.locationsLede }}</p>
        <p class="muted" style="margin:0" data-testid="stores-pin-lede">{{ w.pinLede }}</p>
        @for (s of rows; track s.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: s }" /> }
      </div>
      }
    }
    <ng-template #row let-s>
      <div class="vw-row" [attr.data-testid]="'store-' + s.id">
        <span>
          <b>{{ s.name }}</b> · <a class="blue" [routerLink]="['/stores', s.slug]">/stores/{{ s.slug }}</a> · {{ w.abn(abn(s.abn)) }}
          <br /><span class="muted">{{ state(s) }}{{ s.approval === 'asked' && s.asked_at ? ' · ' + w.asked(long(s.asked_at)) : '' }}{{ s.store_private?.cancel_at ? w.stopping(long(s.store_private.cancel_at)) : '' }}</span>
          @if (s.approval === 'declined' && s.store_private?.declined_why) { <br /><span class="muted">{{ w.declinedWhy(s.store_private.declined_why) }}</span> }
          @if (s.store_private?.dealer_licence) { <br /><span>{{ w.licence(s.store_private.dealer_licence_state || '', s.store_private.dealer_licence) }} {{ s.licence ? w.shown : w.notChecked(s.store_private.dealer_licence_state || '') }}</span> }
          @if (planLine(s); as p) { <br /><span data-testid="store-plan">{{ p }}</span> }
          @if (s.store_private?.dealer_ok_at) { <br /><span class="muted">{{ w.cleared(s.store_private.dealer_ok_why || '') }}</span> }
          @if (s.store_private?.note) { <br /><span class="muted">{{ s.store_private.note }}</span> }
          @if (s.store_private?.offers_stopped_at) { <br /><span class="muted" data-testid="store-offers-stopped">{{ w.offersStopped(long(s.store_private.offers_stopped_at), s.store_private.offers_stopped_why || '') }}</span> }
          @for (c of s.software ?? []; track c.id) {
            <br /><span [class.muted]="!!c.revoked_at" [attr.data-testid]="'store-software-' + c.id">{{ softwareLine(c) }}</span>
          }
          @if (s.locations?.length) { <br /><span data-testid="store-locations">{{ w.locations(names(s.locations)) }}</span> }
          @if (pinOf(s); as pin) { <br /><span data-testid="store-pin">{{ w.pin(storeAddress(s)) }} · <a class="blue" [href]="placeHref(pin)" target="_blank" rel="noopener noreferrer">{{ w.pinSee }}</a></span> }
          @for (m of s.makes ?? []; track m.id) {
            <span style="display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin-top:8px" [attr.data-testid]="'store-make-' + m.id">
              <span [class.muted]="m.status === 'declined' || m.status === 'removed'">
                <b>{{ makeLine(m) }}</b>
                @if (m.note && m.status === 'approved') { <br /><span class="muted">{{ w.makeHow(m.note) }}</span> }
                @if (m.link && (m.status === 'asked' || m.status === 'approved')) { <br /><a class="blue" [href]="m.link" target="_blank" rel="noopener noreferrer nofollow">{{ w.makeLink }}</a> }
              </span>
              @if (m.status === 'asked' && staff.can('store-make')) {
                <tb-staff-action action="store-make" [payload]="{ id: m.id, do: 'approve' }" [label]="w.makeApprove" tone="blue" [field]="{ name: 'note', placeholder: w.makeApproveHow }" [testid]="'store-make-approve-' + m.id" (done)="after($event)" />
                <tb-staff-action action="store-make" [payload]="{ id: m.id, do: 'decline' }" [label]="w.makeDecline" [field]="{ name: 'note', placeholder: w.makeDeclineWhy }" [testid]="'store-make-decline-' + m.id" (done)="after($event)" />
              } @else if (m.status === 'approved' && staff.can('store-make')) {
                <tb-staff-action action="store-make" [payload]="{ id: m.id, do: 'confirm' }" [label]="w.makeConfirm" [field]="{ name: 'note', placeholder: w.makeConfirmHow }" [testid]="'store-make-confirm-' + m.id" (done)="after($event)" />
                <tb-staff-action action="store-make" [payload]="{ id: m.id, do: 'remove' }" [label]="w.makeRemove" tone="bad" [field]="{ name: 'note', placeholder: w.makeRemoveWhy }" [testid]="'store-make-remove-' + m.id" (done)="after($event)" />
              }
            </span>
          }
          @if (s.offers; as so) { <tb-staff-store-offers [offers]="so" (done)="after($event)" /> }
        </span>
        <span class="pill-row">
          @if (s.approval !== 'approved' && s.status !== 'suspended') { <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'approve' }" [label]="w.approve" tone="blue" [confirmText]="w.approveConfirm" testid="store-approve" (done)="after($event)" /> }
          @if (s.approval === 'asked' && s.status !== 'suspended') { <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'decline' }" [label]="w.decline" [field]="{ name: 'note', placeholder: w.declineWhy }" testid="store-decline" (done)="after($event)" /> }
          @if (s.store_private?.dealer_licence && !s.licence) { <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'licence_ok' }" [label]="w.licenceOk" tone="blue" [confirmText]="w.licenceOkConfirm" testid="store-licence-ok" (done)="after($event)" /> }
          @if (s.licence) { <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'licence_clear' }" [label]="w.licenceClear" testid="store-licence-clear" (done)="after($event)" /> }
          @if (!s.store_private?.dealer_ok_at) {
            <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'dealer_ok' }" [label]="w.dealerOk" [field]="{ name: 'note', placeholder: w.dealerOkWhy }" testid="store-dealer-ok" (done)="after($event)" />
          } @else {
            <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'dealer_clear' }" [label]="w.dealerClear" testid="store-dealer-clear" (done)="after($event)" />
          }
          @if (s.store_private?.offers_stopped_at) {
            <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'offers_resume' }" [label]="w.offersResume" testid="store-offers-resume" (done)="after($event)" />
          } @else if (sendsOffers(s)) {
            <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'offers_stop' }" [label]="w.offersStop" tone="bad" [field]="{ name: 'note', placeholder: w.offersStopWhy }" testid="store-offers-stop" (done)="after($event)" />
          }
          @for (c of s.software ?? []; track c.id) {
            @if (!c.revoked_at) {
              <tb-staff-action action="software-off" [payload]="{ id: c.id }" [label]="w.softwareOff(c.name)" tone="bad" [field]="{ name: 'note', placeholder: w.softwareOffWhy }" [testid]="'store-software-off-' + c.id" (done)="after($event)" />
            }
          }
          @if (s.locations?.length) {
            <tb-staff-action action="location-out" [payload]="{ id: s.id }" [label]="w.locationOut" tone="bad" [field]="{ name: 'note', placeholder: w.locationOutWhy }" testid="store-location-out" (done)="after($event)" />
          }
          <tb-staff-action action="store-name" [payload]="{ id: s.id }" [label]="w.newName" tone="soft" [field]="{ name: 'name', placeholder: w.newNameWhat }" testid="store-new-name" (done)="after($event)" />
          @if (pinOf(s)) {
            <tb-staff-action action="store-pin-off" [payload]="{ id: s.id }" [label]="w.pinOff" tone="bad" [field]="{ name: 'note', placeholder: w.pinOffWhy }" testid="store-pin-off" (done)="after($event)" />
          }
          @if (onShow(s) && staff.canOpen('/admin/ads')) {
            <a class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" routerLink="/admin/ads" [queryParams]="{ c: 'new', store: s.id }" fragment="campaign" data-testid="store-dealer-ads">{{ w.dealerAds }}</a>
          }
          @if (s.status !== 'suspended') {
            <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'suspend' }" [label]="w.suspend" tone="bad" [field]="{ name: 'note', placeholder: w.suspendWhy }" testid="store-suspend" (done)="after($event)" />
          } @else {
            <tb-staff-action action="store" [payload]="{ id: s.id, decision: 'reinstate' }" [label]="w.reinstate" testid="store-reinstate" (done)="after($event)" />
          }
        </span>
      </div>
    </ng-template>
  `,
})
export class AdminStoresPage {
  private readonly api = inject(Api);
  /** what their roles include (migration 128): authorised makes are sales' */
  readonly staff = inject(Staff);
  readonly w = STORES_ADMIN;
  readonly page = staffData(async () => {
    const d = await firstValueFrom(this.api.get<{ rows: StaffStore[]; boosts?: AdminBoosts | null }>('/api/admin/stores'));
    this.boosts.set(d.boosts ?? null);
    return d.rows ?? [];
  });
  /** boosts for dealers (migration 165) */
  readonly boosts = signal<AdminBoosts | null>(null);
  readonly toApprove = computed(() => (this.page.data() ?? []).filter((s) => s.approval === 'asked' && s.status !== 'suspended')
    .sort((a, b) => String(a.asked_at).localeCompare(String(b.asked_at))));
  readonly toCheck = computed(() => (this.page.data() ?? []).filter((s) => s.store_private?.dealer_licence && !s.store_private.licence_checked_at));
  /** stores with a make waiting to be checked, or shown a year since its last check (migration 111): the longest waiting first */
  readonly makesToCheck = computed(() => (this.page.data() ?? []).filter((s) => s.status !== 'suspended' && (s.makes ?? []).some((m) => this.makeDue(m)))
    .sort((a, b) => this.oldest(a).localeCompare(this.oldest(b))));
  /** and with a lender waiting to be checked, or due again (migration 163) */
  readonly offersWords = LISTING_OFFERS_STAFF;
  readonly lendersToCheck = computed(() => (this.page.data() ?? []).filter((s) => s.status !== 'suspended' && (s.offers?.lenders ?? []).some((l) => lenderDue(l)))
    .sort((a, b) => this.oldestLender(a).localeCompare(this.oldestLender(b))));
  readonly notice = signal<string | null>(null);
  readonly abn = formatAbn;
  readonly long = dateLong;
  /** opened from the queue: just that one */
  readonly only = onlyOneId();

  constructor() {
    privatePage(`${STORES_ADMIN.title} · Admin`);
    void this.page.load();
  }

  one(rows: StaffStore[]): StaffStore | null {
    const id = this.only();
    return id ? rows.find((s) => String(s.id) === id) ?? null : null;
  }

  state(s: StaffStore): string {
    if (s.status === 'suspended') return this.w.suspended;
    if (s.approval === 'asked') return this.w.waiting;
    if (s.approval === 'declined') return this.w.declined;
    const live = s.status === 'active' && !!s.paid_until && new Date(s.paid_until).getTime() > Date.now();
    return live ? this.w.live(dateLong(s.paid_until)) : s.paid_until ? this.w.lapsed : this.w.unpaid;
  }

  /** on show (store_live(): approved, active and paid for), so Dealer Ads can be booked for it (migration 149) */
  readonly storeAddress = storeAddress;
  readonly placeHref = placeHref;
  /** its pin on the map (migration 166), or null */
  pinOf(s: StaffStore): StorePin | null {
    return typeof s.lat === 'number' && typeof s.lng === 'number' ? { lat: s.lat, lng: s.lng } : null;
  }

  onShow(s: StaffStore): boolean {
    return s.approval === 'approved' && s.status === 'active' && !!s.paid_until && new Date(s.paid_until).getTime() > Date.now();
  }

  /** whether its dealer package includes watchlist offers (migration 84), so there's something to stop */
  sendsOffers(s: StaffStore): boolean {
    return OFFER_LEVELS.includes(s.store_private?.plan ?? '');
  }

  /** a connection of its dealer software, on or switched off by our team (migration 106), its stock before its leads */
  softwareLine(c: StaffConnection): string {
    if (c.revoked_at) return this.w.softwareStopped(c.name, dateLong(c.revoked_at), c.revoked_why ?? '');
    const scopes = (['stock', 'leads'] as const).filter((k) => c.scopes.includes(k));
    return this.w.software(c.name, scopes, dateLong(c.made_at), c.used_at ? dateLong(c.used_at) : null);
  }

  /** a make that's waiting, or shown and a year since its last check */
  makeDue(m: StaffMake): boolean {
    return m.status === 'asked' || (m.status === 'approved' && !!m.due && new Date(m.due).getTime() <= Date.now());
  }
  private oldest(s: StaffStore): string {
    return (s.makes ?? []).filter((m) => this.makeDue(m)).map((m) => (m.status === 'asked' ? m.asked_at : m.due ?? '')).sort()[0] ?? '';
  }

  private oldestLender(s: StaffStore): string {
    return (s.offers?.lenders ?? []).filter((l) => lenderDue(l)).map((l) => (l.status === 'asked' ? l.asked_at : l.due ?? '')).sort()[0] ?? '';
  }

  /** a make and where it's up to: waiting (since when), shown (last checked, and when it's due again), declined or taken off (why) */
  makeLine(m: StaffMake): string {
    const kind = MAKE_KINDS[m.category as MakeCategory] ?? m.category;
    const state = m.status === 'asked' ? this.w.makeAsked(dateLong(m.asked_at))
      : m.status === 'approved' ? `${this.w.makeShown(dateLong(m.checked_at ?? m.asked_at))}${m.due ? ` · ${this.w.makeDue(dateLong(m.due))}` : ''}`
      : m.status === 'declined' ? this.w.makeDeclined(dateLong(m.ended_at ?? m.asked_at), m.why ?? '')
      : this.w.makeRemoved(dateLong(m.ended_at ?? m.asked_at), m.ours ? m.why : null);
    return this.w.makeLine(m.make, kind, state);
  }

  /** the names of the other locations a store's linked with (migration 109) */
  names(list: { name: string }[]): string[] {
    return list.map((o) => o.name);
  }

  /** the store's dealer package, and a change waiting (migration 75) */
  planLine(s: StaffStore): string {
    const p = s.store_private;
    if (!p || !isDealerTier(p.plan) || !p.listing_limit) return '';
    const next = p.next_plan && p.next_from ? this.w.planNext(isDealerTier(p.next_plan) ? dealerName(p.next_plan) : null, p.next_limit ?? null, dateLong(p.next_from)) : '';
    return this.w.plan(dealerName(p.plan), p.listing_limit, s.dealer_used ?? 0) + next;
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
  }
}
