import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { money } from '@/lib/format';
import { BACKGROUND_OFFER, offerCheckLine, type Background } from '@/lib/background';
import { paymentLines } from '@/lib/listItem';
import { consumerRights } from '@/lib/listing';
import { BUY_NOW, BUY_ONLY, leftOf } from '@/lib/buyWords';
import { fillOffer } from '@/lib/fixedOffers';
import { MAKE_OFFER, OFFER_LIMITS, myOfferLines, offerAmount, offerHint, offerMoney, offerProblem, offerRange, takesOffers, type MyOffer } from '@/lib/makeOffer';
import type { DeliveryChoice } from '@/lib/shipping';
import { Api, type CardLot } from '../core/api';
import type { Me } from '../core/session';
import { errorCode, errorText, termsFirst } from '../core/errors';
import { Modal } from './modal';
import { BidGate } from './bid-gate';
import { DeliveryDraft, DeliveryPick, DeliveryTotal } from './delivery-pick';
import type { LotMe } from './bid-panel';

/** How often a waiting offer is asked about while it's on screen. */
const LOOK_EVERY = 30_000;

/**
 * Making an offer on a private seller's open listing that takes them (migration 150), the reference site's way: how much (each,
 * and how many, from a Buy Now only listing), how they'd get it, as Buy Now asks, and sent once they've ticked that it's
 * a purchase if the seller accepts. Then where their latest is up to: with the seller (they can take it back), a
 * counter-offer to accept or say no to, or how it ended, with another offer while they've some left. An auction says to
 * everyone that it could sell this way before it closes. The rules are the database's; the words the website's and both
 * apps' (src/lib/makeOffer.ts). Shows nothing on a listing that doesn't take offers.
 */
