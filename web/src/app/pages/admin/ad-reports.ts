import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AD_REPORT_REASONS } from '@/lib/adOptions';
import { AD_SPOTS, isSpot, sizesFor } from '@/lib/ads';
import { ADS_PAGE, staffDay } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { Site } from '../../core/site';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** One report about an ad, as staff see it (migration 121's ad_complaint_doc()). */
interface AdReport {
  id: number;
  reason: string;
  note: string | null;
  spot: string;
  via: string;
  created_at: string;
  status: string;
  dealt_at: string | null;
  dealt_note: string | null;
  dealt_by: string | null;
  member: { id: string; name: string | null; member: string | null } | null;
}

/** An ad's reports (GET /api/admin/ads/complaints/{id} = admin_ad_complaints()). */
interface AdReports {
  banner: {
    id: number;
    kind: string;
    alt: string;
    spots: string[];
    images: Record<string, string>;
    native: { headline: string; body: string; cta: string; name: string } | null;
    active: boolean;
    runs: boolean;
    campaign_id: number | null;
    ref: string | null;
    name: string | null;
    advertiser: string | null;
    link: string | null;
    /** a large banner's video (migration 146) */
    video: string | null;
  };
  open: AdReport[];
  dealt: AdReport[];
}

const REASONS: Record<string, string> = Object.fromEntries(AD_REPORT_REASONS);

/**
 * An ad's reports (/admin/ads?r=<id>; migration 121), opened from the queue: the ad (what it says, its picture or its
 * video (migration 146), where it goes), each report waiting (what's wrong, what they said, a member's name or someone not logged in, and where they saw
 * it), and dealing with them: it looks fine (it keeps running) or it comes down (switched off now), with what was
 * checked or why, which closes every report waiting. The last 20 dealt with stay beneath.
 */
@Component({
  selector: 'tb-ad-reports',
  imports: [RouterLink, StaffAction, StaffState],
  host: { style: 'display:contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="ad-reports">
      <a class="blue" [routerLink]="[]" [queryParams]="{}" style="font-size:14px;font-weight:700" data-testid="ad-reports-back">{{ w.back }}</a>
      <tb-staff-state [loading]="!page.data() && !page.failed()" [failed]="page.failed()" (again)="page.load()" />
      @if (page.data(); as d) {
        <h2 style="font-size:22px;font-weight:800;margin:0" data-testid="ad-reports-heading">{{ w.heading(adName()) }}</h2>
        <p class="hint" style="margin:0">{{ w.lede }}</p>
        <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start">
          <!-- a video is what people saw first, so it's what staff watch (its banner as the picture before it plays) -->
          @if (d.banner.video) {
            <video [src]="site.adImage(d.banner.video)" [attr.poster]="picture() ? site.adImage(picture()!) : null" controls muted playsinline preload="metadata" [attr.aria-label]="w.watch"
              style="width:320px;max-width:100%;aspect-ratio:16/9;border-radius:12px;border:1px solid var(--line);background:var(--ink)" data-testid="ad-reports-video"></video>
          } @else if (picture(); as p) { <img [src]="site.adImage(p)" alt="" style="width:240px;max-width:100%;border-radius:12px;border:1px solid var(--line)" data-testid="ad-reports-picture" /> }
          <dl class="facts" style="margin:0;flex:1;min-width:240px">
            <dt>{{ w.facts.kind }}</dt><dd>{{ d.banner.kind === 'paid' ? kinds.paid : kinds.ours }}</dd>
            <dt>{{ w.facts.says }}</dt>
            <dd data-testid="ad-reports-says">@if (d.banner.native; as n) {<b>{{ n.headline }}</b> {{ n.body }} ({{ n.cta }})} @else {<span>{{ d.banner.alt }}</span>}</dd>
            <dt>{{ w.facts.spots }}</dt><dd>{{ spotNames() }}</dd>
            @if (d.banner.advertiser) { <dt>{{ w.facts.advertiser }}</dt><dd>{{ d.banner.advertiser }}</dd> }
            @if (d.banner.ref) { <dt>{{ w.facts.booking }}</dt><dd><a class="blue" [routerLink]="[]" [queryParams]="{ c: d.banner.campaign_id }">{{ d.banner.ref }}</a></dd> }
            @if (d.banner.link) { <dt>{{ w.facts.link }}</dt><dd style="word-break:break-all">{{ d.banner.link }}</dd> }
            <dt>{{ w.facts.now }}</dt>
            <dd data-testid="ad-reports-now">{{ !d.banner.active ? w.off : d.banner.runs ? w.running : w.notRunning }}</dd>
          </dl>
        </div>
        <a class="blue" [routerLink]="[]" [queryParams]="{ b: d.banner.id }" fragment="banner" style="font-size:14px;font-weight:700">{{ w.edit }}</a>

        <p style="margin:0;font-weight:800" data-testid="ad-reports-waiting">{{ d.open.length ? w.waiting(d.open.length) : w.none }}</p>
        @if (d.open.length) {
          <div style="overflow-x:auto">
            <table class="table" data-testid="ad-reports-open">
              <thead><tr>@for (h of w.columns; track h) { <th>{{ h }}</th> }</tr></thead>
              <tbody>
                @for (r of d.open; track r.id) {
                  <tr [attr.data-testid]="'ad-report-' + r.id">
                    <td>{{ day(r.created_at) }}</td>
                    <td>{{ reason(r.reason) }}</td>
                    <td style="min-width:200px">{{ r.note || '' }}</td>
                    <td>{{ from(r) }}</td>
                    <td>{{ where(r) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <span class="pill-row" style="align-items:center">
            <tb-staff-action action="ad-complaint" [payload]="{ bannerId: d.banner.id, do: 'fine' }" [label]="w.fine" tone="blue" [confirmText]="w.fineConfirm"
              [field]="{ name: 'note', placeholder: w.fineWhy }" testid="ad-reports-fine" (done)="after($event)" />
            <tb-staff-action action="ad-complaint" [payload]="{ bannerId: d.banner.id, do: 'stop' }" [label]="w.stop" tone="bad" [confirmText]="w.stopConfirm"
              [field]="{ name: 'note', placeholder: w.stopWhy }" testid="ad-reports-stop" (done)="after($event)" />
          </span>
        }

        @if (d.dealt.length) {
          <h3 style="font-size:18px;font-weight:800;margin:8px 0 0">{{ w.dealtTitle }}</h3>
          <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px" data-testid="ad-reports-dealt">
            @for (r of d.dealt; track r.id) {
              <li>{{ reason(r.reason) }} · {{ from(r) }}, {{ day(r.created_at) }}<br /><span class="muted">{{ w.dealtLine(r.status, r.dealt_by || 'Staff', day(r.dealt_at || r.created_at), r.dealt_note || '') }}</span></li>
            }
          </ul>
        }
      }
    </div>
  `,
})
export class AdReportsPanel {
  private readonly api = inject(Api);
  readonly site = inject(Site);
  readonly w = ADS_PAGE.reports;
  readonly kinds = { paid: ADS_PAGE.paidAd, ours: ADS_PAGE.ours };
  readonly id = input.required<number>();
  /** dealt with: the page asks for its ads again, and says what happened */
  readonly changed = output<string>();
  readonly page = staffData(() => firstValueFrom(this.api.get<AdReports>(`/api/admin/ads/complaints/${this.id()}`)));
  readonly adName = computed(() => {
    const b = this.page.data()?.banner;
    return b ? b.name || b.native?.headline || b.alt || ADS_PAGE.bannerName(b.id) : '';
  });
  /** the picture it shows first (a native ad's own, else the biggest of its spots' sizes) */
  readonly picture = computed(() => {
    const b = this.page.data()?.banner;
    if (!b) return null;
    if (b.native) return b.images['702x367'] ?? null;
    return b.images[sizesFor(b.spots.filter(isSpot))[0]] ?? Object.values(b.images)[0] ?? null;
  });
  readonly spotNames = computed(() => (this.page.data()?.banner.spots ?? []).map((s) => (isSpot(s) ? AD_SPOTS[s].label : s)).join(', '));
  readonly day = (d: string) => staffDay(d);

  constructor() {
    // a different ad: ask for it
    effect(() => { this.id(); untracked(() => void this.page.load()); });
  }

  reason(key: string): string { return REASONS[key] ?? key; }
  from(r: AdReport): string { return r.member ? r.member.name || r.member.member || r.member.id : this.w.anyone; }
  where(r: AdReport): string {
    const spot = isSpot(r.spot) ? AD_SPOTS[r.spot].label : r.spot;
    return `${spot}, ${this.w.via[r.via] ?? r.via}`;
  }

  after(said: unknown): void {
    void this.page.load();
    const note = (said as { note?: unknown } | null)?.note;
    this.changed.emit(typeof note === 'string' ? note : '');
  }
}
