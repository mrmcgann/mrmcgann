import { ChangeDetectionStrategy, Component, inject, signal, type WritableSignal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CASHOUTS_SHUT } from '@/lib/alarmWords';
import { dateTime, money } from '@/lib/format';
import { ENTRY_LABEL, METHOD_LABEL } from '@/lib/balance';
import { cashoutStaffLine } from '@/lib/cashout';
import { BALANCES_PAGE, bsbText } from '@/lib/staffWords';
import { CASHOUT_WORDS, riskLine, type CashoutRisk } from '@/lib/patternWords';
import type { RiskBrief } from '@/lib/riskWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { RiskChip } from '../../shared/risk-chip';
import { Shown } from '../../shared/shown';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

type Who = { first_name: string | null; last_name: string | null; email: string | null };
/** GET /api/admin/balances: balance_totals(), the latest 60 entries with who each is, and the people waiting on staff. */
export interface StaffBalances {
  totals: {
    held: number; members: number; in_debt: number; topup_fees_30d: number; withdrawal_fees_30d: number;
    withdrawals_open: { id: number; user_id: string; amount: number; payout: number; name: string; bsb: string; account: string; at: string;
      /** held while we look into it, and what to look at first (migration 99) */
      wait_until?: string | null; wait_why?: string | null;
      held_at?: string | null; held_reason?: string | null; risks?: CashoutRisk[]; risk?: RiskBrief | null }[];
    topups_waiting: { id: number; user_id: string; reference: string; total: number; method: string; at: string }[];
  };
  recent: (Who & { id: number; user_id: string; kind: string; amount: number; note: string | null; lot_id: number | null; created_at: string })[];
  people: Record<string, Who>;
  /** every cash-out's stopped for now (migration 184) */
  cashouts_shut?: boolean;
}

const nameOr = (p: Who | null | undefined, id: string) => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email || id.slice(0, 8) : id.slice(0, 8));

/**
 * Members' Tyrebiter balances (/admin/balances; migration 50, register section 27): what's held, bank and PayID top-ups
 * to match by their TU reference, withdrawals to pay to the account the member gave (what to look at first, and a hold
 * while we look into one, the member told why: migration 99), corrections, and the latest movements. Card top-ups record
 * themselves.
 */
