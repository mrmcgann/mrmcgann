import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LISTING_OFFERS_PAGE, LISTING_OFFER_LIMITS, type DealerOffer, type ListingOfferKind, type ListingOffersData, type OfferListing } from '@/lib/listingOffers';
import { enquiryDay } from '@/lib/enquiries';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { OfferFormBox, type OfferSaved } from './offer-form';
import { OfferLenders } from './offer-lenders';
import { OfferListings } from './offer-listings';

/**
 * Special and finance offers (/dealer/special-offers; migration 163), the reference site's way: up to three of each, with a
 * Premium or Ultimate dealer package. Each offer with where it's up to and how many listings it's on, making and changing one
 * (OfferFormBox, with what buyers see beside it), the lenders its finance comes from (OfferLenders: checked by our team
 * first) and which listing shows which (OfferListings). Its owner's and managers' (the settings).
 */
@Component({
  selector: 'tb-listing-offers-page',
  imports: [RouterLink, OfferFormBox, OfferLenders, OfferListings],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .lo{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .lo li{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:flex-start;padding:14px 0;border-bottom:1px solid var(--line)}
    .lo li:last-child{border-bottom:0}
    .lo-what{display:flex;flex-direction:column;gap:3px;flex:1 1 280px;min-width:0;overflow-wrap:anywhere}
    .lo-what b{font-size:17px;line-height:1.3}
    .lo-state{display:inline-flex;align-items:center;align-self:flex-start;min-height:26px;padding:2px 12px;border-radius:13px;font-size:13px;font-weight:700;background:var(--panel)}
    .lo-state.on{background:var(--mint)}
    .lo-state.off{background:var(--bad-bg,#FFE1DC)}
    .lo-does{display:flex;gap:8px;flex-wrap:wrap}
    .lo-small{height:40px;padding:0 14px;font-size:14px}
    .lo-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;flex-basis:100%;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .lo-ask span{flex:1 1 240px;font-weight:600}
    .lo-rules{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;font-size:15px}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="lo-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (data(); as d) {
      @if (!packaged()) {
        <div class="notice" data-testid="lo-no-package" style="display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center"><span>{{ w.noPackage }}</span>
          @if (d.role === 'owner') { <a class="blue" style="font-weight:700" routerLink="/account/store" data-testid="lo-package">{{ w.changePackage }}</a> }</div>
      } @else if (!d.store.live) { <div class="notice" data-testid="lo-not-live">{{ w.notLive }}</div> }
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="lo-said">{{ s }}</p> }
      @if (problem(); as p) { <p class="errmsg" role="alert" style="margin:0" data-testid="lo-problem">{{ p }}</p> }

      @for (k of kinds; track k.kind) {
        <div class="admin-card dl-card" role="region" [attr.aria-labelledby]="'lo-h-' + k.kind" [attr.data-testid]="'lo-' + k.kind">
          <h3 [id]="'lo-h-' + k.kind">{{ k.title }}</h3>
          <span class="hint" style="margin:0">{{ k.lede }}</span>
          @if (offers(k.kind).length) {
            <ul class="lo">
              @for (o of offers(k.kind); track o.id) {
                <li [attr.data-testid]="'lo-offer-' + o.id">
                  <div class="lo-what">
                    <b>{{ o.title }}</b>
                    <span class="muted" style="font-size:14px">{{ o.name }}</span>
                    <span class="lo-state" [class.on]="showing(o)" [class.off]="o.state === 'off'" [attr.data-testid]="'lo-state-' + o.id">{{ state(o) }}</span>
                    <span style="font-size:14px" [attr.data-testid]="'lo-line-' + o.id">{{ line(o) }}</span>
                    @if (o.state === 'off' && o.why) { <span style="font-size:14px" [attr.data-testid]="'lo-why-' + o.id">{{ w.why(o.why) }}</span> }
                    @if (o.state === 'lender') { <span style="font-size:14px" [attr.data-testid]="'lo-lender-' + o.id">{{ w.noLender }}</span> }
                  </div>
                  @if (removing() !== o.id && making()?.offer?.id !== o.id) {
                    <div class="lo-does">
                      <button type="button" class="btn btn-soft lo-small" [disabled]="busy()" (click)="edit(o)" [attr.aria-label]="w.edit + ': ' + o.title" [attr.data-testid]="'lo-edit-' + o.id">{{ w.edit }}</button>
                      <button type="button" class="btn btn-soft lo-small" [disabled]="busy()" (click)="removing.set(o.id)" [attr.aria-label]="w.remove + ': ' + o.title" [attr.data-testid]="'lo-remove-' + o.id">{{ w.remove }}</button>
                    </div>
                  }
                  @if (removing() === o.id) {
                    <div class="lo-ask" role="alert" [attr.data-testid]="'lo-remove-ask-' + o.id">
                      <span>{{ w.removeAsk }}</span>
                      <button type="button" class="btn btn-dark lo-small" [disabled]="busy()" (click)="remove(o)" [attr.data-testid]="'lo-remove-yes-' + o.id">{{ w.removeYes }}</button>
                      <button type="button" class="btn btn-soft lo-small" (click)="removing.set(null)">{{ w.keep }}</button>
                    </div>
                  }
                </li>
              }
            </ul>
          } @else { <p class="muted" style="margin:0" [attr.data-testid]="'lo-none-' + k.kind">{{ k.none }}</p> }
          @if (making()?.kind === k.kind) {
            <!-- made afresh for each one, so what was typed for another never carries over -->
            @for (m of [making()!]; track m) { <tb-offer-form [kind]="k.kind" [offer]="m.offer" [data]="d" (saved)="saved($event)" (cancelled)="making.set(null)" /> }
          } @else if (k.kind === 'finance' && !lenders()) {
            <span class="hint" style="margin:0" data-testid="lo-lender-first">{{ w.financeFirst }}</span>
          } @else if (offers(k.kind).length < max) {
            <div><button type="button" class="btn btn-dark" style="height:46px" [disabled]="!!making()" (click)="add(k.kind)" [attr.data-testid]="'lo-add-' + k.kind">{{ k.add }}</button></div>
          }
        </div>
      }
      <tb-offer-lenders [data]="d" (changed)="data.set($event)" />
      <tb-offer-listings [data]="d" (changed)="picked($event)" />
      <ul class="lo-rules muted" data-testid="lo-rules">@for (r of w.rules; track r) { <li>{{ r }}</li> }</ul>
    } @else {
      <p class="muted">{{ w.loading }}</p>
    }
  `,
})
export class ListingOffersPage {
  private readonly api = inject(Api);
  private readonly injector = inject(Injector);
  readonly w = LISTING_OFFERS_PAGE;
  readonly max = LISTING_OFFER_LIMITS.each;
  readonly kinds: { kind: ListingOfferKind; title: string; lede: string; none: string; add: string }[] = [
    { kind: 'special', title: this.w.special, lede: this.w.specialLede, none: this.w.specialNone, add: this.w.specialAdd },
    { kind: 'finance', title: this.w.finance, lede: this.w.financeLede, none: this.w.financeNone, add: this.w.financeAdd },
  ];
  readonly data = signal<ListingOffersData | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  /** the one being made or changed, one at a time */
  readonly making = signal<{ kind: ListingOfferKind; offer: DealerOffer | null } | null>(null);
  readonly removing = signal<number | null>(null);
  readonly said = signal<string | null>(null);
  readonly problem = signal<string | null>(null);
  readonly packaged = computed(() => { const d = this.data(); return !!d && d.levels.includes(d.plan); });
  /** whether there's a lender a finance offer can be from */
  readonly lenders = computed(() => (this.data()?.lenders ?? []).some((l) => l.status === 'approved' || l.status === 'asked'));

  constructor() {
    afterNextRender(() => void this.load());
  }

  offers(kind: ListingOfferKind): DealerOffer[] { return (this.data()?.offers ?? []).filter((o) => o.kind === kind); }
  /** on now, where buyers can see it: the store's on show with a package that includes them */
  showing(o: DealerOffer): boolean { return o.state === 'on' && !!this.data()?.on; }
  state(o: DealerOffer): string { return o.state === 'on' && !this.data()?.on ? this.w.ready : this.w.states[o.state]; }

  /** how many listings it's on, whether it's on every one it's for, and its last day */
  line(o: DealerOffer): string {
    const day = enquiryDay(o.last_day);
    if (o.state === 'ended') return this.w.endedOn(day);
    return [this.showing(o) ? (o.showing ? this.w.showing(o.showing) : this.w.onNone) : '', o.auto ? this.w.everywhere : '', this.w.until(day)].filter(Boolean).join(' · ');
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<ListingOffersData>('/api/dealer/special-offers')));
    } catch {
      this.failed.set(true);
    }
  }

  add(kind: ListingOfferKind): void { this.open({ kind, offer: null }); }
  edit(o: DealerOffer): void { this.open({ kind: o.kind, offer: o }); }
  private open(m: { kind: ListingOfferKind; offer: DealerOffer | null }): void {
    this.said.set(null);
    this.problem.set(null);
    this.removing.set(null);
    this.making.set(m);
  }

  saved(d: OfferSaved): void {
    this.data.set(d.page);
    this.making.set(null);
    this.said.set(!d.page.on ? this.w.savedLater : d.state === 'waiting' ? this.w.savedWaiting : this.w.saved);
    afterNextRender(() => document.querySelector<HTMLElement>('[data-testid="lo-said"]')?.scrollIntoView({ block: 'center' }), { injector: this.injector });
  }

  /** the listings as they are once one's chosen its own; how many each offer's on goes with them */
  picked(listings: OfferListing[]): void {
    this.data.update((d) => d && {
      ...d, listings,
      offers: d.offers.map((o) => ({ ...o, showing: listings.filter((l) => l.status === 'live' && l[o.kind].shows === o.id).length })),
    });
  }

  async remove(o: DealerOffer): Promise<void> {
    this.busy.set(true);
    this.problem.set(null);
    this.said.set(null);
    try {
      this.data.set((await firstValueFrom(this.api.post<{ page: ListingOffersData }>('/api/dealer/special-offers', { op: 'remove', id: o.id }))).page);
      this.removing.set(null);
    } catch (x) {
      this.problem.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
