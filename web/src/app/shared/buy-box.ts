import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { money } from '@/lib/format';
import { closesLine } from '@/lib/listingPlans';
import { deliveryLines, paymentLines } from '@/lib/listItem';
import { consumerRights } from '@/lib/listing';
import { BID_GATE, BID_WORDS, BUY_NOW, BUY_ONLY, CLOSED_WORDS, availableLine, boughtLine, olderCopy, payWays, soldCountLine } from '@/lib/buyWords';
import { Api, type CardLot } from '../core/api';
import type { Me } from '../core/session';
import { errorText } from '../core/errors';
import { Countdown } from './countdown';
import { Modal } from './modal';
import { WatchButton } from './watch-button';
import type { LotMe } from './bid-panel';
import { DeliveryDraft, DeliveryPick, DeliveryTotal } from './delivery-pick';
import type { DeliveryChoice } from '@/lib/shipping';

type Live = { status: string; ends_at: string | null; quantity: number; quantity_sold: number; rev?: number };

/**
 * A Buy Now only listing's box (migration 89; the reference site's multiple-quantity listings, for parts and accessories): its
 * price each, how many are left, how many the member wants (as many as are left), and Buy Now, reviewed before it's
 * bought. Each purchase is a sale of its own, paid to the seller directly; what's left stays current from the edge's
 * copy of the listing, and it closes once they've all sold. The rules are the database's (buy_now()); the words both
 * websites' and both apps' (BUY_ONLY in src/lib/buyWords.ts).
 */
