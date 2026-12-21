import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PAY_SELLER_STEPS, PAY_SELLER_WARNING } from '@/lib/marketplace';
import { PURCHASE } from '@/lib/buyWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';
import { FeedbackBox, type SaleFeedbackView } from '../../shared/feedback-box';

type Party = { name: string; company: string | null; mobile: string | null; email: string | null } | null;
/** sale_contacts(): the seller, the account to pay and (once it's paid) where to pick it up. */
type Contacts = {
  ref: string; price: number; due_at: string | null; status: string; seller: Party;
  pay: { account_name: string; bsb: string; account_number: string; payid: string | null } | null;
  pickup: { address: string | null; notes: string | null } | null;
} | null;
type Purchase = {
  purchase: {
    id: string; ref: string; lot_id: number; status: string; price: number; total: number; due_at: string | null; created_at: string;
    buyer_says_paid_at: string | null; cancel_reason: string | null; pay_method: string | null;
    /** how many, and the price each, from a Buy Now only listing (migration 89) */
    quantity?: number; unit_price?: number | null;
  };
  lot: { title: string; gst_status: string | null };
  contacts: Contacts;
  feedback: SaleFeedbackView | null;
};

/**
 * A purchase on the marketplace (the first website's MarketPurchase): the buyer pays the seller directly, into the
 * account shown here (with the scam warning), says when they've paid, gets the seller's details and the pick-up address
 * once it's paid, and leaves feedback. Not a tax invoice: we aren't the seller, and add nothing to the price.
 */
@Component({
  selector: 'tb-purchase-page',
  imports: [RouterLink, FeedbackBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:820px">
      @if (data(); as d) {
        @let p = d.purchase;
        @let c = d.contacts;
        <section style="display:flex;flex-direction:column;gap:24px">
          <a class="more" style="font-size:16px" routerLink="/account" fragment="invoices">‹ {{ w.back }}</a>
          <h1 class="d2" style="font-size:clamp(36px,5vw,60px)">{{ d.lot.title }}.</h1>
          <div class="soft" style="background:#FFFFFF;border:1px solid var(--line);padding:28px;gap:8px" data-testid="purchase-record">
            <b style="font-size:20px">{{ w.record(p.ref) }}</b>
            <span data-testid="purchase-bought">{{ (p.quantity || 1) > 1 && p.unit_price != null ? w.boughtSome(who(), p.quantity!, p.unit_price, p.price) : w.bought(who(), p.price) }}</span>
            <span class="hint">{{ w.gst(d.lot.gst_status === 'inc') }} Listing #{{ p.lot_id }}. <a class="blue" [routerLink]="['/lot', p.lot_id]">See the listing</a>.</span>
          </div>

          @if (awaiting() && c?.pay; as pay) {
            <div class="soft" style="background:var(--sun);gap:14px" data-testid="pay-seller">
              <b style="font-size:22px;letter-spacing:-0.02em">{{ w.pay(who(), p.price, p.due_at) }}</b>
              <div class="allin" style="border-top:0;padding-top:0">
                <div><span class="muted">Account name</span><b>{{ pay.account_name }}</b></div>
                <div><span class="muted">BSB</span><b>{{ pay.bsb }}</b></div>
                <div><span class="muted">Account number</span><b>{{ pay.account_number }}</b></div>
                @if (pay.payid) { <div><span class="muted">Or PayID</span><b>{{ pay.payid }}</b></div> }
                <div><span class="muted">Reference</span><b>{{ p.ref }}</b></div>
              </div>
              <span class="notice bad" style="font-size:14px;margin:0"><b>Scam warning:</b> {{ warning }}</span>
              <ol style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px">@for (s of steps; track s) { <li>{{ s }}</li> }</ol>
              @if (p.buyer_says_paid_at) {
                <span class="notice ok" style="margin:0" data-testid="said-paid-done">{{ w.saidPaid }}</span>
              } @else {
                <div style="display:flex;flex-direction:column;gap:8px">
                  <button type="button" class="btn btn-blue" style="align-self:flex-start" (click)="saidPaid()" [disabled]="busy()" data-testid="said-paid">{{ w.iPaid }}</button>
                  @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
                </div>
              }
            </div>
          }
          @if (awaiting() && !c?.pay) { <div class="notice">{{ w.noAccount }}</div> }
          @if ((awaiting() || paid()) && c?.seller; as s) {
            <div class="soft" style="gap:6px" data-testid="seller-contact">
              <b>{{ w.seller }}</b>
              <span>{{ s.company ? s.company + ' (' + s.name + ')' : s.name }}</span>
              @if (s.mobile) { <span><a class="blue" [href]="'tel:' + s.mobile">{{ s.mobile }}</a></span> }
              @if (s.email) { <span>{{ s.email }}</span> }
            </div>
          }
          @if (paid()) {
            <div class="notice ok" style="display:flex;flex-direction:column;gap:6px" data-testid="pickup">
              <b>{{ w.paid }}</b>
              @if (c?.pickup?.address) { <span>{{ w.pickup(c!.pickup!.address!, c!.pickup!.notes) }}</span> }
              <span class="hint">{{ w.rego }}</span>
            </div>
          }
          @if (p.status === 'cancelled') { <div class="notice bad">{{ w.cancelled(p.cancel_reason === 'buyer_default') }}</div> }
          <!-- feedback both ways (migration 48): once it's paid for, or after a sale that fell through -->
          @if (d.feedback && (paid() || p.status === 'cancelled')) {
            <tb-feedback-box [invoiceId]="p.id" [view]="d.feedback" other="the seller" (changed)="load()" />
          }
        </section>
      } @else if (missing()) {
        <div class="empty" style="margin:80px 0"><b>We couldn't find that purchase.</b><a class="btn btn-blue" routerLink="/account" fragment="invoices">{{ w.back }}</a></div>
      } @else {
        <div class="card" style="min-height:420px;background:var(--panel);border-radius:32px;margin:80px 0" aria-busy="true"></div>
      }
    </div>
  `,
})
export class PurchasePage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') || '';
  readonly w = PURCHASE;
  readonly steps = PAY_SELLER_STEPS;
  readonly warning = PAY_SELLER_WARNING;

  readonly data = signal<Purchase | null>(null);
  readonly missing = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');

  /** "deposit_paid" is waiting on the buyer's payment to the seller (pay_method 'direct'); "paid" is done. */
  readonly awaiting = computed(() => this.data()?.purchase.status === 'deposit_paid');
  readonly paid = computed(() => this.data()?.purchase.status === 'paid');
  readonly who = computed(() => { const s = this.data()?.contacts?.seller; return s ? s.company || s.name : 'the seller'; });

  constructor() {
    privatePage('Your purchase');
    afterNextRender(() => void this.start());
  }

  private async start() {
    if (!(await this.session.member(`/account/invoices/${this.id}`))) return;
    await this.load();
  }

  async load() {
    try {
      this.data.set(await firstValueFrom(this.api.get<Purchase>(`/api/purchases/${encodeURIComponent(this.id)}`)));
    } catch {
      if (!this.data()) this.missing.set(true);
    }
  }

  async saidPaid() {
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/purchase', { invoiceId: this.id }));
      await this.load();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
