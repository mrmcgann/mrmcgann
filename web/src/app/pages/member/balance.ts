import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  AUTH_FREE, AUTH_UNLOCKS, BALANCE_PAYS, ENTRY_LABEL, GST_RECEIPTS_LINE, METHOD_LABEL, authenticateLine, balanceRules, gstMonthName,
  minWithdrawal, withdrawLine, withdrawalPayout, type BalanceSettings,
} from '@/lib/balance';
import { money } from '@/lib/format';
import { cashoutLines, type CashoutWait } from '@/lib/cashout';
import { safePath } from '@/lib/safePath';
import { SAVED_CARD_SAID } from '@/lib/savedCards';
import { AUTOPAY_BALANCE, balanceLine, owesLine, type AutoPayState } from '@/lib/autopay';
import { REFUNDS_PAGE, refundPaper, refundWhere, refundWhy, type FeeRefund } from '@/lib/refunds';
import { Api } from '../../core/api';
import { Session, type Bank, type Me } from '../../core/session';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';
import { PayBox } from '../../shared/pay-box';
import { TopUp } from '../../shared/top-up';

/** my_balance(): the balance, when they were authenticated, the rules, and what's on it, waiting and on its way back. */
export interface MyBalance {
  balance: number; authenticated_at: string | null; settings: BalanceSettings;
  entries: { id: number; kind: string; amount: number; note: string | null; lot_id: number | null; at: string }[];
  pending: { id: number; amount: number; fee: number; total: number; method: string; reference: string; at: string }[];
  withdrawals: ({ id: number; amount: number; fee: number; payout: number; status: string; account: string; at: string; paid_at: string | null } & CashoutWait)[];
  /** AutoPay (migration 133): whether it's on, its card, and the week's charge */
  autopay?: AutoPayState | null;
}
/** A month with a GST receipt ready (my_gst_receipts()). */
export interface GstReceiptMonth { month: string; total: number; lines: number }

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);
const signed = (n: number) => (n < 0 ? `−${cents(-n)}` : cents(n));
const day = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Brisbane' });

/**
 * The member's Tyrebiter balance (migration 50), the reference site's way: authentication by a top-up, what it's paid for, the
 * top-ups waiting for a transfer, taking it back to their bank, and each month's GST receipt (migration 56).
 */
