import { ChangeDetectionStrategy, Component, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  BLANK_PARCEL, COURIER_FORM, COURIER_LIMITS, COURIER_NEVER, COURIER_PAGE, courierAgree, courierDayLine, courierOver, courierProblem, courierUnder, fillCourier, parcelDraft, parcelFrom, parcelProblem,
  type CourierForm, type CourierOption, type CourierParty, type CourierPrices, type ParcelDraft,
} from '@/lib/courier';
import { moneyAuto } from '@/lib/format';
import { STATES } from '@/lib/listItem';
import type { CourierEnd, CourierWanted } from '@/lib/services';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import { ParcelFields } from '../../shared/parcel-fields';
import { ServicePay, type ServiceBought, type ServiceWhat } from '../../shared/service-pay';

type Side = 'from' | 'to';
/** What they've typed, kept in this browser while they top up or pay on Stripe's page, so coming back never starts it again. */
interface Draft { sale: string; from: CourierParty; to: CourierParty; parcel: ParcelDraft; contents: string; note: string }
const KEPT = 'tb-courier';

/**
 * Book a courier (/account/couriers/new?sale=; migration 162, register section 116), as the reference site books one from a sale: a
 * seller sending it to the buyer's address, a buyer sending a courier to pick it up, or anything else with no sale at all. Where from
 * and to, what it's in, then each courier's price to choose from, the day, and paying: nothing's booked until it's paid for. Before a
 * buyer's payment is confirmed the prices are still there, for a seller who said they'd send the cost.
 */
