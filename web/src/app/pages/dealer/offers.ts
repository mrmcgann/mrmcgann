import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { OFFERS_PAGE, OFFER_LIMITS, offerWhat, type DealerOffer, type DealerOffers, type OfferListing } from '@/lib/dealerWords';
import { enquiryDay, enquiryWhen } from '@/lib/enquiries';
import { money } from '@/lib/format';
import { askingText } from '@/lib/priceWays';
import { campaignState, reportDay } from '@/lib/adCampaigns';
import { DEALER_ADS_PAGE, PROMOTIONS_PAGE, type DealerAdsCampaign } from '@/lib/promotions';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { DealerData } from './data';
import { Photo } from '../../shared/photo';

/** What the API says an offer would be (POST /api/dealer/offers with dry): the email, and to how many. */
interface OfferCheck { dry: true; watchers: number; title: string; body: string; what: string }
/** An offer sent: to how many. */
interface OfferSent { ok: true; sent: number }

/**
 * Watchlist offers (/dealer/offers; migration 84, the reference site's watchlist offers): with a Premium or Ultimate
 * dealer package, the business sends the members watching one of its live asking-price listings an offer by email, a
 * lower price or something extra, for the rest of today and 1 to 7 more days. Each is checked first (the email exactly as
 * it goes, and to how many), then sent; once sent it can't be changed or taken back. One a listing every 7 days. The
 * offers sent in the last 90 days, with how many each went to and the emails and calls while it ran, never who. Then the
 * package's other promotions (migration 148: its listings first in our weekly email, and the emails about the business),
 * which we run for it: how many of each went out in the last 30 days, never to whom. For the inbox's people (owner,
 * managers, sales).
 */
