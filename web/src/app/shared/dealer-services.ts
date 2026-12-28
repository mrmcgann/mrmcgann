import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { SERVICE_WORDS, serviceTiles, type DealerService, type DealerServiceKey } from '@/lib/dealerServices';

/**
 * the reference site's Dealer Services (migration 107): a business's services as tiles, in the reference site's order. A tile with a
 * link opens the business's own page about it ("View"); one without, on a listing whose email it can fill in, asks about
 * it there ("Ask about finance"), and anywhere else says to ask them. Beside its warranties, what a buyer has without one.
 * The words are both websites' and the apps' (SERVICE_WORDS in src/lib/dealerServices.ts).
 */
@Component({
  selector: 'tb-dealer-services',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <ul class="dsv" [attr.aria-label]="w.title" data-testid="dealer-services">
      @for (t of tiles(); track t.key) {
        <li class="dsv-tile" [attr.data-testid]="'service-' + t.key">
          <span class="dsv-n"><b>{{ t.name }}</b>@if (t.licence; as n) { <small class="muted" data-testid="service-licence">{{ licence(n) }}</small> }</span>
          @if (t.link) {
            <a class="blue" [href]="t.link" target="_blank" rel="noopener noreferrer nofollow" [attr.data-testid]="'service-view-' + t.key">{{ w.view }}&nbsp;›</a>
          } @else if (still()) {
            <span class="blue">{{ w.ask(t.about) }}&nbsp;›</span>
          } @else if (ask()) {
            <button type="button" class="linkbtn" (click)="asked.emit(t.key)" [attr.data-testid]="'service-ask-' + t.key">{{ w.ask(t.about) }}&nbsp;›</button>
          } @else {
            <span class="muted">{{ w.askThem }}</span>
          }
        </li>
      }
    </ul>
    @if (warranty()) { <span class="hint" style="margin:0" data-testid="services-warranty">{{ w.warranty }}</span> }
  `,
  styles: `
    .dsv{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,170px),1fr));gap:10px}
    .dsv-tile{display:flex;flex-direction:column;justify-content:space-between;gap:6px;min-width:0;padding:14px 16px;border-radius:16px;background:#FFFFFF;border:1px solid var(--line)}
    .dsv-tile b{font-size:16px;line-height:1.25;overflow-wrap:anywhere}
    .dsv-tile a,.dsv-tile button,.dsv-tile span{font-size:15px;font-weight:700;text-align:left}
    .dsv-tile .muted{font-weight:500}
    .dsv-tile .dsv-n{display:flex;flex-direction:column;gap:2px;font-weight:inherit}
    .dsv-n small{font-size:13px;overflow-wrap:anywhere}
  `,
})
export class DealerServices {
  readonly services = input<DealerService[] | null | undefined>([]);
  /** a tile without a link asks about it here: a listing whose email to the business it fills in */
  readonly ask = input(false);
  /** drawn as a listing shows them, with nothing to press (the dealer dashboard's preview) */
  readonly still = input(false);
  readonly asked = output<DealerServiceKey>();
  readonly w = SERVICE_WORDS;
  /** a workshop's motor vehicle repairer licence number, shown with it (migration 160) */
  licence(number: string): string { return SERVICE_WORDS.licence.replace('{number}', number); }
  readonly tiles = computed(() => serviceTiles(this.services()));
  readonly warranty = computed(() => this.tiles().some((t) => t.key === 'warranties'));
}