@Component({
  selector: 'tb-offer-box',
  imports: [RouterLink, Modal, BidGate, DeliveryPick, DeliveryTotal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .soft .btn{height:46px;font-size:15px}
    .ask{display:flex;flex-direction:column;gap:10px;background:#FFFFFF}
    .qty{display:flex;align-items:center;gap:10px}
    .qty button{width:40px;height:40px;border-radius:12px;font-size:20px}
  `,
  template: `
    @if (lines(); as v) {
      @let o = offer()!;
      <div class="soft" [style.background]="v.act === 'answer' ? 'var(--sun)' : o.status === 'accepted' ? 'var(--mint)' : 'var(--panel)'" role="region" [attr.aria-label]="v.title" data-testid="my-offer">
        <h3 class="boxh" style="font-size:17px">{{ v.title }}</h3>
        <span style="font-weight:600" data-testid="my-offer-line">{{ v.line }}</span>
        @if (v.until) { <span class="muted" data-testid="my-offer-until">{{ v.until }}</span> }
        @if (v.act === 'answer') {
          @if (asking() === 'decline') {
            <div class="notice ask" data-testid="counter-decline-ask">
              <span>{{ declineAsk() }}</span>
              <span class="row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="reply('decline')" data-testid="counter-decline-yes">{{ w.declineYes }}</button>
                <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="asking.set(null)">{{ w.cancel }}</button>
              </span>
            </div>
          } @else {
            <span class="row">
              <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="openAccept()" data-testid="counter-accept">{{ acceptLabel() }}</button>
              <button type="button" class="btn btn-soft" style="background:#FFFFFF" [disabled]="busy()" (click)="asking.set('decline')" data-testid="counter-decline">{{ w.decline }}</button>
            </span>
          }
        } @else if (v.act === 'takeBack') {
          @if (asking() === 'takeBack') {
            <div class="notice ask" data-testid="offer-take-back-ask">
              <span>{{ takeBackAsk }}</span>
              <span class="row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="reply('withdraw')" data-testid="offer-take-back-yes">{{ w.takeBackYes }}</button>
                <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="asking.set(null)">{{ w.keep }}</button>
              </span>
            </div>
          } @else {
            <button type="button" class="linkbtn" style="align-self:flex-start" (click)="asking.set('takeBack')" data-testid="offer-take-back">{{ w.takeBack }}</button>
          }
        }
        @if (o.status === 'accepted' && o.invoice_id) {
          <a class="btn btn-dark" style="align-self:flex-start" [routerLink]="['/account/invoices', o.invoice_id]" data-testid="my-offer-purchase">{{ w.seePurchase }}</a>
        }
        @if (v.again) { <span class="hint" style="margin:0" data-testid="my-offer-again">{{ v.again }}</span> }
        @if (mine()?.can) { <button type="button" class="btn btn-soft" style="align-self:flex-start;background:#FFFFFF" [disabled]="busy()" (click)="open()" data-testid="make-offer-again">{{ w.again }}</button> }
        @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="offer-msg">{{ m.text }}</div> }
      </div>
    } @else if (taking()) {
      <div class="soft" role="region" [attr.aria-label]="w.title" data-testid="make-offer">
        <h3 class="boxh" style="font-size:17px">{{ w.title }}</h3>
        <span class="muted">{{ w.lead }}</span>
        @if (lot().method !== 'classified' && lot().method !== 'buynow') { <span class="muted" data-testid="offer-auction">{{ w.auction }}</span> }
        <button type="button" class="btn btn-dark" style="align-self:flex-start" (click)="open()" data-testid="make-offer-btn">{{ w.open }}</button>
        @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="offer-msg">{{ m.text }}</div> }
      </div>
    }

    @if (making()) {
      <tb-modal [title]="w.title" described="offer-what" (closed)="making.set(false)">
        <p class="muted" id="offer-what" style="margin:0">{{ lot().title }}</p>
        @if (replaces(); as r) { <div class="notice" data-testid="offer-replaces">{{ r }}</div> }
        <label class="field"><span>{{ stock() > 1 ? w.amountEach : w.amount }}</span>
          <span class="moneyin"><span class="muted">$</span><input inputmode="numeric" autocomplete="off" [value]="amount()" (input)="amount.set($any($event.target).value)" aria-describedby="offer-hint" data-testid="offer-price" /></span>
          <span class="hint" id="offer-hint">{{ hint() }}</span>
        </label>
        @if (stock() > 1) {
          <div class="qty" role="group" [attr.aria-label]="b.quantity">
            <b>{{ b.quantity }}</b>
            <button type="button" class="btn btn-soft" [disabled]="quantity() <= 1" (click)="quantity.set(quantity() - 1)" [attr.aria-label]="b.fewer" data-testid="offer-fewer">−</button>
            <b data-testid="offer-qty" aria-live="polite">{{ quantity() }}</b>
            <button type="button" class="btn btn-soft" [disabled]="quantity() >= stock()" (click)="quantity.set(quantity() + 1)" [attr.aria-label]="b.more" data-testid="offer-more">+</button>
          </div>
        }
        @if (choices().length) { <tb-delivery-pick [choices]="choices()" [quantity]="quantity()" [combine]="me()?.combine" [(key)]="ship.key" [(address)]="ship.address" /> }
        <div class="allin" style="border:0;padding:0" data-testid="offer-total">
          @if (typed(); as each) { <tb-delivery-total [price]="quantity() * each" [choice]="ship.chosen()" [quantity]="quantity()" [pay]="w.pay" /> }
          <div class="hint" style="margin:0" data-testid="offer-note">{{ payNote() }}</div>
        </div>
        <p class="hint" style="margin:0">{{ rules }}</p>
        @if (offerSays(); as says) { <p class="hint" style="margin:0" data-testid="offer-checked">{{ says }}</p> }
        <p class="hint" style="margin:0">{{ rights() }} <a class="blue" routerLink="/terms" fragment="m-rights" target="_blank">Your rights ›</a></p>
        <label style="display:flex;gap:12px;align-items:flex-start;font-size:14px">
          <input type="checkbox" [checked]="ack()" (change)="ack.set($any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="offer-ack" />
          <span>{{ w.ack[0] }}<a class="blue" routerLink="/terms" target="_blank">{{ w.ack[1] }}</a>{{ w.ack[2] }}</span>
        </label>
        @if (msg(); as m) { @if (!m.ok) { <div class="notice bad" role="alert" data-testid="offer-problem">{{ m.text }}</div> } }
        <button type="button" class="btn btn-blue" [disabled]="busy() || !ack()" (click)="send()" data-testid="offer-send-btn">{{ busy() ? w.sending : sendLabel() }}</button>
        <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="making.set(false)">{{ w.cancel }}</button>
      </tb-modal>
    }

    @if (accepting()) {
      @let o = offer()!;
      <tb-modal [title]="acceptTitle()" (closed)="accepting.set(false)">
        <p class="muted">{{ acceptLead() }}</p>
        <div class="allin" style="border:0;padding:0" data-testid="counter-total">
          <tb-delivery-total [price]="(o.counter ?? 0) * o.quantity" [choice]="chosen()" [quantity]="o.quantity" [pay]="w.pay" />
          <div class="hint" style="margin:0" data-testid="counter-note">{{ payNote() }}</div>
        </div>
        @if (acceptSays(); as says) { <p class="hint" style="margin:0" data-testid="counter-checked">{{ says }}</p> }
        <p class="hint" style="margin:0">{{ rights() }} <a class="blue" routerLink="/terms" fragment="m-rights" target="_blank">Your rights ›</a></p>
        @if (msg(); as m) { @if (!m.ok) { <div class="notice bad" role="alert">{{ m.text }}</div> } }
        <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="reply('accept')" data-testid="counter-accept-yes">{{ busy() ? (check()?.recheck ? bg.checking : w.accepting) : w.acceptYes }}</button>
        <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="accepting.set(false)">{{ w.cancel }}</button>
      </tb-modal>
    }

    <tb-bid-gate [lotId]="lot().id" [member]="member()" (accepted)="changed.emit()" />
  `,
})
export class OfferBox {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly gate = viewChild.required(BidGate);
  /** the listing, with its price and bids as they are now */
  readonly lot = input.required<CardLot>();
  /** the member's own side of it (null: signed out, or not asked yet) */
  readonly me = input<LotMe | null>(null);
  /** who's signed in (/api/me), for what's left before they can buy */
  readonly member = input<Me | null>(null);
  readonly choices = input<DeliveryChoice[]>([]);
  /** a vehicle's background check: whether its price has paid for it to be read again as an offer's accepted (migration 159),
   *  or when it was last read */
  readonly check = input<Background | null | undefined>(null);
  readonly offerSays = computed(() => offerCheckLine(this.check(), 'buyer'));
  readonly acceptSays = computed(() => offerCheckLine(this.check(), 'accept'));
  /** they made one, took it back or answered: their side of it, and the header's counts, asked for again */
  readonly changed = output<void>();
  /** a waiting offer's worth another look: just their side of it */
  readonly look = output<void>();
  /** checking it again turned something up, so the sale didn't go ahead: the listing's worth reading again */
  readonly stopped = output<void>();

  readonly w = MAKE_OFFER;
  readonly bg = BACKGROUND_OFFER;
  readonly b = BUY_ONLY;
  readonly rules = fillOffer(MAKE_OFFER.rules, { most: OFFER_LIMITS.most });
  readonly takeBackAsk = fillOffer(MAKE_OFFER.takeBackAsk, { most: OFFER_LIMITS.most });

  readonly mine = computed<MyOffer | null>(() => this.me()?.price_offer ?? null);
  readonly offer = computed(() => this.mine()?.offer ?? null);
  readonly lines = computed(() => { const m = this.mine(); return m ? myOfferLines(m, this.lot().state) : null; });
  /** open to one from this visitor: what the listing says, then (once it's asked) what the database says of this member */
  readonly taking = computed(() => takesOffers(this.lot()) && (!this.me() || !!this.mine()?.can));
  readonly range = computed(() => offerRange(this.lot()));
  readonly hint = computed(() => offerHint(this.range().min, this.range().max));
  /** how many can be offered for: what's left of a Buy Now only listing */
  readonly stock = computed(() => (this.lot().method === 'buynow' ? Math.max(leftOf(this.lot()), 1) : 1));
  /** how they'd pay: into the seller's account, or (an asking price) the way the two of them agree */
  readonly payNote = computed(() => (this.lot().method === 'classified' ? this.w.arrange : BUY_NOW.note(paymentLines(this.lot()))));
  readonly rights = computed(() => consumerRights('market', this.lot().seller_type));
  private readonly counter = computed(() => { const o = this.offer(); return o?.counter ? offerMoney(o.counter, o.quantity) : ''; });
  readonly acceptLabel = computed(() => fillOffer(this.w.accept, { counter: this.counter() }));
  readonly acceptTitle = computed(() => { const o = this.offer(); return fillOffer(this.w.acceptTitle, { counter: money((o?.counter ?? 0) * (o?.quantity ?? 1)) }); });
  readonly acceptLead = computed(() => fillOffer(this.w.acceptLead, { title: this.lot().title }));
  readonly declineAsk = computed(() => fillOffer(this.w.declineAsk, { counter: this.counter() }));
  /** making another while a counter-offer waits answers it */
  readonly replaces = computed(() => (this.offer()?.status === 'countered' ? fillOffer(this.w.replaces, { counter: this.counter() }) : null));
  /** how they said they'd get it, as they offered (its shipping, each item's or the order's) */
  readonly chosen = computed(() => (this.offer()?.delivery ?? null) as DeliveryChoice | null);

  readonly amount = signal('');
  readonly typed = computed(() => offerAmount(this.amount()));
  readonly quantity = signal(1);
  readonly sendLabel = computed(() => { const n = this.typed(); return n ? fillOffer(this.w.send, { price: money(n * this.quantity()) }) : this.w.open; });
  readonly ack = signal(false);
  readonly making = signal(false);
  readonly accepting = signal(false);
  readonly asking = signal<'takeBack' | 'decline' | null>(null);
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  /** how they'd get it, chosen as they offer */
  readonly ship = new DeliveryDraft(() => this.choices(), () => this.me()?.combine);

  constructor() {
    // an offer waiting on either of them is looked at again while it's on screen, and when they come back to the page
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const again = () => {
        const s = this.offer()?.status;
        if (document.visibilityState === 'visible' && !this.busy() && (s === 'open' || s === 'countered')) this.look.emit();
      };
      const timer = setInterval(again, LOOK_EVERY);
      document.addEventListener('visibilitychange', again);
      destroyed.onDestroy(() => { clearInterval(timer); document.removeEventListener('visibilitychange', again); });
    });
  }

  /** Someone who can't yet is asked for what's missing, or told why. */
  private held(): boolean {
    this.msg.set(null);
    const g = this.gate().stops();
    if (g.why) this.msg.set({ ok: false, text: g.why });
    return g.stopped;
  }

  open() {
    if (this.held()) return;
    this.asking.set(null);
    this.ack.set(false);
    this.quantity.set(1);
    this.ship.start(this.me()?.ship_to);
    this.making.set(true);
  }

  async send() {
    const { min, max } = this.range();
    const problem = offerProblem(this.amount(), min, max) ?? this.ship.problem();
    if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    if (await this.post({ op: 'make', amount: this.typed(), quantity: this.quantity(), ...this.ship.body() })) {
      this.making.set(false);
      this.amount.set('');
    }
  }

  openAccept() {
    if (this.held()) return;
    this.asking.set(null);
    this.accepting.set(true);
  }

  async reply(op: 'withdraw' | 'accept' | 'decline') {
    const d = await this.post({ op });
    this.asking.set(null);
    if (!d) return;
    this.accepting.set(false);
    if (d.invoice_id) await this.router.navigate(['/account/invoices', d.invoice_id]);
  }

  /** What the database said, or null when it was refused (shown in its words, their side of it read again). */
  private async post(body: Record<string, unknown>): Promise<(MyOffer & { invoice_id?: string }) | null> {
    this.busy.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.post<MyOffer & { invoice_id?: string }>('/api/price-offer', { lotId: this.lot().id, ...body }));
      this.changed.emit();
      return d ?? {} as MyOffer;
    } catch (x) {
      if (termsFirst(x)) {
        this.making.set(false);
        this.accepting.set(false);
        this.gate().askTerms();
        return null;
      }
      this.msg.set({ ok: false, text: errorText(x) });
      if (errorCode(x) === 'background') { this.accepting.set(false); this.stopped.emit(); } else this.look.emit();
      return null;
    } finally {
      this.busy.set(false);
    }
  }
}
