import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SPINS_PAGE, spinLine, type DealerSpin, type DealerSpins, type SpinListing } from '@/lib/spins';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { SpinView } from '../../shared/spin-view';
import { DealerData } from './data';
import { SpinMaker } from './spin-maker';

/**
 * 360° spins (/dealer/spins; migration 88, Trade Me Motors' Dealer 360°): the business's open listings (drafts, and
 * those live or about to be, but not parts), each with its spin or none. A spin is made from a walk-around video or
 * photos (SpinMaker), looked at, turned the other way round, made again or taken off (asked on the page). With a dealer
 * package while the store is on show; for everyone on its team, as each of Trade Me's roles with the app can.
 */
@Component({
  selector: 'tb-dealer-spins',
  imports: [RouterLink, SpinView, SpinMaker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sp-rules{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch;color:var(--ink2)}
    .sp-item{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) auto;align-items:center}
    .sp-state{display:flex;flex-direction:column;gap:2px;font-size:14px;min-width:0}
    .sp-has{font-weight:700;color:#0A6B0A}
    .sp-acts{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
    .sp-small{height:40px;padding:0 16px;font-size:14px;flex:none}
    .sp-open{display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:16px;background:var(--panel);margin:4px 0 12px;list-style:none}
    .sp-open .sp-view{max-width:760px;border-radius:14px;overflow:hidden}
    .sp-chip{font-size:12px;font-weight:800;padding:2px 8px;border-radius:10px;background:var(--panel2);align-self:flex-start}
    @media (max-width:760px){.sp-item{grid-template-columns:minmax(0,1fr)}.sp-acts{justify-content:flex-start}}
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
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="sp-said">{{ s }}</p> }

      @if (making(); as m) {
        <tb-spin-maker [listing]="m" (saved)="saved(m, $event)" (cancelled)="making.set(null)" />
      } @else {
        <div class="admin-card dl-card" role="region" [attr.aria-label]="w.title" data-testid="sp-listings">
          @if (!p.listings.length) { <p class="muted" style="margin:0" data-testid="sp-none">{{ w.none }}</p> }
          <ul class="dl-list" style="list-style:none;margin:0;padding:0">
            @for (l of p.listings; track l.id) {
              <li class="dl-item sp-item" [attr.data-testid]="'sp-row-' + l.id">
                <a class="dl-cell" [routerLink]="['/lot', l.id]">
                  @if (l.cover_url) { <img [src]="l.cover_url" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
                  <span class="dl-cell-t"><b>{{ l.title }}</b>
                    @if (l.stock_ref) { <span class="muted">{{ w.stock(l.stock_ref) }}</span> }
                    @if (l.status !== 'live') { <span class="sp-chip">{{ l.status === 'draft' ? w.draft : w.scheduled }}</span> }
                  </span>
                </a>
                <span class="sp-state">
                  @if (l.spin; as s) { <span class="sp-has" [attr.data-testid]="'sp-has-' + l.id">{{ line(s) }}</span> } @else { <span class="muted">{{ w.noSpin }}</span> }
                </span>
                <span class="sp-acts">
                  @if (l.spin) {
                    <button type="button" class="btn btn-soft sp-small" [attr.aria-expanded]="open() === l.id" (click)="toggle(l.id)" [attr.data-testid]="'sp-look-' + l.id">{{ w.look }}</button>
                  }
                  @if (p.can) {
                    <button type="button" class="btn btn-dark sp-small" (click)="make(l)" [attr.data-testid]="'sp-make-' + l.id">{{ l.spin ? w.remake : w.make }}</button>
                  }
                </span>
              </li>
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
  readonly owner = computed(() => this.data.access()?.role === 'owner');
  readonly noPackage = computed(() => (this.owner() ? this.w.noPackage : `${this.w.noPackage} ${this.w.noPackageTeam}`));

  constructor() {
    afterNextRender(() => void this.load());
  }

  line(s: DealerSpin): string { return spinLine(s); }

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
    this.asking.set(null);
    this.error.set(null);
  }

  make(l: SpinListing): void {
    this.said.set(null);
    this.open.set(null);
    this.making.set(l);
  }

  private update(id: number, spin: DealerSpin | null): void {
    const p = this.page();
    if (p) this.page.set({ ...p, listings: p.listings.map((x) => (x.id === id ? { ...x, spin } : x)) });
  }

  saved(l: SpinListing, spin: DealerSpin & { urls: string[] }): void {
    this.update(l.id, { ...spin, made_at: new Date().toISOString(), by: null });
    this.making.set(null);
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
