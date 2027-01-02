import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime, dayShort, money } from '@/lib/format';
import { ledgerProblems } from '@/lib/healthChecks';
import { agoFrom } from '@/lib/staffViews';
import { MONEY_PAGE, ledgerBalance, monthShift } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export type LedgerKind = 'asset' | 'liability' | 'income' | 'expense';
export interface LedgerAccount {
  code: string; name: string; kind: LedgerKind; gst: boolean; xero: string; about: string;
  opening: number; debit: number; credit: number; closing: number;
}
/** A line of the bank's statement that needs a person (bank_lines, migration 73). */
export interface BankLineOpen { id: number; day: string; amount: number; description: string; balance: number | null; problem: string }
/** One of Stripe's balance lines that needs a person (stripe_lines, migration 72). */
export interface StripeLine { id: string; created: string; type: string; amount: number; description: string | null; problem: string; intent: string | null }
/** GET /api/admin/money?m=: ledger_month(), a month of the books (debits positive, credits negative). */
export interface StaffMoney {
  month: string; from: string; to: string; ended: boolean; first: string | null;
  accounts: LedgerAccount[]; journals: number; xero_lines: number; xero_first_half: number;
  check: { at: string; value: Record<string, unknown> } | null;
  /** matching with Stripe: when the clock last matched, and the lines left for a person (oldest first) */
  stripe?: { mark: { at: string; value: Record<string, unknown> } | null; open: StripeLine[] };
  /** the bank's statement: the last upload, and the lines left for a person (oldest first) */
  bank?: { mark: { at: string; value: Record<string, unknown> } | null; open: BankLineOpen[] };
}

/** The most a statement file may be (the API reads up to 1 MiB). */
const STATEMENT_MAX = 1_000_000;

/** The order the books are shown in, by kind. */
const KINDS: LedgerKind[] = ['asset', 'liability', 'income', 'expense'];
/** Only in the file for Xero (the cents between its GST and ours), so never on the books. */
const ROUNDING = '6190';
/** GST is Xero's own account: the file leaves it out, Xero posts it. */
const GST = '2200';
/** The GST in Stripe's fees, claimed back: Xero's own GST account too. */
const GST_PAID = '2210';
/** Xero has the bank account from its bank feed: Stripe's payouts aren't in the file. */
const BANK = '1100';

/** An account's code in Xero: saved on its own (POST /api/admin/ledger-account, admin_ledger_account()). */
@Component({
  selector: 'tb-ledger-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="save($event)" novalidate style="display:flex;gap:8px;align-items:center;flex-wrap:wrap" [attr.data-testid]="'xero-' + account().code">
      <input class="input" name="xero" style="height:38px;font-size:14px;width:120px" maxlength="10" [value]="account().xero" [attr.aria-label]="w.codeLabel(account().name)" />
      <button class="btn btn-dark" style="height:38px;font-size:13px;padding:0 14px" [disabled]="busy()">{{ busy() ? '…' : w.save }}</button>
      @if (said(); as s) { <span class="hint" [attr.role]="failed() ? 'alert' : 'status'" [class.errmsg]="failed()">{{ s }}</span> }
    </form>
  `,
})
export class LedgerCodeForm {
  private readonly api = inject(Api);
  readonly w = MONEY_PAGE;
  readonly account = input.required<LedgerAccount>();
  readonly saved = output<void>();
  readonly busy = signal(false);
  readonly said = signal<string | null>(null);
  readonly failed = signal(false);

  async save(e: Event): Promise<void> {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    this.busy.set(true);
    this.said.set(null);
    this.failed.set(false);
    try {
      await firstValueFrom(this.api.post('/api/admin/ledger-account', { account: this.account().code, xero: f.get('xero') }));
      this.said.set(this.w.saved);
      this.saved.emit();
    } catch (x) {
      this.failed.set(true);
      this.said.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}

/** The bank's statement uploaded (POST /api/admin/bank-statement): the file read here as text, read and matched by the API. */
@Component({
  selector: 'tb-bank-upload',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="send($event)" novalidate style="display:flex;gap:10px;align-items:center;flex-wrap:wrap" data-testid="bank-upload">
      <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.bankFile }}
        <input type="file" name="statement" accept=".csv,text/csv,text/plain" (change)="pick($event)" data-testid="bank-file" />
      </label>
      <button class="btn btn-dark" style="height:40px;font-size:14px;padding:0 16px" [disabled]="busy()">{{ busy() ? w.bankReading : w.bankUpload }}</button>
      @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
    </form>
  `,
})
export class BankUploadForm {
  private readonly api = inject(Api);
  readonly w = MONEY_PAGE;
  readonly uploaded = output<unknown>();
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  private file: File | null = null;

