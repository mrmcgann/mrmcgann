import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BEFORE_YOU_BUY, reportGo } from '@/lib/beforeYouBuy';

/**
 * The two rows under a listing's background check, as the reference site has them (migration 160): booking a pre-purchase
 * inspection while a company covers it, and buying its vehicle history report while they're sold. Each opens its own page
 * with the listing.
 */
@Component({
  selector: 'tb-before-you-buy',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    li{display:flex;gap:4px 20px;flex-wrap:wrap;align-items:center;padding:14px 0;border-top:1px solid var(--line)}
    li:last-child{border-bottom:1px solid var(--line)}
    .t{display:flex;flex-direction:column;gap:2px;flex:1 1 260px;min-width:0}
    .t b{font-size:17px;letter-spacing:-0.01em}
    .t span{font-size:15px}
    a{font-weight:700;padding:6px 0}
  `,
  template: `
    <ul data-testid="before-you-buy">
      @if (inspect()) {
        <li><span class="t"><b>{{ w.inspection }}</b><span class="muted">{{ w.inspectionLine }}</span></span><a class="blue" routerLink="/inspections" [queryParams]="{ lot: lotId() }" data-testid="lot-inspection">{{ w.inspectionGo }}</a></li>
      }
      @if (go(); as g) {
        <li><span class="t"><b>{{ w.report }}</b><span class="muted">{{ w.reportLine }}</span></span><a class="blue" routerLink="/history-report" [queryParams]="{ lot: lotId() }" data-testid="lot-report">{{ g }}</a></li>
      }
    </ul>
  `,
})
export class BeforeYouBuy {
  readonly lotId = input.required<number>();
  readonly inspect = input(false);
  /** what its history report costs, while one can be bought */
  readonly report = input<{ price: number } | null | undefined>(null);
  readonly w = BEFORE_YOU_BUY;
  readonly go = computed(() => { const r = this.report(); return r ? reportGo(r.price) : null; });
}
