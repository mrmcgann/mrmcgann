import { ChangeDetectionStrategy, Component, OnInit, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { METHOD_LABEL, TOPUP_ARRIVES, TOPUP_CARD_HINT, balanceRules, leastTopUp, topUpFee, topUpFeeLine, type BalanceSettings } from '@/lib/balance';
import { money } from '@/lib/format';
import { PAY_CARD, cardLine, payableCards, type SavedCard } from '@/lib/savedCards';
import { Api } from '../core/api';
import { errorCode, errorText } from '../core/errors';
import { Session, type Bank } from '../core/session';
import { CardsDown } from './cards-down';
import { PayBox } from './pay-box';

type Method = 'card' | 'payid' | 'bank';
export interface StartedTopup { id: number; amount: number; fee: number; total: number; method: Method; reference: string }

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);

/**
 * Top up the Tyrebiter balance (migration 50): an amount, how to pay, the fee shown before paying. A card goes to
 * Stripe's own page and comes back to `back`, or (migration 132) a saved card pays in a tap, the reference site's "select your
 * payment method", the bank's check (when it wants one) on Stripe's page, back to `back`; PayID or a bank transfer shows
 * our details and the reference that matches it. The balance page and joining's last step.
 */
@Component({
  selector: 'tb-top-up',
  imports: [PayBox, RouterLink, CardsDown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (waiting(); as w) {
      <div class="topup" data-testid="topup-waiting">
        <b>Send {{ cents(w.total) }} with the reference {{ w.reference }}.</b>
        <tb-pay-box [amount]="w.total" [reference]="w.reference" [bank]="bank()!" [note]="arrives" />
        <button type="button" class="linkbtn" style="align-self:flex-start" (click)="waiting.set(null)">Top up a different way</button>
      </div>
    } @else {
      <form class="topup" [class.compact]="compact()" (submit)="go($event)" novalidate data-testid="topup">
        <div class="field"><span>How much</span>
          <div class="chips" role="group" aria-label="Amount">
            @for (c of chips(); track c) { <button type="button" [attr.aria-pressed]="n() === c" (click)="pick(c)">{{ cents(c) }}</button> }
          </div>
          <input class="input" inputmode="decimal" [value]="amount()" (input)="amount.set($any($event.target).value)" aria-label="Amount in dollars" data-testid="topup-amount" />
        </div>
        @if (cardOn()) { <tb-cards-down /> }
        @if (methods().length) {
          <div class="field"><span>Pay by</span>
            <div class="chips" role="group" aria-label="Pay by">
              @for (m of methods(); track m) { <button type="button" [attr.aria-pressed]="chosen() === m" (click)="method.set(m)" [attr.data-testid]="'topup-' + m">{{ label[m] }}</button> }
            </div>
          </div>
        }
        @if (chosen() === 'card' && saved().length) {
          <div class="choice" role="radiogroup" [attr.aria-label]="pay.which" data-testid="topup-cards">
            <b>{{ pay.which }}</b>
            @for (c of saved(); track c.id) {
              <label [class.on]="card() === c.id">
                <input type="radio" name="topup-card" [checked]="card() === c.id" (change)="chooseCard(c.id)" [attr.data-testid]="'topup-card-' + c.id" />
                <span><b>{{ c.name }}</b><span class="muted">{{ line(c) }}</span></span>
              </label>
            }
            <label [class.on]="card() === 'new'">
              <input type="radio" name="topup-card" [checked]="card() === 'new'" (change)="chooseCard('new')" data-testid="topup-card-new" />
              <span><b>{{ pay.newWeb }}</b></span>
            </label>
          </div>
        }
        <div class="plan-sum">
          <div class="row"><span>Onto your balance</span><span>{{ ok() ? cents(n()) : '–' }}</span></div>
          <div class="row"><span>Top-up fee</span><span>{{ ok() ? cents(fee()) : '–' }}</span></div>
          <div class="row total"><span>You pay</span><span data-testid="topup-total">{{ ok() ? cents(n() + fee()) : '–' }}</span></div>
          <span class="muted" style="font-size:13px">{{ feeLine() }} Including GST.</span>
        </div>
        @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
        @if (!methods().length) { <div class="notice">Topping up isn't available right now. Try again soon.</div> }
        <button class="btn btn-blue" [disabled]="busy() || !ok() || !chosen()" data-testid="topup-go">{{ busy() ? 'One moment…' : ok() ? 'Top up ' + cents(n()) : 'Top up' }}</button>
        @if (chosen() === 'card') {
          @if (card() === 'new') { <span class="hint" style="margin:0">{{ cardHint }}</span> }
          <a class="blue" routerLink="/account/cards" style="font-weight:700;font-size:14px;align-self:flex-start" data-testid="topup-manage">{{ saved().length ? pay.manage : pay.save }}</a>
        }
        @if (said()) { <div class="notice" role="status">{{ said() }}</div> }
      </form>
    }
  `,
})
export class TopUp implements OnInit {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly settings = input<BalanceSettings | null>(null);
  readonly bank = input<Bank | null>(null);
  /** card payments are set up (or test mode, where they're recorded at once) */
  readonly cardOn = input(true);
  /** where Stripe's page comes back to */
  readonly back = input.required<string>();
  readonly suggested = input<number | null>(null);
  /** the balance now: in debt, what's owed can be paid exactly, below the usual least (migration 133, as the reference site's) */
  readonly balance = input<number | null>(null);
  readonly compact = input(false);
  /** paid: on the balance now (test mode); otherwise waiting for a transfer */
  readonly done = output<{ paid: boolean; topup: StartedTopup }>();

  readonly label = METHOD_LABEL as Record<Method, string>;
  readonly arrives = TOPUP_ARRIVES;
  readonly cardHint = TOPUP_CARD_HINT;
  readonly cents = cents;
  readonly amount = signal('');
  readonly method = signal<Method | null>(null);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly waiting = signal<StartedTopup | null>(null);
  readonly said = signal('');
  readonly pay = PAY_CARD;
  /** the member's saved cards in date (migration 132), the one used last first: read after the first render */
  readonly saved = signal<SavedCard[]>([]);
  private readonly picked = signal<number | 'new' | null>(null);
  /** the saved card chosen (the one used last, unless they choose another), or a new card on Stripe's page */
  readonly card = computed<number | 'new'>(() => {
    const p = this.picked(), list = this.saved();
    if (p === 'new' || (p != null && list.some((c) => c.id === p))) return p;
    return list[0]?.id ?? 'new';
  });
  line(c: SavedCard): string { return cardLine(c); }
  chooseCard(c: number | 'new') { this.picked.set(c); }

  constructor() {
    afterNextRender(() => void this.loadCards());
  }

  private async loadCards(): Promise<void> {
    if (!this.cardOn()) return;
    try {
      const d = await firstValueFrom(this.api.get<{ cards: SavedCard[] }>('/api/cards'));
      this.saved.set(payableCards(d.cards));
    } catch {
      // no saved cards to offer: a new card on Stripe's page, as before
    }
  }

  readonly rules = computed(() => balanceRules(this.settings()));
  /** the least that can go on: what's owed when it's less than the usual least */
  readonly least = computed(() => leastTopUp(this.balance(), this.settings()));
  /** what's owed, when the balance is below zero (and it can be paid in one top-up) */
  readonly owed = computed(() => { const b = Number(this.balance()) || 0, o = Math.round(-b * 100) / 100; return b < 0 && o <= this.rules().maxTopup ? o : null; });
  readonly chips = computed(() => {
    const least = this.least(), o = this.owed();
    return [...(o != null ? [o] : []), this.rules().minTopup, 20, 50, 100].filter((c, i, a) => c >= least && a.indexOf(c) === i);
  });
  readonly n = computed(() => Math.round(Number(this.amount().replace(/[^0-9.]/g, '')) * 100) / 100);
  readonly ok = computed(() => this.n() >= this.least() && this.n() <= this.rules().maxTopup);
  readonly fee = computed(() => (this.ok() ? topUpFee(this.n(), this.settings()) : 0));
  readonly feeLine = computed(() => topUpFeeLine(this.settings()));
  readonly bankOn = computed(() => !!this.bank()?.bsb && !!this.bank()?.account);
  readonly methods = computed<Method[]>(() => [
    ...(this.cardOn() ? ['card' as const] : []),
    ...(this.bankOn() && this.bank()?.payId ? ['payid' as const] : []),
    ...(this.bankOn() ? ['bank' as const] : []),
  ]);
  /** the way they chose, or the first there is (not a card while those aren't working, if there's another) */
  readonly chosen = computed<Method | null>(() => {
    const m = this.method(), all = this.methods();
    if (m && all.includes(m)) return m;
    return (this.session.cardsDown() ? all.find((x) => x !== 'card') : null) ?? all[0] ?? null;
  });

  ngOnInit() {
    const least = this.least();
    this.amount.set(String(Math.max(this.suggested() ?? this.owed() ?? this.rules().minTopup, least)));
  }

  pick(c: number) { this.amount.set(String(c)); }

  async go(e: Event) {
    e.preventDefault();
    const r = this.rules();
    if (!this.ok()) { this.err.set(this.n() < this.least() ? `Top up at least ${cents(this.least())}.` : `Top up at most ${cents(r.maxTopup)} at a time.`); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      const card = this.chosen() === 'card' && this.card() !== 'new' ? this.card() : undefined;
      const d = await firstValueFrom(this.api.post<{ url?: string; redirect?: string; paid?: boolean; processing?: boolean; said?: string; topup: StartedTopup }>(
        '/api/balance', { op: 'topup', amount: this.n(), method: this.chosen(), back: this.back(), ...(card ? { card } : {}) }));
      if (d.url) { location.href = d.url; return; }
      // the bank wants to check it's them: its page, then back here
      if (d.redirect) { location.href = d.redirect; return; }
      if (d.processing) { this.busy.set(false); this.said.set(d.said || ''); return; }
      this.busy.set(false);
      if (d.paid) { this.done.emit({ paid: true, topup: d.topup }); return; }
      this.waiting.set(d.topup);
      this.done.emit({ paid: false, topup: d.topup });
    } catch (x) {
      this.busy.set(false);
      this.err.set(errorText(x));
      this.session.noticed(errorCode(x));
    }
  }
}
