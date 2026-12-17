import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { catchError, of } from 'rxjs';
import { moneyAuto as money } from '@/lib/format';
import { EXTRAS, EXTRA_KEYS, PACKAGES, PACKAGE_KEYS, PARTS_BAND, bandLabel, extraPrice, freeRelistDays, packagePrice } from '@/lib/listingPlans';
import { storePrice, storeSetup } from '@/lib/stores';
import { SELL_PAGE, SELL_SAFE, SELL_STEPS } from '@/lib/sellWords';
import { Api } from '../../core/api';
import { CarArt } from '../../shared/car-art';

type Prices = Parameters<typeof packagePrice>[2] & {
  parts?: { success_rate?: unknown; success_cap?: unknown }; store_price?: unknown; store_setup?: unknown; free_relist_days?: unknown;
};
/** The public settings the sell page needs (GET /api/app/config). */
interface SellConfig {
  prices: Prices;
  balance: { minTopup: number; feeRate: number; feeMin: number; withdrawalFee: number };
}

/**
 * Selling on the marketplace, the Trade Me way (the first website's /sell, MarketSell): how it works, every fee in one
 * place from the public settings, selling safely, and stores. The same for everyone, so rendered on the server and
 * kept at the edge; the fees come from /api/app/config.
 */
@Component({
  selector: 'tb-sell-page',
  imports: [RouterLink, CarArt],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap msell">
      <div class="center hero">
        <h1 class="d1">{{ w.title[0] }}<span class="serif" style="color:var(--grape)">{{ w.title[1] }}</span></h1>
        <p class="lede">{{ w.lede }}</p>
        <div class="ctas">
          <a class="btn btn-blue" routerLink="/sell/new" data-testid="sell-list">{{ w.list }}</a>
          <a class="more" routerLink="/sell" fragment="fees">{{ w.fees }}</a>
        </div>
      </div>

      <section id="how-sell" aria-labelledby="how-h">
        <h2 class="d2" id="how-h" style="text-align:center;margin-bottom:48px">{{ w.how }}</h2>
        <ol class="steps5 msell-steps">
          @for (s of steps; track s[0]; let i = $index) {
            <li><span [class]="'dot bg-' + s[2]" [style.color]="s[2] === 'grape' ? '#FFFFFF' : null">{{ i + 1 }}</span><b>{{ s[0] }}</b><p class="muted">{{ s[1] }}</p></li>
          }
        </ol>
      </section>

      @if (fees(); as f) {
        <section id="fees" aria-labelledby="fees-h" data-testid="sell-market-fees">
          <div class="center" style="gap:14px;margin-bottom:36px">
            <h2 class="d2" id="fees-h">{{ w.feesTitle }}</h2>
            <p class="lede">{{ w.feesLede }}</p>
          </div>
          <div class="msell-fees">
            <div class="msell-card plain">
              <h3>{{ w.vehicles }}</h3>
              <p class="muted">{{ w.vehiclesLine(f.relistDays) }}</p>
              <div class="msell-table" role="table" aria-label="Vehicle listing fees">
                <div role="row" class="h"><span role="columnheader">{{ w.worth }}</span>@for (k of packageKeys; track k) { <span role="columnheader">{{ packages[k].name }}</span> }</div>
                @for (row of f.bands; track row.label) {
                  <div role="row"><span role="cell">{{ row.label }}</span>@for (p of row.prices; track $index) { <span role="cell"><b>{{ p }}</b></span> }</div>
                }
              </div>
              <ul class="msell-does">@for (k of packageKeys; track k) { <li><b>{{ packages[k].name }}:</b> {{ packages[k].does.join('; ') }}.</li> }</ul>
              <p class="muted" style="margin:0">{{ w.extrasLine(f.extras) }}</p>
            </div>
            <div class="msell-card bg-lime">
              <h3>{{ w.parts }}</h3>
              <p><b class="msell-big">{{ w.partsFree }}</b></p>
              <p>{{ w.partsFee(f.rate, f.cap) }}</p>
              <p class="muted" style="margin:0;color:var(--ink)">{{ w.partsPromote(f.standard, f.premium, f.extrasFrom) }}</p>
            </div>
            <div class="msell-card bg-sky">
              <h3>{{ w.balance }}</h3>
              <p>{{ w.balanceLine(f.balance.minTopup, f.balance.feeRate, f.balance.feeMin) }}</p>
              <p style="margin:0">{{ w.balanceBack(f.balance.withdrawalFee) }}</p>
            </div>
            <div class="msell-card bg-grape" style="color:#FFFFFF">
              <h3 style="color:#FFFFFF">{{ w.store }}</h3>
              <p>{{ w.storeLine(f.storeEx, f.store, f.setupEx, f.setup) }}</p>
              <a class="btn" style="background:#FFFFFF;color:var(--ink);align-self:flex-start" routerLink="/account/store">{{ w.storeOpen }}</a>
            </div>
          </div>
        </section>
      }

      <section aria-labelledby="safe-h">
        <div class="panel msell-safe">
          <div style="display:flex;flex-direction:column;gap:14px">
            <h2 class="d3" id="safe-h">{{ w.safe }}</h2>
            <ul class="msell-does">@for (s of safe; track s) { <li>{{ s }}</li> }</ul>
          </div>
          <div class="msell-art" aria-hidden="true"><tb-car-art type="ute" /></div>
        </div>
      </section>

      <section class="center" aria-labelledby="faq-h">
        <h2 class="d2" id="faq-h" style="margin-bottom:20px">{{ w.questions }}</h2>
        @if (faq().length) {
          <div class="faq" data-testid="sell-faq">@for (x of faq(); track x[0]) { <details><summary>{{ x[0] }}</summary><p>{{ x[1] }}</p></details> }</div>
        }
        <a class="more" routerLink="/help" fragment="h-selling" data-testid="sell-help" style="margin-top:20px">{{ w.helpLink }}</a>
      </section>
    </div>
  `,
})
export class SellPage {
  readonly w = SELL_PAGE;
  readonly steps = SELL_STEPS;
  readonly safe = SELL_SAFE;
  readonly packages = PACKAGES;
  readonly packageKeys = PACKAGE_KEYS;
  private readonly api = inject(Api);
  private readonly config = toSignal(this.api.get<SellConfig>('/api/app/config').pipe(catchError(() => of(null))), { initialValue: null });
  /** Help's selling questions, filled with the live fees (GET /api/legal/help) */
  private readonly help = toSignal(this.api.get<{ sections: [string, string, [string, string][]][] }>('/api/legal/help').pipe(catchError(() => of(null))), { initialValue: null });
  readonly faq = computed(() => this.help()?.sections.find((s) => s[0] === 'h-selling')?.[2] ?? []);

  /** every fee, worked out from the public settings the way the first website's sell page works them out */
  readonly fees = computed(() => {
    const c = this.config();
    if (!c) return null;
    const p = c.prices || ({} as Prices);
    const parts = p.parts || {};
    const store = storePrice(p), setup = storeSetup(p);
    const ex = (n: number) => money(Math.round((n / 1.1) * 100) / 100);
    return {
      relistDays: freeRelistDays(p),
      bands: [0, 1, 2].map((b) => ({ label: bandLabel(b, p), prices: PACKAGE_KEYS.map((k) => money(packagePrice(k, b, p))) })),
      extras: EXTRA_KEYS.map((e) => `${EXTRAS[e].name.toLowerCase()} ${money(extraPrice(e, p))}`).join(', '),
      rate: Number(parts.success_rate) > 0 ? Number(parts.success_rate) : 0.099,
      cap: Number(parts.success_cap) > 0 ? Number(parts.success_cap) : 409,
      standard: `${PACKAGES.standard.name} ${money(packagePrice('standard', PARTS_BAND, p))}`,
      premium: `${PACKAGES.premium.name} ${money(packagePrice('premium', PARTS_BAND, p))}`,
      extrasFrom: money(Math.min(...EXTRA_KEYS.map((e) => extraPrice(e, p, PARTS_BAND)))),
      balance: c.balance,
      store: money(store), storeEx: ex(store), setup: money(setup), setupEx: ex(setup),
    };
  });

  constructor() {
    inject(Title).setTitle('Sell on Tyrebiter · Tyrebiter');
    inject(Meta).updateTag({ name: 'description', content: SELL_PAGE.lede.slice(0, 160) });
  }
}
