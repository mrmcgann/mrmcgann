import { ChangeDetectionStrategy, Component, DestroyRef, PLATFORM_ID, computed, effect, inject, input, output, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { PRICE_GUIDE, priceGuideView, type GuideUse, type PriceGuide } from '@/lib/priceGuide';
import type { ListingForm, SaleKind } from '@/lib/listItem';
import { Api } from '../core/api';

/**
 * The price guide in List an item's price step (register section 92), the way the reference site's price suggestions and its Motors
 * price guide work: what similar listings sold for on Tyrebiter in the last 12 months, how similar auctions went and
 * what those that sold started at, and what similar listings are for sale for now (POST /api/listings/price-guide:
 * price_guide(), migration 143), worded for the way it's being sold by priceGuideView(), with a button to use the price
 * it suggests and the searches to look at them (in a new tab, so the form stays as it is). Asked in the browser when the
 * details it goes on change (only the latest answer is shown); nothing for a category that isn't sold here.
 */
@Component({
  selector: 'tb-price-guide',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .pg { display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; border-radius: 20px; background: var(--panel); }
    .pg p { margin: 0; line-height: 1.55; }
    .pg .row { display: flex; gap: 10px 16px; flex-wrap: wrap; align-items: center; }
    .pg .btn { height: 40px; }
  `],
  template: `
    @if (state() !== 'none') {
      <section class="pg" aria-labelledby="price-guide-title" aria-live="polite" data-testid="price-guide">
        <b id="price-guide-title">{{ w.title }}</b>
        @switch (state()) {
          @case ('loading') { <p class="muted" data-testid="price-guide-loading">{{ w.loading }}</p> }
          @case ('failed') { <p class="muted" data-testid="price-guide-failed">{{ said() }}</p> }
          @default {
            @for (l of view().lines; track $index) {
              <p [class.muted]="l === w.note" [attr.data-testid]="'price-guide-line-' + $index">{{ l }}</p>
            }
            @if (view().use || guide()?.search) {
              <div class="row">
                @if (view().use; as u) {
                  <button type="button" class="btn btn-white" (click)="use.emit(u)" data-testid="price-guide-use">{{ u.label }}</button>
                }
                @if (shown() && guide()?.search; as href) {
                  <a [href]="href" target="_blank" rel="noopener" class="blue" data-testid="price-guide-search">{{ w.forSaleLink }}</a>
                }
                @if (shown() && guide()?.closed; as href) {
                  <a [href]="href" target="_blank" rel="noopener" class="blue" data-testid="price-guide-closed">{{ w.closedLink }}</a>
                }
              </div>
            }
          }
        }
      </section>
    }
  `,
})
export class PriceGuideBox {
  private readonly api = inject(Api);
  /** the listing as the form has it now */
  readonly form = input.required<ListingForm>();
  /** the listing's number, so its own isn't counted among those for sale */
  readonly lotId = input<number | null>(null);
  /** how it's being sold: which price it suggests */
  readonly sale = input.required<SaleKind>();
  /** the price to put in its field */
  readonly use = output<GuideUse>();

  readonly w = PRICE_GUIDE;
  readonly guide = signal<PriceGuide | null>(null);
  readonly loading = signal(false);
  readonly said = signal<string | null>(null);
  readonly view = computed(() => priceGuideView(this.guide(), this.sale()));
  /** the searches are worth showing once there's something similar to look at */
  readonly shown = computed(() => {
    const g = this.guide();
    return !!(g && (g.sold || g.for_sale || (g.auctions && g.auctions.closed > 0)));
  });
  readonly state = computed<'none' | 'loading' | 'failed' | 'shown'>(() => {
    if (this.said()) return 'failed';
    if (this.loading() && !this.guide()) return 'loading';
    return this.view().lines.length ? 'shown' : 'none';
  });

  /** what the guide goes on: when this changes it's asked again */
  private readonly key = computed(() => {
    const f = this.form();
    return JSON.stringify([this.lotId(), f.category, f.kind, f.make.trim().toLowerCase(), f.model.trim().toLowerCase(), f.year, f.odometer, f.title.trim().toLowerCase()]);
  });
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const browser = isPlatformBrowser(inject(PLATFORM_ID));
    effect(() => {
      const key = this.key();
      if (!browser) return;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.ask(key), 350);
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.timer) clearTimeout(this.timer);
      this.asked++;
    });
  }

  private async ask(key: string) {
    const n = ++this.asked;
    this.loading.set(true);
    try {
      const g = await firstValueFrom(this.api.post<PriceGuide>('/api/listings/price-guide', { id: this.lotId(), form: this.form() }));
      if (n !== this.asked || key !== this.key()) return;
      this.guide.set(g);
      this.said.set(null);
    } catch (e) {
      if (n !== this.asked) return;
      this.guide.set(null);
      this.said.set(e instanceof HttpErrorResponse && e.status === 429 ? PRICE_GUIDE.many : PRICE_GUIDE.failed);
    } finally {
      if (n === this.asked) this.loading.set(false);
    }
  }
}
