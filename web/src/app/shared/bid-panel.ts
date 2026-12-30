import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Lot } from '@/lib/types';
import { bidIncrement, money } from '@/lib/format';
import { closesLine } from '@/lib/listingPlans';
import { deliveryLines, paymentLines } from '@/lib/listItem';
import { MARKET_RESERVE_NOTE } from '@/lib/marketplace';
import { consumerRights } from '@/lib/listing';
import {
  BID_GATE, BID_WORDS, BUY_NOW, CLOSED_WORDS, OFFER, SEE_PURCHASE, bidUntilClose, bidWhen, olderCopy, payWays, referredLine, reserveOpen, soldLine, type WatchOfferView,
} from '@/lib/buyWords';
import { BIDDING, bidDone, bidNext, bidTag, type BidDone, type BidSide } from '@/lib/bidding';
import { Api, type CardLot } from '../core/api';
import type { Me } from '../core/session';
import { TROUBLE } from '@/lib/steady';
import { errorText, termsFirst, unanswered } from '../core/errors';
import { Countdown } from './countdown';
import { Modal } from './modal';
import { WatchButton } from './watch-button';
import { DeliveryDraft, DeliveryPick, DeliveryTotal } from './delivery-pick';
import type { CombineWith, DeliveryChoice, ShipTo } from '@/lib/shipping';
import type { FixedAsk, FixedOfferView } from '@/lib/fixedOffers';
import type { MyOffer } from '@/lib/makeOffer';
import { BidAmount, BidDraft } from './bid-amount';
import { BidConfirm } from './bid-confirm';

/** A member's own side of a listing (my_lot_state()). */
export interface LotMe {
  my_max: number | null;
  /** whether that's an auto-bid with more to go than what they've bid in full themselves (migration 154) */
  my_auto?: boolean | null;
  is_leader: boolean | null; is_seller: boolean | null; watched: boolean; remind_hours: number | null;
  favourite_seller: boolean; invoice_id: string | null; last_offer: { amount: number; status: string } | null;
  questions: { question: string; answer: string | null; status: string }[];
  /** a business's offer to the members watching it, for a member who got it (migration 84) */
  watch_offer?: WatchOfferView | null;
  /** what they've bought from a Buy Now only listing, each its own purchase (migration 89) */
  purchases?: { id: string; quantity: number; price: number; created_at: string }[];
  /** the address they last had something sent to, to fill in Buy Now (migration 90) */
  ship_to?: ShipTo | null;
  /** their other purchase from the seller that combined shipping would go with (migration 92) */
  combine?: CombineWith | null;
  /** a seller's Fixed Price Offer sent to them, or whether they can ask the seller for one (migration 131) */
  fixed_offer?: FixedOfferView | null;
  fixed_ask?: FixedAsk | null;
  /** their side of a listing that takes offers, or that they've made one on (migration 150) */
  price_offer?: MyOffer | null;
}
export interface HistoryRow { amount: number; created_at: string; bidder_mask?: string; bidder_tag?: string; is_auto: boolean }

type Live = Pick<Lot, 'status' | 'current_bid' | 'bid_count' | 'ends_at' | 'reserve_met' | 'reserve_near' | 'leader_id' | 'decision_by' | 'winner_id' | 'sold_price' | 'sold_via' | 'buy_now_price' | 'rev'>;
const LIVE_KEYS = ['status', 'current_bid', 'bid_count', 'ends_at', 'reserve_met', 'reserve_near', 'leader_id', 'decision_by', 'winner_id', 'sold_price', 'sold_via', 'buy_now_price', 'rev'] as const;
const pick = (x: Partial<Live>): Partial<Live> => {
  const o: Record<string, unknown> = {};
  for (const k of LIVE_KEYS) if (x[k] !== undefined) o[k] = x[k];
  return o as Partial<Live>;
};
const digits = (s: string) => Number(String(s).replace(/[^0-9]/g, '')) || 0;
/** POST /api/bid (place_bid()): how it went, and the listing exactly as the bid left it. */
export interface BidAnswer extends BidDone { live?: Partial<Live> }

