import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { DISPUTE_OUTCOMES, DISPUTE_WORDS, disputeWhen, outcomeWords, reasonLabel } from '@/lib/disputes';
import { enquiryDay } from '@/lib/enquiries';
import { DISPUTES_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { Shown } from '../../shared/shown';
import { StaffState } from '../../shared/staff-state';
import { DisputeThread, type DisputeView } from '../member/dispute';

type Party = { name?: string | null; company?: string | null; member?: string | null; mobile?: string | null; email?: string | null } | null;
/** admin_disputes(): a report, who's in it, who spoke last and by when to look at it. */
interface DisputeRow {
  id: number; reason: string; status: string; outcome: string | null; created_at: string; closed_at: string | null; invoice_id: string; lot_id: number;
  ref: string; title: string; buyer: Party; seller: Party; last_role: string | null; last_at: string | null; messages: number; review_by: string | null;
}

/** One report, and whose it is, so their details can be asked for (migration 182). */
type StaffDisputeView = DisputeView & { buyer_id?: string; seller_id?: string };

/**
 * Dispute reports (migration 96; /admin/disputes, the new website only): the open ones, oldest first, or the latest closed
 * (?status=closed); one at ?d=<id>, with everything both sides said and their pictures. Our team writes to the buyer, the
 * seller or both, then closes it with how it ended and what they found (both are told), cancelling the sale on
 * Tyrebiter and closing the seller's account where it's called for.
 */
@Component({
  selector: 'tb-admin-disputes',
  imports: [RouterLink, StaffAction, StaffState, DisputeThread, Shown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (openId(); as id) {
      <span class="muted"><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{}" data-testid="disputes-back">{{ w.back }}</a> · {{ w.title }}</span>
      @if (notice(); as n) { <div class="notice ok" role="status" data-testid="disputes-notice">{{ n }}</div> }
      <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
      @if (one.data(); as d) {
        <h1 class="d2">{{ label(d.reason) }}.</h1>
        <span>{{ d.quantity > 1 ? d.quantity + ' × ' : '' }}{{ d.title }} · {{ d.ref }} · <a class="blue" [routerLink]="['/admin/listings', d.lot]">{{ w.openListing }}</a></span>
        <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="dispute-people">
          <span><b>{{ dw.buyer }}</b>: {{ w.person(d.buyer) }} ·&nbsp;@if (d.buyer?.mobile || d.buyer?.email) {@if (d.buyer?.mobile) {<tb-shown [value]="d.buyer?.mobile" [about]="d.buyer_id" what="mobile" [page]="'disputes/' + d.id" />}@if (d.buyer?.mobile && d.buyer?.email) {&nbsp;·&nbsp;}@if (d.buyer?.email) {<tb-shown [value]="d.buyer?.email" [about]="d.buyer_id" what="email" [page]="'disputes/' + d.id" />}} @else {{{ w.noContact }}}</span>
          <span><b>{{ dw.seller }}</b>: {{ w.person(d.seller) }} ·&nbsp;@if (d.seller?.mobile || d.seller?.email) {@if (d.seller?.mobile) {<tb-shown [value]="d.seller?.mobile" [about]="d.seller_id" what="mobile" [page]="'disputes/' + d.id" />}@if (d.seller?.mobile && d.seller?.email) {&nbsp;·&nbsp;}@if (d.seller?.email) {<tb-shown [value]="d.seller?.email" [about]="d.seller_id" what="email" [page]="'disputes/' + d.id" />}} @else {{{ w.noContact }}}</span>
          <span class="muted">{{ dw.filedOn(when(d.created_at)) }}@if (d.status === 'open' && day(d.review_by); as rb) { · {{ dw.reviewBy(rb) }}}</span>
        </div>
        <tb-dispute-thread [view]="d" />
        @if (d.status === 'open') {
          <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="dispute-write">
            <h2 style="font-size:20px;font-weight:800">{{ w.write }}</h2>
            <label class="field" style="max-width:260px"><span>{{ w.writeTo }}</span>
              <select class="input" (change)="to.set($any($event.target).value)" data-testid="dispute-to">
                <option value="both" [selected]="to() === 'both'">{{ w.toBoth }}</option>
                <option value="buyer" [selected]="to() === 'buyer'">{{ w.toBuyer }}</option>
                <option value="seller" [selected]="to() === 'seller'">{{ w.toSeller }}</option>
              </select>
            </label>
            <tb-staff-action action="dispute" [payload]="{ disputeId: d.id, do: 'message', to: to() }" [label]="w.writeSend"
              [field]="{ name: 'body', placeholder: w.write }" testid="dispute-message" (done)="after($event)" />
          </div>
          <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="dispute-close">
            <h2 style="font-size:20px;font-weight:800">{{ w.close }}</h2>
            <label class="field" style="max-width:320px"><span>{{ w.outcome }}</span>
              <select class="input" (change)="outcome.set($any($event.target).value)" data-testid="dispute-outcome">
                @for (o of outcomes; track o[0]) { <option [value]="o[0]" [selected]="outcome() === o[0]">{{ o[1] }}</option> }
              </select>
            </label>
            <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" [checked]="cancelSale()" (change)="cancelSale.set($any($event.target).checked)" data-testid="dispute-cancel-sale" />
              <span>{{ w.cancelSale }}</span></label>
            @if (staff.can('dispute', { closeAccount: true })) {
              <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" [checked]="closeAccount()" (change)="closeAccount.set($any($event.target).checked)" data-testid="dispute-close-account" />
                <span>{{ w.closeAccount }}</span></label>
            }
            <tb-staff-action action="dispute" [payload]="{ disputeId: d.id, do: 'close', outcome: outcome(), cancelSale: cancelSale(), closeAccount: closeAccount() }"
              [label]="w.closeIt" tone="bad" [field]="{ name: 'body', placeholder: w.note }" [confirmText]="outcomeText(outcome())" testid="dispute-close-it" (done)="after($event)" />
          </div>
        } @else {
          <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="dispute-closed">
            <b>{{ w.closedOn(when(d.closed_at || '')) }}</b>
            <span>{{ outcomeText(d.outcome) }}@if (d.outcome_note) { {{ d.outcome_note }}}</span>
            @if (d.sale_cancelled) { <span>{{ w.cancelledToo }}</span> }
            @if (d.account_closed) { <span>{{ w.accountClosed }}</span> }
          </div>
        }
      }
    } @else {
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
      <div class="pill-row" role="tablist">
        <a class="btn" [class.btn-dark]="!closed()" [class.btn-soft]="closed()" [routerLink]="[]" [queryParams]="{}" role="tab" [attr.aria-selected]="!closed()" data-testid="disputes-open-tab">{{ w.open }}</a>
        <a class="btn" [class.btn-dark]="closed()" [class.btn-soft]="!closed()" [routerLink]="[]" [queryParams]="{ status: 'closed' }" role="tab" [attr.aria-selected]="closed()" data-testid="disputes-closed-tab">{{ w.closedTab }}</a>
      </div>
      <tb-staff-state [loading]="!list.data()" [failed]="list.failed()" (again)="list.load()" />
      @if (list.data(); as rows) {
        <div class="admin-card" style="overflow-x:auto" data-testid="disputes-list">
          @if (!rows.length) { <span class="muted">{{ closed() ? w.noneClosed : w.nothing }}</span> }
          @else {
            <table class="admin-table">
              <thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
              <tbody>
                @for (r of rows; track r.id) {
                  <tr [attr.data-testid]="'dispute-row-' + r.id">
                    <td><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{ d: r.id }">#{{ r.id }}</a><br /><span class="muted">{{ when(r.created_at) }}</span></td>
                    <td>{{ r.title }}<br /><span class="muted">{{ r.ref }} · {{ w.people(w.person(r.buyer), w.person(r.seller)) }}</span></td>
                    <td>{{ label(r.reason) }}<br /><span class="muted">{{ w.messages(r.messages) }}</span></td>
                    <td>{{ r.status === 'open' ? w.waiting(r.last_role) : outcomeText(r.outcome) }}</td>
                    <td>{{ r.status === 'open' ? day(r.review_by) : when(r.closed_at || '') }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </div>
      }
    }
  `,
})
export class AdminDisputesPage {
  private readonly api = inject(Api);
  /** what their roles include (migration 128): closing a member's account is trust & safety's too */
  readonly staff = inject(Staff);
  private readonly route = inject(ActivatedRoute);
  readonly w = DISPUTES_PAGE;
  readonly dw = DISPUTE_WORDS;
  readonly outcomes = DISPUTE_OUTCOMES;
  private readonly query = toSignal(this.route.queryParamMap.pipe(map((q) => ({ d: q.get('d'), status: q.get('status') }))), { initialValue: { d: null, status: null } });
  readonly openId = computed(() => { const d = this.query().d; return d && /^\d{1,12}$/.test(d) ? Number(d) : null; });
  readonly closed = computed(() => this.query().status === 'closed');
  readonly list = staffData(() => firstValueFrom(this.api.get<DisputeRow[]>('/api/admin/disputes', this.closed() ? { status: 'closed' } : {})));
  readonly one = staffData(() => firstValueFrom(this.api.get<StaffDisputeView>(`/api/admin/disputes/${this.openId()}`)));
  readonly notice = signal<string | null>(null);
  readonly to = signal<'both' | 'buyer' | 'seller'>('both');
  readonly outcome = signal<string>(DISPUTE_OUTCOMES[0][0]);
  readonly cancelSale = signal(false);
  readonly closeAccount = signal(false);

  constructor() {
    privatePage(`${DISPUTES_PAGE.title} · Admin`);
    // the list, or the report the address names, each time it changes
    effect(() => {
      const id = this.openId();
      this.closed();
      this.notice.set(null);
      if (id) { this.one.data.set(null); void this.one.load(); } else { this.list.data.set(null); void this.list.load(); }
    });
  }

  label(reason: string) { return reasonLabel(reason); }
  outcomeText(o: string | null | undefined) { return outcomeWords(o); }
  when(iso: string) { return iso ? disputeWhen(iso) : '–'; }
  day(d: string | null | undefined) { return enquiryDay(String(d ?? '')); }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    this.cancelSale.set(false);
    this.closeAccount.set(false);
    void this.one.load();
  }
}
