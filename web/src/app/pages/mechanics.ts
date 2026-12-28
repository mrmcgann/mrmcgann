import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap, tap } from 'rxjs';
import { MECHANICS_PAGE, PARTNER_CARD, partnerFrom, partnersFor, workshopAway, workshopsFound, type Workshop } from '@/lib/beforeYouBuy';
import { phoneHref } from '@/lib/dealerDirectory';
import { cleanNear, nearWithin } from '@/lib/places';
import type { SearchFilters } from '@/lib/search';
import { REFERRER_NOTE } from '@/lib/partners';
import { storeAddress } from '@/lib/pageWords';
import { textOn } from '@/lib/stores';
import type { Partner } from '@/lib/types';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { NearPlace } from '../shared/near-place';
import { Photo } from '../shared/photo';

/** GET /api/mechanics: null workshops for a place there isn't. */
interface Found { within: number | null; workshops: Workshop[] | null }

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);
/** "/mechanics?near=": the state a place is in ("Toowoomba, QLD 4350") */
const stateOf = (near: string): string | null => / ([A-Z]{2,3}) \d{4}$/.exec(near)?.[1] ?? null;

/**
 * Find a mechanic (/mechanics; migration 160), as the reference site offers one: the businesses on Tyrebiter that do
 * servicing near a suburb or postcode (their dealer services), nearest first, each with how to reach it and a workshop's
 * repairer licence number; and a company that books one online, on its own site.
 */
