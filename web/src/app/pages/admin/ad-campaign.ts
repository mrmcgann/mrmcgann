import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { audienceLine } from '@/lib/adOptions';
import { ADVERTISING_PAGE, aimLine, boughtLine, campaignState, clickRate, deliveryLine, pageCategory, pageState, priceLine, reportRows, sizeName, videoReport, type CampaignRow, type ReportPart, type VideoTotals } from '@/lib/adCampaigns';
import { ADS_PAGE, staffDay } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { staffData } from '../../core/staff';
import { BarList } from '../../shared/charts';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** One campaign as Admin → Ads shows it (GET /api/admin/ads/campaigns/{id}). */
export interface CampaignView extends CampaignRow {
  creatives: { id: number; name: string | null; alt: string; active: boolean; checked: boolean; views: number; clicks: number; video?: { path: string; seconds: number } | null; plays?: number; done?: number }[];
  days: { day: string; views: number; clicks: number; plays?: number; done?: number }[];
  /** migration 146: a large banner's video's totals (none elsewhere) */
  video?: VideoTotals | null;
  taken: string | null;
  /** migration 119: the report's breakdowns, whose account its email is, its report, and what's been said about its pace */
  by_size: ReportPart[];
  by_category: ReportPart[];
  by_state: ReportPart[];
  account: { id: string; name: string | null; member: string | null } | null;
  reported_at: string | null;
  behind_since: string | null;
  behind_noted_at: string | null;
  behind_note: string | null;
  behind_by: string | null;
  short_noted_at: string | null;
  short_note: string | null;
  short_by: string | null;
}

/**
 * A campaign (/admin/ads?c=<id>; migration 118): its booking, how it's going against what was booked (an even spread for
 * one bought by the thousand views), each day's views and clicks, its banners, and what staff do with it: change it,
 * pause it or let it go again, cancel it (saying why: its banners come down), add a banner, and download its report for
 * the advertiser (each day and banner: totals only, never who).
 */
