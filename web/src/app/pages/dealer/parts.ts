import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { STOCK_PAGE, dealerChange, ratingTips, ratingWords, stockStatus, type StockRow } from '@/lib/dealerWords';
import { Spark } from '../../shared/charts';

/**
 * A number of the period's in a tile (the staff Insights' tiles): what it is, how many, and against the same number
 * of days before (up is good for everything a business counts here), with each day's trend when it has one.
 */
@Component({
  selector: 'tb-dealer-tile',
  imports: [Spark],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="kpi" [title]="hint()" [attr.data-testid]="testid()">
      <span class="l">{{ label() }}</span>
      <span class="v">{{ value() }}</span>
      <span style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        @if (delta().text) { <span [class]="'d ' + tone()">@if (arrow()) {<span aria-hidden="true">{{ arrow() }}&nbsp;</span>}{{ delta().text }}</span> }
        @else { <span class="d flat">&nbsp;</span> }
        @if (spark()?.length) { <tb-spark [values]="spark()!" /> }
      </span>
    </div>
  `,
})
export class DealerTile {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly now = input<number | null>(null);
  readonly was = input<number | null>(null);
  readonly days = input(30);
  readonly hint = input('');
  readonly spark = input<number[] | null>(null);
  readonly testid = input<string | null>(null);
  readonly delta = computed(() => dealerChange(this.now(), this.was(), this.days()));
  readonly tone = computed(() => ({ up: 'good', new: 'good', down: 'bad' } as Record<string, string>)[this.delta().dir] ?? 'flat');
  readonly arrow = computed(() => ({ up: '↑', down: '↓' } as Record<string, string>)[this.delta().dir] ?? '');
}

/** A listing in a list: its photo, its title (to its page), its number and status, and whether the package covers it. */
@Component({
  selector: 'tb-stock-cell',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="dl-cell" [routerLink]="['/lot', row().id]">
      @if (row().cover_url) { <img [src]="row().cover_url" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
      <span class="dl-cell-t">
        <b>{{ row().title }}</b>
        <span class="muted">Listing {{ row().id }}, @if (row().stock_ref) {{{ stockRef(row().stock_ref!) }}, }{{ status() }}@if (row().covered) {<span class="dl-badge">{{ covered }}</span>}</span>
      </span>
    </a>
  `,
})
export class StockCell {
  readonly row = input.required<StockRow>();
  readonly covered = STOCK_PAGE.covered;
  readonly stockRef = STOCK_PAGE.stockRef;
  readonly status = computed(() => stockStatus(this.row()).toLowerCase());
}

/** How a listing is doing against similar ones, in words and colour, with what might help (in fact only). */
@Component({
  selector: 'tb-dealer-rating',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (r().label) {
      <span [class]="'dl-rating ' + r().tone" [title]="r().note">{{ r().label }}</span>
      @if (tips().length) { <ul class="dl-tips">@for (t of tips(); track t) { <li>{{ t }}</li> }</ul> }
    }
  `,
})
export class DealerRating {
  readonly row = input.required<StockRow>();
  readonly r = computed(() => ratingWords(this.row().rating));
  readonly tips = computed(() => (this.row().rating?.is === 'below' ? ratingTips(this.row()) : []));
}
