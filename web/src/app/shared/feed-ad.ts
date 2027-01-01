import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { AdContext } from '@/lib/ads';
import { AdSlot } from './ad-slot';
import { LargeAd } from './large-ad';
import { NativeAd } from './native-ad';

/**
 * The "search" spot between listings, a native ad among them (migration 120), and the large banner or video in the
 * first ad place (migration 146). In search results, one column of listings as the reference site's are, the ads come where the reference
 * site's do: after the 4th listing (the large banner or video on a screen wide enough for it, else the banner between
 * results) and again after the 10th (`list`), with the native ad between them, after the 7th. In a grid of cards (the
 * category pages, the first website's withFeedAds) they keep to whole rows: a banner after the 3rd listing on a phone,
 * after the 6th on anything wider (the large one, on a screen wide enough for it), and again after the 18th, and the
 * native ad after the 12th; each spans the grid's whole row (.grid > .ad, .nat-ad, .ad-first). Only between listings,
 * never after the last. Put it after each card: <tb-feed-ad [i]="$index" [count]="$count" />.
 */
@Component({
  selector: 'tb-feed-ad',
  imports: [AdSlot, LargeAd, NativeAd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (list()) {
      @if (i() === 3 && count() > 4) { <tb-large-ad [ctx]="ctx()" /> }
      @if (i() === 6 && count() > 7) { <tb-native-ad [ctx]="ctx()" /> }
      @if (i() === 9 && count() > 10) { <tb-ad-slot spot="search" [n]="1" [ctx]="ctx()" /> }
    } @else {
      @if (i() === 2 && count() > 3) { <tb-ad-slot spot="search" screen="phone" [ctx]="ctx()" /> }
      @if (i() === 5 && count() > 6) { <tb-large-ad screen="wide" [ctx]="ctx()" /> }
      @if (i() === 11 && count() > 12) { <tb-native-ad [ctx]="ctx()" /> }
      @if (i() === 17 && count() > 18) { <tb-ad-slot spot="search" [n]="1" [ctx]="ctx()" /> }
    }
  `,
})
export class FeedAd {
  readonly i = input.required<number>();
  readonly count = input.required<number>();
  /** one column of listings (search results): after the 4th and the 10th, as the reference site's */
  readonly list = input(false);
  /** what the page is about (the search, the category page), as a campaign can be aimed at it */
  readonly ctx = input<AdContext | null>(null);
}
