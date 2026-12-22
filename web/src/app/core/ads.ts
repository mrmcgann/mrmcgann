import { Injectable, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { AD_DEFAULTS, adSettings, candidates, type AdContext, type AdSettings, type AdSpot, type Banner } from '@/lib/ads';
import { Api } from './api';

/** What our ad spots show (GET /api/ads): their settings and the banners running now. */
export interface AdsData { settings: AdSettings; banners: Banner[] }

/**
 * Our ad spots' settings and the banners running now (settings key 'ads' and ad_banners, migration 43), asked once and
 * shared by every spot on every page (the first website's AdsProvider). The server asks too, so the spots are drawn
 * the same in the page it sends and in the browser.
 */
@Injectable({ providedIn: 'root' })
export class Ads {
  private readonly api = inject(Api);
  readonly data = toSignal(this.api.get<{ settings?: unknown; banners?: Banner[] }>('/api/ads').pipe(
    map((r): AdsData => ({ settings: adSettings(r?.settings), banners: Array.isArray(r?.banners) ? r.banners : [] })),
    catchError(() => of<AdsData>({ settings: AD_DEFAULTS, banners: [] })),
  ), { initialValue: null });

  /** Whether a spot shows anything on this page (a banner, or the "Ad space" card): the search page makes room for the
   *  rail only then. */
  shows(spot: AdSpot, ctx: AdContext = {}): boolean {
    const d = this.data();
    return !!d && d.settings.spots[spot] && (candidates(spot, d.settings, d.banners, null, ctx).length > 0 || d.settings.placeholder[spot]);
  }
}