@Component({
  selector: 'tb-admin-balances',
  imports: [OnlyOne, RiskChip, Shown, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="balances-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @let open = cashOuts(d);
      @if (only()) { <tb-only-one [found]="open.length > 0" /> } @else {
      <div class="kpis" data-testid="balance-totals">
        <div class="kpi"><span class="l">{{ w.held }}</span><span class="v">{{ money(d.totals.held, true) }}</span><small class="muted" style="font-size:13px">{{ w.members(d.totals.members) }}</small></div>
        <div class="kpi"><span class="l">{{ w.toPay }}</span><span class="v">{{ d.totals.withdrawals_open.length }}</span><small class="muted" style="font-size:13px">{{ money(owed(d), true) }}</small></div>
        <div class="kpi"><span class="l">{{ w.fees }}</span><span class="v">{{ money(d.totals.topup_fees_30d, true) }}</span><small class="muted" style="font-size:13px">{{ w.withdrawalFees(money(d.totals.withdrawal_fees_30d, true)) }}</small></div>
        <div class="kpi"><span class="l">{{ w.inDebt }}</span><span class="v">{{ d.totals.in_debt }}</span><small class="muted" style="font-size:13px">{{ w.owing }}</small></div>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px">
        <h2 style="font-size:22px;font-weight:800">{{ w.match }}</h2>
        <form (submit)="record($event)" novalidate style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end" data-testid="record-topup">
          <label class="field" style="width:160px"><span>{{ w.reference }}</span><input class="input" name="reference" [placeholder]="w.referenceExample" (input)="upper($event)" /></label>
          <label class="field" style="width:140px"><span>{{ w.arrived }}</span><input class="input" name="received" inputmode="decimal" [placeholder]="w.arrivedExample" /></label>
          <label class="field" style="width:200px"><span>{{ w.bankRef }}</span><input class="input" name="bankRef" [placeholder]="w.bankRefExample" /></label>
          <button class="btn btn-blue" style="height:48px" [disabled]="busy()">{{ busy() ? '…' : w.record }}</button>
          @if (recordError(); as e) { <span class="errmsg" style="width:100%" role="alert">{{ e }}</span> }
        </form>
        @if (d.totals.topups_waiting.length) {
          <table class="table" data-testid="topups-waiting"><thead><tr>@for (c of w.waitingColumns; track c) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (x of d.totals.topups_waiting; track x.id) {
              <tr><td><b>{{ x.reference }}</b></td><td>{{ who(d, x.user_id) }}</td><td>{{ money(x.total, true) }}</td><td>{{ method(x.method) }}</td><td>{{ when(x.at) }}</td></tr>
            }</tbody></table>
        }
      </div>
      }

      @if (open.length || !only()) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto">
        <h2 style="font-size:22px;font-weight:800">{{ w.withdrawals(open.length) }}</h2>
        @if (d.cashouts_shut) { <div class="notice bad" data-testid="cashouts-shut">{{ shut.shut }}</div> }
        @else if (staff.can('door')) {
          <span><tb-staff-action action="door" [payload]="{ door: 'cashouts', open: false }" [label]="shut.press" tone="bad" [confirmText]="shut.ask" [field]="{ name: 'why', placeholder: shut.why }" testid="cashouts-stop" (done)="after($event)" /></span>
        }
        @if (open.length) {
          <table class="table"><thead><tr>@for (c of w.withdrawalColumns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (x of open; track x.id) {
              <tr [attr.data-testid]="'withdrawal-' + x.id">
                <td><b>{{ who(d, x.user_id) }}</b>@if (x.risk) { <br /><tb-risk-chip [risk]="x.risk" testid="withdrawal-member-risk" /> }</td>
                <td><b>{{ money(x.payout, true) }}</b><br /><span class="muted">{{ w.lessFee(money(x.amount, true)) }}</span></td>
                <td>{{ x.name }}<br />{{ w.bsb(bsb(x.bsb)) }}<tb-shown [value]="x.account" [about]="x.user_id" what="bank" page="balances" />
                  @if (waits(x); as line) { <br /><b data-testid="withdrawal-waits">{{ line }}</b> }
                  @if (x.held_at) { <br /><b data-testid="withdrawal-held">{{ cash.held(when(x.held_at), x.held_reason || '') }}</b> }
                  @if (x.risks?.length) {
                    <br /><span class="muted" style="font-size:13px">{{ cash.look }}:</span>
                    @for (r of x.risks; track r.key) { <br /><span style="font-size:13px" [attr.data-testid]="'withdrawal-risk-' + r.key">{{ risk(r) }}</span> }
                  }</td>
                <td><span style="white-space:nowrap">{{ when(x.at) }}</span></td>
                <td><span style="display:flex;gap:6px;flex-wrap:wrap">
                  @if (!waits(x)) {
                  <tb-staff-action action="balance-withdrawal" [payload]="{ id: x.id, decision: 'paid' }" [label]="w.paid" [field]="{ name: 'note', placeholder: w.paidRef }" tone="blue" testid="withdrawal-paid" (done)="after($event)" />
                  }
                  <tb-staff-action action="balance-withdrawal" [payload]="{ id: x.id, decision: 'cancel' }" [label]="w.cantPay" [field]="{ name: 'note', placeholder: w.cantPayWhy }" tone="bad" testid="withdrawal-cancel" (done)="after($event)" />
                  @if (!x.held_at) {
                    <tb-staff-action action="balance-withdrawal" [payload]="{ id: x.id, decision: 'hold' }" [label]="cash.hold" [field]="{ name: 'note', placeholder: cash.holdWhy }" tone="soft" testid="withdrawal-hold" (done)="after($event)" />
                  }
                </span></td>
              </tr>
            }</tbody></table>
        } @else { <p class="muted" style="margin:0">{{ w.nothing }}</p> }
      </div>
      }

      @if (!only()) {
      <details class="admin-card" data-testid="correct-balance">
        <summary style="font-size:18px;font-weight:800;cursor:pointer">{{ w.correct }}</summary>
        <form (submit)="adjust($event)" novalidate style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:14px">
          <label class="field" style="width:240px"><span>{{ w.member }}</span><input class="input" name="member" type="email" /></label>
          <label class="field" style="width:140px"><span>{{ w.amount }}</span><input class="input" name="amount" [placeholder]="w.amountExample" /></label>
          <label class="field" style="min-width:240px;flex-grow:1"><span>{{ w.reason }}</span><input class="input" name="reason" /></label>
          <button class="btn btn-dark" style="height:48px" [disabled]="busy()">{{ busy() ? '…' : w.correctGo }}</button>
          @if (adjustError(); as e) { <span class="errmsg" style="width:100%" role="alert">{{ e }}</span> }
        </form>
      </details>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto">
        <h2 style="font-size:22px;font-weight:800">{{ w.recent }}</h2>
        <table class="table" data-testid="balance-recent"><thead><tr>@for (c of w.recentColumns; track c) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
          <tbody>@for (e of d.recent; track e.id) {
            <tr>
              <td><span style="white-space:nowrap">{{ when(e.created_at) }}</span></td>
              <td>{{ name(e, e.user_id) }}</td>
              <td>{{ kind(e.kind) }}{{ e.lot_id ? ' · ' + w.onListing(e.lot_id) : '' }}</td>
              <td style="font-variant-numeric:tabular-nums;font-weight:700" [style.color]="e.amount > 0 ? '#0B7A47' : null">{{ e.amount > 0 ? '+' : '−' }}{{ money(abs(e.amount), true) }}</td>
              <td>{{ e.note }}</td>
            </tr>
          }</tbody></table>
      </div>
      }
    }
  `,
})
export class AdminBalancesPage {
  private readonly api = inject(Api);
  readonly w = BALANCES_PAGE;
  readonly page = staffData(() => firstValueFrom(this.api.get<StaffBalances>('/api/admin/balances')));
  readonly notice = signal<string | null>(null);
  readonly busy = signal(false);
  readonly recordError = signal<string | null>(null);
  readonly adjustError = signal<string | null>(null);
  readonly money = (n: number | null | undefined, cents = false) => money(n, cents);
  readonly when = dateTime;
  readonly bsb = bsbText;
  readonly cash = CASHOUT_WORDS;
  readonly shut = CASHOUTS_SHUT;
  readonly staff = inject(Staff);
  readonly risk = riskLine;
  /** until when nobody can pay it, and why (migration 181); "" for most of them */
  readonly waits = (x: { wait_until?: string | null; wait_why?: string | null }) => cashoutStaffLine(x);
  readonly name = nameOr;
  readonly abs = Math.abs;
  /** opened from the queue: just that cash-out */
  readonly only = onlyOneId();

  constructor() {
    privatePage(`${BALANCES_PAGE.title} · Admin`);
    void this.page.load();
  }

  /** the cash-outs to pay: every one, or the one from the queue */
  cashOuts(d: StaffBalances): StaffBalances['totals']['withdrawals_open'] {
    const id = this.only();
    return id ? d.totals.withdrawals_open.filter((x) => String(x.id) === id) : d.totals.withdrawals_open;
  }

  owed(d: StaffBalances): number {
    return d.totals.withdrawals_open.reduce((s, x) => s + Number(x.payout), 0);
  }

  who(d: StaffBalances, id: string): string {
    return nameOr(d.people[id], id);
  }

  method(m: string): string {
    return METHOD_LABEL[m] || m;
  }

  kind(k: string): string {
    return ENTRY_LABEL[k] || k;
  }

  upper(e: Event): void {
    const el = e.target as HTMLInputElement;
    el.value = el.value.toUpperCase();
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
  }

  /** a PayID or bank top-up, matched by its TU reference: what arrived and the bank's own reference */
  async record(e: Event): Promise<void> {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const f = new FormData(form);
    await this.post('topup-record', { reference: f.get('reference'), received: f.get('received'), bankRef: f.get('bankRef') }, form, this.recordError, this.w.recorded);
  }

  /** a correction, with its reason (the member sees the reason on their balance) */
  async adjust(e: Event): Promise<void> {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const f = new FormData(form);
    await this.post('balance-adjust', { member: f.get('member'), amount: f.get('amount'), reason: f.get('reason') }, form, this.adjustError, this.w.done);
  }

  private async post(action: string, body: Record<string, unknown>, form: HTMLFormElement, error: WritableSignal<string | null>, fallback: string): Promise<void> {
    this.busy.set(true);
    error.set(null);
    try {
      const said = await firstValueFrom(this.api.post<unknown>(`/api/admin/${action}`, body));
      form.reset();
      this.notice.set(saidNote(said) || fallback);
      await this.page.load();
    } catch (x) {
      error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
