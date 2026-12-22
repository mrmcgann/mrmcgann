import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateLong } from '@/lib/format';
import { formatAbn } from '@/lib/abn';
import { STORES_ADMIN } from '@/lib/staffWords';
import { dealerName, isDealerTier } from '@/lib/dealers';
import { OFFER_LEVELS } from '@/lib/dealerWords';
import type { PartnerScope } from '@/lib/partnerApi';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffStore {
  id: number; slug: string; name: string; status: string; approval: string; asked_at: string | null; paid_until: string | null; abn: string | null; licence: string | null;
  owner_id: string; created_at: string;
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
}

/** One connection of a business's dealer software, as staff see it (migration 81; switched off by our team: migration 106). */
export interface StaffConnection {
  id: number; name: string; client_id: string; scopes: PartnerScope[]; made_at: string; used_at: string | null; revoked_at: string | null; revoked_why: string | null;
}

/**
 * Business stores (/admin/stores = GET /api/admin/stores; migrations 49 and 66): the stores asking to be approved (oldest
 * first), the dealer licences waiting to be checked on the state's public register, then shown; suspending and
 * reinstating a store; stopping a business's watchlist offers without suspending it, saying why (migration 105);
 * switching off one connection of its dealer software, saying why (migration 106); and taking a store out of its group of
 * other locations, saying why (migration 109).
 */
@Component({
  selector: 'tb-admin-stores',
  imports: [NgTemplateOutlet, RouterLink, OnlyOne, StaffAction, StaffState],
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
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-every">
        <h2 style="font-size:22px;font-weight:800">{{ w.every(rows.length) }}</h2>
        <p class="muted" style="margin:0" data-testid="stores-offers-lede">{{ w.offersLede }}</p>
        <p class="muted" style="margin:0" data-testid="stores-software-lede">{{ w.softwareLede }}</p>
        <p class="muted" style="margin:0" data-testid="stores-locations-lede">{{ w.locationsLede }}</p>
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
  readonly w = STORES_ADMIN;
  readonly page = staffData(async () => (await firstValueFrom(this.api.get<{ rows: StaffStore[] }>('/api/admin/stores'))).rows ?? []);
  readonly toApprove = computed(() => (this.page.data() ?? []).filter((s) => s.approval === 'asked' && s.status !== 'suspended')
    .sort((a, b) => String(a.asked_at).localeCompare(String(b.asked_at))));
  readonly toCheck = computed(() => (this.page.data() ?? []).filter((s) => s.store_private?.dealer_licence && !s.store_private.licence_checked_at));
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
