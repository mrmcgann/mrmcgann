import { ChangeDetectionStrategy, Component, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, map } from 'rxjs';
import { audienceLine } from '@/lib/adOptions';
import { AD_SPOTS, isSpot, type AdSize } from '@/lib/ads';
import {
  ADVERTISING_PAGE, AD_BUYS, aimLine, campaignState, clickRate, deliveryLine, myCampaignNote, pageCategory, pageState, priceLine, reportDay,
  reportRows, sizeName, videoReport, type MyBanner, type MyCampaign, type MyCampaignReport,
} from '@/lib/adCampaigns';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { Site } from '../../core/site';
import { AccountNav } from '../../shared/account-nav';
import { BarList, TrendChart } from '../../shared/charts';

/** The smallest picture a banner has: its thumbnail here (a native ad's: its picture; a large banner's: its 640 x 360). */
const THUMB: AdSize[] = ['300x250', '728x90', '300x600', '160x600', '970x250', '640x360', '702x367'];

/**
 * An advertiser's own (/account/advertising; migration 119), the way the reference site reports to its advertisers: their ad
 * campaigns (booked with the email address they log in with) and, at ?c=<id>, one campaign's report: what they booked,
 * how it's going, each day's views, each banner, and the views and clicks by size and by what the page was about, with
 * the report to download. A large banner's video (migration 146) adds its plays, how many were watched to the end, the
 * seconds watched on average and how far through people got. Totals only, never who saw or clicked.
 */