@Component({
  selector: 'tb-mechanics-page',
  imports: [RouterLink, NearPlace, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .fm{max-width:1080px;padding-block:clamp(36px,5vw,64px);display:flex;flex-direction:column;gap:clamp(32px,4vw,48px)}
    .fm section{padding-block:0;display:flex;flex-direction:column;gap:14px}
    .fm-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .fm-list > li{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:6px 18px;align-items:start;padding:20px 0;border-top:1px solid var(--line)}
    .fm-logo{width:56px;height:56px;border-radius:14px;object-fit:contain;background:#FFFFFF;border:1px solid var(--line)}
    .fm-initial{width:56px;height:56px;border-radius:14px;display:grid;place-items:center;font-weight:800;font-size:22px}
    .fm-what{display:flex;flex-direction:column;gap:3px;min-width:0}
    .fm-links{display:flex;gap:4px 18px;flex-wrap:wrap;font-weight:700;font-size:15px;margin-top:4px}
    @media (max-width:560px){.fm-list > li{grid-template-columns:44px minmax(0,1fr)}.fm-list > li > .fm-away{grid-column:2}.fm-logo,.fm-initial{width:44px;height:44px;border-radius:12px}}
  `,
  template: `
    <div class="wrap fm">
      <div style="display:flex;flex-direction:column;gap:14px;max-width:760px">
        <h1 class="d2">{{ w.title }}</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
      </div>
      @if (off()) {
        <div class="empty" data-testid="mechanics-off"><b style="font-size:20px">{{ w.off }}</b></div>
      } @else {
        <div style="max-width:520px" data-testid="mechanics-near"><tb-near-place [near]="near() || undefined" [within]="within()" [everywhere]="false" (changed)="to($event)" /></div>

        @if (near()) {
          <section aria-live="polite">
            <h2 class="d3">{{ w.onTyrebiter }}</h2>
            @if (busy()) {
              <p class="muted" aria-busy="true">Loading…</p>
            } @else if (found(); as f) {
              @if (f.workshops; as list) {
                <p class="muted" style="margin:0" data-testid="mechanics-found">{{ said(list.length, f.within ?? 50) }}</p>
                @if (list.length) {
                  <ul class="fm-list" data-testid="mechanics-list">
                    @for (m of list; track m.slug) {
                      <li [attr.data-testid]="'mechanic-' + m.slug">
                        @if (m.logo_url; as logo) { <img class="fm-logo" [tbPhoto]="logo" photoSizes="56px" alt="" width="56" height="56" /> }
                        @else { <span class="fm-initial" [style.background]="m.colour || '#1D1D1F'" [style.color]="ink(m.colour || '#1D1D1F')" aria-hidden="true">{{ m.name.slice(0, 1) }}</span> }
                        <span class="fm-what">
                          <b style="font-size:19px;letter-spacing:-0.02em">{{ m.name }}</b>
                          <span class="muted">{{ address(m) }}</span>
                          @if (m.licence) { <span class="muted" style="font-size:14px">{{ licence(m.licence) }}</span> }
                          <span class="fm-links">
                            @if (m.phone) { <a class="blue" [href]="tel(m.phone)">{{ m.phone }}</a> }
                            @if (m.link) { <a class="blue" [href]="m.link" target="_blank" rel="noopener noreferrer nofollow">{{ w.workshop }}</a> }
                            <a class="blue" [routerLink]="['/stores', m.slug]">{{ w.store }}</a>
                          </span>
                        </span>
                        <span class="fm-away muted" style="font-weight:600">{{ away(m.distance) }}</span>
                      </li>
                    }
                  </ul>
                  <p class="hint" style="margin:0">{{ w.note }}</p>
                }
              } @else {
                <p class="muted" style="margin:0" data-testid="mechanics-unknown">{{ w.unknown }}</p>
              }
            }
          </section>
        }

        @if (partners().length) {
          <section>
            <h2 class="d3">{{ w.online }}</h2>
            <div class="partners" data-testid="mechanics-online">
              @for (p of partners(); track p.id) {
                <article class="partner">
                  <div class="ph-head"><b style="font-size:20px">{{ p.name }}</b>@if (p.sample) { <span class="tag" style="background:var(--panel)">{{ card.example }}</span> } @else if (p.sponsored) { <span class="tag" style="background:var(--panel)">Sponsored</span> }</div>
                  @if (p.blurb) { <span>{{ p.blurb }}</span> }
                  @if (from(p); as f) { <b>{{ f }}</b> }
                  <div class="acts"><a class="btn btn-blue" [href]="'/go/' + p.slug + '?src=mechanics'" target="_blank" rel="sponsored noopener" [attr.data-testid]="'mechanic-book-' + p.slug">{{ card.find }}</a></div>
                  <span class="hint" style="margin:0">{{ card.leaving }}.{{ p.commission_note ? ' ' + p.commission_note : '' }}</span>
                </article>
              }
            </div>
            <p class="hint" style="margin:0" data-testid="mechanics-note">{{ booking }}</p>
          </section>
        }
      }
    </div>
  `,
})
export class MechanicsPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly w = MECHANICS_PAGE;
  readonly card = PARTNER_CARD;
  readonly booking = REFERRER_NOTE.booking;
  readonly from = partnerFrom;
  readonly away = workshopAway;
  readonly tel = phoneHref;
  readonly ink = textOn;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly near = computed(() => cleanNear(this.query().get('near') ?? '') || '');
  readonly within = computed(() => String(nearWithin(this.query().get('within') ?? undefined)));
  readonly busy = signal(false);
  readonly found = toSignal<Found | null>(this.route.queryParamMap.pipe(
    map((q) => ({ near: cleanNear(q.get('near') ?? '') || '', within: q.get('within') ?? '' })),
    tap((q) => this.busy.set(!!q.near)),
    switchMap((q) => (q.near ? this.api.get<Found>('/api/mechanics', q.within ? q : { near: q.near }).pipe(catchError(() => of({ within: null, workshops: [] } as Found))) : of(null))),
    tap(() => this.busy.set(false)),
  ), { initialValue: null });

  /** the companies that book one online; those that work where they're looking, once a place is given */
  private readonly all = toSignal(this.api.get<{ partners: Partner[] }>('/api/partners').pipe(map((r) => r.partners || []), catchError(() => of([] as Partner[]))), { initialValue: null });
  readonly partners = computed(() => partnersFor(this.all(), 'mechanic', stateOf(this.near())));
  private readonly on = toSignal(this.api.get<{ vehicle?: { mechanics?: boolean } }>('/api/app/config').pipe(map((c) => c.vehicle?.mechanics === true), catchError(() => of(false))), { initialValue: null });
  readonly off = computed(() => this.on() === false);

  constructor() {
    const meta = pageMeta();
    effect(() => {
      const off = this.off();
      untracked(() => meta({ title: MECHANICS_PAGE.title, description: MECHANICS_PAGE.description, path: '/mechanics', noindex: off }));
    });
  }

  /** the place, and how far, go in the address: it can be shared, and Back works */
  to(f: SearchFilters): void {
    const q: Record<string, string | null> = {};
    if ('near' in f) q['near'] = f.near || null;
    if ('within' in f) q['within'] = f.within || null;
    void this.router.navigate([], { relativeTo: this.route, queryParams: q, queryParamsHandling: 'merge' });
  }

  said(n: number, km: number): string { return workshopsFound(n, km, this.near().replace(/, [A-Z]{2,3} \d{4}$/, '')); }
  licence(number: string): string { return fill(MECHANICS_PAGE.licence, { number }); }
  address(m: Workshop): string { return storeAddress(m); }
}
