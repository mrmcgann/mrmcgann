import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SPINS_PAGE, spinLine, type DealerSpin, type DealerSpins, type SpinListing } from '@/lib/spins';
import { INSIDES_PAGE, insideLine, type DealerInside } from '@/lib/insides';
import { BLUR_PAGE } from '@/lib/spinBlur';
import { SPOTS_PAGE } from '@/lib/spinSpots';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { InsideView } from '../../shared/inside-view';
import { SpinView } from '../../shared/spin-view';
import { DealerData } from './data';
import { InsideMaker } from './inside-maker';
import type { BlurSource } from './spin-blur';
import { SpinBlurPanel, type BlurSaved } from './spin-blur-panel';
import { SpinMaker } from './spin-maker';
import { SpinSpotsEditor } from './spin-spots';
import { Photo } from '../../shared/photo';

/** A spin being blurred: its listing, its own pictures, its size and which way it turns. */
interface Blurring { listing: SpinListing; sources: BlurSource[]; width: number; height: number; reverse: boolean; fromMaker: boolean }

/**
 * 360° spins (/dealer/spins; migration 88, the reference site's 360° spins): the business's open listings (drafts, and
 * those live or about to be, but not parts), each with its spin or none. A spin is made from a walk-around video or
 * photos (SpinMaker), looked at, turned the other way round, made again or taken off (asked on the page). Each can also
 * have a 360° photo of the inside (migration 136, the interior spin: InsideMaker), shown in its spin once it
 * has one: looked round, turned to start facing the front, taken again or off. With a dealer package while the store is
 * on show; for everyone on its team, as each of the reference site's roles with the app can. Hotspots (migration 144) mark its
 * features and its wear or damage on the spin and the inside (SpinSpotsEditor); where the background blur can be made
 * here, a spin's background is blurred (SpinBlurPanel) or the blur taken off, and the owner or a manager chooses whether
 * the business's new spins are blurred.
 */
