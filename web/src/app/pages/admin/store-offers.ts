import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { dateLong } from '@/lib/format';
import { enquiryDay } from '@/lib/enquiries';
import { LISTING_OFFERS_STAFF, rateText, type DealerLender, type DealerOffer } from '@/lib/listingOffers';
import { Staff } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';

/** A business's lender as staff see it: how it was checked, and when it's due again. */
export interface StaffLender extends DealerLender { note: string | null; due: string | null }
/** One of its offers as staff see it: whose loan it is, and how many times it's been saved. */
export interface StaffOffer extends DealerOffer { lender_name: string | null; versions: number }
/** A store's lenders and offers (store_offers_staff()), or null when it has neither. */
export interface StaffStoreOffers { on: boolean; lenders: StaffLender[]; offers: StaffOffer[] }

/** A lender that's waiting to be checked, or was a year ago. */
export const lenderDue = (l: StaffLender, now = Date.now()) => l.status === 'asked' || (l.status === 'approved' && !!l.due && new Date(l.due).getTime() <= now);

/**
 * A business's lenders and its special and finance offers on Admin → Stores (migration 163). A lender's looked up on ASIC's
 * professional registers: approved saying how (its finance offers show at once), declined or taken off saying why (which its
 * owner sees, and which stops its offers), or checked again a year on. An offer that breaks the rules is taken off, saying
 * why; it goes back only once the business has put it right. Sales' and safety's.
 */
@Component({
  selector: 'tb-staff-store-offers',
  imports: [StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sof{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin-top:8px}
    .sof>span:first-child{flex:1 1 320px;min-width:0;overflow-wrap:anywhere}
    .sof details{margin-top:2px}
    .sof summary{cursor:pointer;font-weight:600}
    .sof p{margin:4px 0 0;white-space:pre-line}
  `,
  template: `
    @for (l of offers().lenders; track l.id) {
      <span class="sof" [attr.data-testid]="'store-lender-' + l.id">
        <span [class.muted]="l.status === 'declined' || l.status === 'removed'"><b>{{ w.lender(l) }}</b>: {{ lenderLine(l) }}<br />{{ w.how(l.how, l.own_no) }}
          @if (l.note && l.status === 'approved') { <br /><span class="muted">{{ w.note(l.note) }}</span> }</span>
        @if (staff.can('store-lender')) {
          @if (l.status === 'asked') {
            <tb-staff-action action="store-lender" [payload]="{ id: l.id, do: 'approve' }" [label]="w.approve" tone="blue" [field]="{ name: 'note', placeholder: w.approveWhy }" [testid]="'store-lender-approve-' + l.id" (done)="done.emit($event)" />
            <tb-staff-action action="store-lender" [payload]="{ id: l.id, do: 'decline' }" [label]="w.decline" [field]="{ name: 'note', placeholder: w.declineWhy }" [testid]="'store-lender-decline-' + l.id" (done)="done.emit($event)" />
          } @else if (l.status === 'approved') {
            <tb-staff-action action="store-lender" [payload]="{ id: l.id, do: 'confirm' }" [label]="w.confirm" [field]="{ name: 'note', placeholder: w.confirmWhy }" [testid]="'store-lender-confirm-' + l.id" (done)="done.emit($event)" />
            <tb-staff-action action="store-lender" [payload]="{ id: l.id, do: 'remove' }" [label]="w.remove" tone="bad" [field]="{ name: 'note', placeholder: w.removeWhy }" [testid]="'store-lender-remove-' + l.id" (done)="done.emit($event)" />
          }
        }
      </span>
    }
    @for (o of offers().offers; track o.id) {
      <span class="sof" [attr.data-testid]="'store-offer-' + o.id">
        <span [class.muted]="o.state === 'off' || o.state === 'ended'"><b>{{ w.kinds[o.kind] }}: {{ o.title }}</b> · {{ offerLine(o) }}
          @if (o.kind === 'finance') { <br />{{ figures(o) }} }
          <details>
            <summary>{{ w.open }}</summary>
            @if (o.subtitle) { <p>{{ o.subtitle }}</p> }
            @if (o.kind === 'special' ? o.body : o.conditions; as t) { <p>{{ t }}</p> }
            @if (o.link) { <p><a class="blue" [href]="o.link" target="_blank" rel="noopener noreferrer nofollow">{{ w.link }}</a></p> }
            @if (o.picture_url) { <p><a class="blue" [href]="o.picture_url" target="_blank" rel="noopener">{{ w.picture }}</a></p> }
          </details></span>
        @if (o.state !== 'off' && staff.can('listing-offer-off')) {
          <tb-staff-action action="listing-offer-off" [payload]="{ id: o.id }" [label]="w.off" tone="bad" [field]="{ name: 'note', placeholder: w.offWhy }" [testid]="'store-offer-off-' + o.id" (done)="done.emit($event)" />
        }
      </span>
    }
    @if (offers().offers.length && !offers().on) { <span class="muted" data-testid="store-offers-not-on">{{ w.notOn }}</span> }
  `,
})
export class StoreOffers {
  readonly staff = inject(Staff);
  readonly offers = input.required<StaffStoreOffers>();
  /** what the API said once something's done */
  readonly done = output<unknown>();
  readonly w = LISTING_OFFERS_STAFF;

  lenderLine(l: StaffLender): string {
    const ended = dateLong(l.ended_at ?? l.asked_at);
    return l.status === 'asked' ? this.w.asked(dateLong(l.asked_at)) : l.status === 'approved' ? this.w.approved(dateLong(l.checked_at ?? l.asked_at), dateLong(l.due ?? l.asked_at))
      : l.status === 'declined' ? this.w.declined(ended, l.why ?? '') : this.w.removed(ended, l.ours ? l.why : null);
  }

  /** where it's up to, its last day, and how many times it's been saved */
  offerLine(o: StaffOffer): string {
    return [this.w.state[o.state] + (o.state === 'off' && o.why ? `: ${o.why}` : ''), this.w.until(enquiryDay(o.last_day)), o.auto ? this.w.everywhere : '', this.w.saves(o.versions)].filter(Boolean).join(' · ');
  }

  figures(o: StaffOffer): string {
    return [this.w.finance(rateText(Number(o.rate)), o.comparison == null ? null : rateText(Number(o.comparison))), o.lender_name ?? ''].filter(Boolean).join(' · ');
  }
}
