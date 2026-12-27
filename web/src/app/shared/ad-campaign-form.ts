import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AD_SPOTS, AD_SPOT_KEYS, type AdSpot } from '@/lib/ads';
import {
  AD_BUYS, AD_BUY_KEYS, AIM_CATEGORIES, AIM_SPOTS, AIM_STATES, DEALER_ADS_LIMITS, DEALER_ADS_SPOTS, VIEWS_ONLY_SPOTS, dealerAdsLeast, brisbaneToday, campaignGst, campaignPrice,
  campaignProblem, categoryLabel, dayOf, isBuy, postcodesOf, type CampaignFields, type CampaignRow,
} from '@/lib/adCampaigns';
import { money } from '@/lib/format';
import { ADS_PAGE } from '@/lib/staffWords';
import { STATE_NAMES } from '@/lib/vehicles';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/**
 * A campaign booked for an advertiser, or changed (migration 118; the reference site's insertion order): who it's for, the spot,
 * how it's bought (by the day, the week or the thousand views), its first and last day, the views booked, the price
 * agreed before GST and, for one bought by the thousand views in a spot that can be aimed, the categories, states and
 * price range it's aimed at. Checked here first in the database's own words (campaignProblem()), then by the server
 * (ad-campaign-save), which checks it all again and keeps a spot to one advertiser on each day.
 * Dealer Ads (migration 149): booked for a business with its store on show (chosen here, or from its row on Admin →
 * Stores: ?store=), by the thousand views on the home page or in search results, at its least price, and aimed at its
 * audience too: postcodes, and the members who looked at the business's listings or ones like them.
 */
