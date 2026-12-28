import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { COURIER_SALE, courierSaleLine, fillCourier, type CourierBooking, type CourierCan } from '@/lib/courier';
import { COURIER_TONES, courierLabel } from './courier-parts';

/**
 * A sale's courier (migration 162), for either side of it: where the one that's booked is, with its tracking number and, for whoever's
 * handing it over, its label; or booking one (a seller sending it, or a buyer having it picked up), and for a seller who's still to say
 * what shipping costs, what a courier would cost. What can be done is the database's answer (courier_can()).
 */
@Component({
  selector: 'tb-sale-courier',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (courier(); as b) {
      <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start;padding:14px 18px;border-radius:16px" [style.background]="tones[b.tone]" data-testid="sale-courier">
        <b>{{ b.title }}</b>
        <span data-testid="sale-courier-line">{{ line(b) }}</span>
        @if (b.number) { <span data-testid="sale-courier-number">{{ track(b.number) }}</span> }
        <span style="display:flex;gap:10px 18px;flex-wrap:wrap;align-items:center">
          @if (b.label) { <button type="button" class="btn btn-dark" style="height:42px" [disabled]="getting()" (click)="label(b)" data-testid="sale-courier-label">{{ w.label }}</button> }
          <a class="blue" style="font-weight:700" [routerLink]="['/account/couriers', b.id]" data-testid="sale-courier-see">{{ w.see }}</a>
        </span>
        @if (err()) { <span class="errmsg" role="alert">{{ err() }}</span> }
      </div>
    }
    @switch (can()) {
      @case ('book') {
        @if (seller()) {
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start" data-testid="sale-courier-offer">
            <a class="btn btn-blue" routerLink="/account/couriers/new" [queryParams]="{ sale: invoice() }" data-testid="sale-courier-book">{{ courier() ? w.again : w.book }}</a>
            <span class="hint" style="margin:0">{{ w.lead }}</span>
          </div>
        } @else {
          <a class="blue" style="font-weight:700;align-self:flex-start" routerLink="/account/couriers/new" [queryParams]="{ sale: invoice() }" data-testid="sale-courier-book">{{ w.buyer }}</a>
        }
      }
      @case ('price') { <a class="blue" style="font-weight:700;align-self:flex-start" routerLink="/account/couriers/new" [queryParams]="{ sale: invoice() }" data-testid="sale-courier-cost">{{ w.cost }}</a> }
    }
  `,
})
export class SaleCourier {
  private readonly http = inject(HttpClient);
  readonly invoice = input.required<string>();
  readonly courier = input<CourierBooking | null | undefined>(null);
  readonly can = input<CourierCan | undefined>(null);
  readonly seller = input(false);
  readonly w = COURIER_SALE;
  readonly tones = COURIER_TONES;
  readonly getting = signal(false);
  readonly err = signal('');

  line(b: CourierBooking): string { return courierSaleLine(b, this.seller()); }
  track(number: string): string { return fillCourier(COURIER_SALE.track, { number }); }

  async label(b: CourierBooking): Promise<void> {
    this.getting.set(true);
    this.err.set(await courierLabel(this.http, b.id, b.ref) ?? '');
    this.getting.set(false);
  }
}
