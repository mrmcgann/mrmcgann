import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { money } from '@/lib/format';
import { FIXED_OFFER_LIMITS, FIXED_OFFER_SEND, fillOffer, fixedOfferSentLines, fixedPriceProblem, offerDays, type FixedOfferDoc } from '@/lib/fixedOffers';
import { onClock } from '@/lib/listingPlans';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/** My listings' short of it for a closed listing (fixed_offer_brief()). */
export interface FixedOfferBrief { can: boolean; reach: number | null; asks: number; offer: FixedOfferDoc | null }
/** What sending one needs (GET /api/seller/fixed-offer: fixed_offer_view()). */
interface SendView {
  can: boolean; problem: string | null; until: string; left: number; state: string | null; method: string;
  prices: { highest_bid: number | null; buy_now: number | null; start: number | null };
  bidders: { key: string; top: number; highest: boolean }[] | null; watchers: number | null; asks: number;
}
interface Check { to: number; title: string; body: string }

/**
 * Sending a Fixed Price Offer from My listings (migration 131): on an auction or a Buy Now listing that closed without
 * selling (or with some of it left), within 45 days. The price (each, and how many, for a Buy Now listing's), how long
 * members have to accept it, and who gets it (its bidders by the names its bid history shows them by, and whether the
 * members watching it do: never who they are); checked first, showing exactly what they'll get, then sent. Once it's
 * sent, how it's going, and withdrawing it (asked on the page) until someone accepts it. Shows nothing for a listing
 * nobody bid on or watched.
 */
