import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Lot } from '@/lib/types';
import { money } from '@/lib/format';
import { rightsLine } from '@/lib/listing';
import { CONFIRM_BID } from '@/lib/buyWords';
import { BIDDING, bidCheck, type BidSide } from '@/lib/bidding';
import { Modal } from './modal';

/**
 * The step before a bid is placed, on the listing and the watchlist: whether all of it goes in or it's an auto-bid
 * (migration 154), the most it could cost (no buyer fees: the seller is paid directly), that it can be withdrawn until the
 * close, the tick that the listing's been read, the consumer-rights line, and a second tick for one far above the next bid.
 * A plain bid above the next one can be made an auto-bid here. Nothing is placed until it's confirmed.
 */
@Component({
  selector: 'tb-bid-confirm',
  imports: [RouterLink, Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let c = check();
    <tb-modal [title]="c.title" (closed)="closed.emit()">
      <p class="muted" style="font-size:16px"><span data-testid="confirm-lead">{{ c.lead }}</span>&ngsp;<b data-testid="confirm-withdraw">{{ w.binding }}</b></p>
      <div class="allin" style="border:0;padding:0" data-testid="confirm-market">
        <div class="tot"><span>{{ c.pay }}</span><span>{{ money(typed()) }}</span></div>
        <div class="hint">{{ w.payNote }}</div>
      </div>
      @if (c.spare; as spare) {
        <div class="notice" style="display:flex;flex-direction:column;align-items:flex-start;gap:8px" data-testid="confirm-spare">
          <span>{{ spare }}</span>
          <button type="button" class="linkbtn" (click)="makeAuto.emit()" data-testid="confirm-auto">{{ makeAutoLabel }}</button>
        </div>
      }
      @if (c.sure; as line) {
        <label class="notice bad" style="display:flex;gap:10px;align-items:flex-start">
          <input type="checkbox" [checked]="sure()" (change)="sure.set($any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="confirm-sure" />
          <span>{{ line }}</span>
        </label>
      }
      <label style="display:flex;gap:12px;align-items:flex-start;font-size:14px;line-height:1.5;padding:14px 16px;border-radius:16px;background:var(--panel)">
        <input type="checkbox" [checked]="ack()" (change)="ack.set($any($event.target).checked)" style="width:20px;height:20px;margin:1px 0 0;flex-shrink:0;accent-color:#2F5BFF" data-testid="confirm-ack" />
        <span>{{ w.ack[0] }}<a class="blue" routerLink="/terms" target="_blank" style="font-weight:700">{{ w.ack[1] }}</a>{{ w.ack[2] }}</span>
      </label>
      <p class="hint" style="margin:0" data-testid="rights-auction">{{ rights() }}. <a class="blue" routerLink="/terms" fragment="m-rights" target="_blank">What that means ›</a></p>
      <button class="btn btn-blue" (click)="place.emit()" [disabled]="busy() || !ack() || (!!c.sure && !sure())" data-testid="confirm-place">{{ busy() ? 'Placing bid…' : c.go }}</button>
      <button class="btn btn-soft" (click)="closed.emit()">{{ changeLabel() }}</button>
    </tb-modal>
  `,
})
export class BidConfirm {
  readonly title = input.required<string>();
  readonly sellerType = input<Lot['seller_type'] | null | undefined>(null);
  readonly typed = input.required<number>();
  /** an auto-bid: the most they'd pay; else a plain bid, all of which goes in */
  readonly auto = input.required<boolean>();
  /** the listing as it is now, and their side of it */
  readonly side = input.required<BidSide>();
  readonly busy = input(false);
  readonly changeLabel = input('Change amount');
  readonly place = output<void>();
  readonly makeAuto = output<void>();
  readonly closed = output<void>();
  readonly w = CONFIRM_BID;
  readonly money = money;
  readonly ack = signal(false);
  readonly sure = signal(false);
  readonly makeAutoLabel = BIDDING.makeAuto;
  readonly check = computed(() => bidCheck(this.side(), this.title(), this.typed(), this.auto()));
  readonly rights = computed(() => rightsLine('market', this.sellerType()));
}
