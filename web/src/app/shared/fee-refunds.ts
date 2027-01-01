import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { fill } from '@/lib/fellThrough';
import { dateTime, money, moneyAuto } from '@/lib/format';
import { REFUND_STAFF, feeLeftLine, refundAmount, refundChecked, refundProblem, refundWhy, type FeeRefund, type FeeRefundTo, type FeeTaken, type RefundCheck } from '@/lib/refunds';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Staff } from '../core/staff';

/** admin_fees() (migration 142): the fees we took (a listing's, or a member's), what's left of each, and the refunds. */
export type FeeRefundsData = { fees: FeeTaken[]; refunds: FeeRefund[] };

/**
 * Our team's panel of fees and refunds (one refund flow, migration 142), on a listing's and a member's staff pages:
 * each fee we took, what's been given back and what's left; refunding one in part or in full (finance), checked first
 * (what it does, and whether an adjustment note goes with it), back the way it was paid, or onto the balance instead of
 * a card; and the refunds made. The member is told why.
 */
@Component({
  selector: 'tb-fee-refunds',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="fee-refunds">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      <p class="hint" style="margin:0">{{ w.lede }}</p>
      @if (!fees().length) { <span class="muted">{{ w.none }}</span> }
      @for (f of fees(); track key(f)) {
        <div class="vw-row" [attr.data-testid]="'fee-taken-' + key(f)">
          <span style="display:flex;flex-direction:column;gap:2px;min-width:0">
            <b>{{ f.what }}</b>
            <span class="muted">{{ cents(f.amount) }} · {{ paidBy(f) }}@if (f.at) { · {{ when(f.at) }}}@if (f.ref) { · {{ f.ref }}}</span>
            <span [attr.data-testid]="'fee-left-' + key(f)">{{ left(f) }}</span>
            @if (f.pending) { <span class="muted">{{ w.pendingLine }}</span> }
          </span>
          @if (can() && +f.left > 0 && !f.pending && open() !== key(f)) {
            <button type="button" class="btn btn-soft" style="height:44px;justify-self:end;align-self:center" (click)="start(f)" [attr.data-testid]="'fee-refund-' + key(f)">{{ w.refund }}</button>
          }
        </div>
        @if (open() === key(f)) {
          <div class="soft" style="gap:10px" data-testid="fee-refund-form">
            <label style="display:flex;flex-direction:column;gap:6px"><b>{{ w.amount }}</b>
              <span class="moneyin" style="height:46px;font-size:17px;max-width:200px;background:#FFFFFF"><span class="muted">$</span><input inputmode="decimal" [attr.aria-label]="w.amount" [value]="amount()" (input)="amount.set($any($event.target).value); checked.set(null)" data-testid="fee-refund-amount" /></span></label>
            <span class="hint" style="margin:0">{{ hint(f) }}</span>
            <label style="display:flex;flex-direction:column;gap:6px"><b>{{ w.why }}</b>
              <input class="input" style="background:#FFFFFF" maxlength="300" [value]="why()" (input)="why.set($any($event.target).value); checked.set(null)" data-testid="fee-refund-why" /></label>
            @if (f.how === 'card') {
              <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px">
                <legend style="font-weight:700;margin-bottom:8px">{{ w.where }}</legend>
                <label class="checkrow"><input type="radio" name="fee-refund-to" [checked]="to() === 'card'" (change)="pickTo('card')" data-testid="fee-refund-card" />{{ w.toCard }}</label>
                <label class="checkrow"><input type="radio" name="fee-refund-to" [checked]="to() === 'balance'" (change)="pickTo('balance')" data-testid="fee-refund-balance" />{{ w.toBalance }}</label>
              </fieldset>
            }
            @if (checked(); as c) {
              <span style="font-weight:700" role="status" data-testid="fee-refund-checked">{{ checkedLine(c) }}@if (c.note) { {{ w.withNote }}}</span>
              <div class="pill-row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="go(f)" data-testid="fee-refund-go">{{ busy() ? w.going : goLabel(c) }}</button>
                <button type="button" class="btn btn-soft" style="background:#FFFFFF" [disabled]="busy()" (click)="checked.set(null)">{{ w.back }}</button>
              </div>
            } @else {
              <div class="pill-row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="check(f)" data-testid="fee-refund-check">{{ busy() ? w.checking : w.check }}</button>
                <button type="button" class="btn btn-soft" style="background:#FFFFFF" [disabled]="busy()" (click)="open.set(null)">{{ w.cancel }}</button>
              </div>
            }
            @if (err()) { <div class="notice bad" role="alert" style="margin:0">{{ err() }}</div> }
          </div>
        }
      }
      @if (refunds().length) {
        <h3 style="font-size:18px;font-weight:800;margin-top:6px">{{ w.refunds }}</h3>
        @for (r of refunds(); track r.id) {
          <span [attr.data-testid]="'fee-refund-made-' + r.id"><b>{{ cents(r.amount) }}</b> {{ r.what }} · {{ whereWords[r.to] }} · <span [class.errmsg]="r.status === 'failed'">{{ status[r.status] }}</span> · {{ when(r.at) }}
            <br /><span class="muted">{{ reason(r.why) }}</span></span>
        }
      }
    </div>
  `,
})
export class FeeRefunds {
  private readonly api = inject(Api);
  private readonly staff = inject(Staff);
  readonly data = input.required<FeeRefundsData | null | undefined>();
  /** a refund was made: the API's answer (its note in words), for the page to show and load again */
  readonly done = output<unknown>();
  readonly w = REFUND_STAFF;
  readonly whereWords = REFUND_STAFF.whereWords;
  readonly status = REFUND_STAFF.status;
  readonly when = dateTime;
  readonly reason = refundWhy;
  readonly fees = computed(() => this.data()?.fees ?? []);
  readonly refunds = computed(() => this.data()?.refunds ?? []);
  readonly can = computed(() => this.staff.can('fee-refund'));
  readonly open = signal<string | null>(null);
  readonly amount = signal('');
  readonly why = signal('');
  readonly to = signal<FeeRefundTo | null>(null);
  readonly checked = signal<RefundCheck | null>(null);
  readonly busy = signal(false);
  readonly err = signal('');

  key(f: FeeTaken): string { return `${f.item}-${f.item_id}`; }
  cents(n: number | string): string { return money(Number(n) || 0, true); }
  paidBy(f: FeeTaken): string { return this.w.paidBy[f.how] ?? f.how; }
  left(f: FeeTaken): string { return feeLeftLine(f); }
  hint(f: FeeTaken): string { return fill(this.w.amountHint, { left: moneyAuto(Number(f.left)) }); }
  checkedLine(c: RefundCheck): string { return refundChecked(c); }
  goLabel(c: RefundCheck): string { return fill(this.w.go, { money: money(Number(c.amount), true) }); }

  start(f: FeeTaken) {
    this.open.set(this.key(f));
    this.amount.set('');
    this.why.set('');
    this.to.set(f.how === 'card' ? 'card' : null);
    this.checked.set(null);
    this.err.set('');
  }

  pickTo(to: FeeRefundTo) {
    this.to.set(to);
    this.checked.set(null);
  }

  private body(f: FeeTaken, dry: boolean) {
    return { kind: f.item, feeId: f.item_id, amount: refundAmount(this.amount()), why: this.why().trim(), to: this.to(), dry };
  }

  /** What it would do, checked by the database (changing nothing): refused in words, or the amount, GST and where. */
  async check(f: FeeTaken) {
    const problem = refundProblem(this.amount(), Number(f.left), this.why());
    if (problem) { this.err.set(problem); return; }
    this.err.set('');
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<{ check?: RefundCheck }>('/api/admin/fee-refund', this.body(f, true)));
      this.checked.set(d.check ?? null);
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async go(f: FeeTaken) {
    this.err.set('');
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<unknown>('/api/admin/fee-refund', this.body(f, false)));
      this.open.set(null);
      this.checked.set(null);
      this.done.emit(d);
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
