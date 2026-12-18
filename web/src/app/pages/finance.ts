import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import type { Partner } from '@/lib/types';
import { COMPARISON_WARNING, FREQ_LABEL, loan, type Frequency } from '@/lib/finance';
import { REFERRER_NOTE } from '@/lib/partners';
import { FINANCE_PAGE } from '@/lib/pageWords';
import { money } from '@/lib/format';
import { Api, type CardLot } from '../core/api';
import { pageMeta } from '../core/meta';
import { LeadForm } from '../shared/lead-form';

const TERMS = [1, 2, 3, 4, 5, 6, 7];
const BALLOONS = [0, 10, 20, 30, 40];
const FREQS: Frequency[] = ['weekly', 'fortnightly', 'monthly'];
const num = (s: string) => Number(String(s).replace(/[^0-9.]/g, '')) || 0;

/**
 * Finance (the first website's /finance): a repayment calculator, then the lenders we compare side by side, each with its
 * comparison rate beside its rate, a link to check your rate and "Ask them to call me". From a listing (?lot=) it starts
 * at that listing's asking price, Buy Now price or current bid; else at ?price= or $25,000. The partners are the API's (/api/partners).
 */
@Component({
  selector: 'tb-finance-page',
  imports: [RouterLink, LeadForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:1080px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
      <div style="display:flex;flex-direction:column;gap:14px;max-width:760px">
        <span class="eyebrow" style="color:var(--blue)">{{ w.eyebrow }}</span>
        <h1 class="d2">{{ w.heading }}</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
      </div>
      @if (lot(); as l) {
        <div class="notice" data-testid="finance-listing"><b>{{ w.listingLabel }}</b> <a class="blue" [routerLink]="['/lot', l.id]">{{ l.title }}</a> {{ w.listing(l.id, !!l.buy_now_price, l.method === 'classified') }}</div>
      }

      <div class="fintool">
        <div class="soft" style="gap:14px;background:#FFFFFF;border:1px solid var(--line)">
          <div class="grid2">
            <label class="field"><span>{{ w.price }}</span><span class="money-in"><i>$</i><input class="input" inputmode="numeric" [value]="shown(price())" (input)="price.set($any($event.target).value)" [attr.aria-label]="w.priceLabel" data-testid="finance-price" /></span></label>
            <label class="field"><span>{{ w.deposit }}</span><span class="money-in"><i>$</i><input class="input" inputmode="numeric" [value]="shown(deposit())" (input)="deposit.set($any($event.target).value)" [attr.aria-label]="w.depositLabel" /></span></label>
          </div>
          <div class="field"><span>{{ w.term }}</span>
            <div class="seg" role="radiogroup" aria-label="Loan term in years">
              @for (t of terms; track t) { <button type="button" role="radio" [attr.aria-checked]="years() === t" [class.on]="years() === t" (click)="years.set(t)">{{ w.years(t) }}</button> }
            </div>
          </div>
          <div class="grid2">
            <label class="field"><span>{{ w.rate }}</span><input class="input" inputmode="decimal" [value]="rate()" (input)="rate.set($any($event.target).value)" data-testid="finance-rate" /><span class="hint">{{ w.rateHint(!!lowest()) }}</span></label>
            <label class="field"><span>{{ w.balloon }}</span>
              <select class="input" (change)="balloonPct.set(+$any($event.target).value)">
                @for (b of balloons; track b) { <option [value]="b" [selected]="balloonPct() === b">{{ b ? b + '% (' + money(round(amount() * b / 100)) + ')' : w.balloonNone }}</option> }
              </select>
            </label>
          </div>
          <div class="field"><span>{{ w.repayments }}</span>
            <div class="seg" role="radiogroup" aria-label="Repayment frequency">
              @for (f of freqs; track f) { <button type="button" role="radio" [attr.aria-checked]="freq() === f" [class.on]="freq() === f" (click)="freq.set(f)">{{ f[0].toUpperCase() + f.slice(1) }}</button> }
            </div>
          </div>
        </div>
        @let r = mine();
        <div class="soft finresult" aria-live="polite" data-testid="finance-result">
          <span class="muted" style="font-weight:700">{{ w.result }}</span>
          <b class="big">{{ money(round(r.perPeriod)) }}<small>/{{ per() }}</small></b>
          <div class="rows" style="margin-top:6px">
            <div><span class="muted">{{ w.borrowed }}</span><b>{{ money(amount()) }}</b></div>
            <div><span class="muted">{{ w.interest(years()) }}</span><b>{{ money(round(r.totalInterest)) }}</b></div>
            @if (balloon() > 0) { <div><span class="muted">{{ w.balloonEnd }}</span><b>{{ money(balloon()) }}</b></div> }
            <div><span class="muted">{{ w.total }}</span><b>{{ money(round(r.totalPaid)) }}</b></div>
          </div>
          <span class="hint">{{ w.estimate }}</span>
        </div>
      </div>

      <section style="display:flex;flex-direction:column;gap:16px">
        <h2 class="d3" style="font-size:40px">{{ w.compare }}</h2>
        @if (lenders(); as list) {
          @if (!list.length) {
            <div class="empty"><b style="font-size:20px">{{ w.empty }}</b><span class="muted">{{ w.emptySub }}</span></div>
          } @else {
            <div class="partners" data-testid="lenders">
              @for (p of list; track p.id) {
                @let est = estimate(p);
                <article class="partner">
                  <div class="ph-head">
                    <span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:20px">{{ p.name }}</b><span class="muted" style="font-size:13px">{{ about(p) }}</span></span>
                    @if (p.sponsored) { <span class="tag" style="background:var(--panel)">Sponsored</span> }
                  </div>
                  <div class="nums">
                    <div><span>{{ w.rateFrom }}</span><b>{{ p.rate_from != null ? p.rate_from + '% p.a.' : 'N/A' }}</b></div>
                    <div><span>{{ w.comparison }}</span><b>{{ p.comparison_rate != null ? p.comparison_rate + '% p.a.*' : 'N/A' }}</b></div>
                    <div><span>{{ w.perPeriod(freq()) }}</span><b>{{ est ? money(round(est.perPeriod)) : 'N/A' }}</b></div>
                    <div><span>{{ w.fees }}</span><b>{{ fees(p) }}</b></div>
                  </div>
                  @if (!fits(p)) { <span class="hint">{{ w.outside(range(p)) }}</span> }
                  <div class="acts">
                    @if (p.referral_url) { <a class="btn btn-blue" [href]="go(p)" target="_blank" rel="sponsored noopener">{{ w.check }}</a> }
                    @if (p.accepts_leads) { <button type="button" [class]="p.referral_url ? 'btn btn-soft' : 'btn btn-blue'" (click)="asking.set(p)" [attr.data-testid]="'lead-' + p.slug">{{ w.call }}</button> }
                  </div>
                  <span class="hint">{{ p.comparison_rate != null ? w.basis(p.comparison_basis) : '' }}{{ p.commission_note }}</span>
                </article>
              }
            </div>
          }
        }
      </section>

      <section id="warning" style="display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--line);padding-top:24px">
        <h2 style="font-size:20px;font-weight:800">{{ w.importantTitle }}</h2>
        <p class="hint" style="margin:0">{{ w.important[0] }}</p>
        <p class="hint" style="margin:0">{{ w.important[1] }} <b>{{ warning }}</b></p>
        <p class="hint" style="margin:0">{{ referrer }} {{ w.notEvery }}</p>
      </section>
    </div>
    @if (asking(); as p) {
      <tb-lead-form [partner]="p" kind="finance" [lotId]="lot()?.id ?? null" [details]="details()" [about]="lotTitle()" (closed)="asking.set(null)" />
    }
  `,
})
export class FinancePage {
  private readonly api = inject(Api);
  readonly w = FINANCE_PAGE;
  readonly warning = COMPARISON_WARNING;
  readonly referrer = REFERRER_NOTE.finance;
  readonly terms = TERMS;
  readonly balloons = BALLOONS;
  readonly freqs = FREQS;
  readonly money = money;
  readonly round = Math.round;
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });

  /** the listing it's for (?lot=), if it's one anyone can see */
  readonly lot = toSignal<CardLot | null>(inject(ActivatedRoute).queryParamMap.pipe(
    map((q) => Number(q.get('lot'))),
    switchMap((id) => (Number.isSafeInteger(id) && id > 0 ? this.api.lot(id).pipe(map((b) => b.lot), catchError(() => of(null))) : of(null))),
  ), { initialValue: null });
  readonly lenders = toSignal(this.api.get<{ partners: Partner[] }>('/api/partners').pipe(
    map((r) => (r.partners || []).filter((p) => p.kind === 'finance')),
    catchError(() => of([] as Partner[])),
  ), { initialValue: null });
  readonly lowest = computed(() => (this.lenders() || []).filter((l) => l.rate_from != null).sort((a, b) => (a.rate_from as number) - (b.rate_from as number))[0] || null);

  readonly price = signal('25000');
  readonly deposit = signal('0');
  readonly years = signal(5);
  readonly balloonPct = signal(0);
  readonly freq = signal<Frequency>('weekly');
  readonly rate = signal('9');
  readonly asking = signal<Partner | null>(null);

  readonly amount = computed(() => Math.max(0, num(this.price()) - num(this.deposit())));
  readonly balloon = computed(() => Math.round((this.amount() * this.balloonPct()) / 100));
  readonly months = computed(() => this.years() * 12);
  readonly mine = computed(() => loan(this.amount(), num(this.rate()), this.months(), this.freq(), this.balloon()));
  readonly per = computed(() => FREQ_LABEL[this.freq()]);
  readonly lotTitle = computed(() => { const l = this.lot(); return l ? `${l.title} (Listing #${l.id})` : null; });
  readonly details = computed(() => ({ amount: this.amount(), deposit: num(this.deposit()), term_months: this.months(), balloon: this.balloon(), frequency: this.freq() }));

  constructor() {
    pageMeta()({ title: FINANCE_PAGE.title, description: FINANCE_PAGE.description, path: '/finance' });
    // the price to start from: the listing's, else ?price= (between $1,000 and $2,000,000), else $25,000
    effect(() => {
      const l = this.lot();
      const q = Number(this.query().get('price'));
      // an asking price (migration 64) is the price; an auction's is its Buy Now, else the bid
      untracked(() => this.price.set(String(Math.round(l ? (l.method === 'classified' ? Number(l.asking_price ?? l.start_price ?? 0) : l.buy_now_price || Math.max(l.current_bid || 0, l.start_price || 0))
        : Math.min(Math.max(q || 25000, 1000), 2000000)))));
    });
    // the rate to start from: the lowest advertised one
    effect(() => {
      const low = this.lowest();
      if (low?.rate_from != null) untracked(() => this.rate.set(String(low.rate_from)));
    });
  }

  shown(v: string): string { return Number(num(v)).toLocaleString('en-AU'); }

  about(p: Partner): string { return [p.licence, p.blurb].filter(Boolean).join(' · '); }

  estimate(p: Partner) {
    return p.rate_from != null ? loan(this.amount(), p.rate_from, this.months(), this.freq(), this.balloon(), p.establishment_fee || 0, p.monthly_fee || 0) : null;
  }

  fits(p: Partner): boolean {
    const a = this.amount(), m = this.months();
    return (p.min_amount == null || a >= p.min_amount) && (p.max_amount == null || a <= p.max_amount) && (p.max_term_months == null || m <= p.max_term_months) && (p.min_term_months == null || m >= p.min_term_months);
  }

  range(p: Partner): string {
    return `${p.min_amount ? money(p.min_amount) : 'any'} to ${p.max_amount ? money(p.max_amount) : 'any'}, ${p.min_term_months || 12} to ${p.max_term_months || 84} months`;
  }

  fees(p: Partner): string {
    return [p.establishment_fee ? `${money(p.establishment_fee)} ${FINANCE_PAGE.upfront}` : null, p.monthly_fee ? `${money(p.monthly_fee)}/month` : null].filter(Boolean).join(', ') || FINANCE_PAGE.feesNone;
  }

  /** the partner's link through /go (counted once in a while), with the loan and the listing */
  go(p: Partner): string {
    const l = this.lot();
    const q = new URLSearchParams({ src: 'finance', amount: String(this.amount()), term: String(this.months()) });
    if (l) { q.set('lot', String(l.id)); q.set('make', l.make || ''); q.set('model', l.model || ''); q.set('year', l.year ? String(l.year) : ''); }
    return `/go/${p.slug}?${q.toString()}`;
  }
}
