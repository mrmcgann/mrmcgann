import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { BACKGROUND, BACKGROUND_BRIEF, BACKGROUND_SELLER, backgroundBrief, sellerBackgroundAct, sellerBackgroundLines, sellerCheck, type BackgroundRow, type SellerBackground } from '@/lib/background';
import { BackgroundCheck } from './background-check';
import { ServicePay, type ServiceBought } from './service-pay';

/**
 * One of a seller's vehicles' background check, on My listings (migrations 157 and 159): in a few words, opened to what
 * buyers see and, line by line, what the seller can do about it (put a record right, say what a wrong plate belongs to, add
 * a money owing check). Another check is bought here, never given: its price on the button, then how to pay, on the page.
 * Opens by itself when there's something to do.
 */
@Component({
  selector: 'tb-seller-background',
  imports: [BackgroundCheck, ServicePay],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    summary{cursor:pointer;display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline;list-style-position:inside}
    summary::marker{content:''}
    details[open] .see{display:none}
    summary::-webkit-details-marker{display:none}
    .in{display:flex;flex-direction:column;gap:14px;padding-top:14px}
    .row{display:flex;gap:10px 14px;flex-wrap:wrap;align-items:center}
    .row:empty{display:none}
    .btn{height:44px;font-size:15px}
    .buy{display:flex;flex-direction:column;gap:14px;padding:18px;border-radius:18px;background:#FFFFFF;--field:var(--panel)}
  `,
  template: `
    @let b = check();
    <details class="soft" style="gap:0;display:block" [open]="act() || !!said()" [attr.data-testid]="'mine-background-' + lotId()">
      <summary><b style="font-size:18px">{{ w.title }}</b><span class="muted" [attr.data-testid]="'mine-background-brief-' + lotId()">{{ brief() }}</span><span class="blue see" style="font-weight:700">{{ short.see }}</span></summary>
      <div class="in">
        @if (b.state === 'done') { <span class="muted">{{ s.lead }}</span> }
        <!-- what buyers see, unless what they read isn't for its seller ("Ask the seller for its VIN") -->
        @if (!whole().length) { <tb-background-check [check]="b" [notes]="notes()" [links]="false" /> }
        @for (l of whole(); track l) { <span [attr.data-testid]="'mine-background-line-' + lotId()">{{ l }}</span> }
        <div class="row">
          @if (b.open && b.owing_price && b.owing === null && !b.stolen) { <button type="button" class="btn btn-soft" (click)="add.emit()" [attr.data-testid]="'background-add-' + lotId()">{{ s.owingAddGo }}</button> }
          @if (buy().go; as go) { <button type="button" class="btn btn-soft" [attr.aria-expanded]="buying()" (click)="buying.set(!buying())" [attr.data-testid]="'background-buy-' + lotId()">{{ go }}</button> }
          @if (!said() && buy().why; as why) { <span class="muted" role="status" [attr.data-testid]="'background-why-' + lotId()">{{ why }}</span> }
        </div>
        @if (buying() && buy().price; as price) {
          <div class="buy" [attr.data-testid]="'background-pay-' + lotId()">
            <span class="muted">{{ s.buyNote }}</span>
            <tb-service-pay [price]="price" [what]="{ kind: 'check', lotId: lotId() }" back="/sell/dashboard" (bought)="done($event)" />
          </div>
        }
        @if (said(); as t) { <div class="notice ok" role="status" [attr.data-testid]="'background-said-' + lotId()">{{ t }}</div> }
      </div>
    </details>
  `,
})
export class SellerBackgroundBox {
  readonly lotId = input.required<number>();
  readonly view = input.required<SellerBackground>();
  /** they've just paid for one on Stripe's page, and it's been confirmed (My listings) */
  readonly paid = input(false);
  /** they'd like a money owing check: the plan picker, where it's an extra */
  readonly add = output<void>();
  /** another one's been paid for: My listings is read again */
  readonly changed = output<void>();

  readonly w = BACKGROUND;
  readonly short = BACKGROUND_BRIEF;
  readonly s = BACKGROUND_SELLER;
  /** what the API answered when they bought one, until My listings is read again */
  private readonly asked = signal<{ from: SellerBackground; now: SellerBackground } | null>(null);
  readonly check = computed(() => { const a = this.asked(); return a && a.from === this.view() ? a.now : this.view(); });
  readonly brief = computed(() => backgroundBrief(this.check()));
  readonly act = computed(() => sellerBackgroundAct(this.view()));
  private readonly lines = computed(() => sellerBackgroundLines(this.check()));
  readonly notes = computed(() => Object.fromEntries(this.lines().filter((l) => l.key).map((l) => [l.key, l.text])) as Partial<Record<BackgroundRow['key'], string>>);
  readonly whole = computed(() => this.lines().filter((l) => !l.key).map((l) => l.text));
  /** what another costs, and whether one can be bought now */
  readonly buy = computed(() => sellerCheck(this.check()));
  readonly buying = signal(false);
  private readonly bought = signal(false);
  readonly said = computed(() => (this.paid() || this.bought() ? BACKGROUND_SELLER.bought : null));

  done(b: ServiceBought): void {
    this.buying.set(false);
    this.bought.set(true);
    if (b.background) this.asked.set({ from: this.view(), now: b.background });
    this.changed.emit();
  }
}
