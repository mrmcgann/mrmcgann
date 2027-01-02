import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Lot } from '@/lib/types';
import { ASKING_WORDS, SEE_PURCHASE, SOLD_BY_OFFER, WATCH_OFFER, saleLines, soldLine, watchOfferLines } from '@/lib/buyWords';
import { PRICE_WAYS, askingView } from '@/lib/priceWays';
import { ENQUIRY_KINDS, ENQUIRY_WORDS, enquiryDay, enquiryTime, tradeProblem, zoneCity, type EnquiryForms, type EnquiryKind } from '@/lib/enquiries';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { errorText } from '../core/errors';
import { WatchButton } from './watch-button';
import { ReportButton } from './report-button';
import type { LotMe } from './bid-panel';

/**
 * An asking-price listing's box (migration 64), the reference site's way: its price (plus GST with the full price beside it,
 * just as big, or on application: migration 164), and the seller's contact instead of a bid box. Their number shows only to a signed-in member who asks for it (never in the page, which the edge keeps for
 * everyone), and "Email the seller" sends the message, the member's name and email to the seller, who replies direct.
 * A business with a store on show can take viewing requests at a day and time it offers, and trade-ins (migration 79):
 * the email is then about one of those, or its finance while the listing shows a finance offer (migration 163). The member can send their checked mobile and get a copy; the listing goes on
 * their watchlist. The words are both websites' (ASKING_WORDS in src/lib/buyWords.ts, ENQUIRY_WORDS in enquiries.ts).
 */