@Component({
  selector: 'tb-balance',
  imports: [RouterLink, AccountNav, PayBox, TopUp],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="balance" [profile]="me()?.profile ?? null" />
        @if (b(); as b) {
          <div class="dep bal" data-testid="balance-home">
            <div class="dep-top">
              <h1 class="d2">Your balance.</h1>
              <p class="lede" style="margin:0;font-size:19px">{{ pays }}</p>
            </div>

            @if (justPaid() || checking()) {
              <div class="notice ok" role="status">{{ justPaid() ? 'Your top-up is on your balance.' : 'Checking your payment…' }}
                @if (back()) { <a class="blue" [routerLink]="backPath()" [queryParams]="backQuery()" style="font-weight:700">Back to where you were</a> }
              </div>
            }
            @if (notPaid()) { <div class="notice bad" role="alert" data-testid="balance-not-paid">{{ notPaid() }}</div> }

            <div class="dep-hero">
              <div class="paddle" [class.empty]="!(bal() > 0)" data-testid="balance-card">
                <span class="lbl">{{ name() ? name() + "'s balance" : 'Your balance' }}</span>
                <span class="big" data-testid="balance-amount">{{ signed(bal()) }}</span>
                <span class="sub" data-testid="balance-sub">{{ bal() < 0 ? (owes() || 'Top up to clear it before you list again.') : authed() ? 'Spend it on listing fees and promotions, or take it back.' : 'Top up at least ' + cents(rules().minTopup) + ' to get authenticated.' }}</span>
                <span class="authbadge" [class.on]="authed()" data-testid="auth-badge">{{ authed() ? '★ Authenticated since ' + day(b.authenticated_at!) : 'Not authenticated yet' }}</span>
              </div>
              <div class="dep-facts">
                <h2 class="boxh" style="font-size:17px">{{ authed() ? "You're authenticated." : 'Get authenticated to' }}</h2>
                <ul class="authlist">@for (u of unlocks; track u) { <li>{{ u }}</li> }</ul>
                @if (!authed()) { <span class="muted" style="font-size:14px">{{ authLine() }} {{ free }}</span> }
              </div>
            </div>

            <section class="dep-sec" aria-labelledby="top-h">
              <h2 id="top-h">{{ authed() ? 'Top up.' : 'Top up ' + cents(rules().minTopup) + ' or more.' }}</h2>
              <tb-top-up [settings]="b.settings" [bank]="bank()" [cardOn]="cardOn()" [back]="here()" [balance]="bal()" (done)="topupDone($event.paid)" />
            </section>

            <section class="dep-sec" aria-labelledby="ab-h" data-testid="balance-autopay">
              <h2 id="ab-h">{{ autopay.manage }}.</h2>
              <p class="muted" style="margin:0">{{ abLine() }}</p>
              <a class="blue" routerLink="/account/autopay" style="font-weight:700;align-self:flex-start" data-testid="balance-autopay-link">{{ b.autopay?.on ? autopay.manage + ' ›' : autopay.setUp + ' ›' }}</a>
            </section>

            @if (b.pending.length && bank()) {
              <section class="dep-sec" aria-labelledby="wait-h">
                <h2 id="wait-h">Waiting for your payment.</h2>
                @for (p of b.pending; track p.id) {
                  <div class="soft" style="gap:10px" [attr.data-testid]="'pending-' + p.id">
                    <b>{{ cents(p.total) }} by {{ methods[p.method] || p.method }}, started {{ day(p.at) }}</b>
                    <tb-pay-box [amount]="p.total" [reference]="p.reference" [bank]="bank()!" />
                    <button type="button" class="linkbtn" style="align-self:flex-start" [disabled]="busy()" (click)="post({ op: 'cancel-topup', id: p.id })">Cancel this top-up</button>
                  </div>
                }
              </section>
            }

            <section class="dep-sec" aria-labelledby="hist-h">
              <h2 id="hist-h">What's on it.</h2>
              @if (!b.entries.length) { <p class="muted">Nothing yet. Your top-ups, listing fees and success fees show here.</p> } @else {
                <div class="dep-list" data-testid="balance-entries">
                  @for (e of b.entries; track e.id) {
                    <div class="dep-row">
                      <span><b>{{ entryLabel[e.kind] || e.kind }}</b><span class="muted"> · {{ day(e.at) }}{{ e.note ? ' · ' + e.note : '' }}</span>@if (e.lot_id) { · <a class="blue" [routerLink]="['/lot', e.lot_id]">listing</a> }</span>
                      <b [class.neg]="e.amount < 0" [class.pos]="!(e.amount < 0)">{{ e.amount < 0 ? signed(e.amount) : '+' + cents(e.amount) }}</b>
                    </div>
                  }
                </div>
              }
            </section>

            <section class="dep-sec" aria-labelledby="wd-h">
              <h2 id="wd-h">Take it back.</h2>
              <p class="muted">{{ withdrawText() }} We pay it into an account in your name, usually the next business day.</p>
              @if (open(); as o) {
                <div class="soft" data-testid="withdrawal-open">
                  <b>{{ cents(o.payout) }} on its way to the account ending {{ o.account.slice(-3) }}.</b>
                  <span class="muted">Asked for {{ day(o.at) }}: {{ cents(o.amount) }} less the {{ cents(o.fee) }} fee.</span>
                  @for (line of waits(o); track line) { <span data-testid="withdrawal-waits">{{ line }}</span> }
                  <button type="button" class="linkbtn" style="align-self:flex-start" [disabled]="busy()" (click)="post({ op: 'cancel-withdrawal', id: o.id })">Cancel it</button>
                </div>
              } @else if (bal() >= minOut()) {
                <form class="wdform" (submit)="withdraw($event)" novalidate data-testid="withdraw-form">
                  <label class="field"><span>Amount</span><input class="input" inputmode="decimal" [value]="wAmount()" (input)="wAmount.set($any($event.target).value)" [placeholder]="'Up to ' + cents(bal())" /></label>
                  <label class="field"><span>Name on the account</span><input class="input" name="name" [value]="fullName()" autocomplete="name" /></label>
                  <div class="row2">
                    <label class="field"><span>BSB</span><input class="input" name="bsb" inputmode="numeric" maxlength="7" placeholder="000-000" /></label>
                    <label class="field"><span>Account number</span><input class="input" name="account" inputmode="numeric" maxlength="10" /></label>
                  </div>
                  @if (wNumber() > 0) { <span class="hint" style="margin:0">We'll pay {{ cents(payout()) }} after the {{ cents(rules().withdrawalFee) }} fee.</span> }
                  <button class="btn btn-dark" [disabled]="busy()">{{ busy() ? 'One moment…' : 'Withdraw' }}</button>
                </form>
              } @else { <p class="muted">You can withdraw once your balance is {{ cents(minOut()) }} or more.</p> }
              @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status">{{ m.text }}</div> }
              @if (done().length) {
                <div class="dep-list">
                  @for (x of done(); track x.id) {
                    <div class="dep-row"><span><b>{{ x.status === 'paid' ? 'Paid to your bank' : 'Cancelled' }}</b><span class="muted"> · {{ day(x.paid_at || x.at) }} · account {{ x.account }}</span></span><b>{{ cents(x.payout) }}</b></div>
                  }
                </div>
              }
            </section>

            <!-- our fees given back (migration 142): where each went, why, and where it's written down -->
            @if (refunds().length) {
              <section class="dep-sec" id="refunds" aria-labelledby="refunds-h" data-testid="balance-refunds">
                <h2 id="refunds-h">{{ rw.title }}.</h2>
                <p class="muted">{{ rw.lede }}</p>
                <div class="dep-list">
                  @for (r of refunds(); track r.id) {
                    <div class="dep-row" style="align-items:flex-start" [attr.data-testid]="'refund-' + r.id">
                      <span style="display:flex;flex-direction:column;gap:2px;min-width:0">
                        <b>{{ r.what }}</b>
                        <span [class.errmsg]="r.status === 'failed'" [class.muted]="r.status !== 'failed'" [attr.data-testid]="'refund-where-' + r.id">{{ where(r) }} · {{ day(r.at) }}</span>
                        <span class="muted">{{ why(r.why) }}</span>
                        @if (paper(r); as pp) {
                          @switch (pp.kind) {
                            @case ('note') { <a class="blue" [href]="'/api/refunds/' + r.id + '/note'" target="_blank" rel="noreferrer" [attr.data-testid]="'refund-note-' + r.id">{{ pp.label }} ›</a> }
                            @case ('receipt') { <a class="blue" [href]="'/api/balance/gst-receipt?m=' + r.receipt" target="_blank" rel="noreferrer">{{ pp.label }} ›</a> }
                            @default { <a class="blue" routerLink="/account/invoicing">{{ pp.label }} ›</a> }
                          }
                        }
                      </span>
                      <b style="white-space:nowrap">{{ cents(+r.amount) }}</b>
                    </div>
                  }
                </div>
              </section>
            }

            <section class="dep-sec" aria-labelledby="gst-h">
              <h2 id="gst-h">GST receipts.</h2>
              <p class="muted">{{ gstLine }}</p>
              @if (!receipts().length) { <p class="muted">None yet.</p> } @else {
                <div class="dep-list" data-testid="gst-receipts">
                  @for (r of receipts(); track r.month) {
                    <div class="dep-row">
                      <span><b>{{ monthName(r.month) }}</b><span class="muted"> · {{ r.lines }} fee{{ r.lines === 1 ? '' : 's' }} · {{ signed(r.total) }}</span></span>
                      <a class="blue" [href]="'/api/balance/gst-receipt?m=' + r.month" target="_blank" rel="noreferrer">Tax invoice ›</a>
                    </div>
                  }
                </div>
              }
            </section>
          </div>
        } @else {
          <p class="muted" data-testid="balance-loading">Loading…</p>
        }
      </div>
    </div>
  `,
})
export class BalancePage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly pays = BALANCE_PAYS;
  readonly unlocks = AUTH_UNLOCKS;
  readonly free = AUTH_FREE;
  readonly gstLine = GST_RECEIPTS_LINE;
  readonly entryLabel = ENTRY_LABEL;
  readonly methods = METHOD_LABEL;
  readonly cents = cents;
  readonly signed = signed;
  readonly day = day;
  readonly monthName = gstMonthName;
  readonly autopay = AUTOPAY_BALANCE;
  /** our fees given back (migration 142) */
  readonly rw = REFUNDS_PAGE;
  readonly where = refundWhere;
  readonly paper = refundPaper;
  readonly why = refundWhy;
  readonly refunds = signal<FeeRefund[]>([]);
  private readonly fragment = inject(ActivatedRoute).snapshot.fragment;

  /** where they came from to top up (List an item, a bid), to go back to after */
  readonly back = signal(this.query.get('back') ? safePath(this.query.get('back'), '') || null : null);
  readonly me = signal<Me | null>(null);
  readonly b = signal<MyBalance | null>(null);
  readonly receipts = signal<GstReceiptMonth[]>([]);
  readonly justPaid = signal(false);
  readonly checking = signal(false);
  /** back from the bank's check on a saved card's payment, and it wasn't paid */
  readonly notPaid = signal('');
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly wAmount = signal('');

  readonly rules = computed(() => balanceRules(this.b()?.settings));
  readonly bal = computed(() => Number(this.b()?.balance) || 0);
  readonly authed = computed(() => !!this.b()?.authenticated_at);
  /** AutoPay (migration 133): its line, and when what's owed is charged */
  readonly abLine = computed(() => balanceLine(this.b()?.autopay));
  readonly owes = computed(() => owesLine(this.b()?.autopay));
  readonly authLine = computed(() => authenticateLine(this.b()?.settings));
  readonly withdrawText = computed(() => withdrawLine(this.b()?.settings));
  readonly minOut = computed(() => minWithdrawal(this.b()?.settings));
  readonly open = computed(() => this.b()?.withdrawals.find((w) => w.status === 'requested') ?? null);
  /** why it isn't paid straight away, when it isn't (migration 181) */
  readonly waits = (w: CashoutWait) => cashoutLines(w);
  readonly done = computed(() => this.b()?.withdrawals.filter((w) => w.status !== 'requested') ?? []);
  readonly wNumber = computed(() => Math.round(Number(this.wAmount().replace(/[^0-9.]/g, '')) * 100) / 100);
  readonly payout = computed(() => Math.max(withdrawalPayout(this.wNumber(), this.b()?.settings), 0));
  readonly name = computed(() => this.me()?.profile?.first_name || '');
  readonly fullName = computed(() => [this.me()?.profile?.first_name, this.me()?.profile?.last_name].filter(Boolean).join(' '));
  readonly bank = computed<Bank | null>(() => { const k = this.me()?.config?.bank; return k?.bsb && k.account ? k : null; });
  readonly cardOn = computed(() => !!this.me()?.config && (this.me()!.config.stripe || this.me()!.config.testMode));
  readonly here = computed(() => `/account/balance${this.back() ? `?back=${encodeURIComponent(this.back()!)}` : ''}`);
  readonly backPath = computed(() => (this.back() || '/').split('?')[0]);
  readonly backQuery = computed(() => Object.fromEntries(new URLSearchParams((this.back() || '').split('?')[1] || '').entries()));

  constructor() {
    privatePage('Your balance');
    afterNextRender(() => void this.start());
  }

  private async start() {
    const me = await this.session.member(this.router.url);
    if (!me) return;
    this.me.set(me);
    // back from Stripe's page: record it (Stripe's webhook records it too; the same payment counts once)
    const sid = this.query.get('session');
    if (sid && /^cs_[A-Za-z0-9_]+$/.test(sid)) {
      this.checking.set(true);
      const d = await firstValueFrom(this.api.post<{ ok: boolean }>('/api/balance', { op: 'confirm', sessionId: sid })).catch(() => ({ ok: false }));
      this.checking.set(false);
      this.justPaid.set(!!d.ok);
      await this.router.navigateByUrl(this.here(), { replaceUrl: true });
    }
    // back from the bank's check on a saved card's payment (migration 132): recorded if Stripe says it's paid
    const pi = this.query.get('payment_intent');
    if (pi && /^pi_[A-Za-z0-9_]+$/.test(pi)) {
      this.checking.set(true);
      const d = await firstValueFrom(this.api.post<{ ok: boolean }>('/api/balance', { op: 'confirm-intent', intentId: pi })).catch(() => ({ ok: false }));
      this.checking.set(false);
      this.justPaid.set(!!d.ok);
      if (!d.ok) this.notPaid.set(SAVED_CARD_SAID.notCharged);
      await this.router.navigateByUrl(this.here(), { replaceUrl: true });
    }
    await this.reload();
    // a refund's notice comes to its list (#refunds), once it's on the page
    if (this.fragment === 'refunds') setTimeout(() => document.getElementById('refunds')?.scrollIntoView());
  }

  private async reload() {
    const [b, receipts, refunds] = await Promise.all([
      firstValueFrom(this.api.get<MyBalance>('/api/balance')),
      firstValueFrom(this.api.get<GstReceiptMonth[]>('/api/balance/gst-receipts')).catch(() => []),
      firstValueFrom(this.api.get<{ refunds: FeeRefund[] }>('/api/refunds')).catch(() => ({ refunds: [] })),
    ]);
    this.b.set(b);
    this.receipts.set(receipts || []);
    this.refunds.set(refunds?.refunds ?? []);
  }

  async post(body: Record<string, unknown>): Promise<{ withdrawal?: { payout?: number } } | null> {
    this.busy.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ withdrawal?: { payout?: number } }>('/api/balance', body));
      await this.reload();
      this.me.set(await this.session.load(true));
      return d;
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  async withdraw(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const d = await this.post({ op: 'withdraw', amount: this.wAmount(), name: f.get('name'), bsb: f.get('bsb'), account: f.get('account') });
    if (d) {
      this.msg.set({ ok: true, text: `Done. We'll pay ${cents(Number(d.withdrawal?.payout) || 0)} into your account, usually the next business day.` });
      this.wAmount.set('');
    }
  }

  async topupDone(paid: boolean) {
    if (!paid) return;
    this.justPaid.set(true);
    await this.reload();
    this.me.set(await this.session.load(true));
  }
}
