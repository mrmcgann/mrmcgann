import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { phoneShown } from '@/lib/buyWords';
import { FAILED_SALE_REASONS, SELLER_PAID_STEPS, sellerSteps } from '@/lib/marketplace';
import { DECIDE, RESERVE_WORDS, SALE_WORDS, SELLER_Q, askedDay } from '@/lib/sellWords';
import { ARRANGE_WORDS, CANCEL_WORDS, DELIVERY_WORDS, cancelLine, cancelledLine, refundLine, sendByLine, sentProblem, shipToLine, shippingCell, trackingLine, type DeliveryChoice, type ShipTo } from '@/lib/shipping';
import { FELL_THROUGH, FELL_THROUGH_LIMITS, fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem, fellThroughSellerLine, fill, type FellThroughOptions, type FellThroughReason, type FellThroughView } from '@/lib/fellThrough';
import { DISPUTE_WORDS, disputeLine } from '@/lib/disputes';
import { moneyAuto } from '@/lib/format';
import type { CourierBooking, CourierCan } from '@/lib/courier';
import type { MessageWarning } from '@/lib/scamWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { SaleCourier } from './sale-courier';
import { ScamWarning } from './scam-warning';

/** seller_questions(): a question a buyer asked on one of the seller's listings (migration 51). */
export type SellerQuestion = { id: string; lot_id: number; title: string; question: string; answer: string | null; status: string; at: string; answered_at: string | null;
  /** it reads like a known scam (migration 186) */
  warning?: MessageWarning | null };
/** seller_lot_sale(): the seller's side of a sale (migration 44). */
export type SaleView = {
  invoice: string; ref: string; price: number; due_at: string | null; status: string; buyer_says_paid_at: string | null;
  buyer: { name: string; company: string | null; mobile: string | null; email: string | null } | null;
  /** telling us it's fallen through (migration 142): the latest time, where it's up to, and what can be told now */
  problem: FellThroughView | null;
  fall_through?: FellThroughOptions | null;
  /** how many, from a Buy Now only listing (migration 89) */
  quantity?: number; unit_price?: number | null;
  /** the two of them arrange it (migration 150): an asking price sold by an offer, or neither a bank transfer nor PayID taken */
  arrange?: boolean | null;
  /** how they're getting it (migration 90): the way, its shipping, the total, the note with a cost the seller sent, and
   *  where to send it */
  delivery?: DeliveryChoice | null; shipping?: number | null; ship_note?: string | null; total?: number; ship_to?: ShipTo | null;
  /** the day it's to be sent by, and when it was sent, with what (migration 93), and where it's up to on the seller's
   *  clock (migration 95): sent, due, due today or late */
  send_by?: string | null; sent_at?: string | null; sent_courier?: string | null; sent_number?: string | null; send_state?: string | null;
  /** the day the buyer can cancel it if it isn't marked as sent, and whether they can now; a cancelled sale's who, day and
   *  refund owed, and the day the seller said they'd refunded it; its dispute report (migration 96) */
  cancel_from?: string | null; can_cancel?: boolean; cancelled_by?: string | null; cancelled_day?: string | null; cancel_reason?: string | null;
  refund_due?: number | null; refunded_day?: string | null;
  /** the courier either of them has booked for it, and what one can do for it now (migration 162) */
  courier?: CourierBooking | null; courier_can?: CourierCan;
  dispute?: { id: number; status: string; reason: string; outcome: string | null; day: string | null; closed_day: string | null } | null;
};

/** Questions buyers asked on the seller's listings, answered here for everyone to see, the reference site's way. In the dealer
 *  dashboard's inbox they're the business's, answered for it by whoever on its team has the inbox (base
 *  /api/dealer/questions: migration 80). */
