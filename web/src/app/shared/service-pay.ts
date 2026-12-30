import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { SellerBackground } from '@/lib/background';
import { ACCOUNT_PAY } from '@/lib/billing';
import type { DealerBoosts } from '@/lib/boosts';
import type { CourierBooking } from '@/lib/courier';
import { moneyAuto } from '@/lib/format';
import { PAY_CARD, cardLine, payableCards, type SavedCard } from '@/lib/savedCards';
import { SERVICE_PAY, serviceCan, serviceGo, serviceWay, type CourierWanted, type ServiceSale, type ServiceWay, type ServiceWays } from '@/lib/services';
import { Api } from '../core/api';
import { errorCode, errorText } from '../core/errors';
import { Session } from '../core/session';
import { CardsDown } from './cards-down';

/** What's bought, as the API reads it: another background check for a listing of theirs; a vehicle history report on a listing,
 *  or by number plate and state, or by VIN; a courier (migration 162); or a dealer's 7-day boost, for as many listings as the page said it lifts (migration 165). */
export type ServiceWhat = { kind: 'check'; lotId: number } | { kind: 'report'; lotId: number } | { kind: 'report'; plate: string; state: string } | { kind: 'report'; vin: string } | { kind: 'courier'; booking: CourierWanted } | { kind: 'boost'; listings: number };
/** What the API answers once it's paid for (POST /api/services and /api/services/confirm). */
export interface ServiceBought { ok: boolean; paid: boolean; sale: ServiceSale; background?: SellerBackground | null; report?: { id: string; status: string } | null; courier?: CourierBooking | null; boosts?: DealerBoosts | null }

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/**
 * Paying for something bought on its own (migration 159): from the member's Tyrebiter balance, on a business's monthly
 * account, or by card (a saved one in a tap, a new one or the bank's check on Stripe's page, which comes back to the page
 * that confirms it). For someone who's logged in; what's bought is asked for as soon as it's paid for, never before.
 */
