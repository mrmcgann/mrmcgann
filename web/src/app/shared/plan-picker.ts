import { ChangeDetectionStrategy, Component, afterNextRender, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { moneyAuto as money } from '@/lib/format';
import {
  CHECK_EXTRA, DEFAULT_END_HOUR, DEFAULT_RUN_DAYS, EXTRAS, INCLUDED, PACKAGES, PLAN_EXTRAS, PACKAGE_KEYS, RUN_DAYS_MAX, RUN_DAYS_MIN, SUBTITLE_MAX, classifiedDays, cleanPlan,
  closeAt, closeLabel, extraPrice, hourLabel, mergePlan, optionsProblem, packagePrice, planHas, planMore, planPrice,
  type ExtraKey, type ListingPlan, type PackageKey,
} from '@/lib/listingPlans';
import { LIST_WORDS, PLAN_WORDS, planUnder } from '@/lib/sellWords';
import { packageCheck, planCheckLine, type BackgroundPlan } from '@/lib/background';
import { DEALER_WORDS, coveredLine, dealerName } from '@/lib/dealers';
import { ACCOUNT_PAY } from '@/lib/billing';
import { PAY_CARD, cardLine, payableCards, type SavedCard } from '@/lib/savedCards';
import { PAY_AUTOPAY } from '@/lib/autopay';
import { PRICE_TEST_WORDS, priceTestLine, usualLine, type PriceTestSaw } from '@/lib/priceTests';
import { Api } from '../core/api';
import { errorCode, errorText } from '../core/errors';
import { Session } from '../core/session';
import { CardsDown } from './cards-down';

type Prices = Parameters<typeof packagePrice>[2];
/** GET /api/listing-fee?lotId=: what the picker needs for one listing (its band, what's paid, what it has, how it runs). */
export interface PlanView {
  lotId: number; status: string; state: string | null; band: number; bandText: string; prices: Prices; current: ListingPlan; paid: number;
  hasPaid: boolean; runDays: number | null; endHour: number | null; subtitle: string | null; balance: number; authenticated: boolean;
  /** an asking price (migration 64): it runs its set days, so there's nothing to choose but how it's shown */
  asking?: boolean;
  /** a dealer package covering it (migration 75): its level, how much is in use, and whether it's this listing's now */
  covered?: { tier: string; used?: number; limit?: number; now: boolean } | null;
  /** monthly invoicing (migration 82): what's due can go on the business's account (on hold, and the room before its limit) */
  account?: { hold: boolean; room: number | null } | null;
  /** AutoPay (migration 133): while it's on, a fee from the balance can take it below zero by up to `room` */
  autopay?: { on: boolean; room: number } | null;
  /** the seller's saved cards (migration 132), the one used last first */
  cards?: SavedCard[];
  /** a price test (migration 145): the usual prices while one changes any of the member's (`prices` are their own), and
   *  what the picker says of it */
  usualPrices?: Prices | null;
  test?: PriceTestSaw | null;
  /** a road vehicle while background checks are on (migrations 157 and 159): what each package's covers, whether money owing
   *  can be checked (an extra on a Basic listing, included in the others), and whether this listing's price has its checks
   *  built in, or a free relist keeps its last one */
  background?: BackgroundPlan | null;
}

/**
 * The seller chooses how long their listing runs, when it closes and how it's shown, then pays what's due (migration 47)
 * from their Tyrebiter balance or by card (migration 50), and it goes live straight away (the first website's
 * ListingPlanPicker). Before it's live: everything. Once it's live: a better package or more extras, paying only the
 * difference. A card payment goes to Stripe and comes back to My listings, which confirms it.
 */
@Component({
  selector: 'tb-plan-picker',
  imports: [RouterLink, CardsDown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (view(); as v) {
      <div style="display:flex;flex-direction:column;gap:18px" [attr.data-testid]="'plan-' + v.lotId">
        @if (v.covered; as c) { <div class="notice ok" data-testid="plan-covered">{{ coveredLine(c.tier, c.used, c.limit, c.now) }}</div> }
        @if (!live() && v.asking) { <span class="hint" style="margin:0" data-testid="plan-asking">{{ w.askingLine(askingDays()) }}</span> }
        @if (!live() && !hideRun() && !v.asking) {
          <div style="display:flex;flex-direction:column;gap:10px">
            <b>{{ w.runs }}</b>
            <div class="runpick">
              <label class="field"><span>{{ w.days }}</span>
                <select class="input" (change)="days.set($any($event.target).value)" data-testid="run-days">
                  @for (d of dayList; track d) { <option [value]="d" [selected]="+days() === d">{{ dayLabel(d) }}</option> }
                </select>
              </label>
              <label class="field"><span>{{ w.closesAt }}</span>
                <select class="input" (change)="hour.set($any($event.target).value)" data-testid="end-hour">
                  @for (h of hours; track h) { <option [value]="h" [selected]="+hour() === h">{{ hourLabel(h) }}</option> }
                </select>
              </label>
            </div>
            <span class="hint">{{ w.closesLine(closes()) }}</span>
          </div>
        }

        <div style="display:flex;flex-direction:column;gap:10px">
          <b>{{ w.shown }} <span class="muted" style="font-weight:500">{{ w.pricedFor(v.bandText.toLowerCase()) }}</span></b>
          @if (testLine(); as t) {
            <p class="hint" style="margin:0" data-testid="plan-price-test">{{ t }} <a class="blue" [routerLink]="help.path" [fragment]="help.fragment" style="font-weight:700">{{ pt.why }}</a></p>
          }
          <div class="plans" role="radiogroup" aria-label="Package">
            @for (k of packageKeys; track k) {
              <button type="button" role="radio" [attr.aria-checked]="plan().package === k" [attr.aria-disabled]="below(k)" class="plan" [class.on]="plan().package === k"
                      (click)="pickPackage(k)" [attr.data-testid]="'package-' + k">
                <span class="plan-h"><b>{{ packages[k].name }}</b><span class="plan-price">{{ money(packagePrice(k, v.band, v.prices)) }}@if (usualPackage(k); as u) {<small class="muted" style="display:block;font-size:12px;font-weight:500;text-align:right" [attr.data-testid]="'usual-' + k">{{ u }}</small>}</span></span>
                <ul>@for (d of does(k); track d) { <li>{{ d }}</li> }</ul>
                @if (v.current.package === k && v.hasPaid) { <span class="tag" style="align-self:flex-start">{{ w.yours }}</span> }
              </button>
            }
          </div>
        </div>

        <div class="choice" aria-label="Extras">
          <b>{{ w.extras }}</b>
          @for (e of extraKeys(); track e) {
            @let inc = included(e);
            @let had = hadExtra(e);
            @let on = inc || had || extras().includes(e);
            <label [class.on]="on">
              <input type="checkbox" [checked]="on" [disabled]="inc || had" (change)="toggle(e)" [attr.data-testid]="'extra-' + e" />
              <span><b>{{ extrasInfo[e].name }}: {{ inc ? w.included(packages[plan().package].name) : had ? w.had : money(extraPrice(e, v.prices, v.band)) }}</b>@if (!inc && !had && usualExtra(e); as u) {<span class="muted" [attr.data-testid]="'usual-extra-' + e">{{ u }}</span>}<span class="muted">{{ extrasInfo[e].does }}</span></span>
            </label>
          }
        </div>

        @if (showSub()) {
          <label class="field"><span>{{ w.subtitle }}</span>
            <input class="input" [attr.maxlength]="subMax" [value]="sub()" (input)="sub.set($any($event.target).value)" [placeholder]="w.subtitleExample" data-testid="subtitle" />
            <span class="hint">{{ w.subtitleHint(subMax) }}</span>
          </label>
        }

        <div class="plan-sum" data-testid="plan-sum">
          <div class="row"><span>{{ packages[plan().package].name }}</span><span>{{ money(packagePrice(plan().package, v.band, v.prices)) }}</span></div>
          @for (e of plan().extras; track e) { <div class="row"><span>{{ extrasInfo[e].name }}</span><span>{{ money(extraPrice(e, v.prices, v.band)) }}</span></div> }
          @if (v.paid > 0) { <div class="row"><span>{{ v.covered?.now ? byPackage(v.covered.tier) : w.paid }}</span><span>−{{ money(min(v.paid, price())) }}</span></div> }
          <div class="row total"><span>{{ w.due(due()) }}</span><span data-testid="plan-due">{{ money(due()) }}</span></div>
          @if (checkLine(); as line) { <span class="muted" style="font-size:13px" data-testid="plan-check">{{ line }}</span> }
          @if (underTotal(); as line) { <span class="muted" style="font-size:13px" data-testid="plan-under">{{ line }}</span> }
        </div>

        @if (!v.authenticated && !live()) {
          <div class="notice" data-testid="plan-authenticate">{{ w.authenticate }} <a class="blue" routerLink="/account/balance" [queryParams]="{ back: back() }" style="font-weight:700">{{ w.topUp }}</a></div>
        }
        @if (due() > 0) {
          <div class="chips" role="group" [attr.aria-label]="w.how" data-testid="plan-how">
            @if (v.account) {
              <button type="button" [attr.aria-pressed]="method() === 'account'" [disabled]="!onAccount()" (click)="how.set('account')" data-testid="plan-on-account">{{ a.option }}</button>
            }
            <button type="button" [attr.aria-pressed]="method() === 'balance'" [disabled]="spendable() < due()" (click)="how.set('balance')" data-testid="plan-from-balance">{{ w.fromBalance(money(v.balance)) }}</button>
            <button type="button" [attr.aria-pressed]="method() === 'card'" (click)="how.set('card')" data-testid="plan-by-card">{{ w.byCard }}</button>
          </div>
          @if (method() === 'card') { <tb-cards-down [back]="back()" /> }
          @if (method() === 'card' && cards().length) {
            <div class="choice" role="radiogroup" [attr.aria-label]="pay.which" data-testid="plan-cards">
              @for (c of cards(); track c.id) {
                <label [class.on]="card() === c.id">
                  <input type="radio" name="plan-card" [checked]="card() === c.id" (change)="pickedCard.set(c.id)" [attr.data-testid]="'plan-card-' + c.id" />
                  <span><b>{{ c.name }}</b><span class="muted">{{ cardLine(c) }}</span></span>
                </label>
              }
              <label [class.on]="card() === 'new'">
                <input type="radio" name="plan-card" [checked]="card() === 'new'" (change)="pickedCard.set('new')" data-testid="plan-card-new" />
                <span><b>{{ pay.newWeb }}</b></span>
              </label>
            </div>
          }
          @if (v.account; as acct) {
            <span class="hint" style="margin:0" data-testid="plan-account-note">{{ acct.hold ? a.held : !onAccount() ? a.full(acct.room ?? 0) : a.note }}</span>
          }
          @if (method() === 'balance' && v.balance < due()) {
            <span class="hint" style="margin:0" data-testid="plan-autopay">{{ autopayCovers }}</span>
          }
          @if (spendable() < due() && method() !== 'account') {
            <span class="hint" style="margin:0">{{ w.balanceShort(money(max(v.balance, 0))) }} <a class="blue" routerLink="/account/balance" [queryParams]="{ back: back() }">{{ w.topItUp }}</a>{{ w.orCard }}</span>
          }
        }

        <p class="muted" style="font-size:13px;margin:0">{{ w.noPromise }}</p>

        <button type="button" class="btn btn-blue" (click)="go()" [disabled]="busy() || (live() && !more() && !subChanged())" [attr.data-testid]="'pay-listing-' + v.lotId">
          {{ busy() ? w.busy : method() === 'account' ? a.go(due(), live()) : w.go(due(), fromBalance(), live()) }}
        </button>
        @if (err()) { <div class="notice bad" role="alert" data-testid="plan-error">{{ err() }}</div> }
        @if (said()) { <div class="notice" role="status" data-testid="plan-said">{{ said() }}</div> }
      </div>
    } @else if (loadErr()) {
      <div class="notice bad" role="alert">{{ loadErr() }}</div>
    } @else {
      <span class="muted" aria-busy="true">{{ w.busy }}</span>
    }
  `,
})
export class PlanPicker {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly lotId = input.required<number>();
  /** how long it runs was chosen already (List an item's price step) */
  readonly hideRun = input(false);
  /** where a top-up comes back to */
  readonly back = input('/sell/dashboard');
  /** an extra they came for (My listings' "Add a money owing check"), ticked as it opens */
  readonly want = input<ExtraKey | null>(null);
  /** paid for, listed or changed: the page reads the listing again */
  readonly done = output<{ live: boolean }>();

  readonly w = PLAN_WORDS;
  readonly money = money;
  readonly packages = PACKAGES;
  readonly packageKeys = PACKAGE_KEYS;
  readonly extrasInfo = EXTRAS;
  /** the promotions, and the money owing check where there is one (migration 157) */
  readonly extraKeys = computed(() => PLAN_EXTRAS.filter((e) => e !== CHECK_EXTRA || !!this.view()?.background?.owing));
  readonly packagePrice = packagePrice;
  readonly extraPrice = extraPrice;
  readonly hourLabel = hourLabel;
  readonly subMax = SUBTITLE_MAX;
  readonly dayList = Array.from({ length: RUN_DAYS_MAX - RUN_DAYS_MIN + 1 }, (_, i) => i + RUN_DAYS_MIN);
  readonly hours = Array.from({ length: 24 }, (_, h) => h);
  readonly min = Math.min;
  readonly max = Math.max;
  dayLabel(d: number) { return LIST_WORDS.days(d, DEFAULT_RUN_DAYS); }

  readonly view = signal<PlanView | null>(null);
  readonly loadErr = signal('');
  readonly pkg = signal<PackageKey>('basic');
  readonly extras = signal<ExtraKey[]>([]);
  readonly days = signal(String(DEFAULT_RUN_DAYS));
  readonly hour = signal(String(DEFAULT_END_HOUR));
  readonly sub = signal('');
  readonly how = signal<'balance' | 'card' | 'account'>('balance');
  readonly a = ACCOUNT_PAY;
  readonly pay = PAY_CARD;
  readonly cardLine = cardLine;
  /** the seller's saved cards in date (migration 132), and the one chosen: the one used last, unless they choose another */
  readonly cards = computed(() => payableCards(this.view()?.cards));
  readonly pickedCard = signal<number | 'new' | null>(null);
  readonly card = computed<number | 'new'>(() => {
    const p = this.pickedCard(), list = this.cards();
    if (p === 'new' || (p != null && list.some((c) => c.id === p))) return p;
    return list[0]?.id ?? 'new';
  });
  readonly busy = signal(false);
  readonly err = signal('');
  /** a payment the bank's still taking: we say so, and it goes live once it's through */
  readonly said = signal('');

  readonly live = computed(() => this.view()?.status === 'live');
  /** a paid-for or live listing is never moved down: what's chosen, plus what it already has (a dealer package's level too) */
  private readonly locked = computed(() => this.live() || !!this.view()?.hasPaid || !!this.view()?.covered?.now);
  readonly coveredLine = coveredLine;
  readonly byPackage = (tier: string) => DEALER_WORDS.byPackage(dealerName(tier));
  readonly plan = computed<ListingPlan>(() => {
    const v = this.view();
    const chosen = { package: this.pkg(), extras: this.extras() };
    return v && this.locked() ? mergePlan(v.current, chosen) : cleanPlan(chosen);
  });
  readonly price = computed(() => { const v = this.view(); return v ? planPrice(this.plan(), v.band, v.prices) : 0; });
  readonly due = computed(() => Math.max(this.price() - (this.view()?.paid || 0), 0));
  readonly more = computed(() => { const v = this.view(); return v ? planMore(v.current, this.plan()) : false; });
  readonly closes = computed(() => closeLabel(closeAt(new Date(), Number(this.days()), Number(this.hour()), this.view()?.state ?? null), this.view()?.state ?? null));
  readonly showSub = computed(() => planHas(this.plan(), 'subtitle'));
  readonly subChanged = computed(() => this.showSub() && this.sub().trim() !== (this.view()?.subtitle || '').trim());
  /** the account can take what's due: on, not on hold, and within its limit */
  readonly onAccount = computed(() => { const a = this.view()?.account; return !!a && !a.hold && (a.room == null || a.room >= this.due()); });
  /** how it's paid: on the account when chosen and it can, from the balance when it has enough, else by card */
  readonly method = computed<'balance' | 'card' | 'account'>(() => {
    const v = this.view(), due = this.due();
    if (!v || due <= 0) return 'balance';
    if (this.how() === 'account' && this.onAccount()) return 'account';
    if (this.how() !== 'card' && this.spendable() >= due) return 'balance';
    return 'card';
  });
  readonly fromBalance = computed(() => this.method() === 'balance');
  /** what the balance can pay: what's on it, and while AutoPay's on, how far below zero a fee can take it */
  readonly spendable = computed(() => { const v = this.view(); return v ? v.balance + (v.autopay?.on ? Number(v.autopay.room) || 0 : 0) : 0; });
  readonly autopayCovers = PAY_AUTOPAY.covers;
  readonly underTotal = computed(() => planUnder({ due: this.due(), onAccount: this.method() === 'account', live: this.live(), asking: !!this.view()?.asking, prices: this.view()?.prices }));
  /** what the price does about its background check: built into it, or a free relist keeps its last one (migration 159) */
  readonly checkLine = computed(() => { const b = this.view()?.background; return planCheckLine(b, b?.price); });
  /** a price test (migration 145): what the picker says of the member's own prices, and where Help explains it */
  readonly pt = PRICE_TEST_WORDS;
  readonly testLine = computed(() => priceTestLine(this.view()?.test));
  readonly help = { path: PRICE_TEST_WORDS.href.split('#')[0], fragment: PRICE_TEST_WORDS.href.split('#')[1] };
  /** "Usually $39" beside a package or extra whose price a test changes for the member */
  usualPackage(k: PackageKey): string | null {
    const v = this.view();
    return v?.usualPrices ? usualLine(packagePrice(k, v.band, v.prices), packagePrice(k, v.band, v.usualPrices)) : null;
  }
  usualExtra(e: ExtraKey): string | null {
    const v = this.view();
    return v?.usualPrices ? usualLine(extraPrice(e, v.prices, v.band), extraPrice(e, v.usualPrices, v.band)) : null;
  }
  readonly askingDays = computed(() => classifiedDays(this.view()?.prices));

  constructor() {
    afterNextRender(() => void this.load());
    effect(() => {
      const e = this.want();
      if (e && this.view() && this.extraKeys().includes(e)) this.extras.update((x) => (x.includes(e) ? x : [...x, e]));
    });
  }

  async load() {
    try {
      const v = await firstValueFrom(this.api.get<PlanView>('/api/listing-fee', { lotId: String(this.lotId()) }));
      this.view.set(v);
      this.pkg.set(v.current.package);
      this.extras.set(v.current.extras);
      this.days.set(String(v.runDays ?? DEFAULT_RUN_DAYS));
      this.hour.set(String(v.endHour ?? DEFAULT_END_HOUR));
      this.sub.set(v.subtitle || '');
      // a business invoiced monthly puts it on its account unless it chooses otherwise
      if (v.account && !v.account.hold) this.how.set('account');
    } catch (x) {
      this.loadErr.set(errorText(x));
    }
  }

  /** what a package does, and what its background check covers where there is one */
  does(k: PackageKey): string[] {
    const b = this.view()?.background;
    return b ? [...PACKAGES[k].does, packageCheck(k, b.owing)] : PACKAGES[k].does;
  }
  below(k: PackageKey) {
    const v = this.view();
    return !!v && this.locked() && PACKAGE_KEYS.indexOf(k) < PACKAGE_KEYS.indexOf(v.current.package);
  }
  pickPackage(k: PackageKey) { if (!this.below(k)) this.pkg.set(k); }
  included(e: ExtraKey) { return INCLUDED[this.plan().package].includes(e); }
  hadExtra(e: ExtraKey) { const v = this.view(); return !!v && this.locked() && planHas(v.current, e); }
  toggle(e: ExtraKey) { this.extras.update((x) => (x.includes(e) ? x.filter((y) => y !== e) : [...x, e])); }

  async go() {
    const v = this.view();
    if (!v) return;
    const live = this.live();
    const options = live ? (this.subChanged() ? { subtitle: this.sub() } : null)
      : v.asking ? { subtitle: this.showSub() ? this.sub() : null }
      : { run_days: Number(this.days()), end_hour: Number(this.hour()), subtitle: this.showSub() ? this.sub() : null };
    const problem = options ? optionsProblem(options) : null;
    if (problem) { this.err.set(problem); return; }
    if (live && !this.more() && !this.subChanged()) { this.err.set(this.w.nothingNew); return; }
    this.busy.set(true);
    this.err.set('');
    this.said.set('');
    try {
      if (live && !this.more()) {
        // only the subtitle changed: nothing to pay
        await firstValueFrom(this.api.post('/api/listing-fee/options', { lotId: v.lotId, subtitle: this.sub() }));
        this.done.emit({ live: true });
        await this.load();
        return;
      }
      const method = this.method();
      // a saved card (migration 132): paid in a tap, the bank's check (when it wants one) on Stripe's page
      const card = method === 'card' && this.card() !== 'new' ? this.card() : undefined;
      const d = await firstValueFrom(this.api.post<{ url?: string; live?: boolean; liveError?: string; processing?: boolean; said?: string }>('/api/listing-fee',
        { lotId: v.lotId, plan: this.plan(), options, method, ...(card ? { card } : {}) }));
      if (d.url) { location.href = d.url; return; }
      if (d.processing) { this.said.set(d.said ?? ''); return; }
      if (d.liveError) this.err.set(this.w.notLive(d.liveError));
      this.done.emit({ live: !!d.live });
      await this.load();
    } catch (x) {
      this.err.set(errorText(x));
      this.session.noticed(errorCode(x));
    } finally {
      this.busy.set(false);
    }
  }
}
