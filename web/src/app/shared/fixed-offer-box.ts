import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BUY_NOW } from '@/lib/buyWords';
import { money } from '@/lib/format';
import { FIXED_OFFER_BUY, fillOffer, fixedOfferLines, type FixedAsk, type FixedOfferView } from '@/lib/fixedOffers';
import type { DeliveryChoice } from '@/lib/shipping';
import { Api, type CardLot } from '../core/api';
import { errorText } from '../core/errors';
import { Modal } from './modal';
import { DeliveryDraft, DeliveryPick, DeliveryTotal } from './delivery-pick';
import type { LotMe } from './bid-panel';

/**
 * A seller's Fixed Price Offer (migration 131), on the listing for a member it was sent to: what it is and until when
 * (on the listing's clock), accepting it (how many, from a Buy Now listing's; how they'll get it, as Buy Now asks; a
 * purchase, so on to it) or saying no thanks (asked on the page), and where it's up to once it's answered, sold,
 * withdrawn or ended. For a member who bid on or watched a listing that closed without selling, asking its seller for
 * one instead. Shows nothing otherwise.
 */
@Component({
  selector: 'tb-fixed-offer-box',
  imports: [RouterLink, Modal, DeliveryPick, DeliveryTotal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .fo { display: flex; flex-direction: column; gap: 10px; }
    .fo .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .fo .btn { height: 46px; font-size: 15px; }
    .qty { display: flex; align-items: center; gap: 10px; }
    .qty button { width: 40px; height: 40px; border-radius: 12px; font-size: 20px; }
  `],
  template: `
    @if (offer(); as o) {
      @let v = lines();
      <div class="soft fo" [style.background]="v.open ? 'var(--sun)' : 'var(--panel)'" role="region" [attr.aria-label]="w.title" data-testid="fixed-offer">
        <h3 class="boxh" style="font-size:17px">{{ w.title }}</h3>
        <span style="font-weight:600" data-testid="fixed-offer-line">{{ v.line }}</span>
        <span class="muted" data-testid="fixed-offer-until">{{ v.until }}</span>
        @if (v.open) {
          <span class="hint" style="margin:0">{{ v.note }}</span>
          @if (declining()) {
            <div class="notice" style="display:flex;flex-direction:column;gap:10px" data-testid="fixed-decline-ask">
              <span>{{ w.declineAsk }}</span>
              <span class="row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="decline()" data-testid="fixed-decline-yes">{{ w.declineYes }}</button>
                <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="declining.set(false)">{{ w.keep }}</button>
              </span>
            </div>
          } @else {
            <span class="row">
              <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="open()" data-testid="fixed-accept">{{ acceptLabel() }}</button>
              <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="declining.set(true)" data-testid="fixed-decline">{{ w.decline }}</button>
            </span>
          }
        } @else if (v.done) {
          <b data-testid="fixed-offer-done">{{ v.done }}</b>
          @if (o.mine === 'accepted' && o.invoice_id) {
            <a class="btn btn-dark" style="align-self:flex-start" [routerLink]="['/account/invoices', o.invoice_id]" data-testid="fixed-offer-purchase">{{ w.seePurchase }}</a>
          }
        }
        @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="fixed-offer-msg">{{ m.text }}</div> }
      </div>
    } @else if (ask(); as a) {
      @if (a.asked || a.can) {
        <div class="soft fo" style="background:var(--panel)" data-testid="fixed-ask">
          @if (a.asked) {
            <span data-testid="fixed-asked">{{ w.asked }}</span>
          } @else {
            <span class="muted">{{ w.askLine }}</span>
            <button type="button" class="btn btn-soft" style="align-self:flex-start" [disabled]="busy()" (click)="askNow()" data-testid="fixed-ask-btn">{{ busy() ? w.asking : w.ask }}</button>
          }
          @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status">{{ m.text }}</div> }
        </div>
      }
    }

    @if (accepting(); as q) {
      <tb-modal [title]="acceptTitle()" (closed)="accepting.set(null)">
        <p class="muted">{{ acceptLead() }}</p>
        @if (offer()?.buy_only && (offer()?.left ?? 1) > 1) {
          <div class="qty" role="group" [attr.aria-label]="w.howMany">
            <b>{{ w.howMany }}</b>
            <button type="button" class="btn btn-soft" [disabled]="q <= 1" (click)="accepting.set(q - 1)" aria-label="One fewer">−</button>
            <b data-testid="fixed-qty" aria-live="polite">{{ q }}</b>
            <button type="button" class="btn btn-soft" [disabled]="q >= (offer()?.left ?? 1)" (click)="accepting.set(q + 1)" aria-label="One more">+</button>
          </div>
        }
        @if (choices().length) { <tb-delivery-pick [choices]="choices()" [quantity]="q" [combine]="me()?.combine" [(key)]="ship.key" [(address)]="ship.address" /> }
        <div class="allin" style="border:0;padding:0" data-testid="fixed-total">
          <tb-delivery-total [price]="q * (offer()?.price ?? 0)" [choice]="ship.chosen()" [quantity]="q" [pay]="payWords" />
        </div>
        @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="alert">{{ m.text }}</div> }
        <div class="row" style="display:flex;gap:10px;flex-wrap:wrap">
          <button type="button" class="btn btn-blue" style="height:52px;font-size:16px" [disabled]="busy()" (click)="accept()" data-testid="fixed-accept-yes">{{ busy() ? w.accepting : w.acceptYes }}</button>
          <button type="button" class="btn btn-soft" style="height:52px;font-size:16px" [disabled]="busy()" (click)="accepting.set(null)">{{ w.keep }}</button>
        </div>
      </tb-modal>
    }
  `,
})
export class FixedOfferBox {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly lot = input.required<CardLot>();
  readonly me = input<LotMe | null>(null);
  readonly choices = input<DeliveryChoice[]>([]);
  readonly changed = output<void>();

  readonly w = FIXED_OFFER_BUY;
  readonly payWords = BUY_NOW.pay;
  readonly offer = computed<FixedOfferView | null>(() => this.me()?.fixed_offer ?? null);
  readonly ask = computed<FixedAsk | null>(() => this.me()?.fixed_ask ?? null);
  readonly lines = computed(() => fixedOfferLines(this.offer()!));
  readonly acceptLabel = computed(() => fillOffer(this.w.accept, { price: money(this.offer()?.price ?? 0) }));
  readonly acceptTitle = computed(() => fillOffer(this.w.acceptTitle, { price: money((this.accepting() ?? 1) * (this.offer()?.price ?? 0)) }));
  readonly acceptLead = computed(() => fillOffer(this.w.acceptLead, { title: this.lot().title }));

  readonly busy = signal(false);
  readonly declining = signal(false);
  /** how many they're accepting, while the step is open */
  readonly accepting = signal<number | null>(null);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly ship = new DeliveryDraft(() => this.choices(), () => this.me()?.combine);

  open() {
    this.msg.set(null);
    this.ship.start(this.me()?.ship_to);
    this.accepting.set(1);
  }

  async accept() {
    const quantity = this.accepting() ?? 1;
    const problem = this.ship.problem();
    if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<{ invoice_id: string }>('/api/fixed-offer', { lotId: this.lot().id, op: 'accept', quantity, ...this.ship.body() }));
      this.accepting.set(null);
      this.changed.emit();
      if (d?.invoice_id) await this.router.navigate(['/account/invoices', d.invoice_id]);
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
      this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }

  async decline() {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/fixed-offer', { lotId: this.lot().id, op: 'decline' }));
      this.declining.set(false);
      this.changed.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  async askNow() {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/fixed-offer', { lotId: this.lot().id, op: 'ask' }));
      this.changed.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
