import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  INVOICE_STATUS, INVOICING_PAGE, PAYMENT_METHOD, PAYMENT_STATUS, billingDate, billingMonth, chargeDay, chargeLine, methodLabel,
  type MyInvoicing, type PayBy,
} from '@/lib/billing';
import { moneyAuto } from '@/lib/format';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';

type Answer = { url?: string; page?: MyInvoicing; said?: string; saved?: boolean; paid?: boolean };

/**
 * Monthly invoicing (/account/invoicing; migration 82), the way the reference site invoices its dealers: a business adds a way to
 * pay on Stripe's own page (a bank account for direct debit, or a card) and asks; once our team says yes, what goes on
 * its account is listed here as it's made, the month's invoice comes on the 1st (its PDF here), and it's taken on the
 * 20th unless it's paid sooner (Pay now, by card; or by bank transfer naming the invoice). Turning it off is asked on
 * the page, never in a pop-up.
 */
@Component({
  selector: 'tb-invoicing',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .iv{display:flex;flex-direction:column;gap:22px;min-width:0}
    .iv-card{display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}
    .iv-card h2{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .iv-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    .iv-how{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch}
    .iv-nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
    .iv-num{padding:14px 16px;border-radius:16px;background:var(--panel);display:flex;flex-direction:column;gap:4px}
    .iv-num b{font-size:24px;font-weight:800}
    .iv-list{display:flex;flex-direction:column}
    .iv-line{display:flex;flex-wrap:wrap;gap:6px 12px;justify-content:space-between;align-items:baseline;padding:10px 0;border-bottom:1px solid var(--line)}
    .iv-line>:first-child{flex:1 1 220px;min-width:0}
    .iv-line>:last-child{margin-left:auto}
    .iv-line b{white-space:nowrap}
    .iv-row .btn{max-width:100%;white-space:normal;height:auto;min-height:54px;padding-block:12px;text-align:center}
    .iv-tag{font-size:13px;font-weight:700;padding:3px 10px;border-radius:999px;background:var(--panel);white-space:nowrap}
    .iv-tag.overdue,.iv-tag.failed{background:var(--berry)}
    .iv-tag.paid{background:var(--mint)}
    .iv-bank{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:0}
    .iv-bank dt{font-weight:700}
    .iv-bank dd{margin:0}
    .iv-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .iv-ask span{flex:1 1 260px;font-weight:600}
    .iv-tick{display:flex;gap:10px;align-items:flex-start;font-weight:600}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="invoicing" [profile]="session.me()?.profile ?? null" />
        <div class="iv" data-testid="invoicing-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}.</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="invoicing-said">{{ s }}</p> }
          @if (error(); as e) { <p class="errmsg" role="alert" style="margin:0" data-testid="invoicing-error">{{ e }}</p> }
          @if (failed()) {
            <div class="empty" data-testid="invoicing-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (!data()) {
            <p class="muted">{{ w.loading }}</p>
          } @else {
            @let d = data()!;
            @let a = d.account;
            @if (!d.business) {
              <div class="notice iv-row" data-testid="invoicing-not-business"><span style="flex:1 1 260px">{{ w.notBusiness }}</span><a class="btn btn-dark" routerLink="/account" fragment="business">{{ w.details }}</a></div>
            } @else if (!d.authenticated) {
              <div class="notice iv-row" data-testid="invoicing-authenticate"><span style="flex:1 1 260px">{{ w.notAuthenticated }}</span><a class="btn btn-dark" routerLink="/account/balance">{{ w.topUp }}</a></div>
            } @else {
              @if (a?.status === 'open') {
                @if (a.hold === 'overdue') { <p class="notice bad" style="margin:0" data-testid="invoicing-held">{{ w.heldOverdue }}</p> }
                @else if (a.hold === 'staff') { <p class="notice bad" style="margin:0" data-testid="invoicing-held">{{ w.heldStaff(a.hold_why) }}</p> }
                @else { <p class="notice ok" style="margin:0" data-testid="invoicing-on">{{ w.on }}</p> }
              }
              @if (a?.status === 'asked') { <p class="notice" style="margin:0" data-testid="invoicing-asked">{{ w.asked }}</p> }
              @if (a?.status === 'declined') { <p class="notice" style="margin:0" data-testid="invoicing-declined">{{ w.declined(a.declined_why) }}</p> }
              @if (a?.status === 'closed') { <p class="notice" style="margin:0" data-testid="invoicing-closed">{{ w.closed }}</p> }

              @if (a?.status !== 'open' && a?.status !== 'asked') {
                <ul class="iv-how" data-testid="invoicing-how">@for (h of w.how; track $index) { <li>{{ h }}</li> }</ul>
              }

              <div class="admin-card iv-card" role="region" aria-labelledby="iv-pay-h" data-testid="invoicing-method">
                <h2 id="iv-pay-h">{{ a?.status === 'open' || a?.status === 'asked' ? w.change : w.stepPay }}</h2>
                @if (a?.pay_by) { <p style="margin:0"><b data-testid="invoicing-pay-by">{{ w.payBy(label()) }}</b>@if (a.mandate_url) { &nbsp;<a class="blue" [href]="a.mandate_url" target="_blank" rel="noopener">{{ w.mandate }}</a> }</p> }
                <p class="hint" style="margin:0">{{ w.stepPayNote }}</p>
                <div class="iv-row">
                  <button type="button" class="btn btn-dark" [disabled]="busy() || !d.payments_on" (click)="method('direct_debit')" data-testid="invoicing-direct-debit">{{ w.directDebit }}</button>
                  <button type="button" class="btn btn-soft" [disabled]="busy() || !d.payments_on" (click)="method('card')" data-testid="invoicing-card">{{ w.card }}</button>
                </div>
                <p class="hint" style="margin:0">{{ w.directDebitNote }}</p>
                @if (!d.payments_on) { <p class="notice" style="margin:0">{{ noCards }}</p> }
              </div>

              @if (a?.status !== 'open' && a?.status !== 'asked') {
                <div class="admin-card iv-card" role="region" aria-labelledby="iv-ask-h" data-testid="invoicing-ask">
                  <h2 id="iv-ask-h">{{ w.stepAsk }}</h2>
                  <label class="iv-tick"><input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" data-testid="invoicing-agree" />
                    <span>{{ w.agree }} <a routerLink="/seller-agreement" fragment="s-invoicing">{{ w.terms }}</a></span></label>
                  <div class="iv-row">
                    <button type="button" class="btn btn-blue" [disabled]="busy() || !agree() || !a?.pay_by" (click)="ask()" data-testid="invoicing-ask-go">{{ a?.status === 'declined' || a?.status === 'closed' ? w.askAgain : w.ask }}</button>
                    @if (!a?.pay_by) { <span class="hint">{{ w.askFirst }}</span> }
                  </div>
                </div>
              }

              @if (a?.status === 'open' && d.numbers; as n) {
                @if (a.limit != null) { <p class="muted" style="margin:0" data-testid="invoicing-limit">{{ w.limit(a.limit) }}</p> }
                <div class="iv-nums" data-testid="invoicing-numbers">
                  <div class="iv-num"><span class="hint">{{ w.numbers.owing }}</span><b>{{ money(n.owing) }}</b></div>
                  <div class="iv-num"><span class="hint">{{ w.numbers.due }}</span><b>{{ money(n.due) }}</b></div>
                  <div class="iv-num"><span class="hint">{{ w.numbers.unbilled }}</span><b>{{ money(n.unbilled) }}</b></div>
                  @if (n.room != null) { <div class="iv-num"><span class="hint">{{ w.numbers.room }}</span><b>{{ money(n.room) }}</b></div> }
                </div>
              }
              @if (toPay() > 0) {
                <div class="iv-row"><button type="button" class="btn btn-dark" [disabled]="busy() || !d.payments_on" (click)="pay()" data-testid="invoicing-pay">{{ w.payNow(toPay()) }}</button></div>
              }
              @if (a && d.bank && (a.status === 'open' || d.invoices.length)) {
                <div class="admin-card iv-card" role="region" aria-labelledby="iv-bank-h" data-testid="invoicing-bank">
                  <h2 id="iv-bank-h">{{ w.transferTitle }}</h2>
                  <p class="hint" style="margin:0">{{ w.transfer }}</p>
                  <dl class="iv-bank">
                    <dt>{{ w.bank }}</dt><dd>{{ d.bank.name }}</dd><dt>{{ w.bsb }}</dt><dd>{{ d.bank.bsb }}</dd><dt>{{ w.account }}</dt><dd>{{ d.bank.account }}</dd>
                    @if (d.bank.payid) { <dt>{{ w.payid }}</dt><dd>{{ d.bank.payid }}</dd> }
                  </dl>
                </div>
              }

              @if (a?.status === 'open' || d.unbilled.length) {
                <div class="iv-card" role="region" aria-labelledby="iv-month-h" data-testid="invoicing-unbilled">
                  <h2 id="iv-month-h">{{ w.unbilledTitle }}</h2>
                  @if (!d.unbilled.length) { <p class="muted" style="margin:0">{{ w.unbilledNone }}</p> }
                  <div class="iv-list">
                    @for (c of d.unbilled; track c.id) {
                      <div class="iv-line"><span>{{ day(c.at) }}: {{ line(c) }}</span><b>{{ money(c.amount) }}</b></div>
                    }
                  </div>
                </div>
              }
              @if (a) {
                <div class="iv-card" role="region" aria-labelledby="iv-inv-h" data-testid="invoicing-invoices">
                  <h2 id="iv-inv-h">{{ w.invoicesTitle }}</h2>
                  @if (!d.invoices.length) { <p class="muted" style="margin:0">{{ w.invoicesNone }}</p> }
                  <div class="iv-list">
                    @for (i of d.invoices; track i.id) {
                      <div class="iv-line" [attr.data-testid]="'invoicing-invoice-' + i.id">
                        <span><b>{{ w.invoiceLine(i.number, month(i.month)) }}</b>@if (i.total > 0 && i.status !== 'paid') {, {{ w.due(date(i.due_on)) }}}</span>
                        <span class="iv-row"><b>{{ money(i.total) }}</b><span class="iv-tag" [class]="'iv-tag ' + i.status">{{ status[i.status] }}</span>
                          <a class="blue" style="font-weight:700" [href]="'/api/account/invoicing/' + i.id" target="_blank" rel="noopener">{{ w.pdf }}</a></span>
                      </div>
                    }
                  </div>
                </div>
                @if (d.payments.length) {
                  <div class="iv-card" role="region" aria-labelledby="iv-paid-h" data-testid="invoicing-payments">
                    <h2 id="iv-paid-h">{{ w.paymentsTitle }}</h2>
                    <div class="iv-list">
                      @for (p of d.payments; track p.id) {
                        <div class="iv-line"><span>{{ day(p.at) }}: {{ ways[p.method] }}@if (p.failure) { ({{ p.failure }})}</span>
                          <span class="iv-row"><b>{{ money(p.amount) }}</b><span [class]="'iv-tag ' + p.status">{{ states[p.status] }}</span></span></div>
                      }
                    </div>
                  </div>
                }
              }
              @if (d.store; as st) { <p class="muted" style="margin:0" data-testid="invoicing-store">{{ st.billing === 'account' ? w.storeOnAccount : w.storeOnCard }}</p> }

              @if (a?.status === 'open' || a?.status === 'asked') {
                @if (!asking()) {
                  <div class="iv-row"><button type="button" class="btn btn-soft" (click)="asking.set(true)" data-testid="invoicing-off">{{ w.turnOff }}</button></div>
                } @else {
                  <div class="iv-ask" role="alert" data-testid="invoicing-off-ask">
                    <span>{{ w.turnOffNote }}</span>
                    <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="close()" data-testid="invoicing-off-yes">{{ w.turnOffConfirm }}</button>
                    <button type="button" class="btn btn-soft" (click)="asking.set(false)">{{ w.cancel }}</button>
                  </div>
                }
              }
            }
          }
        </div>
      </div>
    </div>
  `,
})
export class InvoicingPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly session = inject(Session);
  readonly w = INVOICING_PAGE;
  readonly noCards = INVOICING_PAGE.noCards;
  readonly status = INVOICE_STATUS;
  readonly ways = PAYMENT_METHOD;
  readonly states = PAYMENT_STATUS;
  readonly line = chargeLine;
  readonly day = chargeDay;
  readonly date = (d: string) => billingDate(d);
  readonly month = billingMonth;
  readonly data = signal<MyInvoicing | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly agree = signal(false);
  readonly asking = signal(false);
  /** how it pays, as a label */
  readonly label = computed(() => { const a = this.data()?.account; return a ? methodLabel(a.pay_by, a.brand, a.last4) : ''; });
  /** what Pay now pays: owing on its invoices, less anything on its way */
  readonly toPay = computed(() => { const n = this.data()?.numbers; return n ? Math.round((Number(n.owing) - Number(n.pending)) * 100) / 100 : 0; });

  constructor() {
    privatePage(INVOICING_PAGE.title);
    afterNextRender(async () => {
      if (!(await this.session.member('/account/invoicing'))) return;
      // back from Stripe's page: a way to pay saved, or a payment made
      const q = this.route.snapshot.queryParamMap;
      const setup = q.get('setup'), paid = q.get('paid');
      if (setup || paid) {
        void this.router.navigate([], { queryParams: {}, replaceUrl: true });
        await this.send(setup ? { op: 'method-done', session: setup } : { op: 'paid', session: paid });
        return;
      }
      await this.load();
    });
  }

  money(n: number | string | null | undefined): string { return moneyAuto(Number(n) || 0); }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<MyInvoicing>('/api/account/invoicing')));
    } catch {
      this.failed.set(true);
    }
  }

  /** A button pressed: Stripe's page to go to, or the page as it is now with what was said. */
  private async send(body: Record<string, unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      const r = await firstValueFrom(this.api.post<Answer>('/api/account/invoicing', body));
      if (r.url) { this.leave(r.url); return; }
      if (r.page) this.data.set(r.page);
      if (r.said) this.said.set(r.said);
      this.asking.set(false);
      await this.session.load(true);
    } catch (e) {
      this.error.set(errorText(e));
      if (!this.data()) await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  /** on to Stripe's own page */
  leave(url: string): void { window.location.assign(url); }

  method(pay: PayBy): Promise<void> { return this.send({ op: 'method', pay }); }
  ask(): Promise<void> { return this.send({ op: 'ask', agree: this.agree(), version: this.data()?.version }); }
  pay(): Promise<void> { return this.send({ op: 'pay' }); }
  close(): Promise<void> { return this.send({ op: 'close' }); }
}
