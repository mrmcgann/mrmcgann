import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TOP_PICKS_MAX, TOP_PICKS_PAGE, TOP_PICKS_SHOWN, topPickMatches, topPicksProblem, type TopPickListing, type TopPicksData } from '@/lib/dealerWords';
import { money } from '@/lib/format';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Photo } from '../../shared/photo';

/**
 * Top picks (/dealer/top-picks; migration 108, the "Top picks" on a reference-site dealer's store page): up to 10 of
 * the business's own live listings, in the order it puts them, shown first on its store's page (every listing still under
 * Selling now). Added from its live listings (found by title, stock number or listing number), moved up and down, taken
 * off, checked here and by store_top_picks_save() in the same words, and saved together. Its owner's, its managers' and its
 * stock person's (the stock). One that ends comes off by itself.
 */
@Component({
  selector: 'tb-dealer-top-picks-page',
  imports: [RouterLink, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .tp-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .tp-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .tp-list{list-style:none;margin:0;padding:0}
    .tp-n{flex:none;width:28px;height:28px;border-radius:14px;background:var(--panel);display:grid;place-items:center;font-weight:800;font-size:14px}
    .tp-item{justify-content:flex-start}
    .tp-item .dl-cell{flex:1 1 auto}
    .tp-acts{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;flex:none}
    .tp-small{height:40px;padding:0 14px;font-size:14px;flex:none}
    .tp-picked{font-weight:700;font-size:14px;flex:none}
    @media (max-width:600px){.tp-acts{justify-content:flex-start;padding-left:40px;flex:1 1 100%}}
    @media (max-width:400px){.tp-acts{padding-left:0}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="tp-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (data(); as d) {
      @if (!d.store.live) { <div class="notice" data-testid="tp-not-live">{{ w.notLive }}</div> }
      <form (submit)="save($event)" novalidate style="display:flex;flex-direction:column;gap:28px">
        <div class="admin-card dl-card tp-card" role="region" aria-labelledby="tp-picks-h" data-testid="tp-picks">
          <h3 id="tp-picks-h">{{ w.picks(chosen().length, max()) }}</h3>
          @if (!chosen().length) { <p class="muted" style="margin:0" data-testid="tp-none">{{ w.none }}</p> }
          <ol class="dl-list tp-list">
            @for (l of chosen(); track l.id; let i = $index, last = $last) {
              <li class="dl-item tp-item" [attr.data-testid]="'tp-pick-' + l.id">
                <span class="tp-n" aria-hidden="true">{{ i + 1 }}</span>
                <a class="dl-cell" [routerLink]="['/lot', l.id]">
                  @if (l.cover_url) { <img [tbPhoto]="l.cover_url" photoSizes="auto, 72px" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
                  <span class="dl-cell-t"><b>{{ l.title }}</b><span class="muted">{{ line(l) }}</span></span>
                </a>
                <span class="tp-acts">
                  <button type="button" class="btn btn-soft tp-small" [disabled]="i === 0" (click)="move(i, -1)" [attr.aria-label]="w.upLabel(l.title)"
                    [attr.data-testid]="'tp-up-' + l.id">{{ w.up }}</button>
                  <button type="button" class="btn btn-soft tp-small" [disabled]="last" (click)="move(i, 1)" [attr.aria-label]="w.downLabel(l.title)"
                    [attr.data-testid]="'tp-down-' + l.id">{{ w.down }}</button>
                  <button type="button" class="btn btn-soft tp-small" (click)="remove(l.id)" [attr.aria-label]="w.removeLabel(l.title)"
                    [attr.data-testid]="'tp-remove-' + l.id">{{ w.remove }}</button>
                </span>
              </li>
            }
          </ol>
          <span class="hint" style="margin:0">{{ w.ended }} {{ w.software }}</span>
        </div>
        <div class="admin-card dl-card tp-card" role="region" aria-labelledby="tp-list-h" data-testid="tp-listings">
          <h3 id="tp-list-h">{{ w.listings }}</h3>
          @if (!d.listings.length) {
            <p class="muted" style="margin:0" data-testid="tp-nothing">{{ w.nothingLive }}</p>
          } @else {
            <label class="field" style="max-width:420px"><span>{{ w.search }}</span>
              <input class="input" type="search" autocomplete="off" maxlength="80" [value]="text()" (input)="text.set($any($event.target).value)" data-testid="tp-search" />
              <span class="hint">{{ w.searchHint }}</span>
            </label>
            @if (full()) { <p class="notice" style="margin:0" role="status" data-testid="tp-full">{{ w.full(max()) }}</p> }
            <ul class="dl-list tp-list">
              @for (l of shown(); track l.id) {
                <li class="dl-item tp-item" [attr.data-testid]="'tp-row-' + l.id">
                  <a class="dl-cell" [routerLink]="['/lot', l.id]">
                    @if (l.cover_url) { <img [tbPhoto]="l.cover_url" photoSizes="auto, 72px" alt="" width="72" height="54" loading="lazy" /> } @else { <span class="dl-thumb" aria-hidden="true"></span> }
                    <span class="dl-cell-t"><b>{{ l.title }}</b><span class="muted">{{ line(l) }}</span></span>
                  </a>
                  @if (isPicked(l.id)) {
                    <span class="muted tp-picked" [attr.data-testid]="'tp-picked-' + l.id">{{ w.picked }}</span>
                  } @else {
                    <button type="button" class="btn btn-soft tp-small" [disabled]="full()" (click)="add(l.id)" [attr.aria-label]="w.addLabel(l.title)"
                      [attr.data-testid]="'tp-add-' + l.id">{{ w.add }}</button>
                  }
                </li>
              }
            </ul>
            @if (!matched().length) { <p class="muted" style="margin:0" data-testid="tp-no-match">{{ w.noMatch }}</p> }
            @if (matched().length > shown().length) { <p class="hint" style="margin:0" data-testid="tp-more">{{ w.more(shown().length, matched().length) }}</p> }
          }
        </div>
        <div style="display:flex;gap:12px 16px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:48px" [disabled]="saving()" data-testid="tp-save">{{ saving() ? w.saving : w.save }}</button>
          @if (d.store.live) { <a class="blue" style="font-weight:700" [routerLink]="['/stores', d.store.slug]" data-testid="tp-store">{{ w.storeLink }}</a> }
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="tp-error">{{ e }}</span> }
          @if (saved(); as said) { <span class="notice ok" role="status" style="margin:0" data-testid="tp-saved">{{ said }}</span> }
        </div>
      </form>
    } @else {
      <p class="muted">{{ w.loading }}</p>
    }
  `,
})
export class DealerTopPicksPage {
  private readonly api = inject(Api);
  readonly w = TOP_PICKS_PAGE;
  readonly data = signal<TopPicksData | null>(null);
  readonly failed = signal(false);
  /** the picks as they stand on this page, in order (listings' numbers), and the words typed to find one */
  readonly order = signal<number[]>([]);
  readonly text = signal('');
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal<string | null>(null);
  readonly max = computed(() => this.data()?.max ?? TOP_PICKS_MAX);
  private readonly byId = computed(() => new Map((this.data()?.listings ?? []).map((l) => [l.id, l])));
  readonly chosen = computed(() => this.order().map((id) => this.byId().get(id)).filter((l): l is TopPickListing => !!l));
  readonly full = computed(() => this.order().length >= this.max());
  readonly matched = computed(() => (this.data()?.listings ?? []).filter((l) => topPickMatches(l, this.text())));
  readonly shown = computed(() => this.matched().slice(0, TOP_PICKS_SHOWN));

  constructor() {
    afterNextRender(() => void this.load());
  }

  line(l: TopPickListing): string {
    return this.w.listing(l.id, l.stock_ref, l.price == null ? null : money(Number(l.price)));
  }

  isPicked(id: number): boolean { return this.order().includes(id); }

  add(id: number): void {
    if (this.full() || this.isPicked(id)) return;
    this.order.update((o) => [...o, id]);
    this.changed();
  }

  remove(id: number): void {
    this.order.update((o) => o.filter((x) => x !== id));
    this.changed();
  }

  /** one place up (-1) or down (1) */
  move(i: number, by: -1 | 1): void {
    const o = [...this.order()];
    const j = i + by;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    this.order.set(o);
    this.changed();
  }

  private changed(): void {
    this.saved.set(null);
    this.error.set(null);
  }

  private fill(d: TopPicksData): void {
    this.data.set(d);
    this.order.set([...d.picks]);
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.fill(await firstValueFrom(this.api.get<TopPicksData>('/api/dealer/top-picks')));
    } catch {
      this.failed.set(true);
    }
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    this.error.set(null);
    this.saved.set(null);
    const picks = this.order();
    const problem = topPicksProblem(picks, (this.data()?.listings ?? []).map((l) => l.id));
    if (problem) { this.error.set(problem); return; }
    this.saving.set(true);
    try {
      const d = await firstValueFrom(this.api.post<TopPicksData>('/api/dealer/top-picks', { picks }));
      this.fill(d);
      this.saved.set(d.store.live ? this.w.saved : this.w.savedLater);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }
}