@Component({
  selector: 'tb-service-pay',
  imports: [RouterLink, CardsDown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:14px' },
  styles: `.chips button{height:auto;min-height:46px;padding:10px 20px}`,
  template: `
    @if (ways(); as v) {
      <div class="chips" role="group" [attr.aria-label]="w.how" data-testid="service-how">
        @if (v.account) { <button type="button" [attr.aria-pressed]="way() === 'account'" [disabled]="!can('account')" (click)="picked.set('account')" data-testid="service-account">{{ w.onAccount }}</button> }
        <button type="button" [attr.aria-pressed]="way() === 'balance'" [disabled]="!can('balance')" (click)="picked.set('balance')" data-testid="service-balance">{{ fromBalance() }}</button>
        @if (v.ready) { <button type="button" [attr.aria-pressed]="way() === 'card'" (click)="picked.set('card')" data-testid="service-card">{{ w.byCard }}</button> }
      </div>
      @if (way() === 'card') { <tb-cards-down [back]="back()" /> }
      @if (way() === 'card' && v.ready && cards().length) {
        <div class="choice" role="radiogroup" [attr.aria-label]="pay.which" data-testid="service-cards">
          @for (c of cards(); track c.id) {
            <label [class.on]="card() === c.id">
              <input type="radio" [name]="'service-card-' + n" [checked]="card() === c.id" (change)="pickedCard.set(c.id)" [attr.data-testid]="'service-card-' + c.id" />
              <span><b>{{ c.name }}</b><span class="muted">{{ line(c) }}</span></span>
            </label>
          }
          <label [class.on]="card() === 'new'">
            <input type="radio" [name]="'service-card-' + n" [checked]="card() === 'new'" (change)="pickedCard.set('new')" data-testid="service-card-new" />
            <span><b>{{ pay.newWeb }}</b></span>
          </label>
        </div>
      }
      @if (v.account; as a) { @if (a.hold || !can('account')) { <span class="hint" style="margin:0" data-testid="service-account-why">{{ a.hold ? acct.held : acct.full(a.room ?? 0) }}</span> } }
      @if (!can(way())) {
        <span class="hint" style="margin:0" data-testid="service-short">{{ short() }} <a class="blue" routerLink="/account/balance" [queryParams]="{ back: back() }" (click)="leaving.emit()" style="font-weight:700">{{ w.topUp }}</a></span>
      }
      <span style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">
        <button type="button" class="btn btn-blue" [disabled]="busy() || !can(way())" (click)="go()" data-testid="service-pay">{{ busy() ? w.busy : label() }}</button>
        <span class="muted" style="font-size:14px" data-testid="service-under">{{ way() === 'account' ? w.accountNote : w.gst }}</span>
      </span>
      @if (err()) { <div class="notice bad" role="alert" data-testid="service-error">{{ err() }}</div> }
      @if (said()) { <div class="notice" role="status" data-testid="service-said">{{ said() }}</div> }
    } @else if (loadErr()) {
      <div class="notice bad" role="alert">{{ loadErr() }}</div>
    } @else {
      <span class="muted" aria-busy="true">{{ w.busy }}</span>
    }
  `,
})
export class ServicePay {
  private static made = 0;
  readonly n = ++ServicePay.made;
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly price = input.required<number>();
  readonly what = input.required<ServiceWhat>();
  /** what's wrong with what they typed, said instead of paying for it */
  readonly problem = input<string | null>(null);
  /** where a top-up comes back to */
  readonly back = input.required<string>();
  /** paid for: what came of it */
  readonly bought = output<ServiceBought>();
  /** they're off to top up, or to Stripe's page: what they've typed can be kept for when they're back */
  readonly leaving = output<void>();

  readonly w = SERVICE_PAY;
  readonly pay = PAY_CARD;
  readonly acct = ACCOUNT_PAY;
  readonly line = cardLine;
  readonly ways = signal<ServiceWays | null>(null);
  readonly loadErr = signal('');
  readonly picked = signal<ServiceWay | null>(null);
  readonly pickedCard = signal<number | 'new' | null>(null);
  readonly busy = signal(false);
  readonly err = signal('');
  /** a payment the bank's still taking */
  readonly said = signal('');

  readonly way = computed(() => serviceWay(this.ways(), this.price(), this.picked()));
  readonly cards = computed<SavedCard[]>(() => payableCards(this.ways()?.cards));
  /** the card used last, unless they choose another */
  readonly card = computed<number | 'new'>(() => {
    const p = this.pickedCard(), list = this.cards();
    return p === 'new' || (p != null && list.some((c) => c.id === p)) ? p : (list[0]?.id ?? 'new');
  });
  readonly label = computed(() => serviceGo(this.price(), this.way()));
  readonly fromBalance = computed(() => fill(SERVICE_PAY.fromBalance, { balance: moneyAuto(this.ways()?.balance ?? 0) }));
  readonly short = computed(() => fill(SERVICE_PAY.short, { balance: moneyAuto(this.ways()?.balance ?? 0) }));

  constructor() {
    afterNextRender(() => void this.load());
  }

  can(way: ServiceWay): boolean { return serviceCan(this.ways(), this.price(), way); }

  /** Stripe's own page, or the bank's */
  leave(url: string): void { window.location.assign(url); }

  private async load(): Promise<void> {
    try {
      this.ways.set(await firstValueFrom(this.api.get<ServiceWays>('/api/services')));
    } catch (x) {
      this.loadErr.set(errorText(x));
    }
  }

  async go(): Promise<void> {
    this.err.set('');
    this.said.set('');
    const wrong = this.problem();
    if (wrong) { this.err.set(wrong); return; }
    this.busy.set(true);
    const method = this.way(), card = method === 'card' && this.card() !== 'new' ? this.card() : undefined;
    try {
      const d = await firstValueFrom(this.api.post<ServiceBought & { url?: string; processing?: boolean; said?: string }>('/api/services', { ...this.what(), method, ...(card ? { card } : {}) }));
      if (d.url) { this.leaving.emit(); this.leave(d.url); return; }
      if (d.processing) this.said.set(d.said || SERVICE_PAY.later);
      else this.bought.emit(d);
      this.busy.set(false);
    } catch (x) {
      this.err.set(errorText(x));
      this.busy.set(false);
      this.session.noticed(errorCode(x));
    }
  }
}
