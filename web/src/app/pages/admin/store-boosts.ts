import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BOOSTS_STAFF, type AdminBoosts } from '@/lib/boosts';
import { Staff } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';

/**
 * Boosts for dealers on Admin → Stores (migration 165; boosts_staff()): whether they're for sale, and whether new ones lift
 * cars too, each turned on or off by sales; who's boosted now and until when, and how many sold in the last 30 days.
 */
@Component({
  selector: 'tb-store-boosts',
  imports: [RouterLink, StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let b = boosts();
    <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="stores-boosts">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      <p class="muted" style="margin:0">{{ w.lede }}</p>
      <div class="vw-row">
        <span data-testid="boosts-state"><b>{{ w.state(b.on, b.each) }}</b> {{ w.cars(b.cars) }}</span>
        @if (staff.can('boost-settings')) {
          <span style="display:flex;gap:8px;flex-wrap:wrap">
            @if (b.on) {
              <tb-staff-action action="boost-settings" [payload]="{ on: false }" [label]="w.turnOff" [confirmText]="w.offNote" testid="boosts-off" (done)="done.emit($event)" />
              <tb-staff-action action="boost-settings" [payload]="{ cars: !b.cars }" [label]="b.cars ? w.carsOff : w.carsOn" [confirmText]="w.carsNote" tone="soft" testid="boosts-cars" (done)="done.emit($event)" />
            } @else {
              <tb-staff-action action="boost-settings" [payload]="{ on: true }" [label]="w.turnOn" tone="blue" testid="boosts-on" (done)="done.emit($event)" />
            }
          </span>
        }
      </div>
      <h3 style="font-size:16px;font-weight:800;margin:0">{{ w.running }}</h3>
      @for (r of b.running; track r.store) {
        <div class="vw-row" [attr.data-testid]="'boosted-' + r.store"><span><a class="blue" [routerLink]="['/admin/users', r.owner]" style="font-weight:700">{{ r.name }}</a> · {{ w.line(r.listings, r.ends) }}</span></div>
      } @empty { <span class="muted">{{ w.none }}</span> }
      <span class="muted" data-testid="boosts-sold">@if (b.waiting) { {{ w.waiting(b.waiting) }} } {{ w.sold(b.sold.n, b.sold.amount) }}</span>
    </div>
  `,
})
export class StoreBoosts {
  readonly staff = inject(Staff);
  readonly w = BOOSTS_STAFF;
  readonly boosts = input.required<AdminBoosts>();
  /** what the API said back: the page shows it and asks again */
  readonly done = output<unknown>();
}