@Component({
  selector: 'tb-advertising',
  imports: [RouterLink, AccountNav, BarList, TrendChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .adv{display:flex;flex-direction:column;gap:22px;min-width:0}
    .adv h2{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .adv-head{display:flex;flex-direction:column;gap:8px}
    .adv-list{display:flex;flex-direction:column;gap:12px}
    .adv-card{display:flex;flex-direction:column;gap:6px;padding:16px 18px;border-radius:18px;background:var(--panel);color:inherit;text-decoration:none;min-width:0;overflow-wrap:anywhere}
    .adv-card:hover b.adv-ref{text-decoration:underline}
    .adv-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
    .adv-pill{font-size:13px;font-weight:700;padding:3px 10px;border-radius:999px;background:var(--bg);white-space:nowrap}
    .adv-pill.run{background:var(--mint)}.adv-pill.booked{background:var(--sky)}.adv-pill.warn{background:var(--sun)}
    .adv-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 16px;margin:0}
    .adv-facts dt{font-weight:700}.adv-facts dd{margin:0;min-width:0;overflow-wrap:anywhere}
    .adv-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}
    .adv-tile{padding:14px 16px;border-radius:16px;background:var(--panel);display:flex;flex-direction:column;gap:4px}
    .adv-tile b{font-size:24px;font-weight:800}
    .adv-parts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:22px}
    .adv-banner{display:flex;flex-wrap:wrap;gap:12px 16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .adv-banner img{width:120px;height:auto;border-radius:8px;background:var(--panel)}
    .adv-banner>div{flex:1 1 220px;min-width:0;display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}
    .adv-how{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="advertising" [profile]="session.me()?.profile ?? null" />
        <div class="adv" data-testid="advertising-page">
          @if (id(); as cid) {
            <a class="blue" routerLink="/account/advertising" style="font-weight:700" data-testid="adv-back">{{ w.back }}</a>
            @if (gone()) {
              <p class="notice" style="margin:0" data-testid="adv-gone">{{ w.notFound }}</p>
            } @else if (oneFailed()) {
              <div class="empty" data-testid="adv-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="loadOne(cid)">{{ w.again }}</button></div>
            } @else if (!one()) {
              <p class="muted">{{ w.loading }}</p>
            } @else {
              @let c = one()!;
              @let st = state(c);
              <div class="adv-head">
                <span class="adv-row">
                  <h1 class="d2" style="margin:0" data-testid="adv-heading">{{ c.ref }}: {{ c.advertiser }}</h1>
                  <span class="adv-pill" [class]="'adv-pill ' + st.tone" data-testid="adv-state">{{ st.label }}</span>
                </span>
                @if (note(c); as n) { <p class="notice" [class.bad]="c.status === 'cancelled'" style="margin:0;max-width:72ch" data-testid="adv-note">{{ n }}</p> }
              </div>
              <dl class="adv-facts">
                <dt>{{ w.facts.where }}</dt><dd data-testid="adv-where">{{ spotName(c.spot) }}</dd>
                <dt>{{ w.facts.bought }}</dt><dd>{{ buy(c) }}</dd>
                <dt>{{ w.facts.dates }}</dt><dd>{{ w.dates(c.starts_on, c.ends_on) }}</dd>
                @if (c.buy === 'views') { <dt>{{ w.facts.aim }}</dt><dd data-testid="adv-aim">{{ aim(c) }}</dd> }
                @if (c.dealer_ads; as b) { <dt>{{ w.facts.audience }}</dt><dd data-testid="adv-audience">{{ w.dealerAds }}: {{ audience(b) }}</dd> }
                <dt>{{ w.facts.price }}</dt><dd data-testid="adv-price">{{ price(c) }}</dd>
              </dl>
              @if (c.dealer_ads) { <p class="muted" style="margin:0;max-width:72ch" data-testid="adv-dealer-ads-note">{{ w.dealerAdsNote }}</p> }
              <div class="adv-tiles" data-testid="adv-tiles">
                @if (c.buy === 'views') { <div class="adv-tile"><span class="muted">{{ w.tiles.booked }}</span><b>{{ count(c.views) }}</b></div> }
                @else { <div class="adv-tile"><span class="muted">{{ w.tiles.days }}</span><b>{{ c.days.length }}</b></div> }
                <div class="adv-tile"><span class="muted">{{ w.tiles.shown }}</span><b data-testid="adv-shown">{{ count(c.shown) }}</b>@if (st.tone === 'run') {<span class="muted">{{ w.today(c.today) }}</span>}</div>
                <div class="adv-tile"><span class="muted">{{ w.tiles.clicks }}</span><b data-testid="adv-clicks">{{ count(c.clicks) }}</b></div>
                <div class="adv-tile"><span class="muted">{{ w.tiles.rate }}</span><b data-testid="adv-rate">{{ rate(c.shown, c.clicks) || '–' }}</b></div>
              </div>
              <p style="margin:0" data-testid="adv-delivery">{{ delivery(c) }}</p>
              @if (video(); as v) {
                <section style="display:flex;flex-direction:column;gap:12px;padding:0" data-testid="adv-video">
                  <h2>{{ w.video.title }}</h2>
                  <div class="adv-tiles">
                    <div class="adv-tile"><span class="muted">{{ w.video.tiles.plays }}</span><b data-testid="adv-video-plays">{{ v.plays }}</b></div>
                    <div class="adv-tile"><span class="muted">{{ w.video.tiles.done }}</span><b>{{ v.done }}</b></div>
                    <div class="adv-tile"><span class="muted">{{ w.video.tiles.rate }}</span><b data-testid="adv-video-rate">{{ v.rate }}</b></div>
                    <div class="adv-tile"><span class="muted">{{ w.video.tiles.average }}</span><b data-testid="adv-video-average">{{ v.average }}</b></div>
                  </div>
                  <tb-bar-list [title]="w.video.marksTitle" [rows]="v.marks" fmt="count" testid="adv-video-marks" />
                </section>
              } @else if (c.spot === 'large' && hasVideo()) {
                <p class="muted" style="margin:0" data-testid="adv-video-none">{{ w.video.none }}</p>
              }

              <section style="display:flex;flex-direction:column;gap:10px;padding:0">
                <h2>{{ w.daysTitle }}</h2>
                @if (c.days.length) {
                  <tb-trend-chart [title]="w.daysChart" [points]="points()" fmt="count" testid="adv-days-chart" />
                  <div style="overflow-x:auto">
                    <table class="table" data-testid="adv-days">
                      <thead><tr>@for (h of w.daysColumns; track h) { <th>{{ h }}</th> } @if (c.spot === 'large') { @for (h of w.video.daysColumns; track h) { <th>{{ h }}</th> } }</tr></thead>
                      <tbody>
                        @for (d of c.days; track d.day) {
                          <tr><td>{{ day(d.day) }}</td><td>{{ count(d.views) }}</td><td>{{ count(d.clicks) }}</td><td>{{ rate(d.views, d.clicks) }}</td>
                            @if (c.spot === 'large') { <td>{{ count(d.plays) }}</td><td>{{ count(d.done) }}</td> }</tr>
                        }
                      </tbody>
                    </table>
                  </div>
                } @else {
                  <p class="muted" style="margin:0">{{ w.daysEmpty }}</p>
                }
              </section>

              <section style="display:flex;flex-direction:column;gap:6px;padding:0" data-testid="adv-banners">
                <h2>{{ w.bannersTitle }}</h2>
                @for (b of c.creatives; track b.id) {
                  <div class="adv-banner" [attr.data-testid]="'adv-banner-' + b.id">
                    @if (thumb(b); as t) { <img [src]="t" [alt]="b.alt" loading="lazy" decoding="async" /> }
                    <div>
                      <b>{{ w.banner(b.id) }}: {{ b.alt }}</b>
                      <span class="muted">{{ b.active ? w.showing : w.notShowing }} · {{ count(b.views) }} {{ b.views === 1 ? 'view' : 'views' }} · {{ count(b.clicks) }} {{ b.clicks === 1 ? 'click' : 'clicks' }}@if (b.views > 0) { ({{ rate(b.views, b.clicks) }})}</span>
                      @if (b.video) { <span class="muted" [attr.data-testid]="'adv-banner-video-' + b.id">{{ w.video.length(b.video.seconds) }} · {{ w.video.banner(b.plays ?? 0, b.done ?? 0) }}</span> }
                      @if (host(b.link); as h) { <span class="muted">{{ w.goesTo(h) }}</span> }
                    </div>
                  </div>
                } @empty {
                  <p class="muted" style="margin:0">{{ w.noBanners }}</p>
                }
              </section>

              <div class="adv-parts">
                <tb-bar-list [title]="w.sizesTitle" [rows]="sizes()" fmt="count" testid="adv-sizes" />
                <tb-bar-list [title]="w.catsTitle" [rows]="cats()" fmt="count" testid="adv-cats" />
                <tb-bar-list [title]="w.statesTitle" [rows]="states()" fmt="count" testid="adv-states" />
              </div>

              <div class="adv-row">
                <a class="btn btn-dark" [href]="'/api/account/advertising/' + c.id + '/report'" data-testid="adv-report">{{ w.report }}</a>
                <span class="muted" style="flex:1 1 260px">{{ w.reportNote }}</span>
              </div>
              <section style="display:flex;flex-direction:column;gap:8px;padding:0">
                <h2>{{ w.howTitle }}</h2>
                <ul class="adv-how">@for (x of w.how; track x) { <li>{{ x }}</li> }</ul>
              </section>
            }
          } @else {
            <div class="adv-head">
              <h1 class="d2" style="margin:0">{{ w.heading }}.</h1>
              <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
            </div>
            @if (failed()) {
              <div class="empty" data-testid="adv-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
            } @else if (!list()) {
              <p class="muted">{{ w.loading }}</p>
            } @else if (!list()!.length) {
              <div class="notice" style="display:flex;flex-direction:column;gap:10px;align-items:flex-start" data-testid="adv-none">
                <b>{{ w.none }}</b>
                <span>{{ w.noneHow }}</span>
                <span class="adv-row"><a class="btn btn-dark" routerLink="/advertise">{{ w.advertise }}</a><a class="btn btn-soft" routerLink="/contact">{{ w.contact }}</a></span>
              </div>
            } @else {
              <div class="adv-list" data-testid="adv-list">
                @for (c of list(); track c.id) {
                  @let st = state(c);
                  <a class="adv-card" [routerLink]="[]" [queryParams]="{ c: c.id }" [attr.data-testid]="'adv-campaign-' + c.id">
                    <span class="adv-row"><b class="adv-ref">{{ c.ref }}: {{ c.advertiser }}</b><span [class]="'adv-pill ' + st.tone">{{ st.label }}</span></span>
                    <span>{{ buy(c) }}, {{ spotName(c.spot) }} · {{ w.dates(c.starts_on, c.ends_on) }}</span>
                    <span class="muted">{{ delivery(c) }}</span>
                    <span class="blue" style="font-weight:700">{{ w.open }}</span>
                  </a>
                }
              </div>
            }
          }
        </div>
      </div>
    </div>
  `,
})
export class AdvertisingPage {
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  readonly session = inject(Session);
  readonly w = ADVERTISING_PAGE;
  /** the campaign asked for (?c=), or none: the list */
  readonly id = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => { const n = Number(q.get('c')); return Number.isInteger(n) && n > 0 ? n : null; })), { initialValue: null });
  readonly list = signal<MyCampaign[] | null>(null);
  readonly failed = signal(false);
  readonly one = signal<MyCampaignReport | null>(null);
  readonly oneFailed = signal(false);
  readonly gone = signal(false);
  /** signed in: what's theirs can be asked for */
  private readonly ready = signal(false);

  readonly points = computed(() => (this.one()?.days ?? []).map((d) => ({ day: d.day, value: Number(d.views) || 0 })));
  readonly sizes = computed(() => reportRows(this.one()?.by_size, sizeName));
  readonly cats = computed(() => reportRows(this.one()?.by_category, pageCategory));
  readonly states = computed(() => reportRows(this.one()?.by_state, pageState));
  /** a large banner's video (migration 146): its numbers once it's played */
  readonly video = computed(() => videoReport(this.one()?.video));
  readonly hasVideo = computed(() => (this.one()?.creatives ?? []).some((b) => !!b.video));
  readonly aim = aimLine;
  /** Dealer Ads' audience, as the business reads it (migration 149) */
  readonly audience = (b: { postcodes: string[]; remarket: boolean }) => audienceLine(b, 'your');
  readonly price = priceLine;
  readonly delivery = deliveryLine;
  readonly rate = clickRate;
  readonly day = reportDay;

  constructor() {
    privatePage(ADVERTISING_PAGE.title);
    afterNextRender(async () => {
      if (!(await this.session.member('/account/advertising'))) return;
      this.ready.set(true);
      await this.load();
    });
    // the campaign asked for (?c=), as the address changes
    effect(() => {
      const id = this.id();
      if (!this.ready()) return;
      untracked(() => { if (id !== null) void this.loadOne(id); });
    });
  }

  state(c: MyCampaign): { label: string; tone: string } { return campaignState(c); }
  note(c: MyCampaignReport): string | null { return myCampaignNote(c); }
  spotName(s: string): string { return isSpot(s) ? AD_SPOTS[s].label : s; }
  buy(c: MyCampaign): string { return AD_BUYS[c.buy]?.label ?? c.buy; }
  count(n: number | null | undefined): string { return Number(n || 0).toLocaleString('en-AU'); }
  thumb(b: MyBanner): string | null { const k = THUMB.find((s) => b.images?.[s]); return k ? this.site.adImage(b.images[k]!) : null; }
  host(link: string | null): string | null { try { return link ? new URL(link).hostname : null; } catch { return null; } }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.list.set(await firstValueFrom(this.api.get<MyCampaign[]>('/api/account/advertising')));
    } catch {
      this.failed.set(true);
    }
  }

  async loadOne(id: number): Promise<void> {
    this.oneFailed.set(false);
    this.gone.set(false);
    this.one.set(null);
    try {
      this.one.set(await firstValueFrom(this.api.get<MyCampaignReport>(`/api/account/advertising/${id}`)));
    } catch (e) {
      if ((e as { status?: number }).status === 404) this.gone.set(true);
      else this.oneFailed.set(true);
    }
  }
}