@Component({
  selector: 'tb-asking-box',
  imports: [RouterLink, WatchButton, ReportButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let l = lot();
    <div class="bidbox" data-testid="asking-box">
      @let ask = price();
      <div class="big2" style="grid-template-columns:minmax(0,1fr)">
        <div>
          @if (!ask.poa) { <div class="k">{{ w.label }}</div> }
          <div class="v" [style.font-size]="ask.poa ? '30px' : null" data-testid="asking-price">{{ ask.price }}</div>
          <!-- the whole of it, just as big, wherever the price before GST is (the Australian Consumer Law, s 48) -->
          @if (ask.full; as full) {
            <div class="k" style="margin-top:10px">{{ ways.includingLabel }}</div>
            <div class="v" data-testid="asking-full">{{ full }}</div>
          }
          @if (ask.poa) { <div class="muted" style="font-size:15px;margin-top:4px" data-testid="asking-poa">{{ ways.poaLead }}</div> }
          @if (l.near_offer && !ask.poa) { <div class="muted" style="font-size:15px;font-weight:600" data-testid="asking-near">{{ w.nearOffer }}</div> }
          @if (sale(); as s) {
            <div class="sale-line" data-testid="asking-was"><span class="was-price">{{ s.was }}</span>@if (s.off) {<span class="tag" style="background:var(--sun)">{{ s.off }}</span>}</div>
          }
        </div>
      </div>
      @if (listed() || sale()) {
        <div class="timeline">@if (listed()) {<span>{{ listed() }}</span>}@if (sale(); as s) {<span data-testid="asking-sale-ends">{{ s.ends }}</span>}</div>
      }
      @if (offer(); as o) {
        <div class="soft" style="background:var(--mint);gap:4px" role="region" [attr.aria-label]="o.title" data-testid="watch-offer">
          <h3 class="boxh" style="font-size:17px">{{ o.title }}</h3>
          @if (o.price) {
            <span class="k" style="margin-top:4px">{{ wo.price }}</span>
            <span style="font-size:26px;font-weight:800;letter-spacing:-0.02em" data-testid="watch-offer-price">{{ o.price }}</span>
            @if (o.off) { <span style="font-weight:600">{{ o.off }}</span> }
          } @else {
            <span class="k" style="margin-top:4px">{{ o.extraLabel }}</span>
            <span style="font-size:17px;font-weight:700;overflow-wrap:anywhere" data-testid="watch-offer-extra">{{ o.extra }}</span>
          }
          <span style="font-size:14px;margin-top:4px">{{ o.ends }}</span>
          <span style="font-size:13px;color:var(--ink2)">{{ wo.note }}</span>
          <button type="button" class="btn btn-dark" style="height:44px;margin-top:8px;align-self:flex-start" (click)="askAbout(o.ask)" data-testid="watch-offer-ask">{{ wo.ask }}</button>
        </div>
      }
      @if (l.status === 'sold') {
        <!-- its seller accepted an offer (migration 150): what it sold for stays between them -->
        <div class="soft" [style.background]="me()?.invoice_id ? 'var(--mint)' : 'var(--panel)'" data-testid="asking-sold">
          @if (me()?.invoice_id; as inv) {
            <b>{{ soldLine(true, null) }}</b>
            <a class="btn btn-dark" style="height:48px;font-size:15px;align-self:flex-start" [routerLink]="['/account/invoices', inv]" data-testid="asking-purchase">{{ seePurchase }}</a>
          } @else {
            <b>{{ sold.title }}</b><span class="muted">{{ sold.line }}</span>
          }
        </div>
      } @else if (l.status !== 'live') {
        <div class="soft" style="background:var(--panel)"><b>{{ w.closed }}</b></div>
      } @else if (me()?.is_seller) {
        <div class="notice ok" data-testid="asking-own">{{ w.own }}</div>
      } @else {
        <div style="display:flex;flex-direction:column;gap:12px" data-testid="asking-contact">
          <h3 class="boxh" style="font-size:17px">{{ w.contact }}</h3>
          @if (ask.poa) { <button type="button" class="btn btn-dark" (click)="askAbout(ways.poaAskText)" data-testid="asking-ask-price">{{ ways.poaAsk }}</button> }
          @if (l.show_phone !== false) {
            <div style="display:flex;flex-direction:column;gap:6px">
              @if (phone(); as p) {
                <a class="btn btn-blue" [href]="'tel:' + p.tel" data-testid="asking-phone">{{ p.phone }}</a>
              } @else {
                <button type="button" class="btn btn-blue" (click)="showPhone()" [disabled]="phoneBusy()" data-testid="asking-show-phone">{{ phoneBusy() ? '…' : signedIn() ? w.phone : w.phoneSignIn }}</button>
              }
              <span class="hint" style="margin:0">{{ w.phoneNote }}</span>
              @if (phoneError()) { <div class="notice bad" role="alert">{{ phoneError() }}</div> }
            </div>
          } @else {
            <span class="muted" style="font-size:15px">{{ w.emailOnly }}</span>
          }
          <form (submit)="send($event)" style="display:flex;flex-direction:column;gap:10px" novalidate data-testid="asking-email">
            @if (kinds().length > 1) {
              <div class="segfull" role="radiogroup" [attr.aria-label]="e.about" [style.grid-template-columns]="'repeat(' + (kinds().length > 3 ? 2 : kinds().length) + ',minmax(0,1fr))'" data-testid="enquiry-kinds">
                @for (k of kinds(); track k[0]) {
                  <button type="button" role="radio" [attr.aria-checked]="kind() === k[0]" [class.on]="kind() === k[0]" (click)="pick(k[0])"
                    style="height:auto;min-height:46px;padding:6px;font-size:14px;line-height:1.15" [attr.data-testid]="'enquiry-' + k[0]">{{ k[1] }}</button>
                }
              </div>
            }
            @if (kind() === 'viewing') {
              @if (forms()?.note; as note) { <div class="soft" style="padding:12px 14px;font-size:14px;gap:0" data-testid="enquiry-note">{{ note }}</div> }
              <span class="hint" style="margin:0">{{ e.viewingLead }}</span>
              @if (days().length) {
                <div style="display:flex;flex-direction:column;gap:10px">
                  <label class="field"><span>{{ e.day }}</span>
                    <select class="input" (change)="pickDay($any($event.target).value)" data-testid="enquiry-day">
                      @for (d of days(); track d.day) { <option [value]="d.day" [selected]="d.day === day()">{{ dayLabel(d.day) }}</option> }
                    </select>
                  </label>
                  <label class="field"><span>{{ e.time }}</span>
                    <select class="input" (change)="time.set($any($event.target).value)" data-testid="enquiry-time">
                      @for (t of times(); track t) { <option [value]="t" [selected]="t === time()">{{ timeLabel(t) }}</option> }
                    </select>
                  </label>
                </div>
                <span class="hint" style="margin:0">{{ zoneLine() }}</span>
              } @else {
                <div class="notice" data-testid="enquiry-no-times">{{ e.noTimes }}</div>
              }
            } @else if (kind() === 'trade_in') {
              <span class="hint" style="margin:0">{{ e.tradeLead }}</span>
              <div style="display:grid;grid-template-columns:96px minmax(0,1fr);gap:10px">
                <label class="field"><span>{{ e.year }}</span><input #tradeYear class="input" inputmode="numeric" maxlength="4" autocomplete="off" [value]="trade().year" (input)="setTrade('year', $any($event.target).value)" data-testid="trade-year" /></label>
                <label class="field"><span>{{ e.make }}</span><input class="input" maxlength="40" autocomplete="off" [value]="trade().make" (input)="setTrade('make', $any($event.target).value)" data-testid="trade-make" /></label>
              </div>
              <label class="field"><span>{{ e.model }}</span><input class="input" maxlength="60" autocomplete="off" [value]="trade().model" (input)="setTrade('model', $any($event.target).value)" data-testid="trade-model" /></label>
              <div class="row2" style="gap:10px">
                <label class="field"><span>{{ e.km }}</span><input class="input" inputmode="numeric" maxlength="9" autocomplete="off" [value]="trade().km" (input)="setTrade('km', $any($event.target).value)" data-testid="trade-km" /></label>
                <label class="field"><span>{{ e.rego }}</span><input class="input" maxlength="10" autocomplete="off" [value]="trade().rego" (input)="setTrade('rego', $any($event.target).value)" data-testid="trade-rego" /></label>
              </div>
            }
            @if (kind() === 'finance') { <span class="hint" style="margin:0" data-testid="enquiry-finance-lead">{{ e.financeLead }}</span> }
            <label class="field"><span>{{ kind() === 'general' ? w.email : e.more }}</span>
              <textarea #message class="input" [value]="text()" (input)="text.set($any($event.target).value)" maxlength="2000" [placeholder]="kind() !== 'general' ? '' : ask.poa ? ways.poaHint : w.emailHint" [style.min-height]="kind() === 'general' ? '110px' : '72px'" data-testid="asking-message"></textarea>
              <span class="hint">{{ w.emailLead }}</span>
            </label>
            @if (signedIn() && mobile(); as m) {
              <label class="checkrow" style="font-size:14px"><input type="checkbox" [checked]="sendPhone()" (change)="sendPhone.set($any($event.target).checked)" data-testid="enquiry-phone" />{{ phoneLine(m) }}</label>
            }
            @if (signedIn()) {
              <label class="checkrow" style="font-size:14px"><input type="checkbox" [checked]="copy()" (change)="copy.set($any($event.target).checked)" data-testid="enquiry-copy" />{{ e.copy }}</label>
            }
            @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" [attr.role]="m.ok ? 'status' : 'alert'" data-testid="asking-sent">{{ m.text }}</div> }
            <button class="btn btn-dark" style="height:48px" [disabled]="busy() || (signedIn() && !ready())" data-testid="asking-send">
              {{ busy() ? 'Sending…' : signedIn() ? sendLabel() : w.emailSignIn }}
            </button>
          </form>
        </div>
      }
      <tb-watch-button [lotId]="l.id" [title]="l.title" [watched]="me()?.watched ?? false" variant="button" (changed)="changed.emit()" />
    </div>
    <!-- what goes with its price: its business's special offer (migration 163) -->
    <ng-content />
    <div class="soft" style="gap:6px" data-testid="asking-safe">
      <h3 class="boxh">{{ w.safeTitle }}</h3>
      <span class="muted" style="font-size:14px">{{ w.buying }}</span>
      <ul class="mlot-list" style="font-size:14px;margin:4px 0 0">@for (s of w.safety; track s) { <li>{{ s }}</li> }</ul>
      <tb-report-button [lotId]="l.id" />
    </div>
  `,
})
export class AskingBox {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly lot = input.required<Lot>();
  readonly me = input<LotMe | null>(null);
  /** "Listed 3 days ago", worked out once by the page */
  readonly listed = input('');
  /** a business's forms (its store's, while it's on show): viewing requests and trade-ins */
  readonly forms = input<EnquiryForms | null>(null);
  /** whether the listing shows its business's finance offer, so it can be asked about (migration 163) */
  readonly finance = input(false);
  readonly changed = output<void>();
  /** a store's sale (migration 67): the price it was for the 28 days before, how much off, and when the sale ends */
  readonly sale = computed(() => (this.lot().status === 'live' ? saleLines(this.lot()) : null));
  readonly w = ASKING_WORDS;
  readonly sold = SOLD_BY_OFFER;
  readonly soldLine = soldLine;
  readonly seePurchase = SEE_PURCHASE;
  readonly wo = WATCH_OFFER;
  readonly e = ENQUIRY_WORDS;
  /** the business's offer to the members watching it, for a member who got it, while the listing's live (migration 84) */
  readonly offer = computed(() => {
    const o = this.me()?.watch_offer;
    return o && this.lot().status === 'live' && !this.me()?.is_seller ? watchOfferLines(o) : null;
  });
  private readonly message = viewChild<ElementRef<HTMLTextAreaElement>>('message');
  private readonly tradeYear = viewChild<ElementRef<HTMLInputElement>>('tradeYear');
  private readonly injector = inject(Injector);
  /** how its price shows: in full, plus GST with the full price too, or on application */
  readonly price = computed(() => askingView(this.lot()));
  readonly ways = PRICE_WAYS;
  readonly dayLabel = enquiryDay;
  readonly timeLabel = enquiryTime;
  readonly phone = signal<{ phone: string; tel: string } | null>(null);
  readonly phoneBusy = signal(false);
  readonly phoneError = signal('');
  readonly text = signal('');
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly kind = signal<EnquiryKind>('general');
  readonly day = signal('');
  readonly time = signal('');
  readonly trade = signal({ year: '', make: '', model: '', km: '', rego: '' });
  readonly sendPhone = signal(false);
  readonly copy = signal(false);

  /** the kinds this listing takes: an email always, a viewing and a trade-in when the business has them on, and finance while
   *  its offer shows */
  readonly kinds = computed(() => {
    const f = this.forms();
    return ENQUIRY_KINDS.filter(([k]) => k === 'general' || (k === 'viewing' && !!f?.viewing) || (k === 'trade_in' && !!f?.trade_in) || (k === 'finance' && this.finance()));
  });
  readonly days = computed(() => this.forms()?.days ?? []);
  readonly times = computed(() => this.days().find((d) => d.day === this.day())?.times ?? []);
  readonly zoneLine = computed(() => this.e.zone.replace('{city}', zoneCity(this.forms()?.state)));
  /** the member's checked mobile, to send if they choose */
  readonly mobile = computed(() => {
    const p = this.session.profile();
    const m = String(p?.mobile ?? '');
    return p?.mobile_verified && m ? m.replace(/^(04\d{2})(\d{3})(\d{3})$/, '$1 $2 $3') : '';
  });
  readonly ready = computed(() => {
    if (this.kind() === 'viewing') return !!this.day() && !!this.time();
    if (this.kind() === 'trade_in') return tradeProblem(this.trade()) === null;
    if (this.kind() === 'finance') return true;
    return this.text().trim().length >= 10;
  });
  readonly sendLabel = computed(() => (this.kind() === 'viewing' ? this.e.sendViewing : this.kind() === 'trade_in' ? this.e.sendTrade : this.kind() === 'finance' ? this.e.sendFinance : this.w.send));

  signedIn() { return this.session.hasCookie(); }

  phoneLine(m: string) { return this.e.phone.replace('{mobile}', m); }

  /** "Ask about this offer": an email about it, ready to send. */
  askAbout(text: string) {
    this.pick('general');
    this.text.set(text);
    this.bring(this.message()?.nativeElement);
  }

  /** A business's service on its listing (migration 107): its trade-in form when it takes them, else an email asking
   *  about it, ready to send. */
  askService(key: string, text: string) {
    if (key === 'trade_ins' && this.kinds().some(([k]) => k === 'trade_in')) {
      this.pick('trade_in');
      afterNextRender(() => this.bring(this.tradeYear()?.nativeElement), { injector: this.injector });
      return;
    }
    if (key === 'finance' && this.finance()) { this.askFinance(); return; }
    this.askAbout(text);
  }

  /** "Ask about finance", while the listing shows a finance offer: the enquiry that goes to the business as one. */
  askFinance() {
    this.pick('finance');
    afterNextRender(() => this.bring(this.message()?.nativeElement), { injector: this.injector });
  }

  /** The member taken to where they write, without a jump for anyone whose device asks for less motion. */
  private bring(el: HTMLElement | undefined) {
    if (!el) return;
    el.focus({ preventScroll: true });
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  }

  pick(k: EnquiryKind) {
    this.kind.set(k);
    this.msg.set(null);
    if (k === 'viewing' && !this.day() && this.days().length) this.pickDay(this.days()[0].day);
  }

  pickDay(day: string) {
    this.day.set(day);
    const times = this.days().find((d) => d.day === day)?.times ?? [];
    if (!times.includes(this.time())) this.time.set(times[0] ?? '');
  }

  setTrade(key: 'year' | 'make' | 'model' | 'km' | 'rego', value: string) {
    this.trade.update((t) => ({ ...t, [key]: value }));
  }

  private signIn() {
    return this.router.navigate(['/signin'], { queryParams: { next: `/lot/${this.lot().id}` }, fragment: 'bid' });
  }

  async showPhone() {
    if (!this.signedIn()) { await this.signIn(); return; }
    this.phoneBusy.set(true);
    this.phoneError.set('');
    try {
      const d = await firstValueFrom(this.api.get<{ phone: string; tel: string }>(`/api/lots/${this.lot().id}/phone`));
      this.phone.set({ phone: String(d.phone), tel: String(d.tel || '') });
    } catch (x) {
      if ((x as { status?: number }).status === 401) { await this.signIn(); return; }
      this.phoneError.set(errorText(x));
    } finally {
      this.phoneBusy.set(false);
    }
  }

  async send(e: Event) {
    e.preventDefault();
    if (!this.signedIn()) { await this.signIn(); return; }
    const kind = this.kind();
    if (kind === 'trade_in') {
      const problem = tradeProblem(this.trade());
      if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    }
    this.busy.set(true);
    this.msg.set(null);
    try {
      const t = this.trade();
      const body = {
        message: this.text(), kind, phone: this.sendPhone() && !!this.mobile(), copy: this.copy(),
        ...(kind === 'viewing' ? { viewing: { day: this.day(), time: this.time() } } : {}),
        ...(kind === 'trade_in' ? { trade: { year: t.year.trim(), make: t.make.trim(), model: t.model.trim(), km: t.km.replace(/[,\s]/g, ''), rego: t.rego.trim() } } : {}),
      };
      const d = await firstValueFrom(this.api.post<{ ok: boolean; watched?: boolean }>(`/api/lots/${this.lot().id}/enquiry`, body));
      const said = kind === 'viewing' ? this.e.sentViewing : kind === 'trade_in' ? this.e.sentTrade : kind === 'finance' ? this.e.sentFinance : ASKING_WORDS.sent;
      this.msg.set({ ok: true, text: d?.watched ? `${said} ${this.e.watched}` : said });
      this.text.set('');
      if (kind === 'trade_in') this.trade.set({ year: '', make: '', model: '', km: '', rego: '' });
      if (d?.watched) { this.changed.emit(); void this.session.load(true); }
    } catch (x) {
      if ((x as { status?: number }).status === 401) { await this.signIn(); return; }
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
