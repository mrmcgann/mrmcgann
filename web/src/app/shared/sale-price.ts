import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SALE_PRICE, saleMost } from '@/lib/sellWords';
import { saleOn } from '@/lib/buyWords';
import { saleShows } from '@/lib/priceWays';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/** What the sale box needs of one of the seller's listings (GET /api/seller/listings). */
export type SaleLot = {
  id: number; asking_price?: number | null; start_price?: number | null; was_price?: number | null; sale_ends_at?: string | null;
  /** how its price shows (migration 164): a sale price is the full price, whichever way */
  price_type?: string | null;
  /** when it can go on sale (lot_sale_from()), for an asking price that's live and not on sale */
  sale_from?: string | null;
};

/**
 * A store's sale price on its own asking-price listing (migration 67; the first website's SalePrice), the reference site
 * Stores way: once its price has been the same for 28 days, a lower price for up to 28 days, shown beside the price it
 * was; lower again during the sale, or end it. The API and the database decide; this only asks. The words are both
 * websites' (SALE_PRICE in src/lib/sellWords.ts).
 */
@Component({
  selector: 'tb-sale-price',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let l = lot();
    @if (later(); as from) {
      <span class="muted" [attr.data-testid]="'sale-later-' + l.id">{{ w.notYet(from) }}</span>
    } @else {
      <div style="display:flex;flex-direction:column;gap:10px" [attr.data-testid]="'sale-' + l.id">
        @if (on(); as s) { <div class="notice ok" [attr.data-testid]="'sale-on-' + l.id">{{ w.on(price(), s.was, s.ends) }}</div> }
        <div>
          <button type="button" class="linkbtn" style="text-align:left" (click)="open.set(!open())" [attr.aria-expanded]="open()" [attr.data-testid]="'sale-open-' + l.id">
            <span class="blue" style="font-weight:700">{{ on() ? w.lower : w.title }}</span>
          </button>
          @if (open()) {
            <div style="display:flex;flex-direction:column;gap:10px;margin-top:12px">
              <span class="muted">{{ on() ? w.lowerLede : w.lede(price()) }}</span>
              <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
                <label class="field" style="min-width:0;flex:1 1 160px"><span>{{ w.price }}</span>
                  <input class="input" inputmode="numeric" placeholder="$" [value]="amount()" (input)="amount.set($any($event.target).value)" [attr.data-testid]="'sale-price-' + l.id" /></label>
                @if (!on()) {
                  <label class="field" style="min-width:0;flex:1 1 120px"><span>{{ w.days }}</span>
                    <select class="input" (change)="days.set(+$any($event.target).value)" [attr.data-testid]="'sale-days-' + l.id">
                      @for (d of w.dayChoices; track d) { <option [value]="d" [selected]="d === days()">{{ w.dayLabel(d) }}</option> }
                    </select></label>
                }
                @if (shows(); as line) { <span class="hint" style="margin:0;flex:1 1 100%;order:1" [attr.data-testid]="'sale-shows-' + l.id">{{ line }}</span> }
                <button type="button" class="btn btn-blue" style="height:44px" [disabled]="busy()" (click)="start()" [attr.data-testid]="'sale-start-' + l.id">{{ busy() ? w.starting : on() ? w.lower : w.start }}</button>
              </div>
            </div>
          }
        </div>
        @if (on()) {
          <button type="button" class="btn btn-soft" style="align-self:flex-start;height:44px" [disabled]="busy()" (click)="end()" [attr.data-testid]="'sale-end-' + l.id">{{ busy() ? w.ending : w.end }}</button>
        }
        @if (said()) { <div class="notice ok" role="status">{{ said() }}</div> }
        @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      </div>
    }
  `,
})
export class SalePrice {
  private readonly api = inject(Api);
  readonly lot = input.required<SaleLot>();
  readonly done = output<void>();
  readonly w = SALE_PRICE;
  readonly price = computed(() => Number(this.lot().asking_price ?? this.lot().start_price));
  readonly on = computed(() => saleOn({ method: 'classified', asking_price: this.price(), was_price: this.lot().was_price, sale_ends_at: this.lot().sale_ends_at }));
  /** not yet: its price has to be the same for 28 days first */
  readonly later = computed(() => {
    const from = this.lot().sale_from;
    return !this.on() && from && Date.parse(from) > Date.now() ? from : null;
  });
  readonly open = signal(false);
  readonly amount = signal('');
  private readonly whole = () => Number(this.amount().replace(/[$,\s]/g, ''));
  /** one whose price is plus GST: what buyers would see beside the full price they type (the price it's on now, until they do) */
  readonly shows = computed(() => { const n = this.whole(); return this.lot().price_type === 'plus_gst' ? saleShows(Number.isInteger(n) && n >= 1 ? n : this.price()) : null; });
  readonly days = signal(SALE_PRICE.dayChoices[SALE_PRICE.dayChoices.length - 1]);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly said = signal('');

  start() {
    const n = this.whole();
    const most = saleMost(this.price(), !!this.on());
    if (!Number.isInteger(n) || n < 1 || n > most) { this.err.set(this.w.priceProblem(most)); return; }
    return this.send(this.on() ? { price: n } : { price: n, days: this.days() }, this.w.started);
  }

  end() { return this.send({ end: true }, this.w.ended); }

  private async send(body: Record<string, unknown>, done: string) {
    this.busy.set(true);
    this.err.set('');
    this.said.set('');
    try {
      await firstValueFrom(this.api.post('/api/seller/sale-price', { lotId: this.lot().id, ...body }));
      this.amount.set('');
      this.open.set(false);
      this.said.set(done);
      this.done.emit();
    } catch (x) {
      this.err.set(errorText(x, this.w.failed));
    } finally {
      this.busy.set(false);
    }
  }
}
