import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PAY_SELLER_STEPS, PAY_SELLER_WARNING } from '@/lib/marketplace';
import { PURCHASE, accountNote, phoneShown } from '@/lib/buyWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';
import { FeedbackBox, type SaleFeedbackView } from '../../shared/feedback-box';
import { DeliveryDraft, DeliveryPick, DeliveryTotal } from '../../shared/delivery-pick';
import { SaleCourier } from '../../shared/sale-courier';
import { ScamWarning } from '../../shared/scam-warning';
import { BackgroundCheck } from '../../shared/background-check';
import { ARRANGE_WORDS, CANCEL_WORDS, DELIVERY_WORDS, cancelLine, cancelledLine, refundLine, sendByLine, shipToLine, shippingCell, trackingLine, type CombineWith, type DeliveryChoice, type ShipTo } from '@/lib/shipping';
import { DISPUTE_WORDS, disputeLine } from '@/lib/disputes';
import type { CourierBooking, CourierCan } from '@/lib/courier';
import type { MessageWarning } from '@/lib/scamWords';
import { BACKGROUND, BACKGROUND_SALE, type SaleBackground } from '@/lib/background';
import { FELL_THROUGH_BUYER, FELL_THROUGH_LIMITS, fellThroughBuyerLines, fellThroughCancelledLine, fellThroughNoteProblem, type FellThroughView } from '@/lib/fellThrough';
import { moneyAuto } from '@/lib/format';
import { isParts } from '@/lib/listingPlans';

type Party = { name: string; company: string | null; mobile: string | null; email: string | null } | null;
/** sale_contacts(): the seller, the account to pay and (once it's paid) where to pick it up. */
type Contacts = {
  ref: string; price: number; due_at: string | null; status: string; seller: Party;
  pay: { account_name: string; bsb: string; account_number: string; payid: string | null; changed_day?: string | null; put_back?: boolean; gone?: boolean } | null;
  /** the two of them arrange how it's paid (migration 150): an asking price sold by an offer, or no bank transfer or PayID */
  arrange?: boolean | null;
  pickup: { address: string | null; notes: string | null } | null;
  /** how they're getting it (migration 90): the way chosen, its shipping and the total; where it's going; or the ways
   *  to choose from while they haven't, with the address they last used */
  delivery?: DeliveryChoice | null; shipping?: number | null; ship_note?: string | null; total?: number; ship_to?: ShipTo | null;
  choices?: DeliveryChoice[] | null; ship_to_last?: ShipTo | null;
  /** their other purchase from the seller that combined shipping would go with (migration 92) */
  combine?: CombineWith | null;
  /** the day it's to be sent by, and when it was sent, with what (migration 93), and where it's up to on the seller's
   *  clock (migration 95): sent, due, due today or late */
  send_by?: string | null; sent_at?: string | null; sent_courier?: string | null; sent_number?: string | null; send_state?: string | null;
  /** cancelling one that isn't sent (migration 96): from which day, whether it can be now; a cancelled sale's who, day
   *  and refund (the price and the shipping, once it was paid for); and its dispute report, with the last day to file one */
  cancel_from?: string | null; can_cancel?: boolean; cancelled_by?: string | null; cancelled_day?: string | null;
  refund_due?: number | null; refunded_day?: string | null;
  dispute?: { id: number; status: string; reason: string; outcome: string | null; day: string | null; closed_day: string | null } | null;
  dispute_until?: string | null;
  /** the courier either of them has booked for it, and whether the buyer can send one to pick it up (migration 162) */
  courier?: CourierBooking | null; courier_can?: CourierCan;
} | null;
type Purchase = {
  purchase: {
    id: string; ref: string; lot_id: number; status: string; price: number; total: number; due_at: string | null; created_at: string;
    buyer_says_paid_at: string | null; cancel_reason: string | null; pay_method: string | null;
    /** how many, and the price each, from a Buy Now only listing (migration 89) */
    quantity?: number; unit_price?: number | null;
  };
  lot: { title: string; gst_status: string | null; category?: string | null };
  contacts: Contacts;
  feedback: SaleFeedbackView | null;
  /** the seller told us it isn't going ahead (migration 142): what they said, and the buyer's answer */
  problem?: FellThroughView | null;
  /** a vehicle's background check, with its whole VIN (migration 157: sale_background()); null for anything else */
  background?: SaleBackground | null;
  /** the seller's note about the shipping reads like a known scam (migration 186) */
  note_warning?: MessageWarning | null;
};