@Component({
  selector: 'tb-ad-campaign',
  imports: [RouterLink, BarList, StaffAction, StaffState],
  host: { style: 'display:contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="campaign-panel">
      <a class="blue" [routerLink]="[]" [queryParams]="{}" style="font-size:14px;font-weight:700" data-testid="campaign-back">{{ w.back }}</a>
      <tb-staff-state [loading]="!page.data() && !page.failed()" [failed]="page.failed()" (again)="page.load()" />
      @if (page.data(); as c) {
        <span style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <h2 style="font-size:22px;font-weight:800;margin:0" data-testid="campaign-heading">{{ w.heading(c.ref, c.advertiser) }}</h2>
          <span class="status-pill" [style.background]="pill(state().tone)" data-testid="campaign-state">{{ state().label }}</span>
        </span>
        <dl class="facts" style="margin:0">
          <dt>{{ w.facts.name }}</dt><dd>{{ c.name }}</dd>
          @if (c.store; as st) {
            <dt>{{ w.facts.store }}</dt><dd><a class="blue" [routerLink]="['/stores', st.slug]" data-testid="campaign-store">{{ st.name }}</a></dd>
            <dt>{{ w.facts.audience }}</dt><dd data-testid="campaign-audience">{{ audience(c) }}</dd>
          }
          <dt>{{ w.facts.bought }}</dt><dd data-testid="campaign-bought">{{ bought(c) }}</dd>
          <dt>{{ w.facts.dates }}</dt><dd>{{ day(c.starts_on) }} to {{ day(c.ends_on) }}</dd>
          @if (c.buy === 'views') { <dt>{{ w.facts.aim }}</dt><dd data-testid="campaign-aimed">{{ aim(c) }}</dd> }
          <dt>{{ w.facts.price }}</dt><dd data-testid="campaign-price">{{ price(c) }}</dd>
          @if (c.contact) { <dt>{{ w.facts.contact }}</dt><dd>{{ c.contact }}</dd> }
          <dt>{{ w.facts.account }}</dt>
          <dd data-testid="campaign-account">{{ !c.contact ? w.noContact : c.account ? w.account(c.account.name || c.account.member || c.contact) : w.noAccount }}</dd>
          @if (c.note) { <dt>{{ w.facts.note }}</dt><dd>{{ c.note }}</dd> }
        </dl>
        <p style="margin:0"><b>{{ w.soFar }}:</b>&ngsp;<span data-testid="campaign-delivery">{{ delivery(c) }}</span>@if (state().tone === 'run') {<span class="muted"> · {{ w.today(c.today) }}</span>}</p>
        @if (c.taken) { <p class="notice" style="margin:0" data-testid="campaign-taken">{{ w.taken(c.taken) }}</p> }
        @if (c.store && c.store.live === false && c.status !== 'cancelled') { <p class="notice" style="margin:0;background:var(--sun)" data-testid="campaign-store-off">{{ w.storeOff }}</p> }
        @if (c.status === 'cancelled') { <p class="notice bad" style="margin:0" data-testid="campaign-cancelled">{{ w.cancelledLine(c.cancelled_why || '') }}</p> }
        @if (c.behind_since && !c.behind_noted_at) { <p class="notice" style="margin:0;background:var(--sun)" data-testid="campaign-behind">{{ w.behindLine(day(c.behind_since)) }}</p> }
        @if (c.behind_noted_at) { <p class="muted" style="margin:0" data-testid="campaign-behind-noted">{{ w.notedLine('behind', c.behind_by || 'Staff', day(c.behind_noted_at), c.behind_note || '') }}</p> }
        @if (short() && !c.short_noted_at) { <p class="notice" style="margin:0;background:var(--sun)" data-testid="campaign-short">{{ w.shortLine }}</p> }
        @if (c.short_noted_at) { <p class="muted" style="margin:0" data-testid="campaign-short-noted">{{ w.notedLine('short', c.short_by || 'Staff', day(c.short_noted_at), c.short_note || '') }}</p> }
        <span class="pill-row" style="align-items:center">
          @if (c.status !== 'cancelled') {
            <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="edit.emit(c)" data-testid="campaign-edit">{{ w.edit }}</button>
            @if (c.status === 'booked' && state().label !== 'Finished' && state().label !== 'Finished short' && state().label !== 'Delivered') {
              <tb-staff-action action="ad-campaign" [payload]="{ campaignId: c.id, do: 'pause' }" [label]="w.pause" tone="soft" [confirmText]="w.pauseConfirm" testid="campaign-pause" (done)="after(w.paused)" />
            }
            @if (c.status === 'paused') {
              <tb-staff-action action="ad-campaign" [payload]="{ campaignId: c.id, do: 'resume' }" [label]="w.resume" tone="blue" testid="campaign-resume" (done)="after(w.resumed)" />
            }
            <tb-staff-action action="ad-campaign" [payload]="{ campaignId: c.id, do: 'cancel' }" [label]="w.cancel" tone="bad" [confirmText]="w.cancelConfirm"
              [field]="{ name: 'why', placeholder: w.cancelWhy }" testid="campaign-cancel" (done)="after(w.cancelled)" />
          }
          @if ((c.behind_since && !c.behind_noted_at) || (short() && !c.short_noted_at)) {
            <tb-staff-action action="ad-campaign" [payload]="{ campaignId: c.id, do: 'noted' }" [label]="w.noted" tone="blue"
              [field]="{ name: 'why', placeholder: w.notedWhy }" testid="campaign-noted" (done)="after(w.notedDone)" />
          }
          <a class="pill pill-soft" [href]="'/api/admin-export/ad-campaign?id=' + c.id" data-testid="campaign-report">{{ w.report }}</a>
        </span>
        <p class="hint" style="margin:0">{{ w.reportNote }} @if (c.reported_at) {<span data-testid="campaign-reported">{{ w.reported(day(c.reported_at)) }}</span>} @else if (c.status !== 'cancelled') {<span>{{ w.reportDue }}</span>}</p>

        <h3 style="font-size:18px;font-weight:800;margin:8px 0 0">{{ w.bannersTitle }}</h3>
        <p class="hint" style="margin:0">{{ w.bannersNote }}</p>
        @if (c.creatives.length) {
          <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px" data-testid="campaign-banners">
            @for (b of c.creatives; track b.id) {
              <li [attr.data-testid]="'campaign-banner-' + b.id">
                <a class="blue" [routerLink]="[]" [queryParams]="{ b: b.id }" fragment="banner">{{ b.name || b.alt }}</a>
                <span class="muted"> · {{ w.bannerLine(b.active, b.checked, b.views, b.clicks) }}</span>
                @if (b.video) { <span class="muted" [attr.data-testid]="'campaign-banner-video-' + b.id"> · {{ w.videoLine(b.video.seconds, b.plays ?? 0, b.done ?? 0) }}</span> }
              </li>
            }
          </ul>
        } @else {
          <p class="muted" style="margin:0" data-testid="campaign-no-banners">{{ w.noBanners }}</p>
        }
        @if (c.status !== 'cancelled') {
          <a class="btn btn-soft" style="height:40px;font-size:14px;align-self:flex-start" [routerLink]="[]" [queryParams]="{ c: c.id, bc: c.id }" fragment="banner" data-testid="campaign-add-banner">{{ w.addBanner }}</a>
        }

        @if (video(); as v) {
          <h3 style="font-size:18px;font-weight:800;margin:8px 0 0">{{ w.videoTitle }}</h3>
          <dl class="facts" style="margin:0" data-testid="campaign-video">
            <dt>{{ vw.tiles.plays }}</dt><dd data-testid="campaign-video-plays">{{ v.plays }}</dd>
            <dt>{{ vw.tiles.done }}</dt><dd>{{ v.done }}</dd>
            <dt>{{ vw.tiles.rate }}</dt><dd data-testid="campaign-video-rate">{{ v.rate }}</dd>
            <dt>{{ vw.tiles.average }}</dt><dd data-testid="campaign-video-average">{{ v.average }}</dd>
          </dl>
          <tb-bar-list [title]="vw.marksTitle" [rows]="v.marks" fmt="count" testid="campaign-video-marks" />
        }
        <h3 style="font-size:18px;font-weight:800;margin:8px 0 0">{{ w.daysTitle }}</h3>
        @if (c.days.length) {
          <div style="overflow-x:auto">
            <table class="table" data-testid="campaign-days">
              <thead><tr>@for (h of w.daysColumns; track h) { <th>{{ h }}</th> } @if (c.spot === 'large') { @for (h of vw.daysColumns; track h) { <th>{{ h }}</th> } }</tr></thead>
              <tbody>
                @for (d of c.days; track d.day) {
                  <tr><td>{{ day(d.day) }}</td><td>{{ count(d.views) }}</td><td>{{ count(d.clicks) }}</td><td>{{ rate(d.views, d.clicks) }}</td>
                    @if (c.spot === 'large') { <td>{{ count(d.plays ?? 0) }}</td><td>{{ count(d.done ?? 0) }}</td> }</tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="muted" style="margin:0">{{ w.noDays }}</p>
        }
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:18px" data-testid="campaign-parts">
          <tb-bar-list [title]="w.sizesTitle" [rows]="sizes()" fmt="count" testid="campaign-sizes" />
          <tb-bar-list [title]="w.catsTitle" [rows]="cats()" fmt="count" testid="campaign-cats" />
          <tb-bar-list [title]="w.statesTitle" [rows]="states()" fmt="count" testid="campaign-states" />
        </div>
      }
    </div>
  `,
})
export class AdCampaignPanel {
  private readonly api = inject(Api);
  readonly w = ADS_PAGE.campaign;
  readonly id = input.required<number>();
  /** changed: the page asks for its campaigns again */
  readonly changed = output<string>();
  /** "Change it": the page opens the form with it */
  readonly edit = output<CampaignView>();
  readonly page = staffData(() => firstValueFrom(this.api.get<CampaignView>(`/api/admin/ads/campaigns/${this.id()}`)));
  readonly state = computed(() => { const c = this.page.data(); return c ? campaignState(c) : { label: '', tone: 'off' as const }; });
  /** it finished short of its views (its report told them we'd be in touch) */
  readonly short = computed(() => this.state().label === 'Finished short' && this.page.data()?.status === 'booked');
  readonly sizes = computed(() => reportRows(this.page.data()?.by_size, sizeName));
  readonly cats = computed(() => reportRows(this.page.data()?.by_category, pageCategory));
  readonly states = computed(() => reportRows(this.page.data()?.by_state, pageState));
  /** a large banner's video (migration 146): its plays, how many were watched to the end, the seconds watched and how far each got */
  readonly video = computed(() => videoReport(this.page.data()?.video));
  readonly vw = ADVERTISING_PAGE.video;
  readonly day = (d: string) => staffDay(d.length === 10 ? `${d}T00:00:00+10:00` : d);
  readonly bought = boughtLine;
  readonly aim = aimLine;
  /** Dealer Ads' audience, as staff read it */
  readonly audience = (c: CampaignRow) => audienceLine({ postcodes: c.postcodes ?? [], remarket: c.remarket ?? false });
  readonly price = priceLine;
  readonly delivery = deliveryLine;
  readonly rate = clickRate;

  constructor() {
    // a different campaign: ask for it
    effect(() => { this.id(); untracked(() => void this.page.load()); });
  }

  count(n: number): string { return Number(n || 0).toLocaleString('en-AU'); }
  pill(tone: string): string | null { return tone === 'run' ? 'var(--mint)' : tone === 'booked' ? 'var(--sky)' : tone === 'warn' ? 'var(--sun)' : null; }

  after(said: string): void {
    void this.page.load();
    this.changed.emit(said);
  }
}
