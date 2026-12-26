import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import { AD_DEFAULTS, adSettings, audienceOf, candidates, type AdAudience, type AdContext, type AdSettings, type AdSpot, type Banner } from '@/lib/ads';
import { Api } from './api';
import { Session } from './session';

/** What our ad spots show (GET /api/ads): their settings and the banners running now. */
export interface AdsData { settings: AdSettings; banners: Banner[] }

/**
 * Our ad spots' settings and the banners running now (settings key 'ads' and ad_banners, migration 43), asked once and
 * shared by every spot on every page (the first website's AdsProvider). The server asks too, so the spots are drawn
 * the same in the page it sends and in the browser.
 *
 * And (migration 149; register section 98) the member's own audience: the business Deal Boosters they're in (GET
 * /api/ads/mine), asked for in the browser only, only while someone's logged in and a running ad has an audience, and
 * kept here for the page's spots alone (never sent anywhere). Until it's known, a Deal Booster with an audience shows only
 * where the page searches near one of its postcodes.
 */
@Injectable({ providedIn: 'root' })
export class Ads {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly data = toSignal(this.api.get<{ settings?: unknown; banners?: Banner[] }>('/api/ads').pipe(
    map((r): AdsData => ({ settings: adSettings(r?.settings), banners: Array.isArray(r?.banners) ? r.banners : [] })),
    catchError(() => of<AdsData>({ settings: AD_DEFAULTS, banners: [] })),
  ), { initialValue: null });
  /** the Deal Boosters this member is in, by why: null while it isn't known (or nobody's logged in) */
  readonly mine = signal<AdAudience | null>(null);
  private asking: Promise<void> | null = null;

  constructor() {
    effect(() => {
      const d = this.data(), on = this.session.signedIn();
      if (on === false) { untracked(() => { this.asking = null; this.mine.set(null); }); return; }
      if (!d || !on || !d.banners.some((b) => b.aim?.who)) return;
      untracked(() => void this.loadMine());
    });
  }

  /** Asks for the member's audience (once, unless `again`: after they change "Show me ads based on what I look at"). */
  loadMine(again = false): Promise<void> {
    if (!this.session.hasCookie()) return Promise.resolve();
    if (this.asking && !again) return this.asking;
    this.asking = firstValueFrom(this.api.get<unknown>('/api/ads/mine'))
      .then((r) => this.mine.set(audienceOf(r)), () => undefined);
    return this.asking;
  }

  /** Whether a spot shows anything on this page (a banner, or the "Ad space" card): the search page makes room for the
   *  rail only then. */
  shows(spot: AdSpot, ctx: AdContext = {}): boolean {
    const d = this.data();
    return !!d && d.settings.spots[spot] && (candidates(spot, d.settings, d.banners, null, ctx, this.mine()).length > 0 || d.settings.placeholder[spot]);
  }
}