@Component({
  selector: 'tb-fixed-offer-send',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .fs { display: flex; flex-direction: column; gap: 12px; }
    .fs .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .fs .btn { height: 44px; }
    .fs fieldset { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
    .fs legend { font-weight: 700; margin-bottom: 6px; }
    .fs .tick { display: flex; gap: 10px; align-items: center; }
    .fs .mail { padding: 12px 14px; border-radius: 14px; background: #FFFFFF; display: flex; flex-direction: column; gap: 6px; }
  `],
  template: `
    @let b = brief();
    @if (b.offer; as o) {
      @let s = sentLines();
      <div class="soft fs" style="background:var(--panel)" [attr.data-testid]="'fixed-sent-' + lotId()">
        <h3 class="boxh">{{ w.title }}</h3>
        <span [attr.data-testid]="'fixed-sent-line-' + lotId()">{{ s.sent }}</span>
        <span class="muted" [attr.data-testid]="'fixed-progress-' + lotId()">{{ s.progress }}</span>
        @if (o.status === 'open') {
          @if (withdrawing()) {
            <div class="notice" style="display:flex;flex-direction:column;gap:10px">
              <span>{{ w.withdrawAsk }}</span>
              <span class="row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="withdraw()" [attr.data-testid]="'fixed-withdraw-yes-' + lotId()">{{ w.withdrawYes }}</button>
                <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="withdrawing.set(false)">{{ w.keep }}</button>
              </span>
            </div>
          } @else {
            <button type="button" class="linkbtn" style="align-self:flex-start" (click)="withdrawing.set(true)" [attr.data-testid]="'fixed-withdraw-' + lotId()">{{ w.withdraw }}</button>
          }
        }
        @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      </div>
    } @else if (b.can && ((b.reach ?? 0) > 0 || b.asks > 0)) {
      <div class="soft fs" style="background:var(--panel)" [attr.data-testid]="'fixed-send-' + lotId()">
        @if (b.asks) { <b [attr.data-testid]="'fixed-asks-' + lotId()">{{ asksLine() }}</b> }
        @if (!view()) {
          <span class="muted">{{ buyOnly() ? w.ledeEach : w.lede }}</span>
          <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy()" (click)="start()" [attr.data-testid]="'fixed-open-' + lotId()">{{ w.open }}</button>
        } @else {
          @let v = view()!;
          <h3 class="boxh" style="font-size:18px">{{ w.title }}</h3>
          <span class="muted">{{ buyOnly() ? w.ledeEach : w.lede }} {{ untilLine() }}</span>
          @if (!v.can) {
            <span class="notice bad">{{ v.problem }}</span>
          } @else if (!(v.bidders?.length) && !v.watchers) {
            <span class="muted">{{ w.nobody }}</span>
          } @else {
            <div class="row" style="align-items:flex-end">
              <label class="field" style="flex:0 1 200px"><span>{{ buyOnly() ? w.priceEach : w.price }}</span>
                <input class="input" inputmode="numeric" [value]="price()" (input)="price.set($any($event.target).value); checked.set(null)" [attr.data-testid]="'fixed-price-' + lotId()" /></label>
              @if (buyOnly()) {
                <label class="field" style="flex:0 1 140px"><span>{{ w.quantity }}</span>
                  <input class="input" inputmode="numeric" [value]="quantity()" (input)="quantity.set(+$any($event.target).value || 0); checked.set(null)" [attr.data-testid]="'fixed-qty-' + lotId()" /></label>
                <span class="hint" style="margin:0">{{ qtyHint() }}</span>
              }
            </div>
            <fieldset>
              <legend>{{ w.days }}</legend>
              <span class="row">
                @for (d of limits.days; track d) {
                  <label class="tick"><input type="radio" [name]="'fo-days-' + lotId()" [checked]="days() === d" (change)="days.set(d); checked.set(null)" [attr.data-testid]="'fixed-days-' + d + '-' + lotId()" />{{ dayLabel(d) }}</label>
                }
              </span>
            </fieldset>
            <fieldset>
              <legend>{{ w.who }}</legend>
              @for (x of v.bidders ?? []; track x.key) {
                <label class="tick"><input type="checkbox" [checked]="picked().includes(x.key)" (change)="pick(x.key)" [attr.data-testid]="'fixed-bidder-' + $index + '-' + lotId()" />
                  <span><span class="blurname" aria-hidden="true">{{ x.key }}</span><span class="sr-only">Bidder (name hidden)</span>&nbsp;<span class="muted">{{ bidderLine(x) }}</span></span></label>
              }
              @if (v.watchers) {
                <label class="tick"><input type="checkbox" [checked]="watchers()" (change)="watchers.set(!watchers()); checked.set(null)" [attr.data-testid]="'fixed-watchers-' + lotId()" />{{ watchersLine() }}</label>
                <span class="hint" style="margin:0">{{ w.watchersHint }}</span>
              }
            </fieldset>
            <ul class="muted" style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px">
              @for (r of w.rules; track $index) { <li>{{ r }}</li> }
            </ul>
            @if (checked(); as c) {
              <div class="mail" [attr.data-testid]="'fixed-preview-' + lotId()">
                <b>{{ w.preview }}</b>
                <b>{{ c.title }}</b>
                <span>{{ c.body }}</span>
              </div>
              <span class="row">
                <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="send()" [attr.data-testid]="'fixed-send-btn-' + lotId()">{{ busy() ? w.sending : sendLabel(c.to) }}</button>
                <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="checked.set(null)">{{ w.change }}</button>
              </span>
            } @else {
              <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy()" (click)="check()" [attr.data-testid]="'fixed-check-' + lotId()">{{ busy() ? w.checking : w.check }}</button>
            }
          }
        }
        @if (err()) { <div class="notice bad" role="alert" [attr.data-testid]="'fixed-err-' + lotId()">{{ err() }}</div> }
      </div>
    }
  `,
})
export class FixedOfferSend {
  private readonly api = inject(Api);
  readonly lotId = input.required<number>();
  readonly brief = input.required<FixedOfferBrief>();
  readonly state = input<string | null>(null);
  readonly buyOnly = input(false);
  readonly changed = output<void>();

  readonly w = FIXED_OFFER_SEND;
  readonly limits = FIXED_OFFER_LIMITS;
  readonly view = signal<SendView | null>(null);
  readonly price = signal('');
  readonly quantity = signal(1);
  readonly days = signal<number>(3);
  readonly picked = signal<string[]>([]);
  readonly watchers = signal(true);
  readonly checked = signal<Check | null>(null);
  readonly busy = signal(false);
  readonly withdrawing = signal(false);
  readonly err = signal<string | null>(null);

  readonly sentLines = computed(() => fixedOfferSentLines(this.brief().offer!, this.state(), this.buyOnly()));
  readonly asksLine = computed(() => (this.brief().asks === 1 ? this.w.askOne : fillOffer(this.w.askMany, { n: this.brief().asks })));
  readonly untilLine = computed(() => { const v = this.view(); return v ? fillOffer(this.w.until, { day: onClock(v.until, this.state()) }) : ''; });
  readonly qtyHint = computed(() => fillOffer(this.w.quantityHint, { left: this.view()?.left ?? 1 }));
  readonly watchersLine = computed(() => { const n = this.view()?.watchers ?? 0; return n === 1 ? this.w.watcherOne : fillOffer(this.w.watcherMany, { n }); });

  dayLabel(d: number) { return offerDays(d); }
  bidderLine(x: { top: number; highest: boolean }) { return fillOffer(x.highest ? this.w.bidderHighest : this.w.bidder, { top: money(x.top) }); }
  sendLabel(n: number) { return n === 1 ? this.w.sendOne : fillOffer(this.w.sendMany, { n }); }
  pick(key: string) {
    this.picked.update((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
    this.checked.set(null);
  }

  async start() {
    this.busy.set(true);
    this.err.set(null);
    try {
      const v = await firstValueFrom(this.api.get<SendView>(`/api/seller/fixed-offer?lotId=${this.lotId()}`));
      this.view.set(v);
      this.picked.set((v.bidders ?? []).map((x) => x.key));
      this.watchers.set(!!v.watchers);
      this.quantity.set(v.left || 1);
      const p = v.prices.highest_bid ?? v.prices.buy_now ?? v.prices.start;
      this.price.set(p ? String(Math.round(Number(p))) : '');
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  private body(op: 'check' | 'send') {
    return { lotId: this.lotId(), op, price: Number(this.price().replace(/[$,\s]/g, '')), days: this.days(), quantity: this.quantity(), bidders: this.picked(), watchers: this.watchers() };
  }

  async check() {
    const problem = fixedPriceProblem(this.price());
    if (problem) { this.err.set(problem); return; }
    this.busy.set(true);
    this.err.set(null);
    try {
      this.checked.set(await firstValueFrom(this.api.post<Check>('/api/seller/fixed-offer', this.body('check'))));
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async send() {
    this.busy.set(true);
    this.err.set(null);
    try {
      await firstValueFrom(this.api.post('/api/seller/fixed-offer', this.body('send')));
      this.checked.set(null);
      this.view.set(null);
      this.changed.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async withdraw() {
    this.busy.set(true);
    this.err.set(null);
    try {
      await firstValueFrom(this.api.post('/api/seller/fixed-offer', { lotId: this.lotId(), op: 'withdraw' }));
      this.withdrawing.set(false);
      this.changed.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
