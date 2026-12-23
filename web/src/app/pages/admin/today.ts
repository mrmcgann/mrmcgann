import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { saleState } from '@/lib/adminActions';
import { TODAY_PAGE, TODAY_TILES, type TodayKey } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, staffData } from '../../core/staff';
import { routeOf } from '../../shared/links';
import { StaffState } from '../../shared/staff-state';

/** admin_today() (migration 58): what's waiting on the team, and the latest marketplace sales. */
export type Today = Record<TodayKey, number> & {
  sales: { id: string; ref: string; price: number; status: string; created_at: string; buyer_says_paid_at: string | null; seller_paid_at: string | null; lot_id: number; title: string }[];
};

/** The staff's home (/admin): what's waiting on the team today, each tile going to its page, and the latest sales. */
@Component({
  selector: 'tb-admin-today',
  imports: [RouterLink, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <tb-staff-state [loading]="!today.data()" [failed]="today.failed()" (again)="today.load()" />
    @if (today.data(); as t) {
      <div class="four" data-testid="admin-tiles">
        @for (tile of tiles; track tile[0]) {
          <!-- each tile's colour on the element itself: the tile's own white comes later in the stylesheet than the bg- classes -->
          <a [routerLink]="link(tile[2]).path" [queryParams]="link(tile[2]).query" class="tile"
             [style.background]="'var(--' + tile[3] + ')'" style="padding:22px" [attr.data-testid]="'tile-' + tile[1]">
            <span style="font-size:44px;font-weight:800;letter-spacing:-0.04em;line-height:1">{{ t[tile[1]] }}</span><b>{{ tile[0] }}</b>
          </a>
        }
      </div>
      @if (sales) {
      <div class="admin-card" style="overflow-x:auto">
        <h2 style="font-size:22px;font-weight:800;margin-bottom:8px">{{ w.sales }}</h2>
        @if (!t.sales.length) { <p class="muted" style="margin:0">{{ w.noSales }}</p> } @else {
          <table class="table" data-testid="admin-sales"><thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>@for (r of t.sales; track r.id) {
              <tr><td>{{ r.ref }}</td><td><a class="blue" [routerLink]="['/admin/listings', r.lot_id]">#{{ r.lot_id }}</a> {{ r.title }}</td><td>{{ money(r.price) }}</td><td>{{ state(r) }}</td><td>{{ when(r.created_at) }}</td></tr>
            }</tbody></table>
        }
      </div>
      }
      <p class="hint">{{ w.note }}</p>
    }
  `,
})
export class AdminTodayPage {
  private readonly api = inject(Api);
  readonly w = TODAY_PAGE;
  private readonly staff = inject(Staff);
  /** the tiles for the pages their roles include (staff roles, migration 128) */
  readonly tiles = TODAY_TILES.filter((t) => this.staff.canOpen(t[2]));
  readonly sales = this.staff.canOpen('/admin/listings');
  readonly money = (n: number) => money(n);
  readonly when = dateTime;
  readonly state = saleState;
  readonly link = routeOf;
  readonly today = staffData(() => firstValueFrom(this.api.get<Today>('/api/admin/home')));

  constructor() {
    privatePage(`${TODAY_PAGE.title} · Admin`);
    void this.today.load();
  }
}