@Component({
  selector: 'tb-seller-questions',
  imports: [RouterLink, ScamWarning],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="soft" id="questions" style="gap:14px" data-testid="seller-questions">
      <h2 class="boxh" style="font-size:18px">{{ w.title(open().length) }}</h2>
      @if (!questions().length) { <span class="muted">{{ w.none }}</span> }
      @for (q of open(); track q.id) {
        <form (submit)="send($event, q)" class="qanswer" [attr.data-testid]="'question-' + q.id">
          <span class="muted" style="font-size:13px"><a class="blue" [routerLink]="['/lot', q.lot_id]">{{ q.title }}</a> · {{ w.asked(day(q.at)) }}</span>
          <b>{{ q.question }}</b>
          @if (q.warning) { <tb-scam-warning [warning]="q.warning" /> }
          <textarea class="input" [attr.aria-label]="w.placeholder + ': ' + q.question" [value]="text()[q.id] || ''" (input)="type(q.id, $any($event.target).value)" maxlength="2000" [placeholder]="w.placeholder" style="min-height:70px" [attr.data-testid]="'answer-' + q.id"></textarea>
          @if (err()[q.id]; as e) { <span class="errmsg" role="alert">{{ e }}</span> }
          <button class="btn btn-dark" style="align-self:flex-start;height:44px" [disabled]="busy() === q.id || (text()[q.id] || '').trim().length < 2" [attr.data-testid]="'answer-send-' + q.id">{{ busy() === q.id ? w.sending : w.answer }}</button>
        </form>
      }
      @if (done().length) {
        <details>
          <summary class="muted" style="cursor:pointer">{{ w.answered(done().length) }}</summary>
          @for (q of done(); track q.id) {
            <div class="qa"><span><a class="blue" [routerLink]="['/lot', q.lot_id]" fragment="questions">{{ q.title }}</a>: {{ q.question }}</span><span class="muted">{{ q.answer }}</span></div>
          }
        </details>
      }
    </div>
  `,
})
export class SellerQuestions {
  private readonly api = inject(Api);
  readonly questions = input<SellerQuestion[]>([]);
  /** where they're answered: the seller's own (My listings), or the business's (the dealer dashboard's inbox) */
  readonly base = input<'/api/seller/questions' | '/api/dealer/questions'>('/api/seller/questions');
  readonly answered = output<void>();
  readonly w = SELLER_Q;
  readonly day = askedDay;
  readonly open = computed(() => this.questions().filter((q) => q.status === 'open'));
  readonly done = computed(() => this.questions().filter((q) => q.status === 'answered'));
  readonly text = signal<Record<string, string>>({});
  readonly err = signal<Record<string, string>>({});
  readonly busy = signal<string | null>(null);

  type(id: string, v: string) { this.text.update((t) => ({ ...t, [id]: v })); }

  async send(e: Event, q: SellerQuestion) {
    e.preventDefault();
    this.busy.set(q.id);
    this.err.update((x) => ({ ...x, [q.id]: '' }));
    try {
      await firstValueFrom(this.api.post(this.base(), { id: q.id, answer: this.text()[q.id] || '' }));
      this.answered.emit();
    } catch (x) {
      this.err.update((m) => ({ ...m, [q.id]: errorText(x) }));
    } finally {
      this.busy.set(null);
    }
  }
}

/** The reserve while it's live: lowered, met by selling at the current bid, or removed, until it closes. Never raised. */
@Component({
  selector: 'tb-seller-reserve',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (reserve(); as r) {
      <div class="notice" style="display:flex;flex-direction:column;gap:10px" data-testid="seller-reserve">
        <b>{{ w.title(r, currentBid() >= r) }}</b>
        <span>{{ w.line }}</span>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <span class="moneyin" style="height:46px;font-size:18px;background:#FFFFFF;max-width:200px"><span class="muted">$</span><input inputmode="numeric" aria-label="New reserve" [value]="amount()" (input)="amount.set($any($event.target).value)" [placeholder]="w.placeholder" style="font-size:18px" data-testid="reserve-amount" /></span>
          <button class="btn btn-dark" style="height:46px;font-size:15px" [disabled]="busy() || !(typed() > 0 && typed() < r)" (click)="ask.set({ to: typed(), text: w.lowerAsk(typed()) })" data-testid="reserve-lower">{{ w.lower }}</button>
          @if (bidCount() > 0 && currentBid() > 0 && currentBid() < r) {
            <button class="btn btn-blue" style="height:46px;font-size:15px" [disabled]="busy()" (click)="ask.set({ to: currentBid(), text: w.sellAsk(currentBid()) })" data-testid="sell-at-bid">{{ w.sellAt(currentBid()) }}</button>
          }
          <button class="btn btn-soft" style="height:46px;font-size:15px;background:#FFFFFF" [disabled]="busy()" (click)="ask.set({ to: null, text: w.removeAsk })" data-testid="reserve-remove">{{ w.remove }}</button>
        </div>
        @if (ask(); as a) {
          <div style="display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:14px;background:#FFFFFF" data-testid="reserve-ask">
            <span>{{ a.text }}</span>
            <span style="display:flex;gap:10px"><button class="btn btn-dark" style="height:42px;font-size:14px" [disabled]="busy()" (click)="change(a.to)" data-testid="reserve-yes">{{ yes }}</button><button class="btn btn-soft" style="height:42px;font-size:14px" (click)="ask.set(null)">{{ no }}</button></span>
          </div>
        }
        @if (msg(); as m) { <span class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="reserve-msg">{{ m.text }}</span> }
      </div>
    }
  `,
})
export class SellerReserve {
  private readonly api = inject(Api);
  readonly lotId = input.required<number>();
  readonly currentBid = input(0);
  readonly bidCount = input(0);
  readonly changed = output<void>();
  readonly w = RESERVE_WORDS;
  readonly yes = DECIDE.yes;
  readonly no = DECIDE.no;
  readonly reserve = signal<number | null>(null);
  readonly amount = signal('');
  readonly busy = signal(false);
  readonly ask = signal<{ to: number | null; text: string } | null>(null);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly typed = computed(() => Math.round(Number(this.amount().replace(/[^0-9]/g, ''))) || 0);