@Component({
  selector: 'tb-courier-new',
  imports: [RouterLink, ParcelFields, ServicePay],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .cn{max-width:900px;padding:clamp(36px,5vw,64px) 16px;display:flex;flex-direction:column;gap:24px}
    .cn-ends{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:18px}
    .cn-box{display:flex;flex-direction:column;gap:14px;padding:20px 22px;border-radius:22px;background:var(--card, #FFFFFF);border:1px solid var(--line);min-width:0}
    .cn-box h2{font-size:21px;font-weight:800;letter-spacing:-0.02em;margin:0}
    .cn-place{display:grid;grid-template-columns:minmax(0,1fr) 92px 100px;gap:10px}
    .cn-opt{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 14px;align-items:start;padding:16px 18px;border:1px solid var(--line);border-radius:18px;background:var(--card, #FFFFFF);cursor:pointer}
    .cn-opt.on{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
    .cn-opt input{margin-top:5px}
    .cn-opt .t{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}
    .cn-opt .p{font-size:20px;font-weight:800;letter-spacing:-0.02em;white-space:nowrap}
    .cn-opt .over{grid-column:2/-1;font-size:14px;color:var(--ink-2)}
    .cn-never{margin:10px 0 0;padding-left:20px;display:flex;flex-direction:column;gap:6px}
    .cn-tick{display:flex;gap:12px;align-items:flex-start;font-weight:600}
    .cn-tick input{margin-top:4px}
    @media (max-width:480px){.cn-place{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.cn-place input:first-child{grid-column:1/-1}}
  `,
  template: `
    <div class="wrap cn" data-testid="courier-new">
      <a routerLink="/account/couriers" class="muted" style="font-weight:700">‹ {{ pw.back }}</a>
      <h1 class="d2">{{ w.title }}</h1>
      @if (failed(); as e) {
        <div class="empty" data-testid="courier-failed"><span class="muted">{{ e }}</span>@if (retry()) { <button type="button" class="btn btn-dark" (click)="load()">{{ pw.again }}</button> }</div>
      } @else if (form(); as f) {
        <p class="muted" style="margin:0;max-width:66ch" data-testid="courier-lede">{{ lede() }}</p>
        @if (!on()) { <div class="notice" data-testid="courier-off">{{ w.off }}</div> }
        @else if (f.why === 'booked') {
          <div class="notice" data-testid="courier-booked">{{ w.booked }} <a class="blue" style="font-weight:700" [routerLink]="['/account/couriers', f.booking]">{{ w.open }}</a></div>
        } @else {
          @if (f.why === 'unpaid') { <div class="notice" data-testid="courier-unpaid">{{ w.unpaid }}</div> }
          @if (f.why === 'sent') { <div class="notice" data-testid="courier-sent">{{ w.sent }}</div> }
          @if (!f.authenticated) {
            <div class="notice" data-testid="courier-authenticate">{{ authenticate() }} <a class="blue" style="font-weight:700" routerLink="/account/balance" [queryParams]="{ back: here() }" (click)="keep()">{{ w.topUp }} ›</a></div>
          }

          <div class="cn-ends">
            @for (s of sides; track s) {
              <div class="cn-box" [attr.data-testid]="'courier-' + s">
                <h2>{{ s === 'from' ? w.from : w.to }}</h2>
                @if (fixed(s)) {
                  <!-- a sale's other side comes from the sale: only what it doesn't say is asked for -->
                  <div style="display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere" [attr.data-testid]="'courier-' + s + '-fixed'">
                    @if (given(s).name) { <b>{{ given(s).name }}</b> }
                    @if (given(s).company && given(s).company !== given(s).name) { <span>{{ given(s).company }}</span> }
                    @if (given(s).line1) { <span>{{ given(s).line1 }}@if (given(s).line2) {, {{ given(s).line2 }}}</span> }
                    <span>{{ given(s).suburb }} {{ given(s).state }} {{ given(s).postcode }}</span>
                    <span class="hint" style="margin:6px 0 0">{{ s === 'to' ? w.theirs : w.sellers }}</span>
                  </div>
                  @if (!given(s).name) { <label class="field"><span>{{ w.name }}</span><input class="input" maxlength="60" [value]="end(s).name || ''" (input)="put(s, { name: $any($event.target).value })" [attr.data-testid]="s + '-name'" /></label> }
                  @if (!given(s).line1) { <label class="field"><span>{{ w.line1 }}</span><input class="input" maxlength="100" [value]="end(s).line1 || ''" (input)="put(s, { line1: $any($event.target).value })" [attr.data-testid]="s + '-line1'" /></label> }
                  @if (!given(s).phone) { <label class="field"><span>{{ w.phone }}</span><input class="input" type="tel" maxlength="20" [value]="end(s).phone || ''" (input)="put(s, { phone: $any($event.target).value })" [attr.data-testid]="s + '-phone'" /><span class="hint">{{ w.phoneHint }}</span></label> }
                } @else {
                  <label class="field"><span>{{ w.name }}</span><input class="input" maxlength="60" [autocomplete]="s === 'from' ? 'name' : 'off'" [value]="end(s).name || ''" (input)="put(s, { name: $any($event.target).value })" [attr.data-testid]="s + '-name'" /></label>
                  <label class="field"><span>{{ w.company }}</span><input class="input" maxlength="60" [value]="end(s).company || ''" (input)="put(s, { company: $any($event.target).value })" [attr.data-testid]="s + '-company'" /></label>
                  <label class="field"><span>{{ w.line1 }}</span><input class="input" maxlength="100" [value]="end(s).line1 || ''" (input)="put(s, { line1: $any($event.target).value })" [attr.data-testid]="s + '-line1'" /></label>
                  <label class="field"><span>{{ w.line2 }}</span><input class="input" maxlength="60" [value]="end(s).line2 || ''" (input)="put(s, { line2: $any($event.target).value })" [attr.data-testid]="s + '-line2'" /></label>
                  <div class="field"><span>{{ w.suburb }}</span>
                    <div class="cn-place">
                      <input class="input" maxlength="60" [value]="end(s).suburb || ''" (input)="put(s, { suburb: $any($event.target).value })" [attr.aria-label]="w.suburb" [attr.data-testid]="s + '-suburb'" />
                      <select class="input" (change)="put(s, { state: $any($event.target).value })" [attr.aria-label]="w.state" [attr.data-testid]="s + '-state'">
                        <option value="" [selected]="!end(s).state">{{ w.state }}</option>
                        @for (x of states; track x) { <option [value]="x" [selected]="end(s).state === x">{{ x }}</option> }
                      </select>
                      <input class="input" maxlength="4" inputmode="numeric" [value]="end(s).postcode || ''" (input)="put(s, { postcode: $any($event.target).value })" [placeholder]="w.postcode" [attr.aria-label]="w.postcode" [attr.data-testid]="s + '-postcode'" />
                    </div>
                  </div>
                  <label class="field"><span>{{ w.phone }}</span><input class="input" type="tel" maxlength="20" [value]="end(s).phone || ''" (input)="put(s, { phone: $any($event.target).value })" [attr.data-testid]="s + '-phone'" /><span class="hint">{{ w.phoneHint }}</span></label>
                }
                <label class="cn-tick" style="font-weight:500"><input type="checkbox" [checked]="!!end(s).business" (change)="put(s, { business: $any($event.target).checked })" [attr.data-testid]="s + '-business'" />{{ w.business }}</label>
              </div>
            }
          </div>

          <div class="cn-box">
            <h2>{{ parcelTitle }}</h2>
            <tb-parcel-fields [(parcel)]="parcel" />
            <label class="field"><span>{{ w.contents }}</span><input class="input" [attr.maxlength]="limits.contents" [value]="contents()" (input)="contents.set($any($event.target).value)" data-testid="courier-contents" /><span class="hint">{{ w.contentsHint }}</span></label>
            <span style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
              <button type="button" class="btn btn-dark" [disabled]="asking()" (click)="ask()" data-testid="courier-see">{{ asking() ? w.seeing : w.see }}</button>
              @if (err()) { <span class="errmsg" role="alert" data-testid="courier-error">{{ err() }}</span> }
              @if (stale()) { <span class="muted" role="status" data-testid="courier-stale">{{ w.changed }}</span> }
            </span>
          </div>

          @if (prices(); as p) {
            <div class="cn-box" id="prices" data-testid="courier-options">
              <h2>{{ w.prices }}</h2>
              @if (paidLine(); as l) { <span class="muted" data-testid="courier-paid">{{ l }}</span> }
              <div role="radiogroup" [attr.aria-label]="w.prices" style="display:flex;flex-direction:column;gap:10px">
                @for (o of p.options; track o.key) {
                  <label class="cn-opt" [class.on]="picked() === o.key">
                    <input type="radio" name="courier" [checked]="picked() === o.key" (change)="choose(o)" [attr.data-testid]="'option-' + o.key" />
                    <span class="t"><b>{{ o.carrier }}@if (o.service && o.service !== o.carrier) {, {{ o.service }}}</b>
                      <span class="muted">{{ under(o) }}</span>
                    </span>
                    <span class="p">{{ money(o.price) }}</span>
                    @if (over(o.price); as x) { <span class="over" [attr.data-testid]="'over-' + o.key">{{ x }}</span> }
                  </label>
                }
              </div>
              @if (f.why === 'unpaid') {
                @if (f.later && option(); as o) {
                  <!-- shipping arranged after the sale: the cost they've just seen goes to their buyer -->
                  @if (sentCost(); as c) { <div class="notice ok" role="status" data-testid="courier-cost-sent">{{ c }}</div> }
                  @else { <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="sending()" (click)="sendCost(o.price)" data-testid="courier-send-cost">{{ sendCostLabel(o.price) }}</button> }
                  @if (costErr()) { <span class="errmsg" role="alert">{{ costErr() }}</span> }
                }
              } @else if (option()) {
                <label class="field"><span>{{ w.day }}</span>
                  <select class="input" (change)="day.set($any($event.target).value)" data-testid="courier-day">
                    @for (d of option()!.pickup; track d.day) { <option [value]="d.day" [selected]="day() === d.day">{{ d.label }}</option> }
                  </select><span class="hint" data-testid="courier-hours">{{ hours() }}</span>
                </label>
                <label class="field"><span>{{ w.note }}</span><input class="input" [attr.maxlength]="limits.note" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="courier-note" /><span class="hint">{{ w.noteHint }}</span></label>
                <div class="soft" style="padding:16px 18px" data-testid="courier-never">
                  <b>{{ w.never }}</b>
                  <ul class="cn-never">@for (n of never; track n) { <li>{{ n }}</li> }</ul>
                  <p class="muted" style="margin:10px 0 0;font-size:15px">{{ w.neverFoot }}</p>
                </div>
                <label class="cn-tick"><input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" data-testid="courier-agree" /><span>{{ agreed() }}</span></label>
                <p class="muted" style="margin:0;font-size:15px">{{ w.terms }} {{ w.cover }}</p>
                @if (f.authenticated) {
                  <h2 style="margin-top:6px">{{ w.pay }}</h2>
                  <tb-service-pay [price]="option()!.price" [what]="what()" [problem]="problem()" [back]="here()" (bought)="done($event)" (leaving)="keep()" />
                }
              }
            </div>
          }
        }
      } @else {
        <p class="muted">{{ w.loading }}</p>
      }
    </div>
  `,
})
export class CourierNew {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  /** the sale it's for (its invoice), or none: something else */
  private readonly sale = (() => { const s = inject(ActivatedRoute).snapshot.queryParamMap.get('sale') || ''; return /^[0-9a-f-]{36}$/i.test(s) ? s : ''; })();

  readonly w = COURIER_FORM;
  readonly pw = COURIER_PAGE;
  readonly parcelTitle = COURIER_PAGE.parcel;
  readonly never = COURIER_NEVER;
  readonly limits = COURIER_LIMITS;
  readonly states = STATES;
  readonly sides: Side[] = ['from', 'to'];
  readonly money = moneyAuto;

  readonly form = signal<CourierForm | null>(null);
  readonly on = signal(false);
  readonly failed = signal<string | null>(null);
  readonly retry = signal(false);
  /** the least a first top-up is, for someone who isn't authenticated yet */
  private readonly least = signal(10);
  readonly from = signal<CourierParty>({});
  readonly to = signal<CourierParty>({});
  readonly parcel = signal<ParcelDraft>({ ...BLANK_PARCEL });
  readonly contents = signal('');
  readonly note = signal('');
  readonly day = signal('');
  readonly agree = signal(false);
  readonly asking = signal(false);
  readonly err = signal('');
  readonly prices = signal<CourierPrices | null>(null);
  readonly stale = signal(false);
  readonly picked = signal<string | null>(null);
  readonly sending = signal(false);
  readonly sentCost = signal<string | null>(null);
  readonly costErr = signal('');

  readonly here = computed(() => (this.sale ? `/account/couriers/new?sale=${this.sale}` : '/account/couriers/new'));
  readonly lede = computed(() => { const f = this.form(); return f ? fillCourier(COURIER_FORM[f.role], { title: f.title || '' }) : ''; });
  readonly option = computed<CourierOption | null>(() => this.prices()?.options.find((o) => o.key === this.picked()) ?? null);
  readonly paidLine = computed(() => {
    const f = this.form();
    if (f?.role !== 'seller') return null;
    return f.free ? COURIER_FORM.paidFree : f.paid ? fillCourier(COURIER_FORM.paid, { amount: moneyAuto(f.paid) }) : null;
  });
  readonly booking = computed<CourierWanted>(() => ({
    quote: this.prices()?.quote ?? '', option: this.picked() ?? '', day: this.day(), agree: this.agree(), contents: this.contents(), note: this.note(), from: CourierNew.sent(this.whole('from')), to: CourierNew.sent(this.whole('to')),
  }));
  readonly what = computed<ServiceWhat>(() => ({ kind: 'courier', booking: this.booking() }));
  readonly problem = computed(() => courierProblem(this.booking()));

  /** what the prices were for: change any of it, and they're gone */
  private readonly priced = computed(() => JSON.stringify([this.parcel(), ...this.sides.map((s) => { const p = this.whole(s); return [p.suburb, p.state, p.postcode, !!p.business]; })]));

  constructor() {
    privatePage(COURIER_FORM.title);
    afterNextRender(() => void this.start());
    let last = '';
    effect(() => {
      const now = this.priced();
      if (now === last) return;
      last = now;
      untracked(() => { if (this.prices()) { this.prices.set(null); this.picked.set(null); this.stale.set(true); } });
    });
  }

  authenticate(): string { return fillCourier(COURIER_FORM.authenticate, { min: moneyAuto(this.least()) }); }
  /** a sale's other side, which comes from the sale */
  fixed(s: Side): boolean { const r = this.form()?.role; return (r === 'seller' && s === 'to') || (r === 'buyer' && s === 'from'); }
  given(s: Side): CourierParty { return this.form()?.[s] ?? {}; }
  end(s: Side): CourierParty { return s === 'from' ? this.from() : this.to(); }
  put(s: Side, p: Partial<CourierParty>): void { (s === 'from' ? this.from : this.to).update((x) => ({ ...x, ...p })); }
  /** the whole of one end: what the sale says, then what's typed where it doesn't */
  private whole(s: Side): CourierParty {
    const typed = this.end(s);
    if (!this.fixed(s)) return typed;
    const g = this.given(s);
    return { ...g, name: g.name || typed.name, line1: g.line1 || typed.line1, phone: g.phone || typed.phone, business: !!typed.business };
  }
  private static sent(p: CourierParty): CourierEnd { return { name: p.name ?? null, company: p.company ?? null, line1: p.line1 ?? null, line2: p.line2 ?? null, phone: p.phone ?? null }; }

  /** when they come that day, said under it: the two together are too long for a phone's box */
  under(o: CourierOption): string { return courierUnder(this.form()?.role, o); }
  hours(): string { return courierDayLine(this.form()?.role, this.option()?.when); }
  agreed(): string { return courierAgree(this.form()?.role); }
  over(price: number): string | null { const f = this.form(); return f?.role === 'seller' && !f.later && !f.free ? courierOver(price, f.paid) : null; }
  sendCostLabel(price: number): string { return fillCourier(COURIER_FORM.sendCost, { amount: moneyAuto(price) }); }

  private async start(): Promise<void> {
    if (await this.session.member(this.here())) await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(null);
    try {
      const f = await firstValueFrom(this.api.get<CourierForm & { on: boolean }>(`/api/couriers/form${this.sale ? `?invoice=${this.sale}` : ''}`));
      const kept = this.kept();
      this.on.set(f.on === true);
      this.from.set({ ...(f.from ?? {}), ...(kept?.from ?? {}) });
      this.to.set({ ...(f.to ?? {}), ...(kept?.to ?? {}) });
      this.parcel.set(kept?.parcel ?? parcelDraft(f.parcel));
      this.contents.set(kept?.contents ?? f.contents ?? '');
      this.note.set(kept?.note ?? '');
      this.form.set(f);
      if (!f.authenticated) void firstValueFrom(this.api.get<{ balance?: { minTopup?: number } }>('/api/app/config')).then((c) => this.least.set(Number(c.balance?.minTopup) || 10), () => undefined);
    } catch (e) {
      this.retry.set(!(e instanceof HttpErrorResponse) || e.status === 0 || e.status >= 500);
      this.failed.set(errorText(e, COURIER_FORM.failed));
    }
  }

  async ask(): Promise<void> {
    const parcel = parcelFrom(this.parcel()), wrong = parcelProblem(parcel);
    this.err.set(wrong ?? '');
    if (wrong) return;
    const asked = this.priced();
    this.asking.set(true);
    this.stale.set(false);
    const place = (s: Side) => { const p = this.whole(s); return { suburb: p.suburb ?? '', state: p.state ?? '', postcode: p.postcode ?? '', business: !!p.business }; };
    try {
      const p = await firstValueFrom(this.api.post<CourierPrices>('/api/couriers/prices', { invoice: this.sale || null, from: place('from'), to: place('to'), parcel }));
      // changed while they were being asked: those prices are for something else
      if (this.priced() !== asked) { this.stale.set(true); return; }
      this.prices.set(p);
      this.sentCost.set(null);
      if (p.options[0]) this.choose(p.options[0]);
    } catch (e) {
      this.prices.set(null);
      this.err.set(errorText(e));
    } finally {
      this.asking.set(false);
    }
  }

  choose(o: CourierOption): void {
    this.picked.set(o.key);
    // the same day when this one picks up then too, else its first
    if (!o.pickup.some((d) => d.day === this.day())) this.day.set(o.pickup[0]?.day ?? '');
  }

  /** The cost they've just seen, as the shipping their buyer pays (seller_send_shipping(), migration 90). */
  async sendCost(price: number): Promise<void> {
    this.sending.set(true);
    this.costErr.set('');
    try {
      await firstValueFrom(this.api.post('/api/seller/sale', { action: 'shipping', invoiceId: this.sale, amount: price, note: '' }));
      this.sentCost.set(fillCourier(COURIER_FORM.sentCost, { amount: moneyAuto(price) }));
    } catch (e) {
      this.costErr.set(errorText(e));
    } finally {
      this.sending.set(false);
    }
  }

  done(b: ServiceBought): void {
    this.forget();
    void this.router.navigate(b.courier ? ['/account/couriers', b.courier.id] : ['/account/couriers']);
  }

  // ---- what they've typed, while they're away paying
  keep(): void {
    const d: Draft = { sale: this.sale, from: this.from(), to: this.to(), parcel: this.parcel(), contents: this.contents(), note: this.note() };
    try { sessionStorage.setItem(KEPT, JSON.stringify(d)); } catch { /* a browser that keeps nothing: they type it again */ }
  }
  private kept(): Draft | null {
    try {
      const d = JSON.parse(sessionStorage.getItem(KEPT) || 'null') as Draft | null;
      return d && d.sale === this.sale && d.parcel && typeof d.parcel.length === 'string' ? d : null;
    } catch { return null; }
  }
  private forget(): void { try { sessionStorage.removeItem(KEPT); } catch { /* nothing kept */ } }
}
