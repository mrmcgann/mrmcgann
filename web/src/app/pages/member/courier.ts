import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { COURIER_HELP, COURIER_PAGE, courierAnswer, courierAsked, courierFacts, courierTodo, type CourierBooking } from '@/lib/courier';
import { SERVICE_PAY } from '@/lib/services';
import { whenOn } from '@/lib/when';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import { AccountNav } from '../../shared/account-nav';
import { COURIER_TONES, courierLabel } from '../../shared/courier-parts';

/** How often one that's being booked or cancelled is asked about: while it's fresh, and after a minute of it. */
const SOON = 2_500, LATER = 15_000, FRESH = 60_000;

/**
 * One courier booking (/account/couriers/:id; migration 162): where it is, its tracking number, what to do now it's booked (its
 * label), where it's been, its facts, cancelling it until the courier has it, and telling our team something's wrong. The other
 * side of a sale sees where it is, never what it cost. While it's being booked it looks again by itself.
 */
@Component({
  selector: 'tb-courier-page',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .co{display:flex;flex-direction:column;gap:24px;min-width:0;max-width:820px}
    .co-now{display:flex;flex-direction:column;gap:6px;padding:22px 24px;border-radius:24px}
    .co-now h2{font-size:clamp(24px,3vw,32px);font-weight:800;letter-spacing:-0.03em;margin:0}
    .co-num{display:flex;gap:10px 14px;flex-wrap:wrap;align-items:center}
    .co-num b{font-size:21px;letter-spacing:.02em;overflow-wrap:anywhere}
    .co-steps{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:8px}
    .co-facts{display:grid;grid-template-columns:minmax(120px,190px) minmax(0,1fr);gap:0;margin:0}
    .co-facts dt,.co-facts dd{margin:0;padding:11px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
    .co-facts dt{color:var(--ink-2);padding-right:16px}
    .co-events{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .co-events li{display:flex;gap:4px 18px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)}
    .co-events .at{color:var(--ink-2);min-width:150px}
    .co h3{font-size:20px;font-weight:800;letter-spacing:-0.02em;margin:0}
    .co-part{display:flex;flex-direction:column;gap:12px;min-width:0}
    @media (max-width:560px){.co-facts{grid-template-columns:minmax(0,1fr)}.co-facts dt{padding-bottom:0}.co-facts dd{border-top:0;padding-top:2px}}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="couriers" [profile]="session.me()?.profile ?? null" />
        <div class="co" data-testid="courier-page">
          <a class="blue" routerLink="/account/couriers" style="font-weight:700;align-self:flex-start">‹ {{ w.back }}</a>
          @if (missing()) {
            <div class="empty" data-testid="courier-missing"><h1 class="boxh">{{ w.notFound }}</h1></div>
          } @else if (doc(); as b) {
            <div style="display:flex;flex-direction:column;gap:4px">
              <h1 class="d3">{{ b.contents }}</h1>
              <span class="muted" data-testid="courier-route">{{ b.route }}, {{ b.carrier }}@if (b.service && b.service !== b.carrier) {, {{ b.service }}}. {{ b.ref }}</span>
            </div>
            <div class="co-now" role="status" [style.background]="tones[b.tone]" data-testid="courier-now"><h2>{{ b.title }}</h2><span>{{ b.line }}</span></div>

            @if (b.status === 'booked' || b.status === 'collected' || b.status === 'delivered') {
              <div class="co-num">
                <span class="muted">{{ w.tracking }}</span>
                @if (b.number) {
                  <b data-testid="courier-number">{{ b.number }}</b>
                  <button type="button" class="btn btn-soft" style="height:40px" (click)="copy(b.number)" data-testid="courier-copy">{{ copied() ? w.copied : w.copy }}</button>
                } @else { <span>{{ w.noTracking }}</span> }
              </div>
            }

            @if (todo().length) {
              <div class="co-part" data-testid="courier-todo">
                @if (todo().length === 1) { <p style="margin:0">{{ todo()[0] }}</p> } @else {
                  <h3>{{ w.todo }}</h3>
                  <ol class="co-steps">@for (t of todo(); track t) { <li>{{ t }}</li> }</ol>
                }
                @if (b.label) {
                  <span style="display:flex;gap:10px 16px;flex-wrap:wrap;align-items:center">
                    <button type="button" class="btn btn-dark" [disabled]="getting()" (click)="label(b)" data-testid="courier-label">{{ w.label }}</button>
                    @if (todo().length > 1) { <span class="muted" style="font-size:15px">{{ w.labelNone }}</span> }
                  </span>
                  @if (labelErr()) { <span class="errmsg" role="alert" data-testid="courier-label-error">{{ labelErr() }}</span> }
                }
              </div>
            }

            @if (b.asked) { <div class="notice" data-testid="courier-asked">{{ asked(b.asked) }}</div> }
            @if (b.answer) { <div class="notice" data-testid="courier-answer">{{ answer(b.answer) }}</div> }

            @if (b.events.length) {
              <div class="co-part">
                <h3>{{ w.events }}</h3>
                <ul class="co-events" data-testid="courier-events">@for (e of b.events; track $index) { <li><span class="at">{{ at(e.at) }}</span><span>{{ e.what }}</span></li> }</ul>
              </div>
            }

            <dl class="co-facts" data-testid="courier-facts">@for (f of facts(); track f[0]) { <dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd> }</dl>
            <div style="display:flex;gap:8px 22px;flex-wrap:wrap;font-size:15px;font-weight:700">
              @if (b.invoice) { <a class="blue" [routerLink]="b.role === 'buyer' ? ['/account/invoices', b.invoice] : ['/sell/dashboard']" data-testid="courier-sale">{{ b.listing }} ›</a> }
              @if (b.sale && b.sale.how !== 'account') { <a class="blue" [href]="'/api/services/' + b.sale.id + '/invoice'" data-testid="courier-invoice">{{ w.invoice }} {{ b.sale.ref }}</a> }
              @if (b.sale?.status === 'refunded') { <span class="muted" data-testid="courier-refunded">{{ refunded }}</span> }
            </div>

            @if (b.can_cancel) {
              @if (cancelling()) {
                <div class="notice" role="alert" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap" data-testid="courier-cancel-ask">
                  <span>{{ w.cancelAsk }}</span>
                  <button type="button" class="btn btn-dark" style="height:42px" [disabled]="busy()" (click)="change({ op: 'cancel' })" data-testid="courier-cancel-yes">{{ busy() ? w.cancelling : w.cancelYes }}</button>
                  <button type="button" class="btn btn-soft" style="height:42px" (click)="cancelling.set(false)">{{ w.keep }}</button>
                </div>
              } @else { <button type="button" class="linkbtn" style="align-self:flex-start" (click)="cancelling.set(true)" data-testid="courier-cancel">{{ w.cancel }}</button> }
            }
            @if (b.can_ask) {
              @if (helping()) {
                <form class="soft co-part" style="padding:18px 20px" (submit)="help($event)" novalidate data-testid="courier-help-form">
                  <b>{{ w.help }}</b><span class="muted">{{ w.helpLead }}</span>
                  <div class="chips" role="group" [attr.aria-label]="w.help">
                    @for (r of reasons; track r[0]) { <button type="button" [attr.aria-pressed]="reason() === r[0]" (click)="reason.set(r[0])" [attr.data-testid]="'courier-why-' + r[0]">{{ r[1] }}</button> }
                  </div>
                  <label class="field"><span>{{ w.helpNote }}</span><textarea class="input" rows="3" maxlength="400" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="courier-help-note"></textarea></label>
                  <span style="display:flex;gap:10px;flex-wrap:wrap">
                    <button class="btn btn-dark" style="height:46px" [disabled]="busy() || !reason()" data-testid="courier-help-go">{{ busy() ? w.helpBusy : w.helpGo }}</button>
                    <button type="button" class="btn btn-soft" style="height:46px" (click)="helping.set(false)">{{ w.helpClose }}</button>
                  </span>
                </form>
              } @else { <button type="button" class="linkbtn" style="align-self:flex-start" (click)="helping.set(true)" data-testid="courier-help">{{ w.help }}</button> }
            }
            @if (err()) { <span class="errmsg" role="alert" data-testid="courier-error">{{ err() }}</span> }
          } @else if (failed()) {
            <div class="empty"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else {
            <p class="muted" aria-busy="true">{{ w.loading }}</p>
          }
        </div>
      </div>
    </div>
  `,
})
export class CourierPage {
  private readonly api = inject(Api);
  private readonly http = inject(HttpClient);
  readonly session = inject(Session);
  readonly w = COURIER_PAGE;
  readonly refunded = SERVICE_PAY.refunded;
  readonly reasons = COURIER_HELP;
  readonly tones = COURIER_TONES;
  readonly asked = courierAsked;
  readonly answer = courierAnswer;
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly doc = signal<CourierBooking | null>(null);
  readonly missing = signal(false);
  readonly failed = signal(false);
  readonly todo = computed(() => { const b = this.doc(); return b ? courierTodo(b) : []; });
  readonly facts = computed(() => { const b = this.doc(); return b ? courierFacts(b) : []; });
  readonly copied = signal(false);
  readonly getting = signal(false);
  readonly labelErr = signal('');
  readonly cancelling = signal(false);
  readonly helping = signal(false);
  readonly reason = signal('');
  readonly note = signal('');
  readonly busy = signal(false);
  readonly err = signal('');
  private since = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    privatePage(COURIER_PAGE.title);
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    afterNextRender(async () => {
      if (await this.session.member(`/account/couriers/${this.id}`)) await this.load();
    });
  }

  at(iso: string | null): string { return whenOn(iso, Intl.DateTimeFormat().resolvedOptions().timeZone); }

  async load(): Promise<void> {
    clearTimeout(this.timer);
    this.failed.set(false);
    if (!/^\d{1,18}$/.test(this.id)) { this.missing.set(true); return; }
    try {
      this.show(await firstValueFrom(this.api.get<CourierBooking>(`/api/couriers/${this.id}`)));
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 404) this.missing.set(true);
      else if (!this.doc()) this.failed.set(true);
      else this.follow();
    }
  }

  private show(b: CourierBooking): void {
    this.doc.set(b);
    this.follow();
  }
  /** one that's being booked, or cancelled, changes by itself */
  private follow(): void {
    clearTimeout(this.timer);
    const b = this.doc();
    if (!b || !(b.status === 'waiting' || b.cancelling)) { this.since = 0; return; }
    this.since ||= Date.now();
    this.timer = setTimeout(() => void this.load(), Date.now() - this.since < FRESH ? SOON : LATER);
  }

  async copy(number: string): Promise<void> {
    try { await navigator.clipboard.writeText(number); this.copied.set(true); setTimeout(() => this.copied.set(false), 3000); } catch { /* it's there to select */ }
  }

  async label(b: CourierBooking): Promise<void> {
    this.getting.set(true);
    this.labelErr.set(await courierLabel(this.http, b.id, b.ref) ?? '');
    this.getting.set(false);
  }

  help(e: Event): void {
    e.preventDefault();
    void this.change({ op: 'help', reason: this.reason(), note: this.note() });
  }

  async change(body: { op: 'cancel' } | { op: 'help'; reason: string; note: string }): Promise<void> {
    this.busy.set(true);
    this.err.set('');
    try {
      const b = await firstValueFrom(this.api.post<CourierBooking>(`/api/couriers/${this.id}`, body));
      this.cancelling.set(false);
      this.helping.set(false);
      this.reason.set('');
      this.note.set('');
      this.show(b);
    } catch (e) {
      this.err.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