  constructor() {
    afterNextRender(async () => {
      const d = await firstValueFrom(this.api.get<{ reserve?: number | null }>('/api/seller/reserve', { lot: String(this.lotId()) })).catch(() => null);
      this.reserve.set(d?.reserve == null ? null : Number(d.reserve));
    });
  }

  async change(to: number | null) {
    this.busy.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ reserve_met?: boolean }>('/api/seller/reserve', { lotId: this.lotId(), reserve: to }));
      this.ask.set(null);
      this.amount.set('');
      // removed: there's no reserve to show, so the box goes and the listing says "No reserve"
      this.msg.set({ ok: true, text: to == null ? this.w.removed : this.w.lowered(to, !!d.reserve_met) });
      this.reserve.set(to);
      this.changed.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}

/** The seller's side of a sale on the marketplace: who bought it, confirming the money's in, or a sale that fell through. */
@Component({
  selector: 'tb-market-sale',
  imports: [RouterLink, SaleCourier],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let s = sale();
    <!-- a dispute report about it (migration 96): what the buyer says, and where to give their side -->
    @if (s.dispute; as dsp) {
      <div class="notice" [class.bad]="dsp.status === 'open'" style="display:flex;flex-direction:column;gap:6px;margin:0" data-testid="sale-dispute">
        <span data-testid="sale-dispute-line">{{ disputeText(dsp) }}</span>
        <a class="blue" [routerLink]="['/account/disputes', dsp.id]" data-testid="sale-dispute-see">{{ dsp.status === 'open' ? dsw.answer : dsw.see }}</a>
      </div>
    }
    @if (s.status === 'cancelled') {
      <!-- cancelled by the buyer (it wasn't sent) or our team (migration 96): the refund the seller owes, and saying it's done -->
      <div class="notice bad" style="display:flex;flex-direction:column;gap:10px" data-testid="sale-cancelled">
        <b>{{ cw.cancelledTitle }}</b>
        <span data-testid="sale-cancelled-line">{{ cancelled() }}</span>
        <!-- one that fell through before it was paid (migration 142): listed again free, as a draft -->
        @if (s.problem?.status === 'approved' && s.problem?.relist; as rl) {
          <span data-testid="sale-relisted">{{ ft.relisted }} <a class="blue" routerLink="/sell/new" [queryParams]="{ id: rl }" data-testid="sale-relist-open">{{ ft.relistOpen }}</a></span>
        }
        @if (s.buyer; as b) {
          <span>{{ w.buyer }} <b>{{ b.company || b.name }}</b>{{ b.company ? ' (' + b.name + ')' : '' }}@if (b.mobile) { · <a class="blue" [href]="'tel:' + b.mobile">{{ phoneShown(b.mobile) }}</a>}@if (b.email) { · {{ b.email }}}</span>
        }
        @if (refund(); as rl) { <span data-testid="sale-refund">{{ rl }}</span> }
        @if (s.refund_due != null && !s.refunded_day) {
          <span class="hint" style="margin:0">{{ cw.onItsWay }}</span>
          <button type="button" class="btn btn-dark" style="align-self:flex-start" [disabled]="busy()" (click)="act({ action: 'refunded', invoiceId: s.invoice })" data-testid="sale-refunded">{{ busy() ? cw.refunding : cw.refunded }}</button>
        }
        @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      </div>
    } @else {
    <div class="notice" style="display:flex;flex-direction:column;gap:10px" data-testid="market-sale">
      <b>{{ paid() ? (s.delivery && s.delivery.kind !== 'pickup' ? w.paidShip : w.paid) : s.unit_price != null ? w.soldSome(s.quantity || 1, s.price, s.due_at) : w.sold(s.price, s.due_at) }}</b>
      @if (s.buyer; as b) {
        <span>{{ w.buyer }} <b>{{ b.company || b.name }}</b>{{ b.company ? ' (' + b.name + ')' : '' }}@if (b.mobile) { · <a class="blue" [href]="'tel:' + b.mobile">{{ phoneShown(b.mobile) }}</a>}@if (b.email) { · {{ b.email }}}</span>
      }
      <!-- how they're getting it (migration 90) -->
      <div style="display:flex;flex-direction:column;gap:4px" data-testid="sale-delivery">
        <b>{{ dw.sellerHeading }}</b>
        @if (s.delivery; as dl) {
          <span data-testid="sale-delivery-label">{{ dl.label }}</span>
          <!-- combined shipping (migration 92): sent with the buyer's other purchase -->
          @if (dl.kind === 'combine') { <span class="muted" data-testid="sale-combined">{{ dw.combined(dl.with) }}</span> }
          @if (cell(); as sc) { <span><span class="muted">{{ dw.shipping }}: </span><b>{{ sc }}</b></span> }
          @if (s.ship_to) { <span data-testid="sale-ship-to"><span class="muted">{{ dw.sendTo }}: </span>{{ line(s.ship_to) }}</span> }
          @if (s.total != null && s.total !== s.price) { <span><span class="muted">{{ dw.sellerTotal }}: </span><b data-testid="sale-total">{{ money(s.total) }}</b></span> }
        } @else {
          <span class="muted" data-testid="sale-delivery-waiting">{{ dw.waiting }}</span>
        }
      </div>
      @if (!paid() && s.delivery?.kind === 'later') {
        @if (s.shipping != null && !sending()) {
          <span>{{ dw.sent(s.shipping) }} <button type="button" class="linkbtn" (click)="sending.set(true)" data-testid="ship-change">{{ dw.change }}</button></span>
        } @else {
          <div style="display:flex;flex-direction:column;gap:8px" data-testid="ship-send">
            <b>{{ dw.sendTitle }}</b>
            <span class="hint" style="margin:0">{{ dw.sendLead }}</span>
            <div class="pill-row">
              <span class="moneyin" style="height:48px;font-size:18px;max-width:180px"><span class="muted">$</span><input inputmode="decimal" [attr.aria-label]="dw.amount" [value]="amount()" (input)="amount.set($any($event.target).value)" data-testid="ship-amount" /></span>
              <input class="input" style="flex:1;min-width:200px" maxlength="120" [placeholder]="dw.notePlaceholder" [attr.aria-label]="dw.note" [value]="shipNote()" (input)="shipNote.set($any($event.target).value)" data-testid="ship-note" />
            </div>
            <button type="button" class="btn btn-dark" style="align-self:flex-start" [disabled]="busy()" (click)="sendCost()" data-testid="ship-send-btn">{{ busy() ? dw.sending : dw.send }}</button>
          </div>
        }
      }
      <!-- a courier for it (migration 162): booked from here, and followed; it marks it as sent once it's picked up -->
      <tb-sale-courier [invoice]="s.invoice" [courier]="s.courier" [can]="s.courier_can" [seller]="true" />
      <!-- sending it (migration 93): once it's paid, by the day it's due, then marked as sent with its tracking -->
      @if (paid() && sends() && !carried()) {
        @if (s.sent_at && !marking()) {
          <span data-testid="sale-sent"><b>{{ dw.sentSeller }}</b>@if (tracking(); as tl) { {{ tl }}} <button type="button" class="linkbtn" (click)="startMark()" data-testid="sent-edit">{{ dw.editTracking }}</button></span>
        } @else {
          <div style="display:flex;flex-direction:column;gap:8px" data-testid="sale-mark">
            @if (!s.sent_at) { <b>{{ dw.markTitle }}</b> }
            @if (sendBy(); as sb) {
              @if (s.send_state === 'late') { <span class="notice bad" style="margin:0" role="status" data-testid="sale-send-by">{{ sb }}</span> }
              @else { <span [style.font-weight]="s.send_state === 'today' ? 700 : null" data-testid="sale-send-by">{{ sb }}</span> }
            }
            <!-- late: from when the buyer can cancel it (migration 96) -->
            @if (!s.sent_at && s.send_state === 'late' && cancelSeller(); as cl) { <span data-testid="sale-cancel-line">{{ cl }}</span> }
            <span class="hint" style="margin:0">{{ dw.markLead }}</span>
            <div class="pill-row">
              <input class="input" style="flex:1;min-width:160px" maxlength="40" [placeholder]="dw.courierPlaceholder" [attr.aria-label]="dw.courier" [value]="courier()" (input)="courier.set($any($event.target).value)" data-testid="sent-courier" />
              <input class="input" style="flex:1;min-width:160px" maxlength="60" [attr.aria-label]="dw.number" [placeholder]="dw.number" [value]="number()" (input)="number.set($any($event.target).value)" data-testid="sent-number" />
            </div>
            <button type="button" class="btn btn-dark" style="align-self:flex-start" [disabled]="busy()" (click)="markSent()" data-testid="sent-btn">{{ busy() ? dw.marking : s.sent_at ? dw.saveTracking : dw.mark }}</button>
          </div>
        }
      }
      @if (!paid() && s.buyer_says_paid_at) { <span class="notice ok" style="margin:0">{{ s.arrange ? aw.saysPaid : w.saysPaid }}</span> }
      @if (steps().length === 1) {
        <span data-testid="sale-steps">{{ steps()[0] }}</span>
      } @else if (steps().length) {
        <ol style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px" data-testid="sale-steps">@for (x of steps(); track x) { <li>{{ x }}</li> }</ol>
      }
      <!-- the sale has fallen through (migration 142, the reference site's way): where telling us is up to, and taking it back -->
      @if (ftLine(); as fl) {
        <div class="notice" [class.ok]="s.problem?.status !== 'open'" style="margin:0;display:flex;flex-direction:column;gap:8px" role="status" data-testid="fell-through">
          <span data-testid="fell-through-line">{{ fl }}</span>
          @if (s.problem?.status === 'open') {
            <button type="button" class="btn btn-soft" style="align-self:flex-start;background:#FFFFFF" [disabled]="busy()" (click)="withdraw()" data-testid="fell-through-withdraw">{{ busy() ? ft.withdrawing : ft.withdraw }}</button>
          }
        </div>
      }
      @if (!paid() || canTell()) {
        <div class="pill-row">
          @if (!paid()) { <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="act({ action: 'confirm_paid', invoiceId: s.invoice })" data-testid="confirm-paid">{{ s.arrange ? aw.confirmPaid : w.confirmPaid }}</button> }
          @if (canTell()) { <button type="button" class="btn btn-soft" [disabled]="busy()" [attr.aria-expanded]="reporting()" (click)="startTelling()" data-testid="report-problem">{{ w.fellThrough }}</button> }
        </div>
      }
      @if (s.fall_through?.late) {
        <span class="hint" style="margin:0" data-testid="fell-through-late">{{ late }} <a class="blue" routerLink="/contact">{{ ft.contact }}</a></span>
      }
      @if (reporting() && canTell()) {
        <div style="display:flex;flex-direction:column;gap:10px" data-testid="report-form">
          <b>{{ ft.title }}</b>
          <span>{{ s.fall_through?.paid ? ft.leadPaid : ft.lead }}</span>
          <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px">
            <legend style="font-weight:700;margin-bottom:8px">{{ ft.why }}</legend>
            @for (c of choices(); track c.reason) {
              <label class="checkrow" [style.opacity]="c.from ? 0.55 : null">
                <input type="radio" name="fell-through-reason" [value]="c.reason" [checked]="reason() === c.reason" [disabled]="!!c.from" (change)="reason.set(c.reason)" [attr.data-testid]="'report-reason-' + c.reason" />
                <span>{{ c.label }}@if (c.from) { <span class="muted" style="font-weight:400"> ({{ c.from }})</span> }</span>
              </label>
            }
          </fieldset>
          <label class="field"><span>{{ ft.note }}</span><textarea class="input" [value]="note()" (input)="note.set($any($event.target).value)" [attr.maxlength]="noteMax" data-testid="report-note"></textarea></label>
          <button type="button" class="btn btn-dark" style="align-self:flex-start" [disabled]="busy() || !reason()" (click)="tell()" data-testid="report-send">{{ busy() ? ft.sending : ft.send }}</button>
          <span class="hint">{{ s.unit_price != null ? w.tellHintSome : w.tellHint }}</span>
        </div>
      }
      @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
    </div>
    }
  `,
})
export class MarketSale {
  private readonly api = inject(Api);
  readonly sale = input.required<SaleView>();
  readonly changed = output<void>();
  readonly w = SALE_WORDS;
  readonly aw = ARRANGE_WORDS;
  /** parts or gear, which nobody registers */
  readonly parts = input(false);
  readonly steps = computed(() => sellerSteps(this.sale().arrange ? ARRANGE_WORDS.sellerSteps : SELLER_PAID_STEPS, this.parts(), this.paid()));
  readonly paid = computed(() => this.sale().status === 'paid');
  readonly busy = signal(false);
  readonly err = signal('');
  /** telling us the sale has fallen through (migration 142): what can be chosen now (one not open yet says from when),
   *  where it's up to, and the 45 days to tell us in */
  readonly ft = FELL_THROUGH;
  readonly noteMax = FELL_THROUGH_LIMITS.noteMax;
  readonly late = fill(FELL_THROUGH.late, { days: FELL_THROUGH_LIMITS.applyDays });
  readonly choices = computed(() => fellThroughChoices(this.sale().fall_through, FAILED_SALE_REASONS));
  readonly canTell = computed(() => { const o = this.sale().fall_through; return !!o && !o.late && o.reasons.length > 0; });
  readonly ftLine = computed(() => fellThroughSellerLine(this.sale().problem));
  readonly reporting = signal(false);
  readonly reason = signal<FellThroughReason | ''>('');
  readonly note = signal('');
  readonly dw = DELIVERY_WORDS;
  readonly line = shipToLine;
  readonly phoneShown = phoneShown;
  readonly money = moneyAuto;
  readonly cell = computed(() => { const s = this.sale(); return s.delivery ? shippingCell(s.delivery, s.shipping, s.quantity || 1, s.ship_note) : null; });
  /** the shipping cost the seller sends, for shipping they arrange after the sale (the reference site's "Send shipping costs") */
  readonly sending = signal(false);
  readonly amount = signal('');
  readonly shipNote = signal('');
  /** sending it (migration 93): what's sent (not a pick-up), the day it's due, and its courier and tracking number */
  readonly sends = computed(() => ['free', 'ship', 'combine', 'later'].includes(this.sale().delivery?.kind ?? ''));
  /** there's a courier booked for it (migration 162), which marks it as sent and has its tracking */
  readonly carried = computed(() => { const c = this.sale().courier; return !!c && c.status !== 'cancelled' && c.status !== 'failed'; });
  readonly sendBy = computed(() => sendByLine(this.sale().send_by, true, this.sale().send_state));
  /** cancelling, a cancelled sale's refund and its dispute report (migration 96) */
  readonly cw = CANCEL_WORDS;
  readonly dsw = DISPUTE_WORDS;
  readonly cancelSeller = computed(() => cancelLine(this.sale().cancel_from, this.sale().can_cancel, true));
  readonly cancelled = computed(() => fellThroughCancelledLine(this.sale().problem, this.sale().cancelled_day, true)
    ?? cancelledLine(this.sale().cancelled_day, this.sale().cancelled_by, true, this.sale().cancel_reason));
  readonly refund = computed(() => refundLine(this.sale().refund_due, this.sale().refunded_day, true));
  disputeText(d: NonNullable<SaleView['dispute']>) { return disputeLine(d, true); }
  readonly tracking = computed(() => trackingLine(this.sale().sent_courier, this.sale().sent_number));
  readonly marking = signal(false);
  readonly courier = signal('');
  readonly number = signal('');

  startMark() {
    this.courier.set(this.sale().sent_courier ?? '');
    this.number.set(this.sale().sent_number ?? '');
    this.marking.set(true);
  }
  markSent() {
    const problem = sentProblem(this.courier(), this.number());
    if (problem) { this.err.set(problem); return; }
    void this.act({ action: 'sent', invoiceId: this.sale().invoice, courier: this.courier().trim(), number: this.number().trim() }).then(() => this.marking.set(false));
  }

  sendCost() {
    const n = Number(String(this.amount()).replace(/[^0-9.]/g, ''));
    if (!String(this.amount()).trim() || !Number.isFinite(n) || n < 0 || n > 20000) { this.err.set(DELIVERY_WORDS.amountProblem); return; }
    void this.act({ action: 'shipping', invoiceId: this.sale().invoice, amount: Math.round(n * 100) / 100, note: this.shipNote().trim() }).then(() => this.sending.set(false));
  }

  /** Open the form, with the first reason that can be chosen now picked. */
  startTelling() {
    if (!this.reporting()) {
      this.reason.set(this.choices().find((c) => !c.from)?.reason ?? '');
      this.note.set('');
    }
    this.reporting.set(!this.reporting());
  }
  tell() {
    const problem = fellThroughNoteProblem(this.note());
    if (problem) { this.err.set(problem); return; }
    void this.act({ action: 'report', invoiceId: this.sale().invoice, reason: this.reason(), note: this.note().trim() });
  }
  /** It's going ahead after all: what they told us is withdrawn, and the buyer told the sale stands. */
  withdraw() {
    const id = this.sale().problem?.id;
    if (id != null) void this.act({ action: 'withdraw', problemId: id });
  }

  async act(body: Record<string, unknown>) {
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/seller/sale', body));
      this.reporting.set(false);
      this.changed.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
