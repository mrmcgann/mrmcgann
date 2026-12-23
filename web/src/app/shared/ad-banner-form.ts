import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  AD_CHECKS, AD_NATIVE_CHECKS, AD_SIZES, AD_SPOTS, AD_SPOT_KEYS, NATIVE_CTAS, NATIVE_LOGO, NATIVE_MAX, NATIVE_SIZE, NEVER_RUN, bannerProblem, brisbaneDate, isSpot,
  nativeCopy, nativeLength, sizeText, sizesFor, type AdSize, type NativeCopy,
} from '@/lib/ads';
import { boughtLine, brisbaneToday, campaignState, type CampaignRow } from '@/lib/adCampaigns';
import { ADS_PAGE, staffDay } from '@/lib/staffWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Site } from '../core/site';
import { NativeAd } from './native-ad';

/** A banner as Admin → Ads has it (GET /api/admin/ads): the public row, with its private details. */
export interface StaffBanner {
  id: number; kind: 'paid' | 'ours'; alt: string; spots: string[]; images: Record<string, string>; external: boolean;
  starts_at: string; ends_at: string | null; active: boolean; created_at: string; campaign_id: number | null;
  /** a native ad's words (migration 120) */
  native?: NativeCopy | null;
  ad_banner_private: { name: string; advertiser: string | null; link: string; deal: string | null; note: string | null; checks: string[]; checked_at: string | null } | null;
}

interface BannerFields {
  kind: 'paid' | 'ours'; name: string; advertiser: string; link: string; alt: string; spots: string[]; images: Record<string, string>;
  starts: string; ends: string; deal: string; note: string; checks: string[]; active: boolean; campaign: number | null;
  /** a native ad's words, as staff type them */
  native: NativeCopy;
}

const NO_WORDS: NativeCopy = { headline: '', body: '', cta: '', name: '' };

/**
 * A banner (the first website's BannerForm): a paid ad in its campaign (migration 118: the campaign's spot, on its dates,
 * three running at most; one booked before campaigns keeps its own spots and dates) or one of our own, an image for every size its spots need
 * (POST /api/admin/ad-image: exactly that size or twice it, cleaned of everything but the picture), the link, what it
 * says for screen readers, its dates, the deal, and the checks staff make before it runs. Saved through the server
 * (ad-save), which checks it all again; a new picture is a new ad, so its checks are made again. A native ad (migration
 * 120) is one in the native spot alone: its words (Trade Me's limits, counted as they're typed), its picture and logo,
 * and a preview of it among the listings; its own check is made too.
 */
