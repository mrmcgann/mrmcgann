import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BACKGROUND_OFFER, offerCheckLine, type Background } from '@/lib/background';
import { fillOffer } from '@/lib/fixedOffers';
import { SELL_OFFERS, acceptAskLine, counterHint, counterProblem, earlierOfferLine, offerAmount, offerMoney, offersNowLine, sellerOfferLines, type SellerOffer, type SellerOffers } from '@/lib/makeOffer';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

type Step = 'accept' | 'decline' | 'counter' | 'back';

/**
 * The offers on one of a private seller's listings (migration 150), on My listings: whether it takes them, changed any
 * time; each waiting offer, with who it's from by their member name and feedback, how much, how they'd get it and until
 * when, accepted, declined or answered with one counter-offer (each asked on the page first); a counter-offer they can
 * take back; and the earlier ones, with how each ended. Accepting one is a sale (`sold`). The words are both apps' too
 * (SELL_OFFERS in src/lib/makeOffer.ts); the rules the database's.
 */
@Component({
  selector: 'tb-seller-offers',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .so{display:flex;flex-direction:column;gap:12px}
    .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .row.apart{justify-content:space-between;gap:4px 12px}
    .one{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:16px;background:#FFFFFF}
    .btn{height:44px;font-size:15px}
    .so-ask{display:flex;flex-direction:column;gap:10px;padding-top:4px}
  `,
  template: `
    @let v = view();
    <div class="soft so" style="background:var(--panel)" role="group" [attr.aria-label]="w.title" [attr.data-testid]="'offers-' + lotId()">
      <div class="row apart">
        <h3 class="boxh" style="font-size:18px">{{ w.title }}@if (v.open.length) { ({{ v.open.length }})}</h3>
        @if (v.can) { <button type="button" class="linkbtn" [disabled]="busy()" (click)="flip()" [attr.data-testid]="'offers-switch-' + lotId()">{{ v.on ? w.turnOff : w.turnOn }}</button> }
      </div>
      @if (v.can) {
        <span class="muted" [attr.data-testid]="'offers-now-' + lotId()">{{ now() }}@if (!v.on) { {{ v.open.length ? w.offNote : w.takeHint }}}</span>
      }
      @for (o of v.open; track o.id) {
        @let x = lines(o);
        <div class="one" [attr.data-testid]="'offer-' + o.id">
          <div class="row apart"><b style="font-size:20px;letter-spacing:-0.02em">{{ x.price }}</b><span class="muted" style="font-size:14px" [attr.data-testid]="'offer-until-' + o.id">{{ x.until }}</span></div>
          <span>@if (o.from) {<a class="blue" [routerLink]="['/members', o.from]" style="font-weight:700">{{ x.who }}</a>} @else {<b>{{ x.who }}</b>}<span class="muted"> · {{ x.feedback }}</span></span>
          <span class="muted">{{ x.how }}</span>
          @if (step()?.id === o.id) {
            @switch (step()!.do) {
              @case ('counter') {
                <form class="so-ask" novalidate (submit)="counter($event, o)">
                  <label class="field"><span>{{ o.quantity > 1 ? w.counterLabelEach : w.counterLabel }}</span>
                    <span class="moneyin" style="height:48px;font-size:18px;max-width:240px"><span class="muted">$</span><input inputmode="numeric" autocomplete="off" style="font-size:18px" [value]="amount()" (input)="amount.set($any($event.target).value)" [attr.data-testid]="'counter-amount-' + o.id" /></span>
                    <span class="hint">{{ hint(o) }}</span>
                  </label>
                  <span class="row">
                    <button class="btn btn-dark" [disabled]="busy()" [attr.data-testid]="'counter-send-' + o.id">{{ busy() ? w.counterSending : w.counterSend }}</button>
                    <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="step.set(null)">{{ w.cancel }}</button>
                  </span>
                </form>
              }
              @default {
                <div class="so-ask" [attr.data-testid]="'offer-ask-' + o.id">
                  <span>{{ ask(o) }}</span>
                  @if (step()!.do === 'accept' && says()) { <span class="hint" style="margin:0" [attr.data-testid]="'offer-checked-' + o.id">{{ says() }}</span> }
                  <span class="row">
                    <button type="button" class="btn" [class.btn-blue]="step()!.do === 'accept'" [class.btn-dark]="step()!.do !== 'accept'" [disabled]="busy()" (click)="yes(o)" [attr.data-testid]="'offer-yes-' + o.id">{{ yesLabel() }}</button>
                    <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="step.set(null)">{{ step()!.do === 'accept' ? w.cancel : w.keep }}</button>
                  </span>
                </div>
              }
            }
          } @else if (o.status === 'open') {
            <span class="row">
              <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="start(o, 'accept')" [attr.data-testid]="'offer-accept-' + o.id">{{ w.accept }}</button>
              @if (room(o)) { <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="start(o, 'counter')" [attr.data-testid]="'offer-counter-' + o.id">{{ w.counter }}</button> }
              <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="start(o, 'decline')" [attr.data-testid]="'offer-decline-' + o.id">{{ w.decline }}</button>
            </span>
          } @else {
            <button type="button" class="linkbtn" style="align-self:flex-start" [disabled]="busy()" (click)="start(o, 'back')" [attr.data-testid]="'counter-back-' + o.id">{{ w.takeBack }}</button>
          }
          @if (err()?.id === o.id) { <div class="notice bad" role="alert" [attr.data-testid]="'offer-err-' + o.id">{{ err()!.text }}</div> }
        </div>
      } @empty {
        @if (v.on && v.can) { <span class="muted" [attr.data-testid]="'offers-none-' + lotId()">{{ w.none }}</span> }
      }
      @if (v.earlier.length) {
        <details>
          <summary style="cursor:pointer;font-weight:700">{{ w.earlier }} ({{ v.earlier.length }})</summary>
          <ul class="muted" style="margin:8px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:4px" [attr.data-testid]="'offers-earlier-' + lotId()">
            @for (o of v.earlier; track o.id) { <li>{{ earlier(o) }}</li> }
          </ul>
        </details>
      }
      @if (whole(); as e) { <div class="notice bad" role="alert" [attr.data-testid]="'offers-err-' + lotId()">{{ e }}</div> }
    </div>
  `,
})
export class SellerOffersBox {
  private readonly api = inject(Api);
  readonly lotId = input.required<number>();
  readonly view = input.required<SellerOffers>();
  readonly state = input<string | null | undefined>(null);
  /** how many are left of a Buy Now only listing (one for anything else): accepting some leaves the rest listed */
  readonly left = input(1);
  /** a vehicle's background check: whether its price has paid for it to be read again as they accept one (migration 159) */
  readonly check = input<Background | null | undefined>(null);
  readonly says = computed(() => offerCheckLine(this.check(), 'seller'));
  /** something changed: My listings is read again */
  readonly changed = output<void>();
  /** an offer was accepted: it's a sale now */
  readonly sold = output<void>();

  readonly w = SELL_OFFERS;
  readonly bg = BACKGROUND_OFFER;
  readonly now = computed(() => offersNowLine(this.view()));
  readonly earlier = earlierOfferLine;
  readonly step = signal<{ id: number; do: Step } | null>(null);
  readonly amount = signal('');
  readonly busy = signal(false);
  /** what went wrong, by the offer it was about (0: the listing's own switch) */
  readonly err = signal<{ id: number; text: string } | null>(null);
  /** said for the whole listing: its switch, or an offer that's closed since (checked again as it was accepted, say) */
  readonly whole = computed(() => { const e = this.err(); return e && !this.view().open.some((o) => o.id === e.id) ? e.text : null; });
  readonly yesLabel = computed(() => {
    const s = this.step()?.do;
    return s === 'accept' ? (this.busy() ? (this.check()?.recheck ? this.bg.checking : this.w.accepting) : this.w.acceptYes) : s === 'decline' ? this.w.declineYes : this.w.takeBackYes;
  });

  lines(o: SellerOffer) { return sellerOfferLines(o, this.state()); }
  hint(o: SellerOffer) { return counterHint(o.amount, this.view().max); }
  /** whether there's a whole dollar between their offer and the listing's price for a counter-offer */
  room(o: SellerOffer) { const max = this.view().max; return max === null || max > o.amount; }
  ask(o: SellerOffer) {
    const s = this.step()?.do;
    if (s === 'accept') return acceptAskLine(o, this.left());
    return s === 'decline' ? fillOffer(this.w.declineAsk, { price: offerMoney(o.amount, o.quantity) }) : fillOffer(this.w.takeBackAsk, { counter: offerMoney(o.counter ?? 0, o.quantity) });
  }

  start(o: SellerOffer, step: Step) {
    this.err.set(null);
    this.amount.set('');
    this.step.set({ id: o.id, do: step });
  }

  yes(o: SellerOffer) {
    const s = this.step()?.do;
    return this.post(o.id, { offerId: o.id, op: s === 'accept' ? 'accept' : s === 'decline' ? 'decline' : 'take-back' });
  }

  counter(e: Event, o: SellerOffer) {
    e.preventDefault();
    const problem = counterProblem(this.amount(), o.amount, this.view().max);
    if (problem) { this.err.set({ id: o.id, text: problem }); return; }
    void this.post(o.id, { offerId: o.id, op: 'counter', amount: offerAmount(this.amount()) });
  }

  flip() { return this.post(0, { lotId: this.lotId(), op: 'switch', on: !this.view().on }); }

  private async post(id: number, body: Record<string, unknown>) {
    this.busy.set(true);
    this.err.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ invoice_id?: string }>('/api/seller/price-offer', body));
      this.step.set(null);
      if (d?.invoice_id) this.sold.emit(); else this.changed.emit();
    } catch (x) {
      this.err.set({ id, text: errorText(x) });
      this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
