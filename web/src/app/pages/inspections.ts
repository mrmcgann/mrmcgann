import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import { recordPlace } from '@/lib/background';
import { INSPECTIONS_PAGE, PARTNER_CARD, partnerFrom, partnerPlaces, partnersFor } from '@/lib/beforeYouBuy';
import { INSPECTION_FEATURES } from '@/lib/finance';
import { REFERRER_NOTE } from '@/lib/partners';
import { STATE_PLACES } from '@/lib/stores';
import type { Partner } from '@/lib/types';
import { Api, type CardLot } from '../core/api';
import { pageMeta } from '../core/meta';
import { vehicleConfig } from '../core/vehicle';

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/**
 * Booking a pre-purchase inspection (/inspections; migration 160), the way the reference site sends a buyer to a company
 * that does them: ask the seller first, then the companies that cover it (a listing's state and what it is, from ?lot=,
 * else the state chosen), each with what it looks at, its price and its commission; it's booked and paid for on their own
 * site (/go/<company>, with what the listing shows where they take it).
 */
@Component({
  selector: 'tb-inspections-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ip{max-width:1080px;padding-block:clamp(36px,5vw,64px);display:flex;flex-direction:column;gap:clamp(32px,4vw,48px)}
    .ip section{padding-block:0;display:flex;flex-direction:column;gap:16px}
    .ip section.ip-too{gap:10px;border-top:1px solid var(--line);padding-top:24px;max-width:760px}
    .ip-steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:20px 36px}
    .ip-steps li{display:flex;flex-direction:column;gap:6px;border-top:3px solid var(--ink);padding-top:14px}
    .ip-steps b{font-size:19px;letter-spacing:-0.02em}
  `,
  template: `
    <div class="wrap ip">
      <div style="display:flex;flex-direction:column;gap:14px;max-width:760px">
        <h1 class="d2">{{ w.title }}</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
        @if (lot(); as l) { <a class="blue" [routerLink]="['/lot', l.id]" style="font-weight:700;font-size:18px;align-self:flex-start" data-testid="inspect-for">{{ forListing(l) }}</a> }
      </div>

      <ol class="ip-steps" data-testid="inspect-steps">
        @for (s of w.steps; track s.title; let i = $index) {
          <li><b>{{ i + 1 }}. {{ s.title }}</b><span class="muted">{{ s.text }}</span>
            @if (i === 0 && lot(); as l) { <a class="blue" [routerLink]="['/lot', l.id]" [fragment]="l.method === 'classified' ? 'bid' : 'questions'" style="font-weight:700" data-testid="inspect-ask">{{ w.ask }}</a> }</li>
        }
      </ol>
      @if (auction()) { <div class="notice" data-testid="inspect-auction">{{ w.auction }}</div> }

      @if (partners(); as all) {
        @if (!anyone()) {
          <div class="empty" data-testid="inspect-off"><b style="font-size:20px">{{ w.off }}</b><span class="muted" style="max-width:52ch">{{ w.noneAny }}</span></div>
        } @else {
          <section>
            <div style="display:flex;gap:14px 24px;flex-wrap:wrap;align-items:flex-end;justify-content:space-between">
              <h2 class="d3">{{ w.who }}</h2>
              @if (!lot()) {
                <label class="field" style="min-width:min(100%,260px)"><span>{{ w.where }}</span>
                  <select class="input" (change)="picked.set($any($event.target).value)" data-testid="inspect-state">
                    <option value="" [selected]="!picked()">{{ w.whereAll }}</option>
                    @for (s of states; track s[0]) { <option [value]="s[0]" [selected]="picked() === s[0]">{{ s[1] }}</option> }
                  </select></label>
              }
            </div>
            @if (shown().length) {
              <div class="partners" data-testid="inspectors">
                @for (p of shown(); track p.id) {
                  <article class="partner" [attr.data-testid]="'inspector-' + p.slug">
                    <div class="ph-head">
                      <span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:20px">{{ p.name }}</b><span class="muted" style="font-size:14px">{{ places(p) }}</span></span>
                      @if (p.sample) { <span class="tag" style="background:var(--panel)">{{ card.example }}</span> } @else if (p.sponsored) { <span class="tag" style="background:var(--panel)">Sponsored</span> }
                    </div>
                    @if (p.blurb) { <span>{{ p.blurb }}</span> }
                    @if (from(p) || p.turnaround) { <div class="feat">@if (from(p); as f) { <div><span>Price</span><b>{{ f }}</b></div> }@if (p.turnaround) { <div><span>Report</span><b>{{ p.turnaround }}</b></div> }
                      @for (f of features; track f[0]) { @if (p.features[f[0]]; as v) { <div><span>{{ f[1] }}</span><b>{{ v }}</b></div> } }</div> }
                    <div class="acts"><a class="btn btn-blue" [href]="go(p)" target="_blank" rel="sponsored noopener" [attr.data-testid]="'inspect-book-' + p.slug">{{ card.book }}</a></div>
                    <span class="hint" style="margin:0">{{ card.leaving }}.{{ p.commission_note ? ' ' + p.commission_note : '' }}</span>
                  </article>
                }
              </div>
              <p class="hint" style="margin:0" data-testid="inspect-note">{{ note }}</p>
            } @else {
              <div class="empty" data-testid="inspect-none"><b style="font-size:20px">{{ none() }}</b><span class="muted" style="max-width:52ch">{{ w.noneAny }}</span></div>
            }
          </section>
        }
      } @else {
        <p class="muted" aria-busy="true">Loading…</p>
      }

      <section class="ip-too">
        @if (config()?.report) { <span>{{ w.report }}</span><a class="blue" routerLink="/history-report" [queryParams]="lot() ? { lot: lot()!.id } : {}" style="font-weight:700" data-testid="inspect-report">{{ w.reportGo }}</a> }
        @if (config()?.mechanics) { <a class="blue" routerLink="/mechanics" [queryParams]="near()" style="font-weight:700" data-testid="inspect-mechanic">{{ w.mechanic }}</a> }
      </section>
    </div>
  `,
})
export class InspectionsPage {
  private readonly api = inject(Api);
  readonly w = INSPECTIONS_PAGE;
  readonly card = PARTNER_CARD;
  readonly features = INSPECTION_FEATURES;
  readonly note = REFERRER_NOTE.booking;
  readonly states = Object.entries(STATE_PLACES);
  readonly places = partnerPlaces;
  readonly from = partnerFrom;
  readonly config = vehicleConfig();
  readonly lot = toSignal<CardLot | null>(inject(ActivatedRoute).queryParamMap.pipe(
    map((q) => Number(q.get('lot'))),
    switchMap((id) => (Number.isSafeInteger(id) && id > 0 ? this.api.lot(id).pipe(map((b) => b.lot), catchError(() => of(null))) : of(null))),
  ), { initialValue: null });
  readonly partners = toSignal(this.api.get<{ partners: Partner[] }>('/api/partners').pipe(map((r) => r.partners || []), catchError(() => of([] as Partner[]))), { initialValue: null });

  readonly picked = signal('');
  readonly state = computed(() => this.lot()?.state || this.picked() || null);
  readonly anyone = computed(() => partnersFor(this.partners(), 'inspection').length > 0);
  readonly shown = computed(() => partnersFor(this.partners(), 'inspection', this.state(), this.lot()?.category));
  readonly none = computed(() => fill(INSPECTIONS_PAGE.none, { place: recordPlace(this.state()) || INSPECTIONS_PAGE.whereAll }));
  /** still being bid on: a winning bid is a purchase, so it's looked at first */
  readonly auction = computed(() => { const l = this.lot(); return !!l && l.status === 'live' && (l.method === 'auction' || !l.method); });
  /** a mechanic near the listing */
  readonly near = computed(() => { const l = this.lot(); return l?.suburb && l.state && l.postcode ? { near: `${l.suburb}, ${l.state} ${l.postcode}` } : {}; });

  constructor() {
    const meta = pageMeta();
    effect(() => {
      const off = !!this.partners() && !this.anyone();
      untracked(() => meta({ title: INSPECTIONS_PAGE.title, description: INSPECTIONS_PAGE.description, path: '/inspections', noindex: off }));
    });
  }

  forListing(l: CardLot): string { return fill(INSPECTIONS_PAGE.forListing, { title: l.title, place: [l.suburb, l.state].filter(Boolean).join(', ') }); }
  /** their own site, through ours: counted, with the listing's details where they take them */
  go(p: Partner): string { return `/go/${p.slug}?${this.lot() ? `lot=${this.lot()!.id}&` : ''}src=inspections`; }
}