@Component({
  selector: 'tb-dealer-spins',
  imports: [RouterLink, InsideView, InsideMaker, SpinBlurPanel, SpinView, SpinMaker, SpinSpotsEditor, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sp-rules{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch;color:var(--ink2)}
    .sp-item{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.7fr);align-items:center}
    .sp-parts{display:flex;flex-direction:column;gap:10px;min-width:0}
    .sp-part{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;font-size:14px}
    .sp-has{font-weight:700;color:#0A6B0A}
    .sp-acts{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
    .sp-small{height:40px;padding:0 16px;font-size:14px;flex:none}
    .sp-open{display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:16px;background:var(--panel);margin:4px 0 12px;list-style:none}
    .sp-open .sp-view{max-width:760px;border-radius:14px;overflow:hidden}
    .sp-chip{font-size:12px;font-weight:800;padding:2px 8px;border-radius:10px;background:var(--panel2);align-self:flex-start}
    .sp-blurred{margin-left:8px;font-size:12px;font-weight:800;padding:2px 8px;border-radius:10px;background:var(--panel2);color:var(--ink);white-space:nowrap}
    .sp-setting{display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:16px;background:var(--panel);max-width:760px}
    .sp-setting label{display:flex;gap:12px;align-items:flex-start;cursor:pointer}
    .sp-setting input{width:20px;height:20px;flex:none;margin-top:2px}
    .sp-setting span{display:flex;flex-direction:column;gap:4px}
    @media (max-width:760px){.sp-item,.sp-part{grid-template-columns:minmax(0,1fr)}.sp-acts{justify-content:flex-start}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="sp-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!page()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @let p = page()!;
      <ul class="sp-rules" data-testid="sp-rules">@for (r of w.rules; track r) { <li>{{ r }}</li> }</ul>
      @if (!p.live) {
        <div class="empty" data-testid="sp-not-live"><span>{{ w.notLive }}</span></div>
      } @else if (!p.can) {
        <div class="empty" data-testid="sp-no-package"><span>{{ noPackage() }}</span>@if (owner()) {<a class="btn btn-dark" routerLink="/account/store" data-testid="sp-package-link">{{ w.noPackageOwner }}</a>}</div>
      }
      @if (p.blur?.ready && p.can) {
        <div class="sp-setting" data-testid="sp-blur-setting">
          @if (p.blur!.set) {
            <label><input type="checkbox" [checked]="p.blur!.on" [disabled]="busy()" (change)="setBlur($any($event.target).checked)" data-testid="sp-blur-on" />
              <span><b>{{ bw.setting }}</b><span class="muted">{{ bw.settingHint }}</span></span></label>
          } @else {
            <p style="margin:0" data-testid="sp-blur-team">{{ p.blur!.on ? bw.settingOn : bw.settingOff }} {{ bw.settingTeam }}</p>
          }
        </div>
      }
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="sp-said">{{ s }}</p> }

      @if (making(); as m) {
        <tb-spin-maker [listing]="m" [blurOffer]="p.blur?.ready ? p.blur!.on : null" (saved)="saved(m, $event)" (cancelled)="making.set(null)" />
      } @else if (blurring(); as b) {
        <tb-spin-blur [listing]="b.listing" [sources]="b.sources" [width]="b.width" [height]="b.height" [reverse]="b.reverse" (saved)="blurSaved(b, $event)" (cancelled)="blurCancelled(b)" />
      } @else if (spotting(); as m) {
        <tb-spin-spots [listing]="m" (closed)="spotsClosed(m, $event)" />
      } @else if (insideMaking(); as m) {
        <tb-inside-maker [listing]="m" (saved)="insideSaved(m, $event)" (cancelled)="insideMaking.set(null)" />
      } @else {
        <div class="admin-card dl-card" role="region" [attr.aria-label]="w.title" data-testid="sp-listings">
          @if (!p.listings.length) { <p class="muted" style="margin:0" data-testid="sp-none">{{ w.none }}</p> }
          <ul class="dl-list" style="list-style:none;margin:0;padding:0">
            @for (l of p.listings; track l.id) {
              <li class="dl-item sp-item" [attr.data-testid]="'sp-row-' + l.id">
                <a class="dl-cell" [routerLink]="['/lot', l.id]">
                  @if (l.cover_url) { <img [tbPhoto]="l.cover_url" photoSizes="auto, 72px" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
                  <span class="dl-cell-t"><b>{{ l.title }}</b>
                    @if (l.stock_ref) { <span class="muted">{{ w.stock(l.stock_ref) }}</span> }
                    @if (l.status !== 'live') { <span class="sp-chip">{{ l.status === 'draft' ? w.draft : w.scheduled }}</span> }
                  </span>
                </a>
                <div class="sp-parts">
                  <div class="sp-part">
                    @if (l.spin; as s) {
                      <span><span class="sp-has" [attr.data-testid]="'sp-has-' + l.id">{{ line(s) }}</span>@if (s.blur_key) {<span class="sp-blurred" [attr.data-testid]="'sp-blurred-' + l.id">{{ bw.blurred }}</span>}</span>
                    } @else { <span class="muted">{{ w.noSpin }}</span> }
                    <span class="sp-acts">
                      @if (l.spin) {
                        <button type="button" class="btn btn-soft sp-small" [attr.aria-expanded]="open() === l.id" (click)="toggle(l.id)" [attr.data-testid]="'sp-look-' + l.id">{{ w.look }}</button>
                      }
                      @if (p.can) {
                        <button type="button" class="btn btn-dark sp-small" (click)="make(l)" [attr.data-testid]="'sp-make-' + l.id">{{ l.spin ? w.remake : w.make }}</button>
                      }
                    </span>
                  </div>
                  <div class="sp-part">
                    @if (l.inside; as i) {
                      <span class="sp-has" [attr.data-testid]="'sp-inside-has-' + l.id">{{ iw.part }}: {{ insideText(i) }}</span>
                    } @else {
                      <span class="muted" [attr.data-testid]="'sp-inside-none-' + l.id">{{ iw.none }}</span>
                    }
                    <span class="sp-acts">
                      @if (l.inside) {
                        <button type="button" class="btn btn-soft sp-small" [attr.aria-expanded]="insideOpen() === l.id" (click)="toggleInside(l.id)" [attr.data-testid]="'sp-inside-look-' + l.id">{{ iw.look }}</button>
                      }
                      @if (p.can) {
                        <button type="button" class="btn btn-soft sp-small" (click)="makeInside(l)" [attr.data-testid]="'sp-inside-add-' + l.id">{{ l.inside ? iw.another : iw.add }}</button>
                      }
                    </span>
                  </div>
                  @if (l.spin || l.inside) {
                    <div class="sp-part">
                      <span [class.muted]="!spotCount(l)" [attr.data-testid]="'sp-spots-' + l.id">{{ spotLine(l) }}</span>
                      <span class="sp-acts">
                        @if (p.can || spotCount(l)) {
                          <button type="button" class="btn btn-soft sp-small" (click)="spot(l)" [attr.data-testid]="'sp-spots-open-' + l.id">{{ sw.open(spotCount(l)) }}</button>
                        }
                      </span>
                    </div>
                  }
                </div>
              </li>
              @if (insideOpen() === l.id && l.inside; as i) {
                <li class="sp-open" [attr.data-testid]="'sp-inside-open-' + l.id">
                  @if (!l.spin) { <p class="muted" style="margin:0" [attr.data-testid]="'sp-inside-needs-' + l.id">{{ iw.needsSpin }}</p> }
                  <div class="sp-view">
                    <tb-inside-view [large]="i.urls?.large ?? ''" [small]="i.urls?.small ?? ''" [heading]="i.heading" [title]="l.title" [still]="true" (turned)="facing.set($event)" />
                  </div>
                  @if (insideAsking() === l.id) {
                    <p style="margin:0">{{ iw.removeAsk }}</p>
                    <div class="sp-acts" style="justify-content:flex-start">
                      <button type="button" class="btn btn-dark sp-small" [disabled]="busy()" (click)="removeInside(l)" [attr.data-testid]="'sp-inside-remove-yes-' + l.id">{{ iw.removeYes }}</button>
                      <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" (click)="insideAsking.set(null)">{{ iw.removeNo }}</button>
                    </div>
                  } @else {
                    <div class="sp-acts" style="justify-content:flex-start">
                      <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" [disabled]="busy()" (click)="startHere(l, i)" [attr.data-testid]="'sp-inside-start-' + l.id">{{ iw.startHere }}</button>
                      <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" (click)="insideAsking.set(l.id)" [attr.data-testid]="'sp-inside-remove-' + l.id">{{ iw.remove }}</button>
                    </div>
                  }
                  @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
                </li>
              }
              @if (open() === l.id && l.spin; as s) {
                <li class="sp-open" [attr.data-testid]="'sp-open-' + l.id">
                  <div class="sp-view"><tb-spin-view [urls]="s.urls ?? []" [reverse]="s.reverse" [title]="l.title" [width]="s.width" [height]="s.height" /></div>
                  @if (asking() === l.id) {
                    <p style="margin:0">{{ w.removeAsk }}</p>
                    <div class="sp-acts" style="justify-content:flex-start">
                      <button type="button" class="btn btn-dark sp-small" [disabled]="busy()" (click)="remove(l)" [attr.data-testid]="'sp-remove-yes-' + l.id">{{ w.removeYes }}</button>
                      <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" (click)="asking.set(null)">{{ w.removeNo }}</button>
                    </div>
                  } @else {
                    <div class="sp-acts" style="justify-content:flex-start">
                      <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" [disabled]="busy()" (click)="turn(l, s)" [attr.data-testid]="'sp-turn-' + l.id">{{ w.turn }}</button>
                      @if (s.blur_key) {
                        <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" [disabled]="busy()" (click)="blurOff(l, s)" [attr.data-testid]="'sp-blur-off-' + l.id">{{ bw.off }}</button>
                      } @else if (p.blur?.ready && p.can) {
                        <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" (click)="blur(l, s)" [attr.data-testid]="'sp-blur-' + l.id">{{ bw.blur }}</button>
                      }
                      <button type="button" class="btn btn-soft sp-small" style="background:#FFFFFF" (click)="asking.set(l.id)" [attr.data-testid]="'sp-remove-' + l.id">{{ w.remove }}</button>
                    </div>
                  }
                  @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
                </li>
              }
            }
          </ul>
        </div>
      }
    }
  `,
})
export class DealerSpinsPage {
  private readonly api = inject(Api);
  readonly data = inject(DealerData);
  readonly w = SPINS_PAGE;
  readonly iw = INSIDES_PAGE;
  readonly bw = BLUR_PAGE;
  readonly sw = SPOTS_PAGE;
  /** the spin being blurred, and the listing whose hotspots are being changed */
  readonly blurring = signal<Blurring | null>(null);
  readonly spotting = signal<SpinListing | null>(null);
  readonly page = signal<DealerSpins | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  /** the listing whose spin is open to look at */
  readonly open = signal<number | null>(null);
  /** the listing whose spin they're asked about taking off */
  readonly asking = signal<number | null>(null);
  /** the listing a spin's being made of */
  readonly making = signal<SpinListing | null>(null);
  /** the listing whose inside is open to look round, the one they're asked about taking it off, and the one it's being added to */
  readonly insideOpen = signal<number | null>(null);
  readonly insideAsking = signal<number | null>(null);
  readonly insideMaking = signal<SpinListing | null>(null);
  /** where the inside open to look round is turned to (degrees round from the photo's middle) */
  readonly facing = signal(0);
  readonly owner = computed(() => this.data.access()?.role === 'owner');
  readonly noPackage = computed(() => (this.owner() ? this.w.noPackage : `${this.w.noPackage} ${this.w.noPackageTeam}`));

  constructor() {
    afterNextRender(() => void this.load());
  }

  line(s: DealerSpin): string { return spinLine(s); }

  insideText(i: DealerInside): string { return insideLine(i); }

  spotCount(l: SpinListing): number { return (l.spots?.outside ?? 0) + (l.spots?.inside ?? 0); }

  spotLine(l: SpinListing): string { return this.sw.line(l.spots?.outside ?? 0, l.spots?.inside ?? 0); }

  spot(l: SpinListing): void {
    this.said.set(null);
    this.open.set(null);
    this.insideOpen.set(null);
    this.spotting.set(l);
  }

  spotsClosed(l: SpinListing, counts: { outside: number; inside: number }): void {
    const p = this.page();
    if (p) this.page.set({ ...p, listings: p.listings.map((x) => (x.id === l.id ? { ...x, spots: counts } : x)) });
    this.spotting.set(null);
  }

  /** Whether the business's new spins are blurred (its owner or a manager). */
  async setBlur(on: boolean): Promise<void> {
    const p = this.page();
    if (!p?.blur) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ on: boolean }>('/api/dealer/spins/settings', { blur: on }));
      this.page.set({ ...p, blur: { ...p.blur, on: r.on } });
      this.said.set(r.on ? this.bw.settingOn : this.bw.settingOff);
    } catch (x) {
      this.said.set(null);
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  /** A spin's background blurred from its own pictures (as they were before any blur). */
  blur(l: SpinListing, s: DealerSpin): void {
    this.said.set(null);
    this.open.set(null);
    this.blurring.set({ listing: l, sources: s.plain?.length ? s.plain : s.urls ?? [], width: s.width, height: s.height, reverse: s.reverse, fromMaker: false });
  }

  blurSaved(b: Blurring, saved: BlurSaved): void {
    const s = this.page()?.listings.find((x) => x.id === b.listing.id)?.spin;
    if (s) this.update(b.listing.id, { ...s, blur_key: saved.blur_key, blurred_at: new Date().toISOString(), plain: s.plain?.length ? s.plain : s.urls, urls: saved.urls });
    this.blurring.set(null);
    this.open.set(b.listing.id);
    this.said.set(this.bw.saved);
    void this.load();
  }

  blurCancelled(b: Blurring): void {
    this.blurring.set(null);
    if (b.fromMaker) { this.open.set(b.listing.id); this.said.set(this.w.saved); }
  }

  async blurOff(l: SpinListing, s: DealerSpin): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post(`/api/dealer/spins/${l.id}`, { op: 'blur-off' }));
      this.update(l.id, { ...s, blur_key: null, blurred_at: null, urls: s.plain?.length ? s.plain : s.urls, plain: undefined });
      this.said.set(this.bw.offDone);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.page.set(await firstValueFrom(this.api.get<DealerSpins>('/api/dealer/spins')));
    } catch {
      this.failed.set(true);
    }
  }

  toggle(id: number): void {
    this.open.set(this.open() === id ? null : id);
    this.insideOpen.set(null);
    this.asking.set(null);
    this.error.set(null);
  }

  make(l: SpinListing): void {
    this.said.set(null);
    this.open.set(null);
    this.insideOpen.set(null);
    this.making.set(l);
  }

  toggleInside(id: number): void {
    const l = this.page()?.listings.find((x) => x.id === id);
    this.insideOpen.set(this.insideOpen() === id ? null : id);
    this.open.set(null);
    this.insideAsking.set(null);
    this.error.set(null);
    this.facing.set(l?.inside?.heading ?? 0);
  }

  makeInside(l: SpinListing): void {
    this.said.set(null);
    this.open.set(null);
    this.insideOpen.set(null);
    this.insideMaking.set(l);
  }

  private updateInside(id: number, inside: DealerInside | null): void {
    const p = this.page();
    if (p) this.page.set({ ...p, listings: p.listings.map((x) => (x.id === id ? { ...x, inside } : x)) });
  }

  insideSaved(l: SpinListing, inside: DealerInside): void {
    this.updateInside(l.id, { ...inside, made_at: new Date().toISOString(), by: null });
    this.insideMaking.set(null);
    this.insideOpen.set(l.id);
    this.facing.set(inside.heading);
    this.said.set(l.spin ? this.iw.saved : this.iw.savedNoSpin);
    void this.load();
  }

  /** Where the inside's turned to now becomes where it starts. */
  async startHere(l: SpinListing, i: DealerInside): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ heading: number }>(`/api/dealer/spins/${l.id}`, { op: 'inside-turn', heading: this.facing() }));
      this.updateInside(l.id, { ...i, heading: r.heading });
      this.said.set(this.iw.turned);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async removeInside(l: SpinListing): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post(`/api/dealer/spins/${l.id}`, { op: 'inside-remove' }));
      this.updateInside(l.id, null);
      this.insideOpen.set(null);
      this.insideAsking.set(null);
      this.said.set(this.iw.removed);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  private update(id: number, spin: DealerSpin | null): void {
    const p = this.page();
    if (p) this.page.set({ ...p, listings: p.listings.map((x) => (x.id === id ? { ...x, spin } : x)) });
  }

  saved(l: SpinListing, made: DealerSpin & { urls: string[]; blurFrom?: Blob[] }): void {
    const { blurFrom, ...spin } = made;
    this.update(l.id, { ...spin, made_at: new Date().toISOString(), by: null });
    this.making.set(null);
    // its background blurred next, from the pictures just made (the business chose it)
    if (blurFrom?.length) {
      this.said.set(null);
      this.blurring.set({ listing: { ...l, spin: { ...spin, made_at: new Date().toISOString(), by: null } }, sources: blurFrom, width: spin.width, height: spin.height,
        reverse: spin.reverse, fromMaker: true });
      return;
    }
    this.open.set(l.id);
    this.said.set(this.w.saved);
    void this.load();
  }

  async turn(l: SpinListing, s: DealerSpin): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ reverse: boolean }>(`/api/dealer/spins/${l.id}`, { op: 'turn', reverse: !s.reverse }));
      this.update(l.id, { ...s, reverse: r.reverse });
      this.said.set(this.w.turned);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async remove(l: SpinListing): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post(`/api/dealer/spins/${l.id}`, { op: 'remove' }));
      this.update(l.id, null);
      this.open.set(null);
      this.asking.set(null);
      this.said.set(this.w.removed);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