/**
 * A listing's price, bidding, Buy Now and offers, the reference site's way: the price and time left stay current (the edge's
 * one-second copy of the listing, asked every few seconds, faster near the close), a bid or an auto-bid (migration 154) is
 * reviewed before it's placed, and it can be withdrawn until the close. The rules are the database's; the words both websites'
 * (src/lib/buyWords.ts). No buyer fees: the buyer pays the seller directly.
 */
@Component({
  selector: 'tb-bid-panel',
  imports: [RouterLink, Countdown, Modal, WatchButton, BidAmount, BidConfirm, DeliveryPick, DeliveryTotal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let l = lot();
    @let v = live();
    <div class="bidbox" data-testid="bid-panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        @if (!l.has_reserve) { <span class="tag" style="background:var(--panel)">No reserve</span> }
        @else if (v.reserve_met) { <span class="tag" style="background:var(--mint)">Reserve met · will sell</span> }
        @else if (v.reserve_near) { <span class="tag" style="background:var(--lime)" data-testid="reserve-near">Next bid meets reserve</span> }
        @else { <span class="tag" style="background:var(--sun)">Reserve not met</span> }
        @if (!ended() && tag(); as t) { <span class="tag" [style.background]="leading() ? 'var(--mint)' : 'var(--berry)'" data-testid="bid-mine">{{ t }}</span> }
      </div>
      @if (l.has_reserve && !v.reserve_met && !ended()) { <span class="reserve-note" data-testid="reserve-note">{{ reserveNote }}</span> }
      @if (v.status !== 'sold' || shownPrice()) {
      <div class="big2">
        <div><div class="k">{{ v.status === 'sold' ? bidWords.soldFor : v.bid_count ? bidWords.current : bidWords.start }}</div><div class="v" data-testid="bid-price">{{ money(shownPrice()) }}</div></div>
        @if (v.status !== 'sold') { <div><div class="k">Bids</div><div class="v" data-testid="bid-count">{{ v.bid_count || 0 }}</div></div> }
      </div>
      }
      <div class="timeline">
        <!-- how many bids is beside the price until it sells, so it's said here only once it has -->
        @if (v.status === 'sold') { <span>{{ v.bid_count }} {{ v.bid_count === 1 ? 'bid' : 'bids' }}</span> }
        @if (!ended() && v.ends_at) {
          <span class="closes" data-testid="bid-closes">{{ closes() }}</span>
          <tb-countdown style="color:var(--urgent);font-weight:800" [endsAt]="endsAdjusted()" [words]="true" data-testid="bid-left" />
        }
        @if (ended()) { <span><b>Closed</b></span> }
      </div>

      @if (!ended()) {
        @if (buyNow(); as bn) {
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 18px;border-radius:18px;background:var(--lime)">
            <span style="display:flex;flex-direction:column"><span style="font-size:13px;font-weight:700">{{ buyWords.label }}</span><b style="font-size:26px;letter-spacing:-0.03em">{{ money(bn) }}</b></span>
            <button type="button" class="btn btn-dark" style="height:48px;font-size:15px" (click)="openBuy()" data-testid="buy-now">{{ bidWords.buyNow }}</button>
          </div>
        }
        <form (submit)="review($event)" style="display:flex;flex-direction:column;gap:14px" novalidate data-testid="bid-form">
          <tb-bid-amount [draft]="draft" />
          @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="bid-msg">{{ m.text }}</div> }
          <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" data-testid="bid-review">{{ draft.button() }}</button>
          @if (myMax() != null) {
            @if (withdrawing()) {
              <div class="notice" style="display:flex;flex-direction:column;gap:10px" data-testid="withdraw-ask">
                <span>{{ words.withdrawAsk }}</span>
                <span style="display:flex;gap:10px;flex-wrap:wrap">
                  <button type="button" class="btn btn-dark" style="height:42px;font-size:14px" [disabled]="busy()" (click)="withdraw()" data-testid="withdraw-yes">Withdraw it</button>
                  <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" (click)="withdrawing.set(false)">Keep it</button>
                </span>
              </div>
            } @else {
              <button type="button" class="linkbtn" (click)="withdrawing.set(true)" [disabled]="busy()" data-testid="withdraw-bid">Withdraw my bid</button>
            }
          }
          <span class="hint">{{ untilClose() }}</span>
        </form>
        <div class="allin" data-testid="market-pay">
          <div class="tot"><span>{{ payLabel() }}</span><span>{{ money(previewPrice()) }}</span></div>
          <div class="hint" style="margin:0">{{ ways() }}</div>
          <div class="hint" style="margin:0">{{ delivery() }}</div>
        </div>
      } @else if (v.status === 'sold') {
        <div class="soft" [style.background]="mine() ? 'var(--mint)' : 'var(--panel)'">
          <b data-testid="sold-box">{{ soldLine(mine(), v.sold_price) }}</b>
          @if (mine() && me()?.invoice_id) { <a class="btn btn-dark" [routerLink]="['/account/invoices', me()!.invoice_id]" style="height:48px;font-size:15px;align-self:flex-start">{{ seePurchase }}</a> }
        </div>
      } @else if (v.status === 'referred') {
        <div class="soft" style="background:var(--sun)">
          <b>{{ leading() ? closed.referredMine : closed.referred }}</b>
          <span>{{ referredLine(leading(), v.current_bid, v.decision_by) }}</span>
        </div>
      } @else if (v.status === 'offers') {
        <div class="soft" style="background:var(--panel)" data-testid="offer-box">
          <b>{{ offer.title }}</b>
          <span class="muted">{{ offer.line(v.decision_by) }}</span>
          @if (me()?.last_offer; as o) { <span style="font-weight:600">{{ offer.last(o.amount, o.status) }}</span> }
          <form (submit)="sendOffer($event)" style="display:flex;flex-direction:column;gap:12px" novalidate>
            <span class="moneyin" style="background:#FFFFFF"><span class="muted">$</span><input inputmode="numeric" aria-label="Offer amount" [value]="offerAmount()" (input)="offerAmount.set($any($event.target).value)" data-testid="offer-amount" /></span>
            <span class="hint">{{ rights() }}</span>
            @if (offerAsk()) {
              <div class="notice" style="display:flex;flex-direction:column;gap:10px">
                <span>{{ offer.ask(digits(offerAmount())) }}</span>
                <span style="display:flex;gap:10px;flex-wrap:wrap">
                  <button class="btn btn-blue" style="height:42px;font-size:14px" [disabled]="busy()" data-testid="offer-send">{{ busy() ? 'Sending…' : offer.send }}</button>
                  <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" (click)="offerAsk.set(false)">Change it</button>
                </span>
              </div>
            } @else {
              <button class="btn btn-blue" [disabled]="busy()" data-testid="offer-review">{{ offer.send }}</button>
            }
            @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status">{{ m.text }}</div> }
          </form>
        </div>
      } @else if (v.status === 'passed') {
        <div class="soft" [style.background]="relist() ? 'var(--sun)' : 'var(--panel)'" data-testid="passed-in">
          <b>{{ closed.passed }}</b>
          <span class="muted">{{ v.bid_count ? closed.passedBids : closed.passedNone }}</span>
          @if (relist(); as r) {
            <span style="font-weight:700" data-testid="relisted">{{ closed.relisted }}</span>
            <a class="btn btn-dark" [routerLink]="['/lot', r.id]" style="height:48px;font-size:15px;align-self:flex-start">{{ closed.seeNew }}</a>
          }
        </div>
      } @else if (v.status === 'cancelled') {
        <div class="soft" style="background:var(--panel)" data-testid="withdrawn-box"><b>{{ closed.withdrawn[0] }}</b><span class="muted">{{ closed.withdrawn[1] }}</span></div>
      } @else if (v.status === 'live') {
        <div class="soft" style="background:var(--panel)"><b>{{ closed.working[0] }}</b><span class="muted">{{ closed.working[1] }}</span></div>
      } @else {
        <div class="soft" style="background:var(--panel)"><b>{{ closed.ended[0] }}</b><span class="muted">{{ closed.ended[1] }}</span></div>
      }

      <tb-watch-button [lotId]="l.id" [title]="l.title" [watched]="!!me()?.watched" variant="button" (changed)="changed.emit()" />
    </div>

    <div class="soft">
      <b style="font-size:17px;margin-bottom:8px">Bid history</b>
      <div class="hist" data-testid="bid-history">
        @if (!hist().length) { <span class="muted">{{ words.noBids }}</span> }
        @for (h of hist(); track $index) {
          <div>
            <span><span class="blurname" aria-hidden="true">{{ h.bidder_mask || h.bidder_tag }}</span><span class="sr-only">Bidder (name hidden)</span>@if (h.is_auto) {<span class="muted" style="font-size:13px"> · auto</span>}</span>
            <b>{{ money(h.amount) }}</b>
            <span class="muted" style="text-align:right">{{ time(h.created_at) }}</span>
          </div>
        }
      </div>
      <span class="hint">{{ words.history }}</span>
    </div>

    @if (confirming()) {
      <tb-bid-confirm [title]="l.title" [sellerType]="l.seller_type" [typed]="draft.typed()" [auto]="draft.auto()" [side]="side()" [busy]="busy()" (place)="placeBid()" (makeAuto)="draft.pick(true)" (closed)="unconfirm()" />
    }

    @if (buying(); as bn) {
      <tb-modal [title]="buyWords.title(bn)" (closed)="buying.set(null)">
        <p class="muted">{{ buyWords.lead(l.title) }}</p>
        <p class="hint" style="margin:0" data-testid="rights-outright">{{ rights() }} <a class="blue" routerLink="/terms" fragment="m-rights" target="_blank">Your rights ›</a></p>
        @if (choices().length) { <tb-delivery-pick [choices]="choices()" [combine]="me()?.combine" [(key)]="ship.key" [(address)]="ship.address" /> }
        <div class="allin" style="border:0;padding:0" data-testid="buynow-market">
          <tb-delivery-total [price]="bn" [choice]="ship.chosen()" [pay]="buyWords.pay" />
          <div class="hint" style="margin:0">{{ buyWords.note(payList()) }}</div>
        </div>
        <label style="display:flex;gap:12px;align-items:flex-start;font-size:14px">
          <input type="checkbox" [checked]="ack()" (change)="ack.set($any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="buy-ack" />
          <span>{{ buyWords.ack[0] }}<a class="blue" routerLink="/terms" target="_blank">{{ buyWords.ack[1] }}</a>{{ buyWords.ack[2] }}</span>
        </label>
        @if (msg(); as m) { @if (!m.ok) { <div class="notice bad" role="alert">{{ m.text }}</div> } }
        <button class="btn btn-blue" (click)="buy()" [disabled]="busy() || !ack()" data-testid="buy-confirm">{{ busy() ? 'Buying…' : 'Confirm purchase' }}</button>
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
      <tb-modal [title]="words.termsTitle" (closed)="termsOpen.set(false)">
        <p class="muted" style="font-size:16px">{{ words.termsLine }} <a class="blue" routerLink="/terms" target="_blank">Read the Terms ›</a></p>
        <button class="btn btn-blue" (click)="acceptTerms()" [disabled]="busy()">{{ busy() ? 'Saving…' : 'I accept the terms' }}</button>
        <button class="btn btn-soft" (click)="termsOpen.set(false)">Not now</button>
      </tb-modal>
    }
  `,
})
export class BidPanel {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly lot = input.required<CardLot>();
  readonly history = input<HistoryRow[]>([]);
  /** the member's own side of it (null: signed out, or not asked yet) */
  readonly me = input<LotMe | null>(null);
  /** who's signed in (/api/me), for what's left before they can bid */
  readonly member = input<Me | null>(null);
  /** the listing's ways to get it (the API's lot_delivery_choices(), migration 90) */
  readonly choices = input<DeliveryChoice[]>([]);
  /** the listing was relisted: the new one */
  readonly relist = input<{ id: number } | null>(null);
  /** something of the member's changed (a bid, a watch): their side of it is asked for again */
  readonly changed = output<void>();
  /** the listing closed, sold or changed state: the page reads it again */
  readonly statusChanged = output<string>();

  readonly words = BID_WORDS;
  readonly gateWords = BID_GATE;
  readonly buyWords = BUY_NOW;
  readonly bidWords = BID_WORDS;
  readonly offer = OFFER;
  readonly closed = CLOSED_WORDS;
  readonly reserveNote = MARKET_RESERVE_NOTE;
  readonly seePurchase = SEE_PURCHASE;
  readonly money = money;
  readonly digits = digits;
  readonly soldLine = soldLine;
  readonly referredLine = referredLine;

  /** the listing's changing parts, kept current from the edge */
  readonly live = linkedSignal<Lot, Live>({
    source: () => this.lot(),
    computation: (lot, was) => (was && was.source.id === lot.id && olderCopy(lot, was.value) ? was.value : (pick(lot) as Live)),
  });
  readonly hist = linkedSignal<HistoryRow[]>(() => this.history());
  private readonly skew = signal(0);
  private readonly now = signal(Date.now());
  private readonly zone = signal('Australia/Brisbane');
  readonly offerAmount = signal('');
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly busy = signal(false);
  readonly gate = signal(false);
  readonly termsOpen = signal(false);
  readonly confirming = signal(false);
  readonly buying = signal<number | null>(null);
  /** how they'll get it, chosen as they buy (migration 90) */
  readonly ship = new DeliveryDraft(() => this.choices(), () => this.me()?.combine);
  readonly withdrawing = signal(false);
  readonly offerAsk = signal(false);
  readonly ack = signal(false);
  /** the most the member's bid (or will: an auto-bid) and whether they lead: from their side of it, then from their own bids */
  readonly myMax = linkedSignal<number | null>(() => this.me()?.my_max ?? null);
  /** a bid that was sent and never answered, and their side of the listing as it was then */
  private readonly unheard = signal<{ max: number; before: LotMe | null } | null>(null);
  private readonly myAuto = linkedSignal<boolean>(() => !!this.me()?.my_auto);
  private readonly leaderIsMe = linkedSignal<boolean | null>(() => { this.lot(); return null; });

  /** the listing as it is now with their side of it, and what they're putting in the box */
  readonly side = computed<BidSide>(() => {
    const v = this.live();
    return { bid: Number(v.current_bid) || 0, bids: v.bid_count, start: Number(this.lot().start_price) || 0, reserve: this.reserve(), buyNow: this.buyNow(),
      leading: this.leading(), max: this.myMax(), auto: this.myAuto() };
  });
  readonly draft = new BidDraft(() => this.side());
  readonly tag = computed(() => bidTag(this.side()));
  /** what winning costs, worded as the confirming step words it (the amount said once, beside it) */
  readonly payLabel = computed(() => (this.draft.auto() ? BIDDING.payAuto : BIDDING.pay));
  readonly previewPrice = computed(() => this.draft.typed() || bidNext(this.side()));
  readonly endsMs = computed(() => (this.live().ends_at ? new Date(this.live().ends_at!).getTime() - this.skew() : 0));
  readonly endsAdjusted = computed(() => (this.live().ends_at ? new Date(this.endsMs()).toISOString() : null));
  readonly ended = computed(() => this.live().status !== 'live' || (this.live().ends_at ? this.endsMs() <= this.now() : false));
  readonly leading = computed(() => {
    const mine = this.leaderIsMe();
    if (mine !== null) return mine;
    const uid = this.member()?.user?.id;
    return !!uid && this.live().leader_id === uid;
  });
  readonly mine = computed(() => { const uid = this.member()?.user?.id; return (!!uid && this.live().winner_id === uid) || !!this.me()?.invoice_id; });
  readonly shownPrice = computed(() => { const v = this.live(); return v.status === 'sold' ? Number(v.sold_price) || 0 : Math.max(Number(v.current_bid) || 0, v.bid_count ? 0 : Number(this.lot().start_price) || 0); });
  readonly buyNow = computed(() => { const v = this.live(); const bn = Number(v.buy_now_price) || 0; return bn && Number(v.current_bid) < bn ? bn : null; });
  readonly closes = computed(() => (this.live().ends_at ? closesLine(this.live().ends_at!, this.lot().state) : ''));
  /** the reserve still to meet: a maximum goes in in full below it, or at it (migration 152) */
  readonly reserve = computed(() => reserveOpen({ has_reserve: this.lot().has_reserve, reserve_met: this.live().reserve_met }));
  readonly untilClose = computed(() => bidUntilClose(!!this.lot().has_reserve));
  readonly payList = computed(() => paymentLines(this.lot()));
  readonly ways = computed(() => payWays(this.payList(), this.lot().gst_status === 'inc'));
  readonly delivery = computed(() => `${deliveryLines(this.lot()).join('. ')}.`);
  readonly rights = computed(() => consumerRights('market', this.lot().seller_type));
  /** the steps of joining still to do before bidding (the marketplace's: details, mobile, authenticated) */
  readonly missing = computed(() => (this.member()?.missing || []).filter((n) => n >= 2 && n <= 4));

  constructor() {
    effect(() => {
      const o = this.me()?.last_offer;
      const base = o?.amount || Number(this.live().current_bid) || 0;
      untracked(() => { if (!this.offerAmount()) this.offerAmount.set(String(base + bidIncrement(base))); });
    });
    // a bid we never heard back about: their side of it has been read again, and says
    effect(() => {
      const me = this.me(), sent = this.unheard();
      if (!sent || me === sent.before) return;
      const isIn = Number(me?.my_max ?? 0) === sent.max;
      untracked(() => {
        this.unheard.set(null);
        if (isIn) this.draft.reset();
        this.msg.set({ ok: isIn, text: isIn ? TROUBLE.bidIn : TROUBLE.bidOut });
      });
    });
    // the bid history again when the count changes (the edge keeps it two seconds)
    let lastCount = -1;
    effect(() => {
      const n = this.live().bid_count;
      if (lastCount === -1) { lastCount = n; return; }
      if (n === lastCount) return;
      lastCount = n;
      setTimeout(() => void this.loadHistory(), 600);
    });
    // a change of state (closed, sold, referred): the page reads the listing again
    let lastStatus = '';
    effect(() => {
      const s = this.live().status;
      if (lastStatus && s !== lastStatus) untracked(() => this.statusChanged.emit(s));
      lastStatus = s;
    });
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      this.zone.set(Intl.DateTimeFormat().resolvedOptions().timeZone || this.zone());
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = async () => {
        if (document.visibilityState === 'visible') await this.sync();
        this.now.set(Date.now());
        const left = this.endsMs() - Date.now();
        timer = setTimeout(tick, this.live().status === 'live' ? (left < 120_000 ? 2_000 : 5_000) : 30_000);
      };
      void tick();
      const onVis = () => { if (document.visibilityState === 'visible') void this.sync(); };
      document.addEventListener('visibilitychange', onVis);
      destroyed.onDestroy(() => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); });
    });
  }

  /** The listing's changing parts from the edge (it keeps them a second or two). */
  private async sync() {
    try {
      const next = await firstValueFrom(this.api.poll<Partial<Live> & { server_time?: string }>(`/api/lots/${this.lot().id}/live`));
      this.apply(next);
    } catch { /* offline for a moment: keep what we have */ }
  }

  private apply(next: Partial<Live> & { server_time?: string }) {
    if (next.server_time) this.skew.set(new Date(next.server_time).getTime() - Date.now());
    // a copy from before the one shown never takes the price back, or who leads
    if (olderCopy(next, this.live())) return;
    this.live.update((prev) => ({ ...prev, ...pick(next) }));
    if (next.leader_id !== undefined) this.leaderIsMe.set(null);
  }

  private async loadHistory() {
    try { this.hist.set(await firstValueFrom(this.api.extra<HistoryRow[]>(`/api/lots/${this.lot().id}/history`))); } catch { /* next time */ }
  }

  /** When a bid was made, on this browser's clock (Brisbane's until the page is in one). */
  time(iso: string) {
    return bidWhen(iso, this.zone(), this.now());
  }

  /** Signed out, not set up, suspended or the Terms have changed: say so (or send them to join) and stop. */
  private needsSetup(): boolean {
    const m = this.member();
    if (!m?.user) { void this.router.navigate(['/join'], { queryParams: { next: `/lot/${this.lot().id}` } }); return true; }
    if (m.profile?.suspended) { this.msg.set({ ok: false, text: BID_WORDS.suspended }); return true; }
    if (this.missing().length) { this.gate.set(true); return true; }
    if (m.profile?.terms_current === false) { this.termsOpen.set(true); return true; }
    return false;
  }

  review(e: Event) {
    e.preventDefault();
    this.msg.set(null);
    this.unheard.set(null);
    if (this.needsSetup()) return;
    if (this.me()?.is_seller) { this.msg.set({ ok: false, text: BID_WORDS.own }); return; }
    const why = this.draft.review();
    if (why) { this.msg.set({ ok: false, text: why }); return; }
    this.confirming.set(true);
  }
  unconfirm() {
    this.confirming.set(false);
    this.draft.back();
  }

  async placeBid() {
    const max = this.draft.typed(), auto = this.draft.auto();
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<BidAnswer>('/api/bid', { lotId: this.lot().id, max, auto }));
      this.confirming.set(false);
      this.myMax.set(max);
      this.myAuto.set(auto);
      if (d.live) this.apply(d.live);
      this.leaderIsMe.set(d.status === 'leading');
      this.draft.reset();
      this.msg.set(bidDone({ ...d, current_bid: Number(d.current_bid), max, auto }));
      this.changed.emit();
      void this.sync();
    } catch (x) {
      this.unconfirm();
      if (termsFirst(x)) { this.termsOpen.set(true); return; }
      this.msg.set({ ok: false, text: errorText(x) });
      // never heard: their side's asked for until it comes, and says if it's in
      if (unanswered(x)) { this.unheard.set({ max, before: this.me() }); this.changed.emit(); }
      void this.sync();
    } finally {
      this.busy.set(false);
    }
  }

  async withdraw() {
    this.busy.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.request<{ live?: Partial<Live> }>('DELETE', '/api/bid', { lotId: this.lot().id }));
      if (d?.live) this.apply(d.live);
      this.myMax.set(null);
      this.leaderIsMe.set(false);
      this.withdrawing.set(false);
      this.msg.set({ ok: true, text: BID_WORDS.withdrawn });
      this.changed.emit();
      void this.sync();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  async acceptTerms() {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/terms/accept'));
      this.termsOpen.set(false);
      this.msg.set({ ok: true, text: BID_WORDS.termsThanks });
      this.changed.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  openBuy() {
    this.msg.set(null);
    if (this.needsSetup()) return;
    if (this.me()?.is_seller) { this.msg.set({ ok: false, text: BID_WORDS.own }); return; }
    this.ack.set(false);
    this.ship.start(this.me()?.ship_to);
    this.buying.set(this.buyNow());
  }

  async buy() {
    const problem = this.ship.problem();
    if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    try {
      const d = await firstValueFrom(this.api.post<{ invoiceId: string }>('/api/buy-now', { lotId: this.lot().id, ...this.ship.body() }));
      this.buying.set(null);
      this.changed.emit();
      await this.router.navigate(['/account/invoices', d.invoiceId]);
    } catch (x) {
      if (termsFirst(x)) { this.buying.set(null); this.termsOpen.set(true); return; }
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  async sendOffer(e: Event) {
    e.preventDefault();
    this.msg.set(null);
    if (this.needsSetup()) return;
    const amount = digits(this.offerAmount());
    if (!amount) { this.msg.set({ ok: false, text: 'Enter an amount.' }); return; }
    if (!this.offerAsk()) { this.offerAsk.set(true); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/offer', { lotId: this.lot().id, amount }));
      this.offerAsk.set(false);
      this.msg.set({ ok: true, text: OFFER.sent });
      this.changed.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