  pick(e: Event): void {
    this.file = (e.target as HTMLInputElement).files?.[0] ?? null;
    this.error.set(null);
  }

  async send(e: Event): Promise<void> {
    e.preventDefault();
    const f = this.file;
    if (!f) { this.error.set(this.w.bankChoose); return; }
    if (f.size > STATEMENT_MAX) { this.error.set(this.w.bankTooBig); return; }
    this.busy.set(true);
    this.error.set(null);
    try {
      const statementText = await f.text();
      this.uploaded.emit(await firstValueFrom(this.api.post<unknown>('/api/admin/bank-statement', { name: f.name, statementText })));
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * Money (/admin/money?m=YYYY-MM; migrations 71 and 72, the money engine's ledger): every dollar through Tyrebiter's
 * books, posted twice as it moves, a month at a time. The month's totals, whether it all adds up (the clock checks once
 * a day; Check now runs it here), matching with Stripe (hourly) and the bank's statement (uploaded here), each with the
 * lines left for a person, dealt with here and said how, the books account by account, the figures for the BAS, and the file for Xero's manual journal import with
 * each account's code in Xero.
 */
@Component({
  selector: 'tb-admin-money',
  imports: [RouterLink, StaffAction, StaffState, LedgerCodeForm, BankUploadForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="money-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <nav class="pill-row" [attr.aria-label]="w.title" data-testid="money-months">
        @if (d.first && d.month > d.first) {
          <a class="pill pill-soft" routerLink="/admin/money" [queryParams]="{ m: shift(d.month, -1) }" [attr.aria-label]="w.month(shift(d.month, -1)) + ', ' + w.earlier" data-testid="money-earlier"><span aria-hidden="true">‹</span> {{ w.month(shift(d.month, -1)) }}</a>
        }
        <span class="pill" style="background:var(--ink);color:#FFFFFF" aria-current="page">{{ w.month(d.month) }}</span>
        @if (d.ended) {
          <a class="pill pill-soft" routerLink="/admin/money" [queryParams]="{ m: shift(d.month, 1) }" [attr.aria-label]="w.month(shift(d.month, 1)) + ', ' + w.later" data-testid="money-later">{{ w.month(shift(d.month, 1)) }} <span aria-hidden="true">›</span></a>
        }
      </nav>
      <a class="blue" routerLink="/admin/month-end" [queryParams]="{ m: d.month }" style="font-weight:700" data-testid="money-month-end">{{ w.monthEnd }} <span aria-hidden="true">›</span></a>

      <div class="kpis" data-testid="money-totals">
        <div class="kpi"><span class="l">{{ w.held }}</span><span class="v">{{ amount(balanceOf(d, '2110')) }}</span><small class="muted" style="font-size:13px">{{ w.heldWhen(d.ended) }}</small></div>
        <div class="kpi"><span class="l">{{ w.fees }}</span><span class="v">{{ amount(fees(d)) }}</span><small class="muted" style="font-size:13px">{{ w.feesNote }}</small></div>
        <div class="kpi"><span class="l">{{ w.gst }}</span><span class="v">{{ amount(gst(d)) }}</span><small class="muted" style="font-size:13px">{{ w.gstNote }}</small></div>
        <div class="kpi"><span class="l">{{ w.toPay }}</span><span class="v">{{ amount(balanceOf(d, '2120')) }}</span><small class="muted" style="font-size:13px">{{ w.toPayNote }}</small></div>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="money-check">
        <h2 style="font-size:22px;font-weight:800">{{ w.check }}</h2>
        @if (d.check; as c) {
          @if (problems(c.value); as wrong) {
            @if (wrong.length) {
              <div class="notice bad" role="alert" style="display:flex;flex-direction:column;gap:6px">
                <b>{{ w.checkBad }}</b>
                @for (p of wrong; track p) { <span>{{ p }}</span> }
                @if (gap(c.value); as g) { <span>{{ w.gap(g) }}</span> }
                <span>{{ w.checkFix }}</span>
              </div>
            } @else {
              <p style="margin:0"><b>{{ w.checkOk }}</b> {{ w.checkOkLine(since(c.at)) }}</p>
            }
          }
        } @else { <p class="muted" style="margin:0">{{ w.notChecked }}</p> }
        <span><tb-staff-action action="ledger-check" [label]="w.checkNow" tone="soft" testid="ledger-check" (done)="checked($event)" /></span>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px;overflow-x:auto" data-testid="money-stripe">
        <h2 style="font-size:22px;font-weight:800">{{ w.stripe }}</h2>
        <p class="muted" style="margin:0">{{ w.stripeLede }}</p>
        @if (d.stripe?.mark; as m) {
          <p style="margin:0">{{ w.stripeWhen(since(m.at), count(m.value['lines'])) }}</p>
          @if (count(m.value['healed']); as h) { <p style="margin:0">{{ w.stripeHealed(h) }}</p> }
        } @else { <p class="muted" style="margin:0">{{ w.stripeNever }}</p> }
        @if (d.stripe?.open; as open) {
          @if (open.length) {
            <div class="notice bad" role="alert">{{ w.stripeOpen(open.length) }}</div>
            <table class="table" data-testid="stripe-open">
              <thead><tr>@for (c of w.stripeColumns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
              <tbody>@for (l of open; track l.id) {
                <tr [attr.data-testid]="'stripe-' + l.id">
                  <td>{{ when(l.created) }}</td>
                  <td>{{ l.description || l.type }}<br /><span class="muted" style="font-size:13px">{{ l.id }}</span></td>
                  <td style="font-variant-numeric:tabular-nums">{{ amount(l.amount) }}</td>
                  <td>{{ l.problem }}</td>
                  <td><tb-staff-action action="stripe-resolve" [payload]="{ id: l.id }" [label]="w.stripeDeal" tone="soft" [field]="{ name: 'note', placeholder: w.stripeHow }"
                    [testid]="'resolve-' + l.id" (done)="resolved($event)" /></td>
                </tr>
              }</tbody>
            </table>
          } @else if (d.stripe?.mark) { <p style="margin:0"><b>{{ w.stripeAllOk }}</b></p> }
        }
        <span><tb-staff-action action="stripe-match" [label]="w.stripeMatch" tone="soft" testid="stripe-match" (done)="matched($event)" /></span>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px;overflow-x:auto" data-testid="money-bank">
        <h2 style="font-size:22px;font-weight:800">{{ w.bank }}</h2>
        <p class="muted" style="margin:0">{{ w.bankLede }}</p>
        @if (d.bank?.mark; as m) {
          <p style="margin:0">{{ w.bankWhen(since(m.at), text(m.value['file']), count(m.value['lines'])) }}</p>
        } @else { <p class="muted" style="margin:0">{{ w.bankNever }}</p> }
        <tb-bank-upload (uploaded)="banked($event)" />
        @if (d.bank?.open; as open) {
          @if (open.length) {
            <div class="notice bad" role="alert">{{ w.bankOpen(open.length) }}</div>
            <table class="table" data-testid="bank-open">
              <thead><tr>@for (c of w.bankColumns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
              <tbody>@for (l of open; track l.id) {
                <tr [attr.data-testid]="'bank-' + l.id">
                  <td>{{ onDay(l.day) }}</td>
                  <td>{{ l.description }}</td>
                  <td style="font-variant-numeric:tabular-nums">{{ amount(l.amount) }}</td>
                  <td>{{ l.problem }}</td>
                  <td><tb-staff-action action="bank-resolve" [payload]="{ id: l.id }" [label]="w.stripeDeal" tone="soft" [field]="{ name: 'note', placeholder: w.stripeHow }"
                    [testid]="'bank-resolve-' + l.id" (done)="resolved($event)" /></td>
                </tr>
              }</tbody>
            </table>
          } @else if (d.bank?.mark) { <p style="margin:0"><b>{{ w.bankAllOk }}</b></p> }
        }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto">
        <h2 style="font-size:22px;font-weight:800">{{ w.books(w.month(d.month)) }}</h2>
        <table class="table" data-testid="money-books">
          <thead><tr>@for (c of w.columns; track c) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
          <tbody>
            @for (k of kinds; track k) {
              <tr><td colspan="5" style="font-weight:800;padding-top:16px">{{ w.groups[k] }}</td></tr>
              @for (a of ofKind(d, k); track a.code) {
                <tr [attr.data-testid]="'account-' + a.code">
                  <td><b>{{ a.name }}</b>&ngsp;<span class="muted">{{ a.code }}</span><br /><span class="muted" style="font-size:13px">{{ a.about }}</span></td>
                  <td style="font-variant-numeric:tabular-nums">{{ amount(natural(a.kind, a.opening)) }}</td>
                  <td style="font-variant-numeric:tabular-nums">{{ amount(a.debit) }}</td>
                  <td style="font-variant-numeric:tabular-nums">{{ amount(a.credit) }}</td>
                  <td style="font-variant-numeric:tabular-nums;font-weight:700">{{ amount(natural(a.kind, a.closing)) }}</td>
                </tr>
              }
            }
          </tbody>
        </table>
        <p class="muted" style="margin:0;font-size:13px">{{ w.booksNote }}</p>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:8px" data-testid="money-bas">
        <h2 style="font-size:22px;font-weight:800">{{ w.bas }}</h2>
        <p style="margin:0">{{ w.sales }}: <b>{{ amount(fees(d) + gst(d)) }}</b></p>
        <p style="margin:0">{{ w.gstOnSales }}: <b>{{ amount(gst(d)) }}</b></p>
        <p style="margin:0">{{ w.gstOnPurchases }}: <b>{{ amount(gstPaid(d)) }}</b></p>
        <p class="muted" style="margin:0;font-size:13px">{{ w.basNote }}</p>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="money-xero">
        <h2 style="font-size:22px;font-weight:800">{{ w.xero }}</h2>
        <p style="margin:0">{{ w.xeroHow }}</p>
        <p class="muted" style="margin:0">{{ w.xeroTax }}</p>
        @if (!d.xero_lines) {
          <p class="muted" style="margin:0">{{ w.nothingYet }}</p>
        } @else if (d.xero_lines <= 300) {
          <span><a class="btn btn-blue" style="height:44px" [href]="file(d.from, d.to)" data-testid="xero-month">{{ w.download(w.month(d.month), d.xero_lines) }}</a></span>
        } @else {
          <p style="margin:0">{{ w.split }}</p>
          <span style="display:flex;gap:10px;flex-wrap:wrap">
            <a class="btn btn-blue" style="height:44px" [href]="file(d.from, day(d, 15))" data-testid="xero-first">{{ w.half(1, 15, d.month) }}</a>
            <a class="btn btn-blue" style="height:44px" [href]="file(day(d, 16), d.to)" data-testid="xero-second">{{ w.half(16, lastDay(d), d.month) }}</a>
          </span>
        }
        <h3 style="font-size:18px;font-weight:800;margin-top:8px">{{ w.codes }}</h3>
        <p class="muted" style="margin:0;font-size:14px">{{ w.codesNote }}</p>
        <table class="table" data-testid="money-codes">
          <thead><tr>@for (c of w.codeColumns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
          <tbody>@for (a of codes(d); track a.code) {
            <tr><td>{{ a.name }}</td><td>{{ a.code }}</td><td colspan="2"><tb-ledger-code [account]="a" (saved)="page.load()" /></td></tr>
          }</tbody>
        </table>
      </div>
    }
  `,
})
export class AdminMoneyPage {
  private readonly api = inject(Api);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = MONEY_PAGE;
  readonly kinds = KINDS;
  /** the month the address asks for (this month when it doesn't: the API decides) */
  readonly month = computed(() => { const m = this.query()?.get('m') ?? ''; return /^20\d{2}-(0[1-9]|1[0-2])$/.test(m) ? m : ''; });
  readonly page = staffData(() => firstValueFrom(this.api.get<StaffMoney>('/api/admin/money', this.month() ? { m: this.month() } : {})));
  readonly notice = signal<string | null>(null);
  readonly shift = monthShift;
  readonly natural = ledgerBalance;

  constructor() {
    privatePage(`${MONEY_PAGE.title} · Admin`);
    effect(() => { this.month(); void this.page.load(); });
  }

  /** an amount with its sign in front ("−$12.50"), and nothing as a dash */
  amount(n: number | null | undefined): string {
    const v = Math.round(Number(n || 0) * 100) / 100;
    return v === 0 ? '–' : v < 0 ? `−${money(-v, true)}` : money(v, true);
  }

  /** the books' accounts of one kind (rounding lives only in the file for Xero) */
  ofKind(d: StaffMoney, k: LedgerKind): LedgerAccount[] {
    return d.accounts.filter((a) => a.kind === k && a.code !== ROUNDING);
  }

  /** an account's balance at the end of the month, in its own direction */
  balanceOf(d: StaffMoney, code: string): number {
    const a = d.accounts.find((x) => x.code === code);
    return a ? ledgerBalance(a.kind, a.closing) : 0;
  }

  /** the month's fees before GST (credits less debits on the income accounts) */
  fees(d: StaffMoney): number {
    return d.accounts.filter((a) => a.kind === 'income').reduce((s, a) => s + Number(a.credit) - Number(a.debit), 0);
  }

  /** the month's GST in them */
  gst(d: StaffMoney): number {
    const a = d.accounts.find((x) => x.code === GST);
    return a ? Number(a.credit) - Number(a.debit) : 0;
  }

  /** the month's GST in what we paid (Stripe's fees), claimed back */
  gstPaid(d: StaffMoney): number {
    const a = d.accounts.find((x) => x.code === GST_PAID);
    return a ? Number(a.debit) - Number(a.credit) : 0;
  }

  /** the accounts whose Xero code matters (GST is Xero's own and the bank account comes from its bank feed: never in the file) */
  codes(d: StaffMoney): LedgerAccount[] {
    return d.accounts.filter((a) => a.code !== GST && a.code !== GST_PAID && a.code !== BANK);
  }

  /** a whole count from the mark (nothing as 0) */
  count(v: unknown): number {
    return Math.max(0, Math.round(Number(v) || 0));
  }

  /** when one of Stripe's lines happened, on Brisbane's clock */
  when(iso: string): string {
    return dateTime(iso);
  }

  /** a statement line's day ("Fri 18 Dec"), the bank's own date */
  onDay(day: string): string {
    return dayShort(`${day}T12:00:00+10:00`);
  }

  text(v: unknown): string {
    return typeof v === 'string' ? v : '';
  }

  /** what an upload did, then the books again */
  banked(answer: unknown): void {
    const r = (answer as { bank?: Record<string, unknown> } | null)?.bank ?? {};
    this.notice.set(this.w.bankRead(r));
    void this.page.load();
  }

  problems(v: Record<string, unknown>): string[] {
    return ledgerProblems(v);
  }

  /** how far members' ledgers and balances are apart, formatted, when they are */
  gap(v: Record<string, unknown>): string | null {
    const g = Number(v['members_gap']) || 0;
    return g > 0 ? money(g, true) : null;
  }

  since(at: string): string {
    return `${agoFrom(at)} ago`;
  }

  /** a day of the month, as the export takes it */
  day(d: StaffMoney, n: number): string {
    return `${d.month}-${String(n).padStart(2, '0')}`;
  }

  lastDay(d: StaffMoney): number {
    return Number(d.to.slice(8, 10));
  }

  file(from: string, to: string): string {
    return `/api/admin-export/ledger?from=${from}&to=${to}`;
  }

  checked(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.checked);
    void this.page.load();
  }

  matched(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.stripeMatched);
    void this.page.load();
  }

  resolved(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.stripeDone);
    void this.page.load();
  }
}
