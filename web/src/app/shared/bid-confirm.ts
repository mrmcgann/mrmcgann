import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Lot } from '@/lib/types';
import { money } from '@/lib/format';
import { rightsLine } from '@/lib/listing';
import { CONFIRM_BID, bigJumpLine, isBigJump } from '@/lib/buyWords';
import { Modal } from './modal';

/**
 * The step before a bid is placed, on the listing and the watchlist: the most it could cost (no buyer fees: the seller
 * is paid directly), that it can be withdrawn until the close, the tick that the listing's been read, the consumer-rights
 * line, and a second tick for a maximum far above the next bid. Nothing is placed until it's confirmed.
 */
@Component({
  selector: 'tb-bid-confirm',
  imports: [RouterLink, Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <tb-modal [title]="w.title(typed())" (closed)="closed.emit()">
      <p class="muted" style="font-size:16px">{{ w.lead(title(), typed(), reserve()) }} <b data-testid="confirm-withdraw">{{ w.binding }}</b></p>
      <div class="allin" style="border:0;padding:0" data-testid="confirm-market">
        <div class="tot"><span>{{ w.pay }}</span><span>{{ money(typed()) }}</span></div>
        <div class="hint">{{ w.payNote }}</div>
      </div>
      @if (bigJump()) {
        <label class="notice bad" style="display:flex;gap:10px;align-items:flex-start">
          <input type="checkbox" [checked]="sure()" (change)="sure.set($any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="confirm-sure" />
          <span>{{ jumpLine() }}</span>
        </label>
      }
      <label style="display:flex;gap:12px;align-items:flex-start;font-size:14px;line-height:1.5;padding:14px 16px;border-radius:16px;background:var(--panel)">
        <input type="checkbox" [checked]="ack()" (change)="ack.set($any($event.target).checked)" style="width:20px;height:20px;margin:1px 0 0;flex-shrink:0;accent-color:#2F5BFF" data-testid="confirm-ack" />
        <span>{{ w.ack[0] }}<a class="blue" routerLink="/terms" target="_blank" style="font-weight:700">{{ w.ack[1] }}</a>{{ w.ack[2] }}</span>
      </label>
      <p class="hint" style="margin:0" data-testid="rights-auction">{{ rights() }}. <a class="blue" routerLink="/terms" fragment="m-rights" target="_blank">What that means ›</a></p>
      <button class="btn btn-blue" (click)="place.emit()" [disabled]="busy() || !ack() || (bigJump() && !sure())" data-testid="confirm-place">{{ busy() ? 'Placing bid…' : w.place(typed()) }}</button>
      <button class="btn btn-soft" (click)="closed.emit()">{{ changeLabel() }}</button>
    </tb-modal>
  `,
})
export class BidConfirm {
  readonly title = input.required<string>();
  readonly sellerType = input<Lot['seller_type'] | null | undefined>(null);
  readonly typed = input.required<number>();
  readonly minNext = input.required<number>();
  /** the reserve isn't met yet, so how the maximum goes in is said first (migration 152) */
  readonly reserve = input(false);
  readonly busy = input(false);
  readonly changeLabel = input('Change amount');
  readonly place = output<void>();
  readonly closed = output<void>();
  readonly w = CONFIRM_BID;
  readonly money = money;
  readonly ack = signal(false);
  readonly sure = signal(false);
  readonly bigJump = computed(() => isBigJump(this.typed(), this.minNext()));
  readonly jumpLine = computed(() => bigJumpLine(this.typed(), this.minNext()));
  readonly rights = computed(() => rightsLine('market', this.sellerType()));
}
