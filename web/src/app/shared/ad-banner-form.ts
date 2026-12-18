import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AD_CHECKS, AD_SIZES, AD_SPOTS, AD_SPOT_KEYS, NEVER_RUN, bannerProblem, brisbaneDate, isSpot, sizeText, sizesFor, type AdSize } from '@/lib/ads';
import { ADS_PAGE } from '@/lib/staffWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Site } from '../core/site';

/** A banner as Admin → Ads has it (GET /api/admin/ads): the public row, with its private details. */
export interface StaffBanner {
  id: number; kind: 'paid' | 'ours'; alt: string; spots: string[]; images: Record<string, string>; external: boolean;
  starts_at: string; ends_at: string | null; active: boolean; created_at: string;
  ad_banner_private: { name: string; advertiser: string | null; link: string; deal: string | null; note: string | null; checks: string[]; checked_at: string | null } | null;
}

interface BannerFields {
  kind: 'paid' | 'ours'; name: string; advertiser: string; link: string; alt: string; spots: string[]; images: Record<string, string>;
  starts: string; ends: string; deal: string; note: string; checks: string[]; active: boolean;
}

/**
 * A banner (the first website's BannerForm): a paid ad or one of our own, an image for every size its spots need
 * (POST /api/admin/ad-image: exactly that size or twice it, cleaned of everything but the picture), the link, what it
 * says for screen readers, its dates, the deal, and the checks staff make before it runs. Saved through the server
 * (ad-save), which checks it all again; a new picture is a new ad, so its checks are made again.
 */
@Component({
  selector: 'tb-ad-banner-form',
  host: { style: 'display:contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" id="banner" style="display:flex;flex-direction:column;gap:16px" data-testid="banner-form">
      <h2 style="font-size:22px;font-weight:800">{{ banner() ? w.edit(banner()!.ad_banner_private?.name || 'banner ' + banner()!.id) : w.add }}</h2>
      <div class="segfull" role="group" [attr.aria-label]="w.kindLabel">
        @for (k of w.kinds; track k[0]) { <button type="button" [class]="f().kind === k[0] ? 'on' : ''" (click)="set('kind', $any(k[0]))" [attr.data-testid]="'banner-kind-' + k[0]">{{ k[1] }}</button> }
      </div>
      <p class="hint" style="margin:0">{{ f().kind === 'paid' ? w.paidHint : w.oursHint }}</p>
      <div class="grid2">
        <label class="field"><span>{{ w.name }}</span><input class="input" [value]="f().name" (input)="set('name', $any($event.target).value)" [placeholder]="w.namePlaceholder" data-testid="banner-name" /></label>
        @if (f().kind === 'paid') {
          <label class="field"><span>{{ w.advertiser }}</span><input class="input" [value]="f().advertiser" (input)="set('advertiser', $any($event.target).value)" [placeholder]="w.advertiserPlaceholder" data-testid="banner-advertiser" /></label>
        } @else { <span></span> }
        <label class="field"><span>{{ w.link }}</span><input class="input" [value]="f().link" (input)="set('link', $any($event.target).value)" [placeholder]="w.linkPlaceholder" data-testid="banner-link" /></label>
        <label class="field"><span>{{ w.alt }}</span><input class="input" maxlength="140" [value]="f().alt" (input)="set('alt', $any($event.target).value)" [placeholder]="w.altPlaceholder" data-testid="banner-alt" /></label>
      </div>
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
      @if (need().length) {
        <div class="field"><span>{{ w.images }}</span>
          <p class="hint" style="margin:0">{{ w.imagesHint }}</p>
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
      <div class="grid2">
        <label class="field"><span>{{ w.starts }}</span><input class="input" type="date" [value]="f().starts" (input)="set('starts', $any($event.target).value)" data-testid="banner-starts" /></label>
        <label class="field"><span>{{ w.ends }}</span><input class="input" type="date" [value]="f().ends" [attr.min]="f().starts || null" (input)="set('ends', $any($event.target).value)" data-testid="banner-ends" /></label>
        <label class="field"><span>{{ w.deal }}</span><input class="input" [value]="f().deal" (input)="set('deal', $any($event.target).value)" [placeholder]="w.dealPlaceholder" data-testid="banner-deal" /></label>
        <label class="field"><span>{{ w.note }}</span><input class="input" [value]="f().note" (input)="set('note', $any($event.target).value)" data-testid="banner-note" /></label>
      </div>
      <div class="field"><span>{{ w.checks }}</span>
        <div style="display:flex;flex-direction:column;gap:8px">
          @for (c of checks; track c[0]) {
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
  readonly checks = AD_CHECKS;
  readonly never = NEVER_RUN;
  readonly text = sizeText;
  readonly min = Math.min;
  /** the banner being changed, or null for a new one */
  readonly banner = input<StaffBanner | null>(null);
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

  ngOnInit(): void {
    const b = this.banner();
    if (!b) return;
    const p = b.ad_banner_private;
    this.f.set({
      kind: b.kind, name: p?.name ?? '', advertiser: p?.advertiser ?? '', link: p?.link ?? '', alt: b.alt ?? '', spots: [...(b.spots ?? [])],
      images: { ...(b.images ?? {}) }, starts: brisbaneDate(b.starts_at), ends: b.ends_at ? brisbaneDate(b.ends_at) : '',
      deal: p?.deal ?? '', note: p?.note ?? '', checks: [...(p?.checks ?? [])], active: b.active,
    });
  }

  private blank(): BannerFields {
    return { kind: 'paid', name: '', advertiser: '', link: '', alt: '', spots: [], images: {}, starts: brisbaneDate(new Date().toISOString()), ends: '', deal: '', note: '', checks: [], active: true };
  }

  sizesOf(spot: (typeof AD_SPOT_KEYS)[number]): string { return sizesFor([spot]).map(sizeText).join(', '); }

  set<K extends keyof BannerFields>(k: K, v: BannerFields[K]): void { this.f.update((x) => ({ ...x, [k]: v })); }

  toggle(k: 'spots' | 'checks', v: string): void {
    this.f.update((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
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
    const problem = bannerProblem(f);
    if (problem) { this.said.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    this.said.set(null);
    const b = this.banner();
    try {
      await firstValueFrom(this.api.post('/api/admin/ad-save', { bannerId: b?.id, ...f }));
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
