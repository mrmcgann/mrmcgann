import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { ratingsView, type CarRatings } from '@/lib/carRatings';
import { LISTING_PAGE } from '@/lib/staffWords';
import { Staff } from '../../core/staff';
import { CarRatingsBox } from '../../shared/car-ratings';
import { StaffAction } from '../../shared/staff-action';

/** What GET /api/admin/listings/{id} gives of a car's (admin_listing_ratings()): what buyers see, and whether we took it off. */
export interface StaffRatings extends CarRatings { off: boolean }

/**
 * A car's safety and fuel ratings for our team (migration 158), on the listing's staff page: what buyers see, taken off when
 * they're for a different model, its seller told why, or put back.
 */
@Component({
  selector: 'tb-listing-ratings',
  imports: [CarRatingsBox, StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="admin-listing-ratings">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      @if (ratings().off) { <p style="margin:0" data-testid="ratings-off">{{ w.off }}</p> }
      @else if (view(); as v) { <tb-car-ratings [view]="v" [links]="false" /> }
      @else { <p style="margin:0" data-testid="ratings-none">{{ w.none }}</p> }
      @if (staff.can('listing-ratings')) {
        <span class="pill-row">
          @if (ratings().off) {
            <tb-staff-action action="listing-ratings" [payload]="{ lotId: lotId(), off: false }" [label]="w.putBack" tone="soft" [confirmText]="w.putBackConfirm" testid="ratings-put-back" (done)="done.emit($event)" />
          } @else if (view()) {
            <tb-staff-action action="listing-ratings" [payload]="{ lotId: lotId(), off: true }" [label]="w.takeOff" tone="bad" [field]="{ name: 'why', placeholder: w.why }" [confirmText]="w.confirm" testid="ratings-take-off" (done)="done.emit($event)" />
          }
        </span>
      }
    </div>
  `,
})
export class ListingRatings {
  readonly staff = inject(Staff);
  readonly lotId = input.required<number>();
  readonly ratings = input.required<StaffRatings>();
  readonly done = output<unknown>();

  readonly w = LISTING_PAGE.ratings;
  readonly view = computed(() => ratingsView(this.ratings()));
}
