import { ChangeDetectionStrategy, Component, computed, effect, input, signal, untracked } from '@angular/core';
import { BIDDING, bidAuto, bidButton, bidEither, bidFront, bidHint, bidLeast, bidProblem, bidStart, type BidSide } from '@/lib/bidding';

/**
 * What a member's putting in a bid box (the parent's state for BidAmount): the amount, and whether it's an auto-bid. The
 * amount follows the next bid (or the auto-bid they have, to change it) until they type one. The rules are
 * src/lib/bidding.ts's, on the listing as it is now.
 */
export class BidDraft {
  private readonly text = signal<string | null>(null);
  private readonly picked = signal<boolean | null>(null);
  /** while it's being confirmed, the amount stays as it was read, whatever anyone else bids */
  private readonly held = signal(false);
  constructor(readonly side: () => BidSide) {}

  readonly auto = computed(() => bidAuto(this.side(), this.picked()));
  readonly amount = computed(() => this.text() ?? String(bidStart(this.side(), this.auto())));
  readonly typed = computed(() => Number(this.amount().replace(/[^0-9]/g, '')) || 0);
  readonly button = computed(() => bidButton(this.side(), this.auto()));

  type(text: string) { this.text.set(text); }
  /** the switch */
  pick(auto: boolean) { this.picked.set(auto); }
  /** on to confirming it: why it can't go in, or null and it's held */
  review(): string | null {
    const why = bidProblem(this.side(), this.typed(), this.auto());
    if (!why) { this.text.set(this.amount()); this.held.set(true); }
    return why;
  }
  /** back from confirming it */
  back() { this.held.set(false); this.keep(); }
  /** a fresh start: after a bid, and each time it's opened */
  reset() { this.text.set(null); this.picked.set(null); this.held.set(false); }
  /** as bids come in, an amount they've passed gives way to the next one */
  keep() { if (!this.held() && this.text() !== null && this.typed() < bidLeast(this.side(), this.auto())) this.text.set(null); }
}

/**
 * The amount of a bid and the auto-bid switch (migration 154), on a listing and in the watchlist's quick bid: a plain bid
 * goes in in full, up to a limit it says; an auto-bid is the most they'd pay, and we bid for them only as far as it takes.
 * A member who's in front has only the auto-bid to set or change, but while there's a reserve to meet, so there's no switch.
 */
@Component({
  selector: 'tb-bid-amount',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:flex;flex-direction:column;gap:12px}
    .front{margin:0;font-weight:700}
    .auto{min-height:0;padding:10px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
    .auto small{display:block;font-size:13px;font-weight:500;color:var(--muted);margin-top:2px}
  `,
  template: `
    @let d = draft();
    @if (front(); as f) { <p class="front" data-testid="bid-front">{{ f }}</p> }
    <label class="field"><span data-testid="bid-label">{{ d.auto() ? w.amountAuto : w.amount }}</span>
      <span class="moneyin"><span class="muted">$</span><input inputmode="numeric" [value]="d.amount()" (input)="d.type($any($event.target).value)" [attr.aria-describedby]="hintId()" [attr.data-testid]="testid()" /></span>
      <span class="hint" [id]="hintId()">{{ hint() }}</span>
    </label>
    @if (either()) {
      <label class="rf-switch auto"><span>{{ w.auto }}<small>{{ w.autoLine }}</small></span>
        <input type="checkbox" role="switch" [checked]="d.auto()" (change)="d.pick($any($event.target).checked)" data-testid="bid-auto" /></label>
    }
  `,
})
export class BidAmount {
  readonly draft = input.required<BidDraft>();
  readonly testid = input('bid-amount');
  readonly hintId = input('bidhelp');
  readonly w = BIDDING;
  readonly front = computed(() => bidFront(this.draft().side()));
  readonly either = computed(() => bidEither(this.draft().side()));
  readonly hint = computed(() => bidHint(this.draft().side(), this.draft().auto()));

  constructor() {
    effect(() => {
      const d = this.draft();
      d.side();
      untracked(() => d.keep());
    });
  }
}
