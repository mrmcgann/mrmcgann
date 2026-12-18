import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { AD_SPOTS, AD_SPOT_KEYS, adSettings, bannerStatus, isSpot, sizeText, sizesFor, type AdSettings, type AdSpot } from '@/lib/ads';
import { ADS_PAGE, staffDay } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Site } from '../../core/site';
import { staffData } from '../../core/staff';
import { AdBannerForm, type StaffBanner } from '../../shared/ad-banner-form';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

interface AdsData { settings: unknown; banners: StaffBanner[]; totals: Record<string, { views: number; clicks: number }> }

/**
 * Ads (/admin/ads = GET /api/admin/ads; migration 43): which spots are on and show the "Ad space" card (settings
 * "ads"), the banners in them with their last 30 days, editing one (?b=<id>), stopping one, and adding one. Private
 * placements only: no ad network, no outside scripts, no cookies.
 */
@Component({
  selector: 'tb-admin-ads',
  imports: [RouterLink, AdBannerForm, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede[0] }}<a class="blue" routerLink="/advertise">{{ w.lede[1] }}</a>{{ w.lede[2] }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="ads-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="ad-spots">
        <h2 style="font-size:22px;font-weight:800">{{ s.title }}</h2>
        <p class="hint" style="margin:0">{{ s.note }}</p>
        <div style="overflow-x:auto">
          <table class="table">
            <thead><tr>@for (c of s.columns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>
              @for (k of spotKeys; track k) {
                <tr>
                  <td style="min-width:240px"><b>{{ spots[k].label }}</b><br /><span class="muted" style="font-size:13px">{{ spots[k].where }}</span></td>
                  <td style="white-space:nowrap">{{ sizesOf(k) }}</td>
                  <td><input type="checkbox" [checked]="form().spots[k]" (change)="flip('spots', k)" [attr.aria-label]="s.on(spots[k].label)" [attr.data-testid]="'spot-' + k" /></td>
                  <td><input type="checkbox" [checked]="form().placeholder[k]" [disabled]="!form().spots[k]" (change)="flip('placeholder', k)" [attr.aria-label]="s.card(spots[k].label)" [attr.data-testid]="'spot-card-' + k" /></td>
                  <td>{{ running()[k] || s.none }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <label class="field" style="max-width:420px">
          <span>{{ s.contact }}</span>
          <input class="input" type="email" [value]="form().contact" [placeholder]="s.contactHint" (input)="setContact($any($event.target).value)" data-testid="ad-contact" />
        </label>
        <span class="pill-row" style="align-items:center">
          <button type="button" class="btn btn-dark" style="height:44px" [disabled]="saving()" (click)="saveSpots()" data-testid="spots-save">{{ saving() ? s.saving : s.save }}</button>
          @if (spotsSaid(); as m) { <span [class]="m.ok ? 'hint' : 'errmsg'" role="status">{{ m.text }}</span> }
        </span>
      </div>

      <!-- one form per banner, so opening another starts from that one -->
      @for (b of editingRow(); track b.id) { <tb-ad-banner-form [banner]="b" (saved)="edited()" (closed)="closeEdit()" /> }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="ad-banners">
        <h2 style="font-size:22px;font-weight:800">{{ w.banners }}</h2>
        <p class="hint" style="margin:0">{{ w.bannersNote }}</p>
        @if (d.banners.length) {
          <div style="overflow-x:auto">
            <table class="table">
              <thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}</th> }</tr></thead>
              <tbody>
                @for (x of d.banners; track x.id) {
                  <tr [attr.data-testid]="'banner-' + x.id">
                    <td style="min-width:260px">
                      <span style="display:flex;gap:12px;align-items:center">
                        @if (thumb(x); as t) { <img [src]="site.adImage(t)" alt="" style="width:96px;height:48px;object-fit:cover;border-radius:8px;border:1px solid var(--line)" /> }
                        <span><b>{{ x.ad_banner_private?.name || w.bannerName(x.id) }}</b><br /><span class="muted">{{ who(x) }}</span></span>
                      </span>
                    </td>
                    <td>{{ spotNames(x) }}</td>
                    <td>{{ w.dates(day(x.starts_at), x.ends_at ? day(x.ends_at) : null) }}</td>
                    <td><span class="status-pill" [style.background]="pill(status(x))" [attr.data-testid]="'banner-status-' + x.id">{{ status(x) }}</span></td>
                    <td>{{ stats(d, x.id) }}</td>
                    <td style="white-space:nowrap">
                      <a class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px;margin-right:6px" [routerLink]="[]" [queryParams]="{ b: x.id }" fragment="banner" [attr.data-testid]="'banner-edit-' + x.id">{{ w.edit }}</a>
                      @if (x.active) { <tb-staff-action action="ad-stop" [payload]="{ bannerId: x.id }" [label]="w.stop" tone="bad" [confirmText]="w.stopConfirm" [testid]="'banner-stop-' + x.id" (done)="after(w.stopped)" /> }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <span class="muted">{{ w.none }}</span>
        }
      </div>

      @if (!editing()) { <tb-ad-banner-form (saved)="page.load()" /> }
    }
  `,
})
export class AdminAdsPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly site = inject(Site);
  readonly w = ADS_PAGE;
  readonly s = ADS_PAGE.spots;
  readonly spots = AD_SPOTS;
  readonly spotKeys = AD_SPOT_KEYS;
  readonly day = staffDay;
  readonly page = staffData(() => firstValueFrom(this.api.get<AdsData>('/api/admin/ads')));
  /** the banner being edited (?b=<id>) */
  private readonly asked = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('b'))), { initialValue: null });
  readonly editing = computed(() => {
    const b = this.asked();
    return b ? this.page.data()?.banners.find((x) => String(x.id) === b) ?? null : null;
  });
  readonly editingRow = computed(() => { const b = this.editing(); return b ? [b] : []; });
  readonly form = signal<AdSettings>(adSettings(null));
  readonly saving = signal(false);
  readonly spotsSaid = signal<{ ok: boolean; text: string } | null>(null);
  readonly notice = signal<string | null>(null);
  /** how many banners are running in each spot now */
  readonly running = computed(() => {
    const banners = this.page.data()?.banners ?? [];
    const now = Date.now();
    return Object.fromEntries(AD_SPOT_KEYS.map((k) => [k, banners.filter((x) => x.spots.includes(k) && this.status(x, now) === 'Running').length])) as Record<AdSpot, number>;
  });

  constructor() {
    privatePage(`${ADS_PAGE.title} · Admin`);
    // the spots form starts from what's saved
    effect(() => {
      const d = this.page.data();
      if (d) this.form.set(adSettings(d.settings));
    });
    void this.page.load();
  }

  sizesOf(spot: AdSpot): string { return sizesFor([spot]).map(sizeText).join(', '); }
  spotNames(x: StaffBanner): string { return x.spots.filter(isSpot).map((k) => AD_SPOTS[k].label).join(', '); }
  thumb(x: StaffBanner): string | null { return x.images[sizesFor(x.spots.filter(isSpot))[0]] ?? null; }
  status(x: StaffBanner, now = Date.now()): string { return bannerStatus({ ...x, checked: !!x.ad_banner_private?.checked_at }, now); }
  pill(status: string): string | null { return status === 'Running' ? 'var(--mint)' : status === 'Booked' ? 'var(--sky)' : null; }

  who(x: StaffBanner): string {
    const p = x.ad_banner_private;
    return `${x.kind === 'paid' ? p?.advertiser || this.w.paidAd : this.w.ours}${p?.deal ? ` · ${p.deal}` : ''}`;
  }

  stats(d: AdsData, id: number): string {
    const t = d.totals[String(id)] ?? { views: 0, clicks: 0 };
    return this.w.stats(Number(t.views) || 0, Number(t.clicks) || 0);
  }

  flip(key: 'spots' | 'placeholder', spot: AdSpot): void {
    this.form.update((v) => ({ ...v, [key]: { ...v[key], [spot]: !v[key][spot] } }));
  }

  setContact(contact: string): void { this.form.update((v) => ({ ...v, contact })); }

  async saveSpots(): Promise<void> {
    this.saving.set(true);
    this.spotsSaid.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/settings', { key: 'ads', value: this.form() }));
      this.spotsSaid.set({ ok: true, text: this.s.saved });
      void this.page.load();
    } catch (e) {
      this.spotsSaid.set({ ok: false, text: errorText(e, this.s.failed) });
    } finally {
      this.saving.set(false);
    }
  }

  after(said: string): void {
    this.notice.set(said);
    void this.page.load();
  }

  /** a banner's changes were saved: back to the list */
  edited(): void {
    this.notice.set(this.w.form.saved);
    this.closeEdit();
    void this.page.load();
  }

  closeEdit(): void { void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true }); }
}
