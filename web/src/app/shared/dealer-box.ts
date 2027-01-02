import { ChangeDetectionStrategy, Component, afterNextRender, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StoreCard } from '@/lib/stores';
import { textOn } from '@/lib/stores';
import { LOT_WORDS, todayLine } from '@/lib/buyWords';
import { SERVICE_WORDS, type DealerServiceKey } from '@/lib/dealerServices';
import { DealerServices } from './dealer-services';
import { Photo } from './photo';

/**
 * the reference site's "about the dealer" section on a dealer's branded listing page (migration 85): with an Enhanced, Premium or
 * Ultimate dealer package, each of the business's listings shows its store's banner, logo, name and tagline, its words,
 * where it is, its hours today on its own clock (worked out in the browser, so a page kept at the edge is never a day
 * out), its licence and feedback, its dealer services (migration 107: the reference site's Dealer Services, each one's own page or,
 * where the listing's email can be filled in, "Ask about …"), and links to its store and its own website. Its phone
 * stays in the asking box.
 */
@Component({
  selector: 'tb-dealer-box',
  imports: [RouterLink, DealerServices, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let st = store();
    <div class="ldb" data-testid="lot-dealer">
      @if (st.banner_url) { <div class="ldb-banner" [style.background-image]="'url(&quot;' + st.banner_url + '&quot;)'" data-testid="dealer-banner"></div> }
      <div class="ldb-head" [style.background]="st.colour" [style.color]="ink()">
        @if (st.logo_url) { <img class="ldb-logo" [tbPhoto]="st.logo_url" photoSizes="64px" [alt]="st.name + ' logo'" width="64" height="64" /> }
        <span class="ldb-name">
          <b>{{ st.name }}</b>
          @if (st.tagline) { <span>{{ st.tagline }}</span> }
        </span>
      </div>
      <div class="ldb-body">
        @if (st.about) { <p class="ldb-about" data-testid="dealer-about">{{ st.about }}</p> }
        <ul class="ldb-facts">
          @if (place()) { <li>{{ place() }}</li> }
          @if (today()) { <li data-testid="dealer-today">{{ today() }}</li> }
          @if (st.licence) { <li>{{ st.licence }}</li> }
          <li>{{ summary() }}</li>
        </ul>
        @if (st.services?.length) {
          <div class="ldb-svc" data-testid="dealer-box-services">
            <h3 class="boxh">{{ sw.title }}</h3>
            <tb-dealer-services [services]="st.services" [ask]="ask()" (asked)="asked.emit($event)" />
          </div>
        }
        <div class="ldb-links">
          <a class="blue" [routerLink]="['/stores', st.slug]" data-testid="dealer-store">{{ w.dealerOther }}</a>
          @if (st.website) { <a class="blue" [href]="st.website" target="_blank" rel="noopener noreferrer nofollow" data-testid="dealer-website">{{ w.website }}</a> }
        </div>
      </div>
    </div>
  `,
  styles: `
    .ldb{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:24px;overflow:hidden;background:#FFFFFF}
    .ldb-banner{aspect-ratio:6/1;max-width:100%;background:var(--panel) center/cover no-repeat}
    .ldb-head{display:flex;gap:14px;align-items:center;padding:14px 18px}
    .ldb-logo{width:64px;height:64px;border-radius:16px;object-fit:cover;background:#FFFFFF;flex-shrink:0}
    .ldb-name{display:flex;flex-direction:column;gap:2px;min-width:0}
    .ldb-name b{font-size:19px;line-height:1.2;word-break:break-word}
    .ldb-name span{font-size:15px;opacity:.9}
    .ldb-body{display:flex;flex-direction:column;gap:12px;padding:16px 18px 18px}
    .ldb-about{margin:0;white-space:pre-line;font-size:15px;line-height:1.55}
    .ldb-facts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:15px;color:var(--ink2)}
    .ldb-links{display:flex;flex-wrap:wrap;gap:8px 20px;font-weight:700;font-size:15px}
    .ldb-svc{display:flex;flex-direction:column;gap:10px;padding-top:4px}
    .ldb-svc>b{font-size:16px}
  `,
})
export class DealerBox {
  readonly store = input.required<StoreCard>();
  /** the business's feedback in words ("98% positive feedback (52)") */
  readonly summary = input.required<string>();
  /** its services' "Ask about …" fill in the listing's email to the business (an asking price it can be emailed about) */
  readonly ask = input(false);
  readonly asked = output<DealerServiceKey>();
  readonly w = LOT_WORDS;
  readonly sw = SERVICE_WORDS;
  readonly ink = computed(() => textOn(this.store().colour));
  readonly place = computed(() => [this.store().suburb, this.store().state].filter(Boolean).join(', '));
  /** in the browser only: today's day on the business's clock */
  private readonly now = signal<Date | null>(null);
  readonly today = computed(() => {
    const now = this.now();
    return now ? todayLine(this.store().hours, this.store().state, now) : '';
  });

  constructor() {
    afterNextRender(() => this.now.set(new Date()));
  }
}