@Component({
  selector: 'tb-ad-banner-form',
  imports: [NativeAd],
  host: { style: 'display:contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" id="banner" style="display:flex;flex-direction:column;gap:16px" data-testid="banner-form">
      <h2 style="font-size:22px;font-weight:800">{{ banner() ? w.edit(banner()!.ad_banner_private?.name || 'banner ' + banner()!.id) : w.add }}</h2>
      <div class="segfull" role="group" [attr.aria-label]="w.kindLabel">
        @for (k of w.kinds; track k[0]) { <button type="button" [class]="f().kind === k[0] ? 'on' : ''" (click)="set('kind', $any(k[0]))" [attr.data-testid]="'banner-kind-' + k[0]">{{ k[1] }}</button> }
      </div>
      <p class="hint" style="margin:0">{{ f().kind === 'paid' ? w.paidHint : w.oursHint }}</p>
      @if (f().kind === 'paid' && !legacy()) {
        <label class="field"><span>{{ w.campaign }}</span>
          <select class="input" [value]="f().campaign ?? ''" (change)="pickCampaign($any($event.target).value)" data-testid="banner-campaign">
            <option value="">{{ w.campaignPick }}</option>
            @for (c of open(); track c.id) { <option [value]="c.id" [selected]="c.id === f().campaign">{{ c.ref }}: {{ c.advertiser }}, {{ bought(c) }}</option> }
          </select>
        </label>
        @if (chosen(); as c) {
          <p class="hint" style="margin:0" data-testid="banner-campaign-line">{{ bought(c) }} · {{ day(c.starts_on) }} to {{ day(c.ends_on) }}</p>
        } @else if (!open().length) {
          <p class="hint" style="margin:0" data-testid="banner-no-campaigns">{{ w.noCampaigns }}</p>
        }
      } @else if (f().kind === 'paid') {
        <p class="hint" style="margin:0" data-testid="banner-legacy">{{ w.legacy }}</p>
      }
      <div class="grid2">
        <label class="field"><span>{{ w.name }}</span><input class="input" [value]="f().name" (input)="set('name', $any($event.target).value)" [placeholder]="w.namePlaceholder" data-testid="banner-name" /></label>
        @if (f().kind === 'paid') {
          <label class="field"><span>{{ w.advertiser }}</span><input class="input" [value]="f().advertiser" (input)="set('advertiser', $any($event.target).value)" [placeholder]="w.advertiserPlaceholder" data-testid="banner-advertiser" /></label>
        } @else { <span></span> }
        <label class="field"><span>{{ w.link }}</span><input class="input" [value]="f().link" (input)="set('link', $any($event.target).value)" [placeholder]="w.linkPlaceholder" data-testid="banner-link" /></label>
        @if (!native()) {
          <label class="field"><span>{{ w.alt }}</span><input class="input" maxlength="140" [value]="f().alt" (input)="set('alt', $any($event.target).value)" [placeholder]="w.altPlaceholder" data-testid="banner-alt" /></label>
        }
      </div>
      @if (native()) {
        <div class="field" data-testid="banner-native"><span>{{ w.nativeTitle }}</span>
          <p class="hint" style="margin:0">{{ w.nativeHint }}</p>
          <div class="grid2">
            @for (k of nativeFields; track k[0]) {
              <label class="field"><span>{{ k[1] }} <small class="muted">{{ w.count(len(f().native[k[0]]), max[k[0]]) }}</small></span>
                <input class="input" [attr.maxlength]="max[k[0]] * 2" [value]="f().native[k[0]]" (input)="setNative(k[0], $any($event.target).value)" [placeholder]="k[2]"
                  [attr.list]="k[0] === 'cta' ? 'native-ctas' : null" [attr.data-testid]="'banner-native-' + k[0]" />
              </label>
            }
          </div>
          <datalist id="native-ctas">@for (c of ctas; track c) { <option [value]="c"></option> }</datalist>
        </div>
      }
      @if (!inCampaign()) {
      <div class="field"><span>{{ w.spots }}</span>
        <div class="ad-pick">
          @for (s of spotKeys; track s) {
            <label [class]="f().spots.includes(s) ? 'on' : ''">
              <input type="checkbox" [checked]="f().spots.includes(s)" (change)="toggle('spots', s)" [attr.data-testid]="'banner-spot-' + s" />
              <span><b>{{ spots[s].label }}</b><span class="muted">{{ sizesOf(s) }}</span></span>
            </label>
          }
        </div>
      </div>
      }
      @if (need().length) {
        <div class="field"><span>{{ w.images }}</span>
          <p class="hint" style="margin:0">{{ native() ? w.nativeImagesHint : w.imagesHint }}</p>
          <div class="ad-imgs">
            @for (size of need(); track size) {
              <div class="ad-img">
                <div class="ad-img-pre" [style.aspect-ratio]="sizes[size].w + ' / ' + sizes[size].h" [style.max-width.px]="min(sizes[size].w, 420)">
                  @if (f().images[size]; as path) { <img [src]="site.adImage(path)" alt="" /> } @else { <span>{{ text(size) }}</span> }
                </div>
                <label class="btn btn-soft" style="height:40px;font-size:14px;padding:0 16px;cursor:pointer">
                  {{ uploading() === size ? w.uploading : f().images[size] ? w.replace(text(size)) : w.upload(text(size)) }}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only" (change)="upload(size, $event)" [attr.data-testid]="'banner-image-' + size" />
                </label>
                <span class="muted" style="font-size:13px">{{ sizes[size].name }}</span>
              </div>
            }
          </div>
        </div>
      }
      @if (native()) {
        <div class="field" data-testid="banner-native-preview"><span>{{ w.preview }}</span>
          <div style="max-width:720px"><tb-native-ad [preview]="preview()" /></div>
        </div>
      }
      <div class="grid2">
        @if (!inCampaign()) {
          <label class="field"><span>{{ w.starts }}</span><input class="input" type="date" [value]="f().starts" (input)="set('starts', $any($event.target).value)" data-testid="banner-starts" /></label>
          <label class="field"><span>{{ w.ends }}</span><input class="input" type="date" [value]="f().ends" [attr.min]="f().starts || null" (input)="set('ends', $any($event.target).value)" data-testid="banner-ends" /></label>
          <label class="field"><span>{{ w.deal }}</span><input class="input" [value]="f().deal" (input)="set('deal', $any($event.target).value)" [placeholder]="w.dealPlaceholder" data-testid="banner-deal" /></label>
        }
        <label class="field"><span>{{ w.note }}</span><input class="input" [value]="f().note" (input)="set('note', $any($event.target).value)" data-testid="banner-note" /></label>
      </div>
      <div class="field"><span>{{ w.checks }}</span>
        <div style="display:flex;flex-direction:column;gap:8px">
          @for (c of checks(); track c[0]) {
            <label class="checkrow" style="align-items:flex-start;font-weight:500;font-size:14px;line-height:1.45">
              <input type="checkbox" [checked]="f().checks.includes(c[0])" (change)="toggle('checks', c[0])" style="margin-top:1px;flex:none" [attr.data-testid]="'banner-check-' + c[0]" /><span>{{ c[1] }}</span>
            </label>
          }
        </div>
        <p class="hint" style="margin:0">{{ w.never(never) }}</p>
      </div>
      <label class="checkrow"><input type="checkbox" [checked]="f().active" (change)="set('active', $any($event.target).checked)" data-testid="banner-active" />{{ w.run }}</label>
      <span class="pill-row" style="align-items:center">
        <button type="button" class="btn btn-dark" style="height:46px" [disabled]="busy() || !!uploading()" (click)="save()" data-testid="banner-save">{{ busy() ? w.saving : banner() ? w.save : w.addIt }}</button>
        @if (banner()) { <button type="button" class="linkbtn" (click)="closed.emit()">{{ w.cancel }}</button> }
        @if (said(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status" data-testid="banner-said">{{ s.text }}</span> }
      </span>
    </div>
  `,
})
export class AdBannerForm implements OnInit {
  private readonly api = inject(Api);
  readonly site = inject(Site);
  readonly w = ADS_PAGE.form;
  readonly spotKeys = AD_SPOT_KEYS;
  readonly spots = AD_SPOTS;
  readonly sizes = AD_SIZES;
  /** every banner's checks, and a native ad's own */
  readonly checks = computed(() => (this.native() ? [...AD_CHECKS, ...AD_NATIVE_CHECKS] : AD_CHECKS));
  readonly max = NATIVE_MAX;
  readonly ctas = NATIVE_CTAS;
  readonly len = nativeLength;
  readonly nativeFields: ['headline' | 'body' | 'cta' | 'name', string, string][] = [
    ['headline', ADS_PAGE.form.headline, ADS_PAGE.form.headlinePlaceholder], ['body', ADS_PAGE.form.body, ADS_PAGE.form.bodyPlaceholder],
    ['cta', ADS_PAGE.form.cta, ADS_PAGE.form.ctaPlaceholder], ['name', ADS_PAGE.form.sponsor, ADS_PAGE.form.sponsorPlaceholder],
  ];
  readonly never = NEVER_RUN;
  readonly text = sizeText;
  readonly min = Math.min;
  /** the banner being changed, or null for a new one */
  readonly banner = input<StaffBanner | null>(null);
  /** every campaign (GET /api/admin/ads), to choose a paid ad's from */
  readonly campaigns = input<CampaignRow[]>([]);
  /** a new paid ad's campaign, chosen already (from its campaign's page) */
  readonly campaignId = input<number | null>(null);
  readonly day = staffDay;
  readonly bought = boughtLine;
  /** saved: the page loads its banners again */
  readonly saved = output<void>();
  /** the edit was put away */
  readonly closed = output<void>();
  readonly f = signal<BannerFields>(this.blank());
  readonly uploading = signal<string | null>(null);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  /** a picture for every size the ticked spots show */
  readonly need = computed(() => sizesFor(this.f().spots.filter(isSpot)));
  /** a native ad among the listings (migration 120): its words, picture and logo, and how it looks */
  readonly native = computed(() => this.f().spots.includes('native'));
  readonly preview = computed(() => {
    const f = this.f(), pic = f.images[NATIVE_SIZE], logo = f.images[NATIVE_LOGO];
    const c = nativeCopy(f.native) ?? NO_WORDS;
    return {
      kind: f.kind, picture: pic ? this.site.adImage(pic) : null, logo: logo ? this.site.adImage(logo) : null,
      copy: { headline: c.headline || this.w.headlinePlaceholder, body: c.body || this.w.bodyPlaceholder, cta: c.cta || this.w.ctaPlaceholder, name: c.name || this.w.sponsorPlaceholder },
    };
  });
  /** the campaigns a paid ad can go in: booked or paused, not finished (its own, whatever it is now) */
  readonly open = computed(() => this.campaigns().filter((c) => c.id === this.f().campaign
    || (c.status !== 'cancelled' && c.ends_on >= brisbaneToday() && campaignState(c).label !== 'Delivered')));
  readonly chosen = computed(() => this.campaigns().find((c) => c.id === this.f().campaign) ?? null);
  /** a paid ad from before campaigns, being changed: it keeps its own spots and dates */
  readonly legacy = computed(() => !!this.banner() && this.f().kind === 'paid' && !this.banner()!.campaign_id);
  /** its spots and dates are its campaign's */
  readonly inCampaign = computed(() => this.f().kind === 'paid' && !this.legacy() && this.f().campaign !== null);

  ngOnInit(): void {
    const b = this.banner();
    if (!b) {
      if (this.campaignId()) this.pickCampaign(String(this.campaignId()));
      return;
    }
    const p = b.ad_banner_private;
    this.f.set({
      kind: b.kind, name: p?.name ?? '', advertiser: p?.advertiser ?? '', link: p?.link ?? '', alt: b.alt ?? '', spots: [...(b.spots ?? [])],
      images: { ...(b.images ?? {}) }, starts: brisbaneDate(b.starts_at), ends: b.ends_at ? brisbaneDate(b.ends_at) : '',
      deal: p?.deal ?? '', note: p?.note ?? '', checks: [...(p?.checks ?? [])], active: b.active, campaign: b.campaign_id ?? null,
      native: { ...NO_WORDS, ...(b.native ?? {}) },
    });
  }

  private blank(): BannerFields {
    return { kind: 'paid', name: '', advertiser: '', link: '', alt: '', spots: [], images: {}, starts: brisbaneDate(new Date().toISOString()), ends: '', deal: '', note: '', checks: [], active: true, campaign: null, native: { ...NO_WORDS } };
  }

  /** a paid ad's campaign: its spot and advertiser come with it (a native ad's name too, when it fits) */
  pickCampaign(id: string): void {
    const c = this.campaigns().find((x) => String(x.id) === id) ?? null;
    this.f.update((x) => {
      if (!c) return { ...x, campaign: null, spots: [] };
      const advertiser = x.advertiser.trim() ? x.advertiser : c.advertiser;
      const name = x.native.name.trim() || (nativeLength(advertiser.trim()) <= NATIVE_MAX.name ? advertiser.trim() : '');
      return { ...x, campaign: c.id, spots: [c.spot], advertiser, native: { ...x.native, name } };
    });
  }

  /** a native ad's words, as they're typed */
  setNative(k: keyof NativeCopy, v: string): void { this.f.update((x) => ({ ...x, native: { ...x.native, [k]: v } })); }

  sizesOf(spot: (typeof AD_SPOT_KEYS)[number]): string { return sizesFor([spot]).map(sizeText).join(', '); }

  set<K extends keyof BannerFields>(k: K, v: BannerFields[K]): void { this.f.update((x) => ({ ...x, [k]: v })); }

  toggle(k: 'spots' | 'checks', v: string): void {
    this.f.update((x) => {
      const on = !x[k].includes(v);
      // a native ad goes among the listings on its own: ticking it (or a banner spot) leaves the other kind
      if (k === 'spots' && on) return { ...x, spots: v === 'native' ? ['native'] : [...x.spots.filter((y) => y !== 'native'), v] };
      return { ...x, [k]: on ? [...x[k], v] : x[k].filter((y) => y !== v) };
    });
  }

  async upload(size: AdSize, e: Event): Promise<void> {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    this.uploading.set(size);
    this.said.set(null);
    const fd = new FormData();
    fd.set('size', size);
    fd.set('file', file);
    try {
      const d = await firstValueFrom(this.api.post<{ path: string }>('/api/admin/ad-image', fd));
      // a new picture is a new ad: the checks are made again
      this.f.update((x) => ({ ...x, images: { ...x.images, [size]: d.path }, checks: [] }));
    } catch (err) {
      this.said.set({ ok: false, text: errorText(err, this.w.uploadFailed) });
    } finally {
      this.uploading.set(null);
    }
  }

  async save(): Promise<void> {
    const f = this.f();
    if (f.kind === 'paid' && !this.legacy() && f.campaign === null) { this.said.set({ ok: false, text: this.open().length ? `${this.w.campaignPick}.` : this.w.noCampaigns }); return; }
    const problem = bannerProblem({ ...f, native: this.native() ? nativeCopy(f.native) : null });
    if (problem) { this.said.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    this.said.set(null);
    const b = this.banner();
    try {
      await firstValueFrom(this.api.post('/api/admin/ad-save', { bannerId: b?.id, campaignId: f.kind === 'paid' ? f.campaign : null, ...f, native: this.native() ? f.native : null }));
      this.said.set({ ok: true, text: b ? this.w.saved : f.active ? this.w.added : this.w.addedOff });
      if (!b) this.f.set({ ...this.blank(), kind: f.kind, starts: f.starts });
      this.saved.emit();
    } catch (err) {
      this.said.set({ ok: false, text: errorText(err, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}
