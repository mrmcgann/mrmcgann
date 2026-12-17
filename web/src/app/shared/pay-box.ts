import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { money } from '@/lib/format';
import { TOPUP_CHECK } from '@/lib/balance';
import type { Bank } from '../core/session';

interface Row { k: string; v: string; copy: string; hl?: boolean; id?: string }

/**
 * How to pay us by bank transfer or PayID: the exact amount, the reference that matches it to the member, our account,
 * each with a copy button, and the warning to check before paying (our details are never changed by email).
 */
@Component({
  selector: 'tb-pay-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="paybox" data-testid="paybox">
      @for (r of rows(); track r.k) {
        <div class="payrow" [class.hl]="r.hl">
          <span class="k">{{ r.k }}</span>
          <span class="v" [attr.data-testid]="r.id || null">{{ r.v }}</span>
          <button type="button" class="copybtn" [class.ok]="copied() === r.k" (click)="copy(r)" [attr.aria-label]="'Copy ' + r.k.toLowerCase()">{{ copied() === r.k ? 'Copied' : 'Copy' }}</button>
        </div>
      }
      <div class="paywarn"><b>{{ warn[0] }}</b>{{ warn[1] }}</div>
      @if (note()) { <span>{{ note() }}</span> }
    </div>
  `,
})
export class PayBox {
  readonly amount = input.required<number>();
  readonly reference = input.required<string>();
  readonly bank = input.required<Bank>();
  readonly note = input<string>('');
  readonly warn = TOPUP_CHECK;
  readonly copied = signal('');
  readonly rows = computed<Row[]>(() => {
    const a = Number(this.amount()) || 0;
    const b = this.bank();
    const rows: Row[] = [
      { k: 'Amount', v: money(a, !Number.isInteger(a)), copy: String(a), id: 'pay-amount' },
      { k: 'Reference', v: this.reference(), copy: this.reference(), hl: true, id: 'pay-ref' },
      { k: 'Account name', v: b.name, copy: b.name },
      { k: 'BSB', v: b.bsb, copy: b.bsb.replace(/\D/g, '') },
      { k: 'Account number', v: b.account, copy: b.account.replace(/\D/g, '') },
    ];
    if (b.payId) rows.push({ k: 'Or PayID', v: b.payId, copy: b.payId });
    return rows;
  });

  async copy(r: Row) {
    try {
      await navigator.clipboard.writeText(r.copy);
    } catch {
      // the value's on screen to type
      const t = document.createElement('textarea');
      t.value = r.copy;
      document.body.appendChild(t);
      t.select();
      try { document.execCommand('copy'); } catch { /* typed by hand */ }
      t.remove();
    }
    this.copied.set(r.k);
    setTimeout(() => { if (this.copied() === r.k) this.copied.set(''); }, 1800);
  }
}
