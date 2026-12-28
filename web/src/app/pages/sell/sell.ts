import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { PACKAGES, PACKAGE_KEYS } from '@/lib/listingPlans';
import { SELL_PAGE, SELL_SAFE, SELL_STEPS, marketFees, type MarketBalance, type MarketPrices } from '@/lib/sellWords';
import { MARKET_PAGE_META } from '@/lib/seo';
import { DEALER_LEVELS, DEALER_PERKS, DEALER_TIERS, DEALER_WORDS, dealerPrices } from '@/lib/dealers';
import { PRICE_TEST_WORDS } from '@/lib/priceTests';
import { Api } from '../../core/api';
import { pageMeta } from '../../core/meta';
import { Site } from '../../core/site';
import { CarArt } from '../../shared/car-art';

/** The public settings the sell page needs (GET /api/app/config). */
interface SellConfig {
  prices: MarketPrices;
  balance: MarketBalance;
  /** background checks on vehicles (migration 157): on, and whether money owing can be checked */
  background?: { on: boolean; owing: boolean };
}

/**
 * Selling on the marketplace, the reference site's way (the first website's /sell, MarketSell): how it works, every fee in one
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
          @if (value) { <a class="more" routerLink="/value-my-car" data-testid="sell-value">{{ w.value }}</a> }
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
              <h4 class="msell-sub">{{ w.auctionPrices }}</h4>
              <p class="muted">{{ w.vehiclesLine(f.relistDays) }}</p>
              <div class="msell-table" role="table" aria-label="Vehicle listing fees, by auction">
                <div role="row" class="h"><span role="columnheader">{{ w.worth }}</span>@for (k of packageKeys; track k) { <span role="columnheader">{{ packages[k].name }}</span> }</div>
                @for (row of f.bands; track row.label) {
                  <div role="row"><span role="cell">{{ row.label }}</span>@for (p of row.prices; track $index) { <span role="cell"><b>{{ p }}</b></span> }</div>
                }
              </div>
              <h4 class="msell-sub">{{ w.askingPrices }}</h4>
              <p class="muted">{{ w.askingLine(f.askingDays, f.renewWindow, f.renewDays) }}</p>
              <div class="msell-table" role="table" aria-label="Vehicle listing fees, with an asking price" data-testid="sell-asking-fees">
                <div role="row" class="h"><span role="columnheader">{{ w.worth }}</span>@for (k of packageKeys; track k) { <span role="columnheader">{{ packages[k].name }}</span> }</div>
                @for (row of f.askingBands; track row.label) {
                  <div role="row"><span role="cell">{{ row.label }}</span>@for (p of row.prices; track $index) { <span role="cell"><b>{{ p }}</b></span> }</div>
                }
              </div>
              <ul class="msell-does">@for (k of packageKeys; track k) { <li><b>{{ packages[k].name }}:</b> {{ packages[k].does.join('; ') }}.</li> }</ul>
              <p class="muted" style="margin:0">{{ w.extrasLine(f.extras) }}</p>
              @if (f.checks) { <p style="margin:0" data-testid="sell-checks">{{ f.checks }}</p> }
              <p class="muted" style="margin:0" data-testid="sell-price-tests">{{ priceTests }}</p>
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
            <div class="msell-card plain msell-wide" data-testid="sell-dealers">
              <h3>{{ dw.title }}</h3>
              <p class="muted">{{ dw.lede }}</p>
              <div class="msell-table dealers" role="table" aria-label="Dealer packages">
                <div role="row" class="h"><span role="columnheader">{{ dw.levelHead }}</span><span role="columnheader">{{ dw.priceHead }}</span><span role="columnheader">{{ dw.shownHead }}</span></div>
                @for (t of tiers; track t) {
                  <div role="row"><span role="cell"><b>{{ levels[t].name }}</b></span><span role="cell"><b>{{ dw.eachShort(dealerPrices()[t]) }}</b></span><span role="cell">{{ levels[t].shown }}. {{ levels[t].place }}.{{ levels[t].extras ? ' ' + levels[t].extras + '.' : '' }}</span></div>
                }
              </div>
              <ul class="msell-does">@for (x of dealerPerks; track x) { <li>{{ x }}</li> }</ul>
              <a class="btn btn-blue" style="align-self:flex-start" routerLink="/account/store" data-testid="sell-dealers-open">{{ dw.open }}</a>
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
  styles: `
    .msell-wide{grid-column:1/-1}
    .msell-table.dealers > div{grid-template-columns:minmax(90px,.7fr) minmax(130px,1fr) minmax(0,3fr)}
  `,
})
export class SellPage {
  readonly w = SELL_PAGE;
  /** Value my car, once it can price enough (migration 161) */
  readonly value = inject(Site).config.value;
  readonly steps = SELL_STEPS;
  readonly safe = SELL_SAFE;
  readonly packages = PACKAGES;
  readonly packageKeys = PACKAGE_KEYS;
  readonly dw = DEALER_WORDS;
  /** price tests (migration 145): some members are offered a different price, and always see their own before they pay */
  readonly priceTests = PRICE_TEST_WORDS.sell;
  readonly tiers = DEALER_TIERS;
  readonly levels = DEALER_LEVELS;
  readonly dealerPerks = DEALER_PERKS;
  private readonly api = inject(Api);
  private readonly config = toSignal(this.api.get<SellConfig>('/api/app/config').pipe(catchError(() => of(null))), { initialValue: null });
  /** Help's selling questions, filled with the live fees (GET /api/legal/help) */
  private readonly help = toSignal(this.api.get<{ sections: [string, string, [string, string][]][] }>('/api/legal/help').pipe(catchError(() => of(null))), { initialValue: null });
  readonly faq = computed(() => this.help()?.sections.find((s) => s[0] === 'h-selling')?.[2] ?? []);

  /** every fee, worked out from the public settings the way the first website's sell page works them out */
  readonly fees = computed(() => {
    const c = this.config();
    return c ? marketFees(c.prices || ({} as MarketPrices), c.balance, c.background) : null;
  });

  /** each dealer package's price a listing (migration 75), from the same public settings */
  readonly dealerPrices = computed(() => dealerPrices(this.config()?.prices as { dealer_packages?: unknown } | undefined));

  constructor() {
    const m = MARKET_PAGE_META.sell;
    pageMeta()({ title: m.title, description: m.description, path: m.path });
  }
}
