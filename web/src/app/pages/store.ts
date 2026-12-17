import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap, tap } from 'rxjs';
import { STORE_PAGE } from '@/lib/pageWords';
import { textOn, type StorePage as StoreData } from '@/lib/stores';
import { sinceLine, summaryLine } from '@/lib/feedback';
import { formatAbn } from '@/lib/abn';
import { Api, type CardLot } from '../core/api';
import { pageMeta } from '../core/meta';
import { LotCard } from '../shared/lot-card';

/** A store's page as the API serves it (GET /api/stores/{slug}): store_page(), its pictures' addresses and what it has live. */
type Served = StoreData & { store: StoreData['store'] & { logo_url: string | null; banner_url: string | null }; lots: CardLot[] };

/**
 * A business's store (the first website's /stores/[slug]): its banner, logo and colours, what it says about itself, how
 * to reach it and its record, then every listing it has live. What the store says is the business's own; buying works
 * as it does everywhere else.
 */
@Component({
  selector: 'tb-store-page',
  imports: [RouterLink, LotCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (missing()) {
      <div class="wrap" style="padding:96px 16px">
        <div class="empty" data-testid="store-missing"><b>{{ w.missing }}</b><span class="muted">{{ w.missingSub }}</span><a class="btn btn-blue" routerLink="/stores">{{ w.allStores }}</a></div>
      </div>
    } @else if (data(); as p) {
      @let s = p.store;
      <div class="store-page">
        <div class="store-banner" [style.background]="banner()"></div>
        <div class="wrap" style="display:flex;flex-direction:column;gap:24px;margin-top:-72px">
          <div class="soft store-head" [style.background]="s.colour" [style.color]="ink()" data-testid="store-head">
            @if (s.logo_url) { <img [src]="s.logo_url" [alt]="s.name + ' logo'" width="96" height="96" class="store-logo" /> }
            <span style="display:flex;flex-direction:column;gap:6px;min-width:0;flex:1 1 280px">
              <h1 class="d2" [style.color]="ink()" style="word-break:break-word">{{ s.name }}</h1>
              @if (s.tagline) { <span style="font-size:19px;font-weight:600">{{ s.tagline }}</span> }
              <span style="opacity:.85;font-size:15px">{{ meta() }}</span>
            </span>
          </div>
          <div class="grid2">
            <div class="soft" style="gap:8px">
              <b>{{ w.about }}</b>
              <p style="margin:0;white-space:pre-line">{{ s.about || w.aboutDefault(s.name) }}</p>
            </div>
            <div class="soft" style="gap:8px" data-testid="store-contact">
              <b>{{ w.contact }}</b>
              @if (s.phone) { <span>{{ w.phone }}&nbsp;<b style="user-select:all">{{ s.phone }}</b></span> }
              @if (s.website) { <a class="blue" [href]="s.website" target="_blank" rel="noopener noreferrer nofollow">{{ site() }}</a> }
              <span>{{ summary() }}@if (p.member) {<span> · <a class="blue" [routerLink]="['/members', p.member]">{{ w.feedback }}</a></span>}</span>
              @if (record()) { <span class="muted">{{ record() }}</span> }
              <span class="hint" style="margin:0">{{ w.own }}</span>
            </div>
          </div>
          <h2 class="d3">{{ w.selling(p.lots.length) }}</h2>
          <div class="grid" data-testid="store-lots">
            @for (l of p.lots; track l.id) { <tb-lot-card [lot]="l" /> }
            @if (!p.lots.length) { <div class="empty"><b>{{ w.nothing }}</b><span class="muted">{{ w.later }}</span></div> }
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .store-page{display:flex;flex-direction:column;gap:32px;padding-bottom:clamp(40px,6vw,72px)}
    .store-banner{height:clamp(140px,22vw,300px)}
    .store-head{flex-direction:row;gap:20px;align-items:center;flex-wrap:wrap}
    .store-logo{width:96px;height:96px;border-radius:24px;object-fit:cover;background:#FFFFFF}
  `,
})
export class StorePage {
  readonly w = STORE_PAGE;
  private readonly api = inject(Api);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  /** the store isn't there, or isn't on show */
  readonly missing = signal(false);

  readonly data = toSignal<Served | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => String(p.get('slug') || '').toLowerCase()),
    switchMap((slug) => this.api.get<Served>(`/api/stores/${encodeURIComponent(slug)}`).pipe(
      tap((p) => {
        this.missing.set(false);
        this.setMeta({ title: p.store.name, description: p.store.tagline || `${p.store.name} on Tyrebiter.`, path: `/stores/${p.store.slug}` });
      }),
      catchError(() => {
        this.missing.set(true);
        if (this.response) this.response.status = 404;
        this.setMeta({ title: 'Store', noindex: true });
        return of(null);
      }),
    )),
  ), { initialValue: null });
  readonly ink = computed(() => textOn(this.data()?.store.colour));
  readonly banner = computed(() => { const s = this.data()?.store; return s?.banner_url ? `center/cover url("${s.banner_url}")` : s?.colour || 'var(--ink)'; });
  readonly meta = computed(() => {
    const s = this.data()?.store;
    return s ? [[s.suburb, s.state].filter(Boolean).join(' '), s.licence, s.abn ? `ABN ${formatAbn(s.abn)}` : null].filter(Boolean).join(' · ') : '';
  });
  readonly site = computed(() => (this.data()?.store.website || '').replace(/^https:\/\//, ''));
  readonly summary = computed(() => summaryLine(this.data()?.summary));
  readonly record = computed(() => { const p = this.data(); return p ? [p.id_verified ? this.w.idVerified : null, sinceLine(p.since)].filter(Boolean).join(' · ') : ''; });
}
