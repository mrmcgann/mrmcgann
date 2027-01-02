import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { formatAbn } from '@/lib/abn';
import {
  INVOICE_STATUS, PAYMENT_METHOD, PAYMENT_STATUS, billingDate, billingMonth, chargeDay, chargeLine, methodLabel,
  type BillingNumbers, type ChargeRow, type InvoiceRow, type PaymentRow,
} from '@/lib/billing';
import { dateLong, moneyAuto } from '@/lib/format';
import { INVOICING_ADMIN } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { Shown } from '../../shared/shown';
import { StaffState } from '../../shared/staff-state';

type NumberKey = 'owing' | 'due' | 'overdue' | 'pending' | 'unbilled' | 'room';

/** A business in the list (admin_billing_list()). */
export interface StaffBillingRow {
  id: number; status: string; hold: string | null; limit: number | null; pay_by: string | null; last4: string | null; brand: string | null;
  asked_at: string | null; opened_at: string | null; member: string | null; name: string; company_name: string | null; abn: string | null; email: string;
  user_id: string; numbers: BillingNumbers;
}
/** One account (admin_billing_account()). */
export interface StaffBillingAccount {
  account: {
    id: number; status: string; hold: string | null; hold_why: string | null; credit_limit: number | null; pay_by: string | null; method_brand: string | null; method_last4: string | null;
    asked_at: string | null; opened_at: string | null; declined_why: string | null; closed_why: string | null;
  };
  member: { id: string; member_name: string | null; first_name: string | null; last_name: string | null; email: string; company_name: string | null; abn: string | null;
    authenticated: boolean; suspended: boolean; balance: number };
  numbers: BillingNumbers; invoices: InvoiceRow[]; unbilled: (ChargeRow & { id: number })[]; payments: PaymentRow[];
  store: { id: number; name: string; slug: string; billing: string; paid_until: string | null; stopping: boolean; card: boolean } | null;
}

/**
 * Invoicing (/admin/invoicing = GET /api/admin/invoicing; migration 82): every business that has asked for monthly
 * invoicing, the ones to decide first, then those on hold. One opens in place (?a=<id> = GET /api/admin/invoicing/<id>):
 * approving it with a limit, declining it, changing the limit, holding it, turning it off ('billing'), recording money
 * that came another way ('billing-payment'), trying the direct debit again ('billing-retry') and moving its store onto
 * the account ('billing-store'), with its invoices, payments and this month so far.
 */
