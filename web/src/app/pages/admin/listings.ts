import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { askingText } from '@/lib/priceWays';
import { CAT } from '@/lib/vehicles';
import { listingStatus } from '@/lib/adminActions';
import { LISTING_FILTERS, LISTINGS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffState } from '../../shared/staff-state';

/** One of admin_listings()'s rows (migration 58). */
export interface StaffListingRow {
  id: number; title: string; category: string; status: string; state: string | null; suburb: string | null; start_price: number | null; buy_now_price: number | null; current_bid: number; bid_count: number;
  has_reserve: boolean; reserve_met: boolean; ends_at: string | null; package: string | null; sold_price: number | null; withdrawn_at: string | null;
  /** an asking price (migration 64) and how it shows (migration 164) */
  method?: string | null; asking_price?: number | null; price_type?: string | null; seller_name: string | null; seller_email: string | null; reports_open: number;
}

/**
 * The marketplace's listings, for staff (/admin/listings): find one by its number, its title, or its seller's member
 * name or email, by status (GET /api/admin/listings = admin_listings()), and open its staff page.
 */
@Component({
  selector: 'tb-admin-listings',
  imports: [RouterLink, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted">{{ w.lede }}</p>
    <form class="pill-row" (submit)="find($event)" data-testid="listings-find">
      <input class="input" name="q" [value]="q()" [placeholder]="w.search" [attr.aria-label]="w.search" style="width:340px;max-width:100%" />
      <select class="input" name="status" style="width:220px" aria-label="Status">
        @for (s of filters; track s[0]) { <option [value]="s[0]" [selected]="s[0] === status()">{{ s[1] }}</option> }
      </select>
      <button class="btn btn-dark" style="height:54px">{{ w.find }}</button>
    </form>
    <tb-staff-state [loading]="!list.data()" [failed]="list.failed()" (again)="list.load()" />
    @if (list.data(); as rows) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0" data-testid="listings-none">{{ w.none }}</p> } @else {
          <table class="table" data-testid="listings-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (l of rows; track l.id) {
              <tr [attr.data-testid]="'listing-' + l.id">
                <td><b>#{{ l.id }}</b> {{ l.title }}<br /><span class="muted">{{ where(l) }}</span></td>
                <td>{{ l.seller_name || w.noMemberName }}<br /><span class="muted">{{ l.seller_email || '' }}</span></td>
                <td>{{ status$(l) }}@if (l.reports_open > 0) {<br /><span class="status-pill" style="background:var(--coral)">{{ w.reports(l.reports_open) }}</span>}</td>
                <td>{{ price(l) }}<br /><span class="muted">{{ reserve(l) }}</span></td>
                <td>{{ when(l.ends_at) }}</td>
                <td><a class="blue" [routerLink]="['/admin/listings', l.id]" style="font-weight:700">{{ w.open }}</a> · <a class="blue" [routerLink]="['/lot', l.id]">{{ w.view }}</a></td>
              </tr>
            }</tbody></table>
        }
      </div>
    }
  `,
})
export class AdminListingsPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = LISTINGS_PAGE;
  readonly filters = LISTING_FILTERS;
  readonly q = computed(() => this.query()?.get('q') ?? '');
  readonly status = computed(() => { const s = this.query()?.get('status') ?? ''; return LISTING_FILTERS.some(([k]) => k === s) ? s : ''; });
  readonly list = staffData(async () => (await firstValueFrom(this.api.get<{ rows?: StaffListingRow[] } | null>('/api/admin/listings', { q: this.q(), status: this.status() })))?.rows ?? []);
  readonly when = dateTime;

  constructor() {
    privatePage(`${LISTINGS_PAGE.title} · Admin`);
    // again whenever the search in the address changes
    effect(() => { this.q(); this.status(); void this.list.load(); });
  }

  where(l: StaffListingRow): string {
    return `${CAT[l.category]?.label || l.category}${l.suburb ? ` · ${l.suburb} ${l.state || ''}` : ''}${l.package && l.package !== 'basic' ? ` · ${l.package}` : ''}`;
  }

  status$(l: StaffListingRow): string {
    return listingStatus(l.status, l.withdrawn_at);
  }

  price(l: StaffListingRow): string {
    if (l.status === 'sold') return l.sold_price ? this.w.sold(money(l.sold_price)) : this.w.soldByOffer;
    if (l.method === 'classified') return askingText(l);
    return l.bid_count ? this.w.bids(money(l.current_bid), l.bid_count) : this.w.starts(money(l.start_price));
  }

  reserve(l: StaffListingRow): string {
    const r = l.has_reserve ? (l.reserve_met ? this.w.reserveMet : this.w.reserveNotMet) : this.w.noReserve;
    return `${r}${l.buy_now_price ? ` · ${this.w.buyNow(money(l.buy_now_price))}` : ''}`;
  }

  find(e: Event): void {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const q = String(f.get('q') || '').trim(), status = String(f.get('status') || '');
    void this.router.navigate(['/admin/listings'], { queryParams: { q: q || null, status: status || null } });
  }
}
