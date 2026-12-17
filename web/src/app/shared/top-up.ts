import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { METHOD_LABEL, TOPUP_ARRIVES, TOPUP_CARD_HINT, balanceRules, topUpFee, topUpFeeLine, type BalanceSettings } from '@/lib/balance';
import { money } from '@/lib/format';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import type { Bank } from '../core/session';
import { PayBox } from './pay-box';

type Method = 'card' | 'payid' | 'bank';
export interface StartedTopup { id: number; amount: number; fee: number; total: number; method: Method; reference: string }

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);

/**
 * Top up the Tyrebiter balance (migration 50): an amount, how to pay, the fee shown before paying. A card goes to
 * Stripe's own page and comes back to `back`; PayID or a bank transfer shows our details and the reference that matches
 * it. The balance page and joining's last step.
 */
@Component({
  selector: 'tb-top-up',
  imports: [PayBox],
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
        @if (methods().length) {
          <div class="field"><span>Pay by</span>
            <div class="chips" role="group" aria-label="Pay by">
              @for (m of methods(); track m) { <button type="button" [attr.aria-pressed]="chosen() === m" (click)="method.set(m)" [attr.data-testid]="'topup-' + m">{{ label[m] }}</button> }
            </div>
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
        @if (chosen() === 'card') { <span class="hint" style="margin:0">{{ cardHint }}</span> }
      </form>
    }
  `,
})
export class TopUp implements OnInit {
  private readonly api = inject(Api);
  readonly settings = input<BalanceSettings | null>(null);
  readonly bank = input<Bank | null>(null);
  /** card payments are set up (or test mode, where they're recorded at once) */
  readonly cardOn = input(true);
  /** where Stripe's page comes back to */
  readonly back = input.required<string>();
  readonly suggested = input<number | null>(null);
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

  readonly rules = computed(() => balanceRules(this.settings()));
  readonly chips = computed(() => { const min = this.rules().minTopup; return [min, 20, 50, 100].filter((c, i, a) => c >= min && a.indexOf(c) === i); });
  readonly n = computed(() => Math.round(Number(this.amount().replace(/[^0-9.]/g, '')) * 100) / 100);
  readonly ok = computed(() => this.n() >= this.rules().minTopup && this.n() <= this.rules().maxTopup);
  readonly fee = computed(() => (this.ok() ? topUpFee(this.n(), this.settings()) : 0));
  readonly feeLine = computed(() => topUpFeeLine(this.settings()));
  readonly bankOn = computed(() => !!this.bank()?.bsb && !!this.bank()?.account);
  readonly methods = computed<Method[]>(() => [
    ...(this.cardOn() ? ['card' as const] : []),
    ...(this.bankOn() && this.bank()?.payId ? ['payid' as const] : []),
    ...(this.bankOn() ? ['bank' as const] : []),
  ]);
  /** the way they chose, or the first there is */
  readonly chosen = computed<Method | null>(() => { const m = this.method(); return m && this.methods().includes(m) ? m : this.methods()[0] ?? null; });

  ngOnInit() {
    const min = this.rules().minTopup;
    this.amount.set(String(Math.max(this.suggested() ?? min, min)));
  }

  pick(c: number) { this.amount.set(String(c)); }

  async go(e: Event) {
    e.preventDefault();
    const r = this.rules();
    if (!this.ok()) { this.err.set(this.n() < r.minTopup ? `Top up at least ${cents(r.minTopup)}.` : `Top up at most ${cents(r.maxTopup)} at a time.`); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ url?: string; paid?: boolean; topup: StartedTopup }>('/api/balance', { op: 'topup', amount: this.n(), method: this.chosen(), back: this.back() }));
      if (d.url) { location.href = d.url; return; }
      this.busy.set(false);
      if (d.paid) { this.done.emit({ paid: true, topup: d.topup }); return; }
      this.waiting.set(d.topup);
      this.done.emit({ paid: false, topup: d.topup });
    } catch (x) {
      this.busy.set(false);
      this.err.set(errorText(x));
    }
  }
}