/**
 * A purchase on the marketplace (the first website's MarketPurchase): the buyer pays the seller directly, into the
 * account shown here (with the scam warning), says when they've paid, gets the seller's details and the pick-up address
 * once it's paid, and leaves feedback. Not a tax invoice: we aren't the seller, and add nothing to the price.
 */
@Component({
  selector: 'tb-purchase-page',
  imports: [RouterLink, FeedbackBox, DeliveryPick, DeliveryTotal, BackgroundCheck, SaleCourier, ScamWarning],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:820px">
      @if (data(); as d) {
        @let p = d.purchase;
        @let c = d.contacts;
        <section style="display:flex;flex-direction:column;gap:24px">
          <a class="more" style="font-size:16px" routerLink="/account" fragment="invoices">‹ {{ w.back }}</a>
          <h1 class="d2" style="font-size:clamp(36px,5vw,60px)"><span class="sr-only">Your purchase: </span>{{ d.lot.title }}.</h1>
          <div class="soft white" style="border:1px solid var(--line);padding:28px;gap:8px" data-testid="purchase-record">
            <h2 class="boxh" style="font-size:20px">{{ w.record(p.ref) }}</h2>
            <span data-testid="purchase-bought">{{ (p.quantity || 1) > 1 && p.unit_price != null ? w.boughtSome(who(), p.quantity!, p.unit_price, p.price) : w.bought(who(), p.price) }}</span>
            <span class="hint">{{ w.gst(d.lot.gst_status === 'inc') }} Listing #{{ p.lot_id }}. <a class="blue" [routerLink]="['/lot', p.lot_id]">See the listing</a>.</span>
          </div>

          <!-- the seller says it isn't going ahead (migration 142, the reference site's way): what they say, and the buyer's answer -->
          @if (fellThrough(); as ft) {
            <div class="soft" [style.background]="ft.ask ? 'var(--sun)' : null" style="gap:10px" role="status" data-testid="purchase-fell-through">
              <h2 class="boxh" style="font-size:20px">{{ ft.title }}</h2>
              @for (l of ft.lines; track $index) { <span [attr.data-testid]="'fell-through-line-' + $index">{{ l }}</span> }
              @if (ft.ask) {
                @switch (answering()) {
                  @case ('agree') {
                    <div class="soft white" style="gap:10px;border:2px solid var(--line)" role="group" [attr.aria-label]="fw.agreeTitle" data-testid="fell-through-agree-ask">
                      <b>{{ fw.agreeTitle }}</b>
                      <span>{{ fw.agreeLead }}</span>
                      <div class="pill-row">
                        <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="answer(true)" data-testid="fell-through-agree-yes">{{ busy() ? fw.sending : fw.agreeYes }}</button>
                        <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="answering.set(null)">{{ fw.back }}</button>
                      </div>
                    </div>
                  }
                  @case ('ahead') {
                    <label class="field" style="margin:0"><span>{{ fw.noteLabel }}</span>
                      <textarea class="input" style="background:#FFFFFF" [attr.maxlength]="noteMax" [value]="ftNote()" (input)="ftNote.set($any($event.target).value)" data-testid="fell-through-note"></textarea></label>
                    <div class="pill-row">
                      <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="answer(false)" data-testid="fell-through-send">{{ busy() ? fw.sending : fw.send }}</button>
                      <button type="button" class="btn btn-soft" style="background:#FFFFFF" [disabled]="busy()" (click)="answering.set(null)">{{ fw.back }}</button>
                    </div>
                  }
                  @default {
                    <div class="pill-row">
                      <button type="button" class="btn btn-dark" (click)="answering.set('agree')" data-testid="fell-through-agree">{{ fw.agree }}</button>
                      <button type="button" class="btn btn-soft" style="background:#FFFFFF" (click)="startAhead()" data-testid="fell-through-ahead">{{ d.problem?.reason === 'agreed' ? fw.notAgreed : fw.stillWant }}</button>
                    </div>
                  }
                }
                @if (fterr()) { <div class="notice bad" role="alert" style="margin:0">{{ fterr() }}</div> }
              }
            </div>
          }

          <!-- how they're getting it (migration 90): chosen as they bought, or chosen here once -->
          @if (c && p.status !== 'cancelled' && (c.delivery || (awaiting() && c.choices?.length))) {
            <div class="soft" style="gap:10px" data-testid="purchase-delivery">
              <h2 class="boxh">{{ dw.heading }}</h2>
              @if (c.delivery; as dl) {
                <span data-testid="delivery-chosen">{{ dl.label }}</span>
                @if (dl.kind === 'combine' && dl.with) { <span class="muted" data-testid="delivery-combined">{{ dw.combineWith(dl.with_title || '', dl.with, '') }}</span> }
                @if (cell(); as sc) { <span><span class="muted">{{ dw.shipping }}: </span><b data-testid="delivery-shipping">{{ sc }}</b></span> }
                @if (data()?.note_warning; as note) { <tb-scam-warning [warning]="note" /> }
                @if (c.ship_to) { <span class="hint" style="margin:0"><span class="muted">{{ dw.sendTo }}: </span>{{ line(c.ship_to) }}</span> }
                <!-- the day it's to be sent by, and once it's sent, how (migration 93) -->
                @if (c.courier && c.courier.status !== 'cancelled' && c.courier.status !== 'failed') {
                  <!-- where its courier is, by itself (below) -->
                } @else if (c.sent_at) {
                  <span data-testid="delivery-sent"><b>{{ dw.sentBuyer }}</b>@if (tracking(c); as tl) { {{ tl }}}</span>
                } @else if (sendBy(c.send_by, c.send_state); as sb) {
                  <!-- late (migration 95): ask the seller first; a week on, cancel it (migration 96: the reference site's rule) -->
                  @if (c.send_state === 'late') {
                    <span class="notice bad" style="margin:0" role="status" data-testid="delivery-send-by">{{ sb }}</span>
                  } @else {
                    <span data-testid="delivery-send-by">{{ sb }}</span>
                  }
                }
                <!-- its courier (migration 162): where the one that's booked is, or sending one for something they'd have to pick up -->
                <tb-sale-courier [invoice]="p.id" [courier]="c.courier" [can]="c.courier_can" />
                @if (!c.sent_at && (c.send_state === 'late' || c.can_cancel) && cancelText(c); as cl) {
                  <div style="display:flex;flex-direction:column;gap:8px" data-testid="purchase-cancel">
                    <span data-testid="purchase-cancel-line">{{ cl }}</span>
                    @if (c.can_cancel) {
                      @if (!confirming()) {
                        <button type="button" class="btn btn-soft" style="align-self:flex-start" (click)="confirming.set(true)" data-testid="cancel-sale">{{ cw.button }}</button>
                      } @else {
                        <div class="soft" style="gap:10px;border:2px solid var(--line)" role="group" [attr.aria-label]="cw.confirmTitle" data-testid="cancel-confirm">
                          <b>{{ cw.confirmTitle }}</b>
                          <span>{{ cw.confirmLead(money(c.total ?? p.price)) }}</span>
                          <div class="pill-row">
                            <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="cancelSale()" data-testid="cancel-yes">{{ busy() ? cw.cancelling : cw.confirm }}</button>
                            <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="confirming.set(false)" data-testid="cancel-keep">{{ cw.keep }}</button>
                          </div>
                        </div>
                      }
                      @if (cerr()) { <div class="notice bad" role="alert">{{ cerr() }}</div> }
                    }
                  </div>
                }
              } @else {
                <span class="hint" style="margin:0">{{ dw.chooseLead }}</span>
                <tb-delivery-pick [choices]="c.choices!" [quantity]="p.quantity || 1" [combine]="c.combine" [(key)]="ship.key" [(address)]="ship.address" />
                <div class="allin" style="border:0;padding:0"><tb-delivery-total [price]="p.price" [choice]="ship.chosen()" [quantity]="p.quantity || 1" /></div>
                <button type="button" class="btn btn-blue" style="align-self:flex-start" (click)="saveDelivery()" [disabled]="busy()" data-testid="delivery-save">{{ busy() ? dw.saving : dw.save }}</button>
                @if (derr()) { <div class="notice bad" role="alert">{{ derr() }}</div> }
              }
            </div>
          }

          <!-- a vehicle (migration 157): search the PPSR with its VIN just before paying, and what its background check says.
               One recorded as stolen isn't to be paid for: that's said instead -->
          @if (awaiting() && d.background; as bg) {
            @if (bg.stolen) {
              <div class="notice bad" style="display:flex;flex-direction:column;gap:6px;margin:0" role="alert" data-testid="purchase-stolen">
                <h2 class="boxh" style="font-size:20px">{{ bgw.stolenYes }}</h2>
                <span>{{ bs.stolen }}</span>
                <a class="blue" routerLink="/contact" style="font-weight:700">{{ bs.contact }} ›</a>
              </div>
            }
            <div class="soft" style="gap:14px" data-testid="purchase-background">
              <h2 class="boxh" style="font-size:20px">{{ bg.stolen ? bgw.title : bs.title }}</h2>
              @if (!bg.stolen) { <span>{{ bs.lead }}</span> }
              @if (bg.vin) { <span><span class="muted">{{ bs.vin }}: </span><b style="overflow-wrap:anywhere" data-testid="purchase-vin">{{ bg.vin }}</b></span> }
              @else if (!bg.stolen) { <span data-testid="purchase-no-vin">{{ bs.noVin }}</span> }
              @if (bg.state === 'none') { <a class="blue" [href]="bgw.ppsrLink" target="_blank" rel="noopener noreferrer" style="font-weight:700">{{ bgw.ppsr }}</a> }
              @else { <tb-background-check [check]="bg" [sale]="true" [notes]="bg.stolen ? { stolen: '' } : {}" /> }
            </div>
          }

          @if (awaiting() && !d.background?.stolen && (c?.pay || c?.arrange)) {
            <div class="soft" style="background:var(--sun);gap:14px" data-testid="pay-seller">
              <h2 class="boxh" style="font-size:22px;letter-spacing:-0.02em">{{ w.pay(who(), c?.total ?? p.price, p.due_at) }}</h2>
              <!-- into the seller's account, or (migration 150) the way the two of them agree -->
              @if (c?.pay; as pay) {
              <!-- the account's changed since they bought it: ring the seller first (migration 181) -->
              @if (note(pay); as n) { <span class="notice bad" style="margin:0" role="alert" data-testid="pay-changed">{{ n }}</span> }
              @if (!pay.gone) {
              <div class="allin" style="border-top:0;padding-top:0">
                <div><span class="muted">Account name</span><b>{{ pay.account_name }}</b></div>
                <div><span class="muted">BSB</span><b>{{ pay.bsb }}</b></div>
                <div><span class="muted">Account number</span><b>{{ pay.account_number }}</b></div>
                @if (pay.payid) { <div><span class="muted">Or PayID</span><b>{{ pay.payid }}</b></div> }
                <div><span class="muted">Reference</span><b>{{ p.ref }}</b></div>
              </div>
              }
              } @else { <span data-testid="pay-arrange">{{ aw.lead }}</span> }
              <span class="notice bad" style="font-size:14px;margin:0"><b>Scam warning:</b> {{ c?.pay ? warning : aw.warning }}</span>
              <ol style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px">@for (s of c?.pay ? steps : aw.steps; track s) { <li>{{ s }}</li> }</ol>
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
          @if (awaiting() && !d.background?.stolen && !c?.pay && !c?.arrange) { <div class="notice">{{ w.noAccount }}</div> }
          <!-- a sale the buyer or our team cancelled (migration 96): who, and the refund the seller owes -->
          @if (p.status === 'cancelled' && c?.cancelled_by) {
            <div class="notice bad" style="display:flex;flex-direction:column;gap:6px;margin:0" data-testid="purchase-cancelled">
              <b>{{ cw.cancelledTitle }}</b>
              <span data-testid="purchase-cancelled-line">{{ cancelled(c!) }}</span>
              @if (refund(c!); as rl) { <span data-testid="purchase-refund">{{ rl }}</span> }
              @if (c!.refund_due != null && !c!.dispute) { <span class="hint" style="margin:0">{{ cw.notBack }}</span> }
            </div>
          }
          @if ((awaiting() || paid() || (p.status === 'cancelled' && c?.cancelled_by)) && c?.seller; as s) {
            <div class="soft" style="gap:6px" data-testid="seller-contact">
              <b>{{ w.seller }}</b>
              <span>{{ s.company ? s.company + ' (' + s.name + ')' : s.name }}</span>
              @if (s.mobile) { <span><a class="blue" [href]="'tel:' + s.mobile">{{ phoneShown(s.mobile) }}</a></span> }
              @if (s.email) { <span>{{ s.email }}</span> }
            </div>
          }
          @if (paid()) {
            <div class="notice ok" style="display:flex;flex-direction:column;gap:6px" data-testid="pickup">
              <b>{{ w.paid }}</b>
              @if (c?.pickup?.address) { <span>{{ w.pickup(c!.pickup!.address!, c!.pickup!.notes) }}</span> }
              @if (!parts(d.lot.category)) { <span class="hint" data-testid="purchase-rego">{{ w.rego }}</span> }
            </div>
          }
          @if (p.status === 'cancelled' && !c?.cancelled_by) { <div class="notice bad">{{ w.cancelled(p.cancel_reason === 'buyer_default') }}</div> }
          <!-- a dispute report (migration 96): the latest one, and filing one while it can be -->
          @if (c?.dispute; as dsp) {
            <div class="soft" style="gap:6px" data-testid="purchase-dispute">
              <b>{{ dsw.heading }}</b>
              <span data-testid="purchase-dispute-line">{{ disputeText(dsp) }}</span>
              <a class="blue" [routerLink]="['/account/disputes', dsp.id]" data-testid="purchase-dispute-see">{{ dsw.see }}</a>
            </div>
          }
          @if (canFile()) {
            <div style="display:flex;flex-direction:column;gap:4px" data-testid="purchase-file">
              <span class="hint" style="margin:0">{{ dsw.fileLead }}</span>
              <a class="blue" [routerLink]="['/account/invoices', p.id, 'dispute']" data-testid="purchase-file-link">{{ dsw.file }}</a>
            </div>
          }
          <!-- feedback both ways (migration 48): once it's paid for, or after a sale that fell through -->
          @if (d.feedback && (paid() || p.status === 'cancelled')) {
            <tb-feedback-box [invoiceId]="p.id" [view]="d.feedback" other="the seller" (changed)="load()" />
          }
        </section>
      } @else if (missing()) {
        <div class="empty" style="margin:80px 0"><h1 class="boxh">We couldn't find that purchase.</h1><a class="btn btn-blue" routerLink="/account" fragment="invoices">{{ w.back }}</a></div>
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
  readonly note = accountNote;
  /** nobody registers parts or gear */
  readonly parts = isParts;
  readonly steps = PAY_SELLER_STEPS;
  readonly aw = ARRANGE_WORDS;
  readonly warning = PAY_SELLER_WARNING;
  readonly dw = DELIVERY_WORDS;
  readonly cw = CANCEL_WORDS;
  readonly dsw = DISPUTE_WORDS;
  readonly bgw = BACKGROUND;
  readonly bs = BACKGROUND_SALE;
  readonly money = moneyAuto;
  readonly line = shipToLine;
  readonly phoneShown = phoneShown;
  /** how they'll get it, chosen here when they didn't as they bought (an auction's winner) */
  readonly ship = new DeliveryDraft(() => this.data()?.contacts?.choices ?? [], () => this.data()?.contacts?.combine);
  readonly derr = signal('');
  readonly cell = computed(() => {
    const c = this.data()?.contacts;
    return c?.delivery ? shippingCell(c.delivery, c.shipping, this.data()?.purchase.quantity || 1, c.ship_note) : null;
  });
  /** the day it's to be sent by, and how it was sent (migration 93) */
  sendBy(day: string | null | undefined, state?: string | null) { return sendByLine(day, false, state); }
  tracking(c: NonNullable<Contacts>) { return trackingLine(c.sent_courier, c.sent_number); }
  /** cancelling one that isn't sent (migration 96), a cancelled sale and its refund, and its dispute report */
  cancelText(c: NonNullable<Contacts>) { return cancelLine(c.cancel_from, c.can_cancel, false); }
  cancelled(c: NonNullable<Contacts>) {
    return fellThroughCancelledLine(this.data()?.problem, c.cancelled_day, false) ?? cancelledLine(c.cancelled_day, c.cancelled_by, false, this.data()?.purchase.cancel_reason);
  }
  refund(c: NonNullable<Contacts>) { return refundLine(c.refund_due, c.refunded_day, false); }
  disputeText(d: NonNullable<NonNullable<Contacts>['dispute']>) { return disputeLine(d, false); }
  /** a report can be filed while there's none open, until its last day */
  readonly canFile = computed(() => {
    const c = this.data()?.contacts;
    return !!c && c.dispute?.status !== 'open' && !!c.dispute_until && Date.parse(c.dispute_until) > Date.now();
  });
  readonly confirming = signal(false);
  readonly cerr = signal('');
  /** the seller told us it isn't going ahead (migration 142): their words and what happens, and the buyer's answer
   *  (agreed, asked on the page first; or it's going ahead, in a few words for our team) */
  readonly fw = FELL_THROUGH_BUYER;
  readonly noteMax = FELL_THROUGH_LIMITS.noteMax;
  readonly fellThrough = computed(() => {
    const d = this.data();
    return d ? fellThroughBuyerLines(d.problem, d.contacts?.total ?? d.purchase.price) : null;
  });
  readonly answering = signal<'agree' | 'ahead' | null>(null);
  readonly ftNote = signal('');
  readonly fterr = signal('');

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
      const d = await firstValueFrom(this.api.get<Purchase>(`/api/purchases/${encodeURIComponent(this.id)}`));
      this.data.set(d);
      if (!d.contacts?.delivery && d.contacts?.choices?.length) this.ship.start(d.contacts.ship_to_last);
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

  startAhead() {
    this.fterr.set('');
    this.answering.set('ahead');
  }

  /** Answer the seller who told us the sale isn't going ahead (buyer_answer_failed_sale()): agreed, it's cancelled
   *  straight away; or it's going ahead, in a few words (if they've paid, when and how), and our team decides. */
  async answer(agree: boolean) {
    const id = this.data()?.problem?.id;
    if (id == null) return;
    const problem = agree ? null : fellThroughNoteProblem(this.ftNote(), FELL_THROUGH_LIMITS.answerMin);
    if (problem) { this.fterr.set(problem); return; }
    this.fterr.set('');
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/purchase', { action: 'answer', problemId: id, agree, note: agree ? '' : this.ftNote().trim() }));
      this.answering.set(null);
      this.ftNote.set('');
      await this.load();
    } catch (x) {
      this.fterr.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  /** Cancel a sale that isn't sent a week after the seller confirmed the payment (buyer_cancel_unsent()). */
  async cancelSale() {
    this.cerr.set('');
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/purchase', { action: 'cancel', invoiceId: this.id }));
      this.confirming.set(false);
      await this.load();
    } catch (x) {
      this.cerr.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  /** How they'll get it, once (purchase_delivery()): the seller hears how, and the total. */
  async saveDelivery() {
    const problem = this.ship.problem();
    if (problem) { this.derr.set(problem); return; }
    this.derr.set('');
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/purchase', { action: 'delivery', invoiceId: this.id, ...this.ship.body() }));
      await this.load();
    } catch (x) {
      this.derr.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
