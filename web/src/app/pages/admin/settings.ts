import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { moneyAuto } from '@/lib/format';
import { PACKAGES, PACKAGE_KEYS } from '@/lib/listingPlans';
import { marketFees, type MarketBalance, type MarketPrices } from '@/lib/sellWords';
import { SETTINGS_PAGE, STAFF_NAV } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffState } from '../../shared/staff-state';

/**
 * Fees & settings (/admin/settings) in the marketplace: every price and limit, worked out from the live settings the
 * way the sell page works them out (GET /api/app/config), as members see them. A price changes only with the notice
 * the Terms promise, so not from here but on Prices (linked); the settings staff change are each on their own page,
 * linked below.
 */
@Component({
  selector: 'tb-admin-settings',
  imports: [RouterLink, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    <div class="notice" data-testid="settings-changes">{{ w.changes }} <a class="blue" routerLink="/admin/prices" style="font-weight:700" data-testid="settings-prices">{{ w.plan }}</a></div>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (fees(); as f) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="settings-listing">
        <h2 style="font-size:22px;font-weight:800">{{ w.listing }}</h2>
        <span class="muted">{{ w.listingNote(f.relistDays) }}</span>
        <table class="table">
          <thead><tr><th>{{ w.worth }}</th>@for (k of packageKeys; track k) { <th>{{ packages[k].name }}</th> }</tr></thead>
          <tbody>
            @for (row of f.bands; track row.label) {
              <tr><td>{{ row.label }}</td>@for (p of row.prices; track $index) { <td><b>{{ p }}</b></td> }</tr>
            }
          </tbody>
        </table>
        <span>{{ w.extras(f.extras) }}</span>
        @if (f.checks) { <span data-testid="settings-checks">{{ f.checks }}</span> }
      </div>
      <div class="dash2">
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="settings-parts">
          <h2 style="font-size:22px;font-weight:800">{{ w.parts }}</h2>
          <span>{{ w.partsLine(f.rate, f.cap) }}</span>
          <span class="muted">{{ w.partsPromote(f.standard, f.premium, f.extrasFrom) }}</span>
        </div>
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="settings-balance">
          <h2 style="font-size:22px;font-weight:800">{{ w.balance }}</h2>
          <span>{{ w.balanceLine(f.balance.minTopup, f.balance.feeRate, f.balance.feeMin) }}</span>
          <span class="muted">{{ w.cashOut(cashOut(f.balance)) }}</span>
        </div>
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="settings-store">
          <h2 style="font-size:22px;font-weight:800">{{ w.store }}</h2>
          <span>{{ w.storeLine(f.storeEx, f.store, f.setupEx, f.setup) }}</span>
        </div>
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="settings-limits">
          <h2 style="font-size:22px;font-weight:800">{{ w.limits }}</h2>
          <span>{{ w.privateLimit(f.privateLimit) }}</span>
        </div>
      </div>
      <a class="blue" routerLink="/sell" fragment="fees" style="font-weight:700">{{ w.asMembers }}</a>
    }
    <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="settings-elsewhere">
      <span>{{ w.elsewhere }}</span>
      <span class="pill-row">
        @for (p of ownPages; track p[0]) { <a class="pill pill-soft" [routerLink]="p[0]">{{ p[1] }}</a> }
      </span>
    </div>
  `,
})
export class AdminSettingsPage {
  private readonly api = inject(Api);
  readonly w = SETTINGS_PAGE;
  readonly packageKeys = PACKAGE_KEYS;
  readonly packages = PACKAGES;
  /** the staff pages with settings of their own, with their menu names */
  readonly ownPages = SETTINGS_PAGE.ownPages.map((href) => STAFF_NAV.find(([h]) => h === href) ?? [href, href]);
  readonly page = staffData(() => firstValueFrom(this.api.get<{ prices: MarketPrices; balance: MarketBalance; background?: { on: boolean; owing: boolean } }>('/api/app/config')));
  readonly fees = computed(() => {
    const c = this.page.data();
    return c ? marketFees(c.prices || ({} as MarketPrices), c.balance, c.background) : null;
  });

  constructor() {
    privatePage(`${SETTINGS_PAGE.title} · Admin`);
    void this.page.load();
  }

  cashOut(b: MarketBalance): string { return moneyAuto(b.withdrawalFee); }
}
