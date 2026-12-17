import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import type { Partner } from '@/lib/types';
import { INSURANCE_FEATURES } from '@/lib/finance';
import { REFERRER_NOTE } from '@/lib/partners';
import { INSURANCE_PAGE } from '@/lib/pageWords';
import { money } from '@/lib/format';
import { Api, type CardLot } from '../core/api';
import { pageMeta } from '../core/meta';
import { LeadForm } from '../shared/lead-form';

/**
 * Insurance (the first website's /insurance): what's being insured (a listing's make, model and year, or what's typed),
 * then the insurers we compare, feature by feature as each publishes them, with their PDS and TMD, a quote link and "Ask
 * them to call me"; the types of cover; and the general advice warning. The partners are the API's (/api/partners).
 */
@Component({
  selector: 'tb-insurance-page',
  imports: [RouterLink, LeadForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:1080px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
      <div style="display:flex;flex-direction:column;gap:14px;max-width:760px">
        <span class="eyebrow" style="color:var(--grape)">{{ w.eyebrow }}</span>
        <h1 class="d2">{{ w.heading }}</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
      </div>
      @if (lot(); as l) {
        <div class="notice" data-testid="insurance-listing"><b>{{ w.listingLabel }}</b> <a class="blue" [routerLink]="['/lot', l.id]">{{ l.title }}</a> {{ w.listing(l.id) }}</div>
      }

      <div class="soft" style="gap:14px;background:#FFFFFF;border:1px solid var(--line)">
        <div class="grid3">
          <label class="field"><span>{{ w.make }}</span><input class="input" [value]="make()" (input)="make.set($any($event.target).value)" [placeholder]="w.makeHint" /></label>
          <label class="field"><span>{{ w.model }}</span><input class="input" [value]="model()" (input)="model.set($any($event.target).value)" [placeholder]="w.modelHint" /></label>
          <label class="field"><span>{{ w.year }}</span><input class="input" inputmode="numeric" maxlength="4" [value]="year()" (input)="year.set(digits($any($event.target).value))" /></label>
        </div>
        <div class="grid2">
          <label class="field"><span>{{ w.postcode }}</span><input class="input" inputmode="numeric" maxlength="4" [value]="postcode()" (input)="postcode.set(digits($any($event.target).value))" /></label>
          <label class="field"><span>{{ w.cover }}</span>
            <select class="input" (change)="cover.set($any($event.target).value)">@for (c of w.covers; track c) { <option [selected]="cover() === c">{{ c }}</option> }</select>
          </label>
        </div>
      </div>

      <section style="display:flex;flex-direction:column;gap:16px">
        <h2 class="d3" style="font-size:40px">{{ w.compare }}</h2>
        @if (insurers(); as list) {
          @if (!list.length) {
            <div class="empty"><b style="font-size:20px">{{ w.empty }}</b><span class="muted">{{ w.emptySub }}</span></div>
          } @else {
            <div class="partners" data-testid="insurers">
              @for (p of list; track p.id) {
                <article class="partner">
                  <div class="ph-head">
                    <span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:20px">{{ p.name }}</b><span class="muted" style="font-size:13px">{{ about(p) }}</span></span>
                    @if (p.sponsored) { <span class="tag" style="background:var(--panel)">Sponsored</span> }
                  </div>
                  <div class="feat">@for (f of features; track f[0]) { <div><span>{{ f[1] }}</span><b>{{ shown(p.features?.[f[0]], f[0]) }}</b></div> }</div>
                  <div class="acts">
                    @if (p.referral_url) { <a class="btn btn-blue" [href]="go(p)" target="_blank" rel="sponsored noopener">{{ w.quote }}</a> }
                    @if (p.accepts_leads) { <button type="button" [class]="p.referral_url ? 'btn btn-soft' : 'btn btn-blue'" (click)="asking.set(p)" [attr.data-testid]="'lead-' + p.slug">{{ w.call }}</button> }
                  </div>
                  <span class="hint">
                    @if (p.pds_url) { <a class="blue" [href]="p.pds_url" target="_blank" rel="noopener noreferrer">PDS</a> }@if (p.pds_url && p.tmd_url) {<span> · </span>}@if (p.tmd_url) { <a class="blue" [href]="p.tmd_url" target="_blank" rel="noopener noreferrer">TMD</a> }@if (p.pds_url || p.tmd_url) {<span>. </span>}{{ p.commission_note }}
                  </span>
                </article>
              }
            </div>
          }
        }
      </section>

      <section style="display:flex;flex-direction:column;gap:14px">
        <h2 class="d3" style="font-size:40px">{{ w.typesTitle }}</h2>
        <div class="rows covers">@for (t of w.types; track t[0]) { <div><b>{{ t[0] }}</b><span class="muted" style="text-align:right">{{ t[1] }}</span></div> }</div>
      </section>

      <section style="display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--line);padding-top:24px">
        <h2 style="font-size:20px;font-weight:800">{{ w.importantTitle }}</h2>
        <p class="hint" style="margin:0">{{ referrer }}</p>
        <p class="hint" style="margin:0">{{ w.important }}</p>
      </section>
    </div>
    @if (asking(); as p) {
      <tb-lead-form [partner]="p" kind="insurance" [lotId]="lot()?.id ?? null" [details]="details()" [about]="what()" [needPostcode]="true" (closed)="asking.set(null)" />
    }
  `,
})
export class InsurancePage {
  private readonly api = inject(Api);
  readonly w = INSURANCE_PAGE;
  readonly features = INSURANCE_FEATURES;
  readonly referrer = REFERRER_NOTE.insurance;
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });

  readonly lot = toSignal<CardLot | null>(inject(ActivatedRoute).queryParamMap.pipe(
    map((q) => Number(q.get('lot'))),
    switchMap((id) => (Number.isSafeInteger(id) && id > 0 ? this.api.lot(id).pipe(map((b) => b.lot), catchError(() => of(null))) : of(null))),
  ), { initialValue: null });
  readonly insurers = toSignal(this.api.get<{ partners: Partner[] }>('/api/partners').pipe(
    map((r) => (r.partners || []).filter((p) => p.kind === 'insurance')),
    catchError(() => of([] as Partner[])),
  ), { initialValue: null });

  readonly make = signal('');
  readonly model = signal('');
  readonly year = signal('');
  readonly postcode = signal('');
  readonly cover = signal(INSURANCE_PAGE.covers[0]);
  readonly asking = signal<Partner | null>(null);

  /** what the insurer hears it's about: the listing, or what's typed */
  readonly what = computed(() => { const l = this.lot(); return l ? `${l.title} (Listing #${l.id})` : [this.year(), this.make(), this.model()].filter(Boolean).join(' ') || null; });
  readonly details = computed((): Record<string, string> => ({ cover: this.cover(), ...(this.year() ? { vehicle: `${this.year()} ${this.make()} ${this.model()}`.trim() } : {}) }));

  constructor() {
    pageMeta()({ title: INSURANCE_PAGE.title, description: INSURANCE_PAGE.description, path: '/insurance' });
    // a listing's make, model and year, else what the link says (?make=&model=&year=)
    effect(() => {
      const l = this.lot();
      const q = this.query();
      untracked(() => {
        this.make.set(l?.make || q.get('make') || '');
        this.model.set(l?.model || q.get('model') || '');
        this.year.set(String(l?.year || q.get('year') || ''));
      });
    });
  }

  digits(v: string): string { return v.replace(/\D/g, ''); }

  about(p: Partner): string { return [p.licence, p.blurb].filter(Boolean).join(' · '); }

  /** a feature as the insurer publishes it */
  shown(v: string | number | boolean | undefined, k: string): string {
    return v == null || v === '' ? INSURANCE_PAGE.notStated : k === 'excess_from' && typeof v === 'number' ? money(v) : v === true ? INSURANCE_PAGE.yes : v === false ? INSURANCE_PAGE.no : String(v);
  }

  go(p: Partner): string {
    const l = this.lot();
    const q = new URLSearchParams({ src: 'insurance', make: this.make(), model: this.model(), year: this.year(), postcode: this.postcode(), ...(l ? { lot: String(l.id) } : {}) });
    return `/go/${p.slug}?${q.toString()}`;
  }
}