@Component({
  selector: 'tb-buy-box',
  imports: [RouterLink, Countdown, Modal, WatchButton, DeliveryPick, DeliveryTotal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .qty{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    .qty .stepper{display:inline-flex;align-items:center;border:2px solid var(--line);border-radius:14px;overflow:hidden;background:#FFFFFF}
    .qty .stepper button{width:44px;height:44px;border:0;background:transparent;font-size:22px;font-weight:700;cursor:pointer;color:var(--ink)}
    .qty .stepper button:disabled{opacity:.35;cursor:default}
    .qty .stepper input{width:64px;height:44px;border:0;text-align:center;font-size:18px;font-weight:700;background:transparent;color:var(--ink)}
  `,
  template: `
    @let l = lot();
    @let v = live();
    <div class="bidbox" data-testid="buy-box">
      <div class="big2">
        <div>
          <div class="k">{{ w.label }}@if (v.quantity > 1) {<span class="muted"> · {{ w.each }}</span>}</div>
          <div class="v" data-testid="buy-price">{{ money(l.buy_now_price ?? l.start_price) }}</div>
        </div>
        @if (!ended()) { <div><div class="k">{{ w.quantity }}</div><div class="v" style="font-size:22px" data-testid="buy-left">{{ available() }}</div></div> }
      </div>
      <div class="timeline">
        @if (v.quantity_sold) { <span data-testid="buy-sold">{{ soldCount() }}</span> }
        @if (!ended() && v.ends_at) {
          <span class="closes">{{ closes() }}</span>
          <tb-countdown style="color:var(--urgent);font-weight:800" [endsAt]="v.ends_at" [words]="true" />
        }
        @if (ended()) { <span><b>Closed</b></span> }
      </div>
      @if (bought(); as n) { <div class="notice ok" data-testid="buy-bought">{{ boughtLine(n) }} <a class="blue" routerLink="/account" fragment="invoices">{{ w.seeAll }} ›</a></div> }

      @if (!ended()) {
        <div style="display:flex;flex-direction:column;gap:14px;padding:16px 18px;border-radius:18px;background:var(--lime)">
          @if (left() > 1) {
            <div class="qty">
              <span style="font-weight:700">{{ w.quantity }}</span>
              <span class="stepper" role="group" [attr.aria-label]="w.quantity">
                <button type="button" (click)="setQty(qty() - 1)" [disabled]="qty() <= 1" [attr.aria-label]="w.fewer" data-testid="buy-fewer">−</button>
                <input inputmode="numeric" [value]="qty()" (input)="typed($any($event.target).value)" [attr.aria-label]="w.quantity" data-testid="buy-qty" />
                <button type="button" (click)="setQty(qty() + 1)" [disabled]="qty() >= left()" [attr.aria-label]="w.more" data-testid="buy-more">+</button>
              </span>
            </div>
          }
          <button type="button" class="btn btn-dark" style="height:52px;font-size:16px" (click)="open()" data-testid="buy-now">{{ w.buy }}</button>
        </div>
        @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="buy-msg">{{ m.text }}</div> }
        <div class="allin" data-testid="buy-pay">
          <div class="tot"><span>{{ w.pay }}</span><span>{{ money(total()) }}</span></div>
          <div class="hint" style="margin:0">{{ ways() }}</div>
          <div class="hint" style="margin:0">{{ delivery() }}</div>
        </div>
      } @else if (v.status === 'cancelled') {
        <div class="soft" style="background:var(--panel)" data-testid="withdrawn-box"><b>{{ closedWords.withdrawn[0] }}</b><span class="muted">{{ closedWords.withdrawn[1] }}</span></div>
      } @else if (left() <= 0) {
        <div class="soft" style="background:var(--panel)" data-testid="buy-sold-out"><b>{{ w.soldOut }}</b><span class="muted">{{ w.soldOutLine }}</span></div>
      } @else {
        <div class="soft" style="background:var(--panel)" data-testid="buy-closed"><b>{{ w.closed }}</b><span class="muted">{{ w.closedLine }}</span></div>
      }

      <tb-watch-button [lotId]="l.id" [title]="l.title" [watched]="!!me()?.watched" variant="button" (changed)="changed.emit()" />
    </div>

    @if (buying(); as q) {
      <tb-modal [title]="w.title(q, q * price())" (closed)="buying.set(null)">
        <p class="muted">{{ w.lead(l.title, q) }}</p>
        <p class="hint" style="margin:0" data-testid="rights-outright">{{ rights() }} <a class="blue" routerLink="/terms" fragment="m-rights" target="_blank">Your rights ›</a></p>
        @if (choices().length) { <tb-delivery-pick [choices]="choices()" [quantity]="q" [combine]="me()?.combine" [(key)]="ship.key" [(address)]="ship.address" /> }
        <div class="allin" style="border:0;padding:0" data-testid="buy-confirm-pay">
          <tb-delivery-total [price]="q * price()" [choice]="ship.chosen()" [quantity]="q" [pay]="w.pay" />
          <div class="hint" style="margin:0">{{ buyNow.note(payList()) }}</div>
        </div>
        <label style="display:flex;gap:12px;align-items:flex-start;font-size:14px">
          <input type="checkbox" [checked]="ack()" (change)="ack.set($any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="buy-ack" />
          <span>{{ buyNow.ack[0] }}<a class="blue" routerLink="/terms" target="_blank">{{ buyNow.ack[1] }}</a>{{ buyNow.ack[2] }}</span>
        </label>
        @if (msg(); as m) { @if (!m.ok) { <div class="notice bad" role="alert">{{ m.text }}</div> } }
        <button class="btn btn-blue" (click)="buy()" [disabled]="busy() || !ack()" data-testid="buy-confirm">{{ busy() ? w.buying : w.confirm }}</button>
        <button class="btn btn-soft" (click)="buying.set(null)">Cancel</button>
      </tb-modal>
    }

    @if (gate()) {
      <tb-modal [title]="gateWords.title" (closed)="gate.set(false)">
        <p class="muted" style="font-size:17px">{{ gateWords.line }}</p>
        <ul style="margin:0;padding-left:20px;font-weight:600" data-testid="gate-steps">@for (n of missing(); track n) { <li>{{ gateWords.steps[n] }}</li> }</ul>
        <a class="btn btn-blue" routerLink="/join" [queryParams]="{ step: missing()[0], next: '/lot/' + l.id }">Continue</a>
        <button class="btn btn-soft" (click)="gate.set(false)">Not now</button>
      </tb-modal>
    }

    @if (termsOpen()) {
      <tb-modal [title]="bidWords.termsTitle" (closed)="termsOpen.set(false)">
        <p class="muted" style="font-size:16px">{{ bidWords.termsLine }} <a class="blue" routerLink="/terms" target="_blank">Read the Terms ›</a></p>
        <button class="btn btn-blue" (click)="acceptTerms()" [disabled]="busy()">{{ busy() ? 'Saving…' : 'I accept the terms' }}</button>
        <button class="btn btn-soft" (click)="termsOpen.set(false)">Not now</button>
      </tb-modal>
    }
  `,
})
export class BuyBox {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly lot = input.required<CardLot>();
  /** the member's own side of it (null: signed out, or not asked yet) */
  readonly me = input<LotMe | null>(null);
  /** who's signed in (/api/me), for what's left before they can buy */
  readonly member = input<Me | null>(null);
  /** the listing's ways to get it (the API's lot_delivery_choices(), migration 90) */
  readonly choices = input<DeliveryChoice[]>([]);
  readonly changed = output<void>();
  readonly statusChanged = output<string>();

  readonly w = BUY_ONLY;
  readonly buyNow = BUY_NOW;
  readonly bidWords = BID_WORDS;
  readonly gateWords = BID_GATE;
  readonly closedWords = CLOSED_WORDS;
  readonly money = money;
  readonly boughtLine = boughtLine;

  /** what changes as people buy, kept current from the edge */
  readonly live = linkedSignal<CardLot, Live>({
    source: () => this.lot(),
    computation: (l, was) => (was && was.source.id === l.id && olderCopy(l, was.value) ? was.value
      : { status: l.status, ends_at: l.ends_at, quantity: Number(l.quantity) || 1, quantity_sold: Number(l.quantity_sold) || 0, rev: l.rev }),
  });
  private readonly now = signal(Date.now());
  readonly qty = signal(1);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly busy = signal(false);
  readonly gate = signal(false);
  readonly termsOpen = signal(false);
  readonly buying = signal<number | null>(null);
  readonly ack = signal(false);
  /** how they'll get it, chosen as they buy (migration 90) */
  readonly ship = new DeliveryDraft(() => this.choices(), () => this.me()?.combine);

  readonly price = computed(() => Number(this.lot().buy_now_price ?? this.lot().start_price) || 0);
  readonly left = computed(() => Math.max(this.live().quantity - this.live().quantity_sold, 0));
  readonly ended = computed(() => { const v = this.live(); return v.status !== 'live' || this.left() <= 0 || (!!v.ends_at && new Date(v.ends_at).getTime() <= this.now()); });
  readonly available = computed(() => availableLine(this.left()));
  readonly soldCount = computed(() => soldCountLine(this.live().quantity_sold));
  readonly total = computed(() => this.qty() * this.price());
  readonly closes = computed(() => (this.live().ends_at ? closesLine(this.live().ends_at!, this.lot().state) : ''));
  readonly payList = computed(() => paymentLines(this.lot()));
  readonly ways = computed(() => payWays(this.payList(), this.lot().gst_status === 'inc'));
  readonly delivery = computed(() => `${deliveryLines(this.lot()).join('. ')}.`);
  readonly rights = computed(() => consumerRights('market', this.lot().seller_type));
  readonly missing = computed(() => (this.member()?.missing || []).filter((n) => n >= 2 && n <= 4));
  /** how many they've bought from it so far */
  readonly bought = computed(() => (this.me()?.purchases || []).reduce((n, p) => n + (Number(p.quantity) || 0), 0));

  constructor() {
    // never more than are left
    effect(() => { const most = Math.max(this.left(), 1); untracked(() => { if (this.qty() > most) this.qty.set(most); }); });
    let lastStatus = '';
    effect(() => {
      const s = this.live().status;
      if (lastStatus && s !== lastStatus) untracked(() => this.statusChanged.emit(s));
      lastStatus = s;
    });
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = async () => {
        if (document.visibilityState === 'visible') await this.sync();
        this.now.set(Date.now());
        timer = setTimeout(tick, this.live().status === 'live' ? 10_000 : 60_000);
      };
      void tick();
      destroyed.onDestroy(() => clearTimeout(timer));
    });
  }

  /** What's left, from the edge (it keeps the listing a second or two): never from a copy older than the one shown. */
  private async sync() {
    try {
      const next = await firstValueFrom(this.api.get<Partial<Live>>(`/api/lots/${this.lot().id}/live`));
      this.live.update((prev) => (olderCopy(next, prev) ? prev
        : { status: next.status ?? prev.status, ends_at: next.ends_at ?? prev.ends_at, quantity: Number(next.quantity ?? prev.quantity) || 1,
            quantity_sold: Number(next.quantity_sold ?? prev.quantity_sold) || 0, rev: next.rev ?? prev.rev }));
    } catch { /* offline for a moment: keep what we have */ }
  }

  setQty(n: number) { this.qty.set(Math.min(Math.max(Math.round(n) || 1, 1), Math.max(this.left(), 1))); }
  typed(text: string) { const n = Number(String(text).replace(/[^0-9]/g, '')); if (n) this.setQty(n); }

  /** Signed out, not set up, suspended or the Terms have changed: say so (or send them to join) and stop. */
  private needsSetup(): boolean {
    const m = this.member();
    if (!m?.user) { void this.router.navigate(['/join'], { queryParams: { next: `/lot/${this.lot().id}` } }); return true; }
    if (m.profile?.suspended) { this.msg.set({ ok: false, text: BID_WORDS.suspended }); return true; }
    if (this.missing().length) { this.gate.set(true); return true; }
    if (m.profile?.terms_current === false) { this.termsOpen.set(true); return true; }
    return false;
  }

  open() {
    this.msg.set(null);
    if (this.needsSetup()) return;
    if (this.me()?.is_seller) { this.msg.set({ ok: false, text: BUY_ONLY.own }); return; }
    this.ack.set(false);
    this.ship.start(this.me()?.ship_to);
    this.buying.set(this.qty());
  }

  async buy() {
    const quantity = this.buying() ?? 1;
    const problem = this.ship.problem();
    if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<{ invoiceId: string }>('/api/buy-now', { lotId: this.lot().id, quantity, ...this.ship.body() }));
      this.buying.set(null);
      this.changed.emit();
      await this.router.navigate(['/account/invoices', d.invoiceId]);
    } catch (x) {
      if ((x as { status?: number }).status === 409) { this.buying.set(null); this.termsOpen.set(true); return; }
      this.msg.set({ ok: false, text: errorText(x) });
      void this.sync();
    } finally {
      this.busy.set(false);
    }
  }

  async acceptTerms() {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/terms/accept'));
      this.termsOpen.set(false);
      this.msg.set({ ok: true, text: BUY_ONLY.termsThanks });
      this.changed.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
