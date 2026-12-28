import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LISTING_OFFERS_PAGE, offerFits, type DealerOffer, type ListingOfferKind, type ListingOffersData, type OfferListing, type OfferPick } from '@/lib/listingOffers';
import { money } from '@/lib/format';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Photo } from '../../shared/photo';

/** How many show before "Show more". */
const FIRST = 20;

/**
 * Which listing shows which offer (migration 163): each of the business's open listings with its special offer and its finance
 * offer, as usual (whichever is on every listing), one of its own, or none. A choice is saved as it's made. An offer that
 * isn't for one (its year or its price) says so beside it.
 */
@Component({
  selector: 'tb-offer-listings',
  imports: [RouterLink, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .ol li{display:flex;flex-wrap:wrap;gap:12px 18px;align-items:flex-start;padding:14px 0;border-bottom:1px solid var(--line)}
    .ol li:last-child{border-bottom:0}
    .ol .dl-cell{flex:1 1 280px}
    .ol-picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:12px;flex:1 1 400px;min-width:0}
    .ol-picks .input{height:44px;font-size:15px}
    .ol-picks .field>span:first-child{font-size:13px}
  `,
  template: `
    <div class="admin-card dl-card" role="region" aria-labelledby="ol-h" data-testid="offer-listings">
      <h3 id="ol-h">{{ w.listings }}</h3>
      <span class="hint" style="margin:0">{{ w.listingsLede }}</span>
      @if (!data().listings.length) { <p class="muted" style="margin:0" data-testid="ol-none">{{ w.listingsNone }}</p> }
      @else {
        @if (data().listings.length > 6) {
          <label class="field" style="max-width:420px"><span>{{ w.find }}</span><input class="input" type="search" maxlength="80" autocomplete="off" [value]="text()" (input)="text.set($any($event.target).value)" data-testid="ol-find" /></label>
        }
        <span class="hint" style="margin:0" role="status" data-testid="ol-count">{{ w.many(found().length) }}</span>
        @if (problem(); as p) { <span class="errmsg" role="alert" data-testid="ol-problem">{{ p }}</span> }
        <ul class="ol">
          @for (l of shown(); track l.id) {
            <li [attr.data-testid]="'ol-' + l.id">
              <a class="dl-cell" [routerLink]="['/lot', l.id]">
                @if (l.cover_url) { <img [tbPhoto]="l.cover_url" photoSizes="auto, 72px" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
                <span class="dl-cell-t"><b>{{ l.title }}</b><span class="muted">{{ line(l) }}</span></span>
              </a>
              <div class="ol-picks">
                @for (k of kinds; track k.kind) {
                  <label class="field"><span>{{ k.name }}</span>
                    <select class="input" [disabled]="busy() === l.id" [attr.aria-label]="k.name + ': ' + l.title" (change)="pick(l, k.kind, $any($event.target))" [attr.data-testid]="'ol-' + k.kind + '-' + l.id">
                      <option value="usual" [selected]="choice(l, k.kind).pick === 'usual'">{{ w.usual(usual(k.kind)?.name ?? null) }}</option>
                      @for (o of offers(k.kind); track o.id) { <option [value]="o.id" [selected]="choice(l, k.kind).pick === o.id">{{ o.name }}</option> }
                      <option value="none" [selected]="choice(l, k.kind).pick === 'none'">{{ w.none }}</option>
                    </select>
                    @if (unfit(l, k.kind); as why) { <span class="hint" [attr.data-testid]="'ol-unfit-' + k.kind + '-' + l.id">{{ why }}</span> }
                  </label>
                }
              </div>
            </li>
          }
        </ul>
        @if (found().length > shown().length) { <div><button type="button" class="btn btn-soft" (click)="most.set(most() + 40)" data-testid="ol-more">{{ w.more }}</button></div> }
      }
    </div>
  `,
})
export class OfferListings {
  private readonly api = inject(Api);
  readonly data = input.required<ListingOffersData>();
  /** the listings as they are once one's chosen */
  readonly changed = output<OfferListing[]>();
  readonly w = LISTING_OFFERS_PAGE;
  readonly kinds: { kind: ListingOfferKind; name: string }[] = [{ kind: 'special', name: LISTING_OFFERS_PAGE.specialHead }, { kind: 'finance', name: LISTING_OFFERS_PAGE.financeHead }];
  readonly text = signal('');
  readonly most = signal(FIRST);
  readonly busy = signal<number | null>(null);
  readonly problem = signal<string | null>(null);

  /** found by its title, stock number or listing number */
  readonly found = computed(() => {
    const q = this.text().trim().toLowerCase();
    return !q ? this.data().listings : this.data().listings.filter((l) => l.title.toLowerCase().includes(q) || (l.stock_ref ?? '').toLowerCase().includes(q) || String(l.id) === q);
  });
  readonly shown = computed(() => this.found().slice(0, this.most()));

  offers(kind: ListingOfferKind): DealerOffer[] { return this.data().offers.filter((o) => o.kind === kind); }
  usual(kind: ListingOfferKind): DealerOffer | null { return this.data().offers.find((o) => o.kind === kind && o.auto) ?? null; }
  choice(l: OfferListing, kind: ListingOfferKind): OfferPick { return l[kind]; }
  line(l: OfferListing): string {
    return [l.price ? money(l.price) : '', l.stock_ref ? this.w.stock(l.stock_ref) : this.w.number(l.id), l.status === 'live' ? '' : this.w.notLiveYet].filter(Boolean).join(' · ');
  }

  /** why it shows none when an offer's chosen for it: that one isn't for its year or its price */
  unfit(l: OfferListing, kind: ListingOfferKind): string {
    const p = this.choice(l, kind).pick, o = p === 'none' ? null : p === 'usual' ? this.usual(kind) : this.offers(kind).find((x) => x.id === p);
    if (!o || offerFits({ kind, min_year: num(o.min_year), min_price: num(o.min_price), max_price: num(o.max_price) }, l)) return '';
    return p === 'usual' ? this.w.usualNotFor : this.w.notFor;
  }

  async pick(l: OfferListing, kind: ListingOfferKind, box: HTMLSelectElement): Promise<void> {
    const value = box.value, was = this.choice(l, kind).pick;
    this.busy.set(l.id);
    this.problem.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ shows: Record<string, number | null> }>('/api/dealer/special-offers', { op: 'pick', lots: [l.id], kind, pick: value }));
      const now: OfferPick = { pick: value === 'usual' || value === 'none' ? value : Number(value), shows: d.shows[String(l.id)] ?? null };
      this.changed.emit(this.data().listings.map((x) => (x.id === l.id ? { ...x, [kind]: now } : x)));
    } catch (x) {
      this.problem.set(errorText(x));
      box.value = String(was);
    } finally {
      this.busy.set(null);
    }
  }
}

const num = (v: number | string | null | undefined): number | null => (v == null || v === '' ? null : Number(v));