@Component({
  selector: 'tb-dealer-offers',
  imports: [RouterLink, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .wo-rules{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch;color:var(--ink2)}
    .wo-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .wo-item{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) 136px}
    .wo-item>button{justify-self:end}
    .wo-state{display:flex;flex-direction:column;gap:2px;font-size:14px;min-width:0}
    .wo-running{font-weight:700;color:#0A6B0A}
    .wo-small{height:40px;padding:0 16px;font-size:14px;flex:none}
    .wo-form{display:flex;flex-direction:column;gap:14px;padding:18px;border-radius:16px;background:var(--panel);margin:4px 0 12px;list-style:none}
    .wo-form .seg{align-self:flex-start;justify-content:flex-start;background:#FFFFFF}
    .wo-form .input{background:#FFFFFF}
    .wo-fields{display:grid;grid-template-columns:minmax(0,420px) minmax(0,260px);gap:14px}
    .wo-mail{padding:16px;border-radius:14px;background:#FFFFFF;border:1px solid var(--line);display:flex;flex-direction:column;gap:8px;max-width:640px}
    .wo-mail p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}
    .wo-actions{display:flex;gap:10px;flex-wrap:wrap}
    .wo-sent td{vertical-align:top}
    .wo-promos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
    .wo-promo{display:flex;flex-direction:column;gap:6px;padding:16px;border-radius:14px;background:var(--panel);min-width:0}
    .wo-promo b{font-size:15px}
    .wo-promo p{margin:0;line-height:1.5}
    @media (max-width:760px){.wo-promos{grid-template-columns:minmax(0,1fr)}}
    @media (max-width:760px){.wo-item{grid-template-columns:minmax(0,1fr)}.wo-item>button{justify-self:start}.wo-fields{grid-template-columns:minmax(0,1fr)}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="wo-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!page()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @let p = page()!;
      <ul class="wo-rules" data-testid="wo-rules">@for (r of w.rules; track r) { <li>{{ r }}</li> }</ul>
      @if (!p.live) {
        <div class="empty" data-testid="wo-not-live"><span>{{ w.notLive }}</span></div>
      } @else if (p.stopped; as st) {
        <div class="empty" data-testid="wo-stopped"><span>{{ w.stopped(st.why) }}</span><a class="btn btn-dark" routerLink="/contact" data-testid="wo-contact">{{ w.contact }}</a></div>
      } @else if (!p.can) {
        <div class="empty" data-testid="wo-no-package"><span>{{ w.noPackage }}</span>@if (owner()) {<a class="btn btn-dark" routerLink="/account/store" data-testid="wo-package-link">{{ w.changePackage }}</a>}</div>
      }
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="wo-said">{{ s }}</p> }

      <div class="admin-card dl-card wo-card" role="region" aria-labelledby="wo-list-h" data-testid="wo-listings">
        <h3 id="wo-list-h">{{ w.listings }}</h3>
        @if (!p.listings.length) { <p class="muted" style="margin:0" data-testid="wo-none">{{ w.none }}</p> }
        <ul class="dl-list" style="list-style:none;margin:0;padding:0">
          @for (l of p.listings; track l.id) {
            <li class="dl-item wo-item" [attr.data-testid]="'wo-row-' + l.id">
              <a class="dl-cell" [routerLink]="['/lot', l.id]">
                @if (l.cover_url) { <img [tbPhoto]="l.cover_url" photoSizes="auto, 72px" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
                <span class="dl-cell-t"><b>{{ l.title }}</b><span class="muted">{{ w.listing(l.id, askingText(l), l.stock_ref) }}</span></span>
              </a>
              <span class="wo-state">
                <span>{{ l.watchers ? w.watching(l.watchers) : w.nobody }}</span>
                @if (l.running; as r) { <span class="wo-running" [attr.data-testid]="'wo-running-' + l.id">{{ w.running(what(r), day(r.last_day)) }}</span> }
                @if (l.next_at) { <span class="muted" [attr.data-testid]="'wo-next-' + l.id">{{ w.nextFrom(when(l.next_at, l.state)) }}</span> }
              </span>
              @if (p.can && !l.next_at && l.watchers > 0 && open() !== l.id) {
                <button type="button" class="btn btn-soft wo-small" (click)="start(l)" [attr.data-testid]="'wo-start-' + l.id">{{ w.send }}</button>
              }
            </li>
            @if (open() === l.id) {
              <li class="wo-form" data-testid="wo-form">
                @if (l.asking_price === null) {
                  <!-- its price is on application (migration 164): there's nothing to take a discount off -->
                  <p class="muted" style="margin:0" data-testid="wo-extra-only">{{ w.extraOnly }}</p>
                } @else {
                <div class="seg" role="group" [attr.aria-label]="w.kindLabel">
                  @for (k of w.kinds; track k[0]) {
                    <button type="button" [class.on]="kind() === k[0]" [attr.aria-pressed]="kind() === k[0]" (click)="set(kind, k[0])" [attr.data-testid]="'wo-kind-' + k[0]">{{ k[1] }}</button>
                  }
                </div>
                }
                <div class="wo-fields">
                  @if (kind() === 'discount') {
                    <label class="field"><span>{{ w.amount }}</span>
                      <input class="input" inputmode="numeric" autocomplete="off" maxlength="12" [value]="amount()" (input)="set(amount, $any($event.target).value)" data-testid="wo-amount" />
                      <span class="hint">{{ w.amountHint(money(l.asking_price)) }}</span>
                    </label>
                  } @else {
                    <label class="field"><span>{{ w.extra }}</span>
                      <input class="input" autocomplete="off" [attr.maxlength]="limits.extraMax" [value]="extra()" (input)="set(extra, $any($event.target).value)" data-testid="wo-extra" />
                      <span class="hint">{{ w.extraHint }}</span>
                    </label>
                  }
                  <label class="field"><span>{{ w.days }}</span>
                    <select class="input" [value]="days()" (change)="set(days, +$any($event.target).value)" data-testid="wo-days">
                      @for (n of dayChoices; track n) { <option [value]="n" [selected]="n === days()">{{ w.daysChoice(n) }}</option> }
                    </select>
                  </label>
                </div>
                @if (check(); as c) {
                  <p class="muted" style="margin:0">{{ w.preview(c.watchers) }}</p>
                  <div class="wo-mail" data-testid="wo-preview"><b>{{ c.title }}</b><p>{{ c.body }}</p></div>
                  <p class="hint" style="margin:0">{{ w.final }}</p>
                  <div class="wo-actions">
                    <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="send(l)" data-testid="wo-send">{{ busy() ? w.sending : w.sendGo(c.watchers) }}</button>
                    <button type="button" class="btn btn-soft" style="background:#FFFFFF" (click)="close()">{{ w.cancel }}</button>
                  </div>
                } @else {
                  <div class="wo-actions">
                    <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="dry(l)" data-testid="wo-check">{{ busy() ? w.checking : w.check }}</button>
                    <button type="button" class="btn btn-soft" style="background:#FFFFFF" (click)="close()">{{ w.cancel }}</button>
                  </div>
                }
                @if (error(); as e) { <span class="errmsg" role="alert" data-testid="wo-error">{{ e }}</span> }
              </li>
            }
          }
        </ul>
      </div>

      <div class="admin-card dl-card wo-card" role="region" aria-labelledby="wo-sent-h" data-testid="wo-sent">
        <h3 id="wo-sent-h">{{ w.sentTitle }}</h3>
        <p class="muted" style="margin:0">{{ w.sentLede }}</p>
        @if (!p.offers.length) {
          <p class="muted" style="margin:0" data-testid="wo-sent-none">{{ w.sentNone }}</p>
        } @else {
          <div class="dl-table-wrap">
            <table class="table dl-table wo-sent">
              <thead><tr>@for (c of w.sentColumns; track c) { <th scope="col">{{ c }}</th> }</tr></thead>
              <tbody>
                @for (o of p.offers; track o.id) {
                  <tr [attr.data-testid]="'wo-sent-' + o.id">
                    <td><a class="blue" [routerLink]="['/lot', o.lot_id]">{{ o.title }}</a></td>
                    <td>{{ what(o) }}</td>
                    <td>{{ w.sentOn(day(o.sent_at, true), o.by) }}</td>
                    <td>{{ w.members(o.sent_to) }}</td>
                    <td>{{ w.leads(o.emails, o.calls) }}</td>
                    <td><b>{{ w.status[o.status] }}</b>@if (o.status === 'running') {<br /><span class="muted">{{ w.until(day(o.last_day)) }}</span>}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>

      @if (p.promotions; as pr) {
        <div class="admin-card dl-card wo-card" role="region" aria-labelledby="wo-promo-h" data-testid="wo-promotions">
          <h3 id="wo-promo-h">{{ pw.title }}</h3>
          <p class="muted" style="margin:0">{{ pr.on ? pw.lede : pw.off }}</p>
          <div class="wo-promos">
            <div class="wo-promo" data-testid="wo-promo-first">
              <b>{{ pw.firstTitle }}</b>
              @if (pr.on || pr.first) { <p>{{ pw.first(pr.first, pr.days) }}</p> }
              <p class="muted">{{ pw.firstHow }}</p>
            </div>
            <div class="wo-promo" data-testid="wo-promo-discover">
              <b>{{ pw.discoverTitle }}</b>
              @if (pr.on || pr.discover) { <p>{{ pw.discover(pr.discover, pr.days) }}</p> }
              <p class="muted">{{ pw.discoverHow }}</p>
            </div>
          </div>
        </div>
        @if (pr.dealer_ads; as bl) {
          <div class="admin-card dl-card wo-card" role="region" aria-labelledby="wo-dealer-ads-h" data-testid="wo-dealer-ads">
            <h3 id="wo-dealer-ads-h">{{ bw.title }}</h3>
            <p class="muted" style="margin:0">{{ bw.lede(money(bl.least), money(bl.monthly)) }}</p>
            @for (b of pr.dealer_ads_campaigns ?? []; track b.id) {
              <div class="wo-promo" [attr.data-testid]="'wo-dealer-ads-' + b.id">
                <b>{{ b.ref }} · {{ dealerAdsDay(b.starts_on) }} to {{ dealerAdsDay(b.ends_on) }} · {{ dealerAdsState(b) }}</b>
                <p>{{ bw.views(b.shown, b.views) }} · {{ bw.audience(b.postcodes, b.remarket) }}</p>
              </div>
            } @empty {
              <p style="margin:0" data-testid="wo-dealer-ads-none">{{ bw.none }}</p>
            }
            @if (pr.dealer_ads_campaigns?.length) { <p class="muted" style="margin:0">{{ bw.reportNote }} <a class="blue" routerLink="/account/advertising">{{ bw.report }}</a></p> }
            <span><a class="btn btn-soft" routerLink="/advertise" fragment="book" data-testid="wo-dealer-ads-book">{{ bw.book }}</a></span>
          </div>
        }
      }
    }
  `,
})
export class DealerOffersPage {
  private readonly api = inject(Api);
  readonly data = inject(DealerData);
  readonly w = OFFERS_PAGE;
  readonly pw = PROMOTIONS_PAGE;
  readonly bw = DEALER_ADS_PAGE;
  readonly dealerAdsDay = reportDay;
  /** where Dealer Ads' up to, as staff and its report say it */
  readonly dealerAdsState = (b: DealerAdsCampaign) => campaignState({ status: b.status, buy: 'views', starts_on: b.starts_on, ends_on: b.ends_on, views: b.views, shown: b.shown }).label;
  readonly limits = OFFER_LIMITS;
  readonly money = money;
  readonly askingText = askingText;
  readonly dayChoices = Array.from({ length: OFFER_LIMITS.daysMax - OFFER_LIMITS.daysMin + 1 }, (_, i) => OFFER_LIMITS.daysMin + i);
  readonly page = signal<DealerOffers | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  /** the listing whose offer is being written */
  readonly open = signal<number | null>(null);
  readonly kind = signal<'discount' | 'extra'>('discount');
  readonly amount = signal('');
  readonly extra = signal('');
  readonly days = signal<number>(OFFER_LIMITS.defaultDays);
  /** the email as it would go, once checked (any change asks for it to be checked again) */
  readonly check = signal<OfferCheck | null>(null);
  readonly owner = computed(() => this.data.access()?.role === 'owner');

  constructor() {
    afterNextRender(() => void this.load());
  }

  what(o: Pick<DealerOffer, 'kind' | 'amount' | 'price' | 'was' | 'extra'>): string { return offerWhat(o); }

  /** A day ("2026-12-23") in words, or the day of a moment on Brisbane's calendar. */
  day(d: string, moment = false): string { return moment ? teamDay(d) : enquiryDay(d); }

  when(iso: string, state: string | null): string { return enquiryWhen(iso, state); }

  set<T>(field: { set(v: T): void }, v: T): void {
    field.set(v);
    this.check.set(null);
    this.error.set(null);
  }

  start(l: OfferListing): void {
    this.open.set(l.id);
    // one with its price on application has none to take anything off (migration 164)
    this.kind.set(l.asking_price === null ? 'extra' : 'discount');
    this.amount.set('');
    this.extra.set('');
    this.days.set(OFFER_LIMITS.defaultDays);
    this.check.set(null);
    this.error.set(null);
    this.said.set(null);
  }

  close(): void {
    this.open.set(null);
    this.check.set(null);
    this.error.set(null);
  }

  private body(l: OfferListing, dry: boolean): Record<string, unknown> {
    const n = Number(this.amount().replace(/[$,\s]/g, ''));
    return this.kind() === 'discount'
      ? { lotId: l.id, kind: 'discount', amount: this.amount().trim() && Number.isFinite(n) ? n : null, days: this.days(), dry }
      : { lotId: l.id, kind: 'extra', extra: this.extra(), days: this.days(), dry };
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.page.set(await firstValueFrom(this.api.get<DealerOffers>('/api/dealer/offers')));
    } catch {
      this.failed.set(true);
    }
  }

  async dry(l: OfferListing): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.check.set(await firstValueFrom(this.api.post<OfferCheck>('/api/dealer/offers', this.body(l, true))));
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async send(l: OfferListing): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const a = await firstValueFrom(this.api.post<OfferSent>('/api/dealer/offers', this.body(l, false)));
      this.close();
      this.said.set(this.w.sent(a.sent));
      await this.load();
    } catch (x) {
      this.error.set(errorText(x));
      this.check.set(null);
    } finally {
      this.busy.set(false);
    }
  }
}