@Component({
  selector: 'tb-admin-invoicing',
  imports: [RouterLink, StaffAction, StaffState, Shown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .iv-l{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:6px 12px;padding:8px 0;border-top:1px solid var(--line)}
    .iv-l>:first-child{flex:1 1 260px;min-width:0}
    .iv-l>:last-child{margin-left:auto;white-space:nowrap}
  `,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="invoicing-notice">{{ n }}</div> }
    @if (openId(); as id) {
      <span class="muted"><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{}" data-testid="invoicing-back">{{ w.back }}</a> · {{ w.title }}</span>
      <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
      @if (one.data(); as d) {
        @let a = d.account;
        <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" [attr.data-testid]="'invoicing-account-' + a.id">
          <h2 style="font-size:22px;font-weight:800;margin:0">{{ d.member.company_name || d.member.email }}</h2>
          <span>{{ d.member.member_name || w.noMemberName }} ·&nbsp;<tb-shown [value]="d.member.email" [about]="d.member.id" what="email" page="invoicing" />@if (d.member.abn) { · {{ w.abn(abn(d.member.abn)) }} }</span>
          <span><b>{{ stateLine(a.status, a.hold) }}</b> · {{ w.columns[2] }}: {{ method(a.pay_by, a.method_brand, a.method_last4) }} · {{ w.columns[3] }}: {{ a.credit_limit != null ? money(a.credit_limit) : w.noLimit }}</span>
          @if (a.asked_at && a.status === 'asked') { <span class="muted">{{ w.asked(long(a.asked_at)) }}</span> }
          @if (a.opened_at && a.status === 'open') { <span class="muted">{{ w.opened(long(a.opened_at)) }}</span> }
          @if (a.hold && a.hold_why) { <span class="muted">{{ w.heldWhy(a.hold_why) }}</span> }
          @if (a.status === 'declined' && a.declined_why) { <span class="muted">{{ w.declinedWhy(a.declined_why) }}</span> }
          @if (a.status === 'closed' && a.closed_why) { <span class="muted">{{ w.closedWhy(a.closed_why) }}</span> }
          @if (!d.member.authenticated) { <span class="notice">{{ w.notAuthenticated }}</span> }
          @if (d.member.suspended) { <span class="notice bad">{{ w.suspended }}</span> }
          <div class="pill-row" style="gap:16px">
            @for (k of numberKeys; track k) { <span><span class="muted">{{ w.numbers[k] }}&nbsp;</span><b>{{ money(numberOf(d.numbers, k)) }}</b></span> }
          </div>
          <span class="pill-row">
            @if (a.status === 'asked') {
              <tb-staff-action action="billing" [payload]="{ id: a.id, do: 'approve' }" [label]="w.approve" tone="blue" [field]="{ name: 'limit', placeholder: w.limitPlaceholder }" [confirmText]="w.approveConfirm" testid="invoicing-approve" (done)="after(w.done['approve'])" />
              <tb-staff-action action="billing" [payload]="{ id: a.id, do: 'decline' }" [label]="w.decline" [field]="{ name: 'why', placeholder: w.why }" testid="invoicing-decline" (done)="after(w.done['decline'])" />
            }
            @if (a.status === 'open') {
              <tb-staff-action action="billing" [payload]="{ id: a.id, do: 'limit' }" [label]="w.changeLimit" [field]="{ name: 'limit', placeholder: w.limitPlaceholder }" testid="invoicing-limit" (done)="after(w.done['limit'])" />
              @if (a.hold) {
                <tb-staff-action action="billing" [payload]="{ id: a.id, do: 'release' }" [label]="w.release" tone="blue" testid="invoicing-release" (done)="after(w.done['release'])" />
              } @else {
                <tb-staff-action action="billing" [payload]="{ id: a.id, do: 'hold' }" [label]="w.hold" [field]="{ name: 'why', placeholder: w.why }" testid="invoicing-hold" (done)="after(w.done['hold'])" />
              }
              <tb-staff-action action="billing" [payload]="{ id: a.id, do: 'close' }" [label]="w.close" tone="bad" [field]="{ name: 'why', placeholder: w.why }" testid="invoicing-close" (done)="after(w.done['close'])" />
            }
            @if (a.pay_by && d.numbers.owing > d.numbers.pending) {
              <tb-staff-action action="billing-retry" [payload]="{ id: a.id }" [label]="w.retry" [confirmText]="w.retryConfirm" testid="invoicing-retry" (done)="debited($event)" />
            }
          </span>
          @if (d.store; as st) {
            <span class="pill-row" style="align-items:center">
              <span>{{ st.billing === 'account' ? w.storeAccount(st.name) : w.storeCard(st.name) }}</span>
              @if (st.card && a.status === 'open') {
                <tb-staff-action action="billing-store" [payload]="{ id: a.id }" [label]="w.moveStore" [confirmText]="w.moveConfirm" testid="invoicing-move-store" (done)="moved($event)" />
              }
            </span>
          }
        </div>

        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="invoicing-record">
          <h2 style="font-size:20px;font-weight:800;margin:0">{{ w.payment }}</h2>
          <p class="muted" style="margin:0">{{ w.paymentLede }}</p>
          <form (submit)="record($event, a.id)" novalidate style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input class="input" name="amount" type="number" inputmode="decimal" min="0" step="0.01" style="height:40px;width:210px" [attr.aria-label]="w.amount" [placeholder]="w.amount" data-testid="invoicing-amount" />
            <input class="input" name="note" style="height:40px;width:280px;max-width:100%" [attr.aria-label]="w.paymentNote" [placeholder]="w.paymentNote" data-testid="invoicing-note" />
            <button class="btn btn-dark" style="height:40px;font-size:13px;padding:0 16px" [disabled]="busy()" data-testid="invoicing-record-go">{{ busy() ? '…' : w.record }}</button>
            @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
          </form>
        </div>

        <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="invoicing-unbilled">
          <h2 style="font-size:20px;font-weight:800;margin:0">{{ w.unbilled }}</h2>
          @for (c of d.unbilled; track c.id) { <div class="iv-l"><span>{{ day(c.at) }}: {{ line(c) }}</span><b>{{ money(c.amount) }}</b></div> }
          @if (!d.unbilled.length) { <span class="muted">{{ w.nothingYet }}</span> }
        </div>
        <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="invoicing-invoices">
          <h2 style="font-size:20px;font-weight:800;margin:0">{{ w.invoices }}</h2>
          @for (i of d.invoices; track i.id) {
            <div class="iv-l">
              <span><a class="blue" [href]="'/api/account/invoicing/' + i.id" target="_blank" rel="noopener">{{ i.number }}</a>, {{ month(i.month) }} · {{ status[i.status] || i.status }}@if (i.owing > 0) { · {{ w.owingDue(money(i.owing), date(i.due_on)) }}}</span>
              <b>{{ money(i.total) }}</b>
            </div>
          }
          @if (!d.invoices.length) { <span class="muted">{{ w.nothingYet }}</span> }
        </div>
        <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="invoicing-payments">
          <h2 style="font-size:20px;font-weight:800;margin:0">{{ w.payments }}</h2>
          @for (p of d.payments; track p.id) {
            <div class="iv-l">
              <span>{{ day(p.at) }}: {{ ways[p.method] || p.method }} · {{ states[p.status] || p.status }}@if (p.failure) { ({{ p.failure }})}@if (p.note) { · {{ p.note }}}</span>
              <b>{{ money(p.amount) }}</b>
            </div>
          }
          @if (!d.payments.length) { <span class="muted">{{ w.nothingYet }}</span> }
        </div>
      }
    } @else {
      <tb-staff-state [loading]="!list.data()" [failed]="list.failed()" (again)="list.load()" />
      @if (list.data(); as rows) {
        @if (!rows.length) { <div class="empty"><span class="muted">{{ w.none }}</span></div> }
        @else {
          <div style="overflow-x:auto">
            <table class="table" data-testid="invoicing-list">
              <thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
              <tbody>
                @for (r of rows; track r.id) {
                  <tr [attr.data-testid]="'invoicing-row-' + r.id">
                    <td><b>{{ r.company_name || r.name }}</b><br /><span class="muted">{{ r.member || r.email }}</span></td>
                    <td>{{ stateLine(r.status, r.hold) }}@if (r.status === 'asked' && r.asked_at) {<br /><span class="muted">{{ w.asked(long(r.asked_at)) }}</span>}</td>
                    <td>{{ method(r.pay_by, r.brand, r.last4) }}</td>
                    <td>{{ r.limit != null ? money(r.limit) : w.noLimit }}</td>
                    <td>{{ money(r.numbers.owing) }}</td>
                    <td>{{ money(r.numbers.unbilled) }}</td>
                    <td><a class="btn btn-soft" style="height:36px;font-size:13px;padding:0 14px" [routerLink]="[]" [queryParams]="{ a: r.id }" [attr.data-testid]="'invoicing-open-' + r.id">{{ w.open }}</a></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
    }
  `,
})
export class AdminInvoicingPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = INVOICING_ADMIN;
  readonly status = INVOICE_STATUS;
  readonly ways = PAYMENT_METHOD;
  readonly states = PAYMENT_STATUS;
  readonly line = chargeLine;
  readonly day = chargeDay;
  readonly month = billingMonth;
  readonly date = (d: string) => billingDate(d);
  readonly long = dateLong;
  readonly abn = formatAbn;
  readonly numberKeys: NumberKey[] = ['owing', 'due', 'overdue', 'pending', 'unbilled', 'room'];
  /** the account opened (?a=<id>) */
  private readonly asked = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('a'))), { initialValue: null });
  readonly openId = computed(() => { const a = this.asked(); return a && /^\d{1,12}$/.test(a) ? Number(a) : null; });
  readonly list = staffData(() => firstValueFrom(this.api.get<StaffBillingRow[]>('/api/admin/invoicing')));
  readonly one = staffData(() => firstValueFrom(this.api.get<StaffBillingAccount>(`/api/admin/invoicing/${this.openId()}`)));
  readonly notice = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    privatePage(`${INVOICING_ADMIN.title} · Admin`);
    // the list, or the account the address names, each time it changes
    effect(() => {
      const id = this.openId();
      this.notice.set(null);
      this.error.set(null);
      if (id) { this.one.data.set(null); void this.one.load(); } else void this.list.load();
    });
  }

  money(n: number | string | null | undefined): string { return moneyAuto(Number(n) || 0); }
  method(payBy: string | null, brand: string | null, last4: string | null): string { return payBy ? methodLabel(payBy, brand, last4) : this.w.noMethod; }
  numberOf(n: BillingNumbers, k: NumberKey): number { return Number(n[k] ?? 0); }

  /** where it's up to, with a hold */
  stateLine(status: string, hold: string | null): string {
    return hold && status === 'open' ? this.w.held[hold] ?? this.w.held['staff'] : this.w.status[status] ?? status;
  }

  after(words: string): void {
    this.notice.set(words);
    void this.one.load();
  }

  debited(answer: unknown): void {
    const status = String((answer as { debit?: unknown } | null)?.debit ?? 'error');
    this.after(this.w.debit[status] ?? this.w.debit['error']);
  }

  moved(answer: unknown): void {
    this.after((answer as { store_moved?: unknown } | null)?.store_moved === true ? this.w.done['moved'] : this.w.done['notMoved']);
  }

  async record(e: Event, id: number): Promise<void> {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const data = new FormData(form);
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/billing-payment', { id, amount: Number(data.get('amount')), note: String(data.get('note') ?? '') }));
      form.reset();
      this.after(this.w.done['payment']);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