@Component({
  selector: 'tb-ad-campaign-form',
  host: { style: 'display:contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" id="campaign" style="display:flex;flex-direction:column;gap:16px" data-testid="campaign-form">
      <h2 style="font-size:22px;font-weight:800">{{ campaign() ? w.edit(campaign()!.ref) : w.add }}</h2>
      <label class="field"><span>{{ w.store }}</span>
        <select class="input" (change)="setStore($any($event.target).value)" [disabled]="locked()" data-testid="campaign-store">
          <option value="" [selected]="f().store === null">{{ w.storeNone }}</option>
          @for (x of storeList(); track x.id) { <option [value]="x.id" [selected]="f().store === x.id">{{ x.name }}</option> }
        </select>
        @if (f().store !== null) { <small class="hint" data-testid="campaign-store-hint">{{ storeHint }}</small> }
      </label>
      <div class="grid2">
        <label class="field"><span>{{ w.advertiser }}</span><input class="input" maxlength="120" [value]="f().advertiser" (input)="set('advertiser', $any($event.target).value)" [placeholder]="f().store !== null ? w.advertiserFromStore : w.advertiserPlaceholder" data-testid="campaign-advertiser" /></label>
        <label class="field"><span>{{ w.name }}</span><input class="input" maxlength="120" [value]="f().name" (input)="set('name', $any($event.target).value)" [placeholder]="w.namePlaceholder" data-testid="campaign-name" /></label>
        <label class="field"><span>{{ w.contact }}</span><input class="input" type="email" maxlength="120" [value]="f().contact" (input)="set('contact', $any($event.target).value)" [placeholder]="f().store !== null ? w.contactFromStore : w.contactPlaceholder" data-testid="campaign-contact" /></label>
        <label class="field"><span>{{ w.spot }}</span>
          <select class="input" [value]="f().spot" (change)="setSpot($any($event.target).value)" [disabled]="locked()" data-testid="campaign-spot">
            @for (s of spotKeys; track s) { <option [value]="s" [selected]="f().spot === s" [disabled]="f().store !== null && !dealerAdsSpots.includes(s)">{{ spots[s].label }}</option> }
          </select>
        </label>
      </div>
      <div class="field"><span>{{ w.buy }}</span>
        <div class="segfull" style="grid-template-columns:repeat(3,minmax(0,1fr))" role="group" [attr.aria-label]="w.buy">
          @for (k of buyKeys; track k) { <button type="button" [class]="f().buy === k ? 'on' : ''" [disabled]="locked() || ((viewsOnly() || f().store !== null) && k !== 'views')" (click)="setBuy(k)" [attr.data-testid]="'campaign-buy-' + k">{{ buys[k].label }}</button> }
        </div>
        @if (viewsOnly()) { <p class="hint" style="margin:0" [attr.data-testid]="f().spot === 'large' ? 'campaign-large-buy' : 'campaign-native-buy'">{{ f().spot === 'large' ? w.largeBuy : w.nativeBuy }}</p> }
        @if (buyHint(); as h) { <p class="hint" style="margin:0">{{ h }}</p> }
      </div>
      <div class="grid2">
        <label class="field"><span>{{ w.starts }}</span><input class="input" type="date" [value]="f().starts_on" (input)="set('starts_on', $any($event.target).value)" data-testid="campaign-starts" /></label>
        <label class="field"><span>{{ w.ends }}</span><input class="input" type="date" [value]="f().ends_on" [attr.min]="f().starts_on || null" (input)="set('ends_on', $any($event.target).value)" data-testid="campaign-ends" /></label>
        @if (f().buy === 'views') {
          <label class="field"><span>{{ w.views }}</span><input class="input" type="number" min="1000" step="1000" [value]="f().views ?? ''" (input)="setNumber('views', $any($event.target).value)" data-testid="campaign-views" /><small class="hint">{{ w.viewsHint }}</small></label>
        }
        <label class="field"><span>{{ w.rate }}</span><input class="input" type="number" min="0" step="0.01" [value]="f().rate ?? ''" (input)="setNumber('rate', $any($event.target).value)" data-testid="campaign-rate" /><small class="hint">{{ w.rateHint[f().buy] || '' }}</small></label>
      </div>
      @if (f().buy === 'views') {
        <div class="field" data-testid="campaign-aim"><span>{{ w.aim }}</span>
          @if (aimable()) {
            <p class="hint" style="margin:0">{{ w.aimNote }}</p>
            <span class="muted" style="font-size:14px;font-weight:700">{{ w.categories }}</span>
            <div class="pill-row">
              @for (c of cats; track c) {
                <label class="checkrow" style="font-weight:500;font-size:14px"><input type="checkbox" [checked]="f().categories.includes(c)" (change)="toggle('categories', c)" [attr.data-testid]="'campaign-cat-' + c" />{{ catLabel(c) }}</label>
              }
            </div>
            <span class="muted" style="font-size:14px;font-weight:700">{{ w.states }}</span>
            <div class="pill-row">
              @for (s of states; track s) {
                <label class="checkrow" style="font-weight:500;font-size:14px"><input type="checkbox" [checked]="f().states.includes(s)" (change)="toggle('states', s)" [attr.data-testid]="'campaign-state-' + s" [attr.aria-label]="stateNames[s]" />{{ s }}</label>
              }
            </div>
            <div class="grid2">
              <label class="field"><span>{{ w.priceMin }}</span><input class="input" type="number" min="0" step="1" [value]="f().price_min ?? ''" (input)="setNumber('price_min', $any($event.target).value)" data-testid="campaign-price-min" /></label>
              <label class="field"><span>{{ w.priceMax }}</span><input class="input" type="number" min="0" step="1" [value]="f().price_max ?? ''" (input)="setNumber('price_max', $any($event.target).value)" data-testid="campaign-price-max" /></label>
            </div>
          } @else {
            <p class="hint" style="margin:0" data-testid="campaign-aim-off">{{ w.aimOff }}</p>
          }
        </div>
        @if (f().store !== null) {
          <div class="field" data-testid="campaign-audience"><span>{{ w.audience }}</span>
            <p class="hint" style="margin:0">{{ w.audienceNote }}</p>
            <label class="field"><span>{{ w.postcodes }}</span>
              <textarea class="input" rows="2" [value]="pcText()" (input)="setPostcodes($any($event.target).value)" data-testid="campaign-postcodes"></textarea>
              <small class="hint">{{ w.postcodesHint }}</small>
            </label>
            <label class="checkrow" style="font-weight:500"><input type="checkbox" [checked]="f().remarket" (change)="set('remarket', $any($event.target).checked)" data-testid="campaign-remarket" />{{ w.remarket }}</label>
          </div>
        }
      }
      <label class="field"><span>{{ w.note }}</span><input class="input" maxlength="1000" [value]="f().note" (input)="set('note', $any($event.target).value)" data-testid="campaign-note" /></label>
      @if (total(); as t) { <p style="margin:0;font-weight:700" data-testid="campaign-total">{{ t }}</p> }
      @if (least(); as l) { <p class="hint" style="margin:0" data-testid="campaign-least">{{ l }}</p> }
      <span class="pill-row" style="align-items:center">
        <button type="button" class="btn btn-dark" style="height:46px" [disabled]="busy()" (click)="save()" data-testid="campaign-save">{{ busy() ? w.saving : w.save }}</button>
        <button type="button" class="linkbtn" (click)="closed.emit()" data-testid="campaign-cancel">{{ w.cancel }}</button>
        @if (said(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status" data-testid="campaign-said">{{ s.text }}</span> }
      </span>
    </div>
  `,
})
export class AdCampaignForm implements OnInit {
  private readonly api = inject(Api);
  readonly w = ADS_PAGE.campaignForm;
  readonly spots = AD_SPOTS;
  readonly spotKeys = AD_SPOT_KEYS;
  readonly buys = AD_BUYS;
  readonly buyKeys = AD_BUY_KEYS;
  readonly cats = AIM_CATEGORIES;
  readonly states = AIM_STATES;
  readonly stateNames = STATE_NAMES;
  readonly catLabel = categoryLabel;
  /** the campaign being changed, or null to book one */
  readonly campaign = input<CampaignRow | null>(null);
  /** the stores on show (GET /api/admin/ads' stores): the businesses Dealer Ads can be for */
  readonly stores = input<{ id: number; name: string; slug: string }[]>([]);
  /** a new Dealer Ads campaign's business, from its row on Admin → Stores (?store=) */
  readonly storeAsked = input<number | null>(null);
  readonly dealerAdsSpots = DEALER_ADS_SPOTS;
  readonly storeHint = ADS_PAGE.campaignForm.storeHint(money(DEALER_ADS_LIMITS.least), money(DEALER_ADS_LIMITS.monthly));
  /** the postcodes as typed (a campaign's, at first) */
  readonly pcText = signal('');
  /** the stores to choose from, with the campaign's own business even when its store isn't on show now */
  readonly storeList = computed(() => {
    const list = this.stores(), c = this.campaign();
    return c?.store && !list.some((x) => x.id === c.store!.id) ? [c.store, ...list] : list;
  });
  /** saved: its id, so the page can open it */
  readonly saved = output<number>();
  readonly closed = output<void>();
  readonly f = signal<CampaignFields>(this.blank());
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  /** a campaign's spot and how it's bought stay the same once it has a banner */
  readonly locked = computed(() => (this.campaign()?.banners ?? 0) > 0);
  readonly aimable = computed(() => AIM_SPOTS.includes(this.f().spot as AdSpot));
  /** a native ad, and a large banner or video, are bought by the thousand views only (migrations 120 and 146) */
  readonly viewsOnly = computed(() => VIEWS_ONLY_SPOTS.includes(this.f().spot as AdSpot));
  readonly buyHint = computed(() => { const b = this.f().buy; return isBuy(b) ? AD_BUYS[b].hint : null; });
  /** what it comes to: "$1,250.00 + GST $125.00 = $1,375.00" */
  readonly total = computed(() => {
    const f = this.f();
    if (!isBuy(f.buy) || f.rate === null || !(f.rate > 0) || !dayOf(f.starts_on) || !dayOf(f.ends_on) || f.ends_on < f.starts_on) return null;
    if (f.buy === 'views' && !f.views) return null;
    const ex = campaignPrice({ buy: f.buy, rate: f.rate, starts_on: f.starts_on, ends_on: f.ends_on, views: f.views });
    const gst = campaignGst(ex);
    return this.w.total(money(ex, true), money(gst, true), money(ex + gst, true));
  });
  /** Dealer Ads' least for its dates (dealerAdsLeast()) */
  readonly least = computed(() => {
    const f = this.f();
    if (f.store === null || !dayOf(f.starts_on) || !dayOf(f.ends_on) || f.ends_on < f.starts_on) return null;
    return this.w.least(money(dealerAdsLeast(f.starts_on, f.ends_on), true));
  });

  ngOnInit(): void {
    const c = this.campaign();
    if (!c) {
      const asked = this.storeAsked();
      if (asked && this.stores().some((x) => x.id === asked)) this.setStore(String(asked));
      return;
    }
    this.f.set({
      id: c.id, name: c.name, advertiser: c.advertiser, contact: c.contact ?? '', spot: c.spot, buy: c.buy, starts_on: c.starts_on, ends_on: c.ends_on,
      views: c.views, rate: Number(c.rate), categories: [...(c.categories ?? [])], states: [...(c.states ?? [])], price_min: c.price_min, price_max: c.price_max, note: c.note ?? '',
      store: c.store_id ?? null, postcodes: [...(c.postcodes ?? [])], remarket: c.remarket === true,
    });
    this.pcText.set((c.postcodes ?? []).join(', '));
  }

  private blank(): CampaignFields {
    const today = brisbaneToday();
    return { id: null, name: '', advertiser: '', contact: '', spot: 'search', buy: 'views', starts_on: today, ends_on: today, views: null, rate: null,
      categories: [], states: [], price_min: null, price_max: null, note: '', store: null, postcodes: [], remarket: false };
  }

  /** Dealer Ads' business, or none: one is by the thousand views, on the home page or in search results; none has no
   *  audience. */
  setStore(v: string): void {
    const n = Number(v);
    const store = v && Number.isSafeInteger(n) && n > 0 ? n : null;
    this.f.update((x) => store === null
      ? { ...x, store, postcodes: [], remarket: false }
      : this.unaim({ ...x, store, buy: 'views', spot: DEALER_ADS_SPOTS.includes(x.spot as AdSpot) ? x.spot : 'search' }));
    if (store === null) this.pcText.set('');
  }

  /** The postcodes as typed: kept as typed, read as the API reads them. */
  setPostcodes(t: string): void {
    this.pcText.set(t);
    this.set('postcodes', postcodesOf(t));
  }

  set<K extends keyof CampaignFields>(k: K, v: CampaignFields[K]): void { this.f.update((x) => ({ ...x, [k]: v })); }

  setNumber(k: 'views' | 'rate' | 'price_min' | 'price_max', v: string): void {
    const n = v.trim() === '' ? null : Number(v);
    this.set(k, n === null || Number.isFinite(n) ? n : null);
  }

  /** a spot that can't be aimed, or a campaign bought by the day or week, is never aimed: what was chosen goes */
  private unaim(x: CampaignFields): CampaignFields {
    return x.buy === 'views' && AIM_SPOTS.includes(x.spot as AdSpot) ? x : { ...x, categories: [], states: [], price_min: null, price_max: null };
  }

  setSpot(spot: string): void {
    this.f.update((x) => this.unaim({ ...x, spot, ...(VIEWS_ONLY_SPOTS.includes(spot as AdSpot) ? { buy: 'views' } : {}) }));
  }

  setBuy(buy: string): void { this.f.update((x) => this.unaim({ ...x, buy, views: buy === 'views' ? x.views : null })); }

  toggle(k: 'categories' | 'states', v: string): void {
    this.f.update((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  }

  async save(): Promise<void> {
    const f = this.f();
    const problem = campaignProblem(f, brisbaneToday(), this.campaign());
    if (problem) { this.said.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ id?: number }>('/api/admin/ad-campaign-save', {
        campaignId: f.id, name: f.name, advertiser: f.advertiser, contact: f.contact, spot: f.spot, buy: f.buy, starts: f.starts_on, ends: f.ends_on,
        views: f.buy === 'views' ? f.views : null, rate: f.rate, categories: f.categories, states: f.states, priceMin: f.price_min, priceMax: f.price_max, note: f.note,
        store: f.store ?? null, postcodes: f.store !== null ? f.postcodes ?? [] : [], remarket: f.store !== null && f.remarket === true,
      }));
      this.said.set({ ok: true, text: f.id ? this.w.saved : this.w.booked });
      this.saved.emit(Number(d?.id ?? f.id));
    } catch (err) {
      this.said.set({ ok: false, text: errorText(err, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}
