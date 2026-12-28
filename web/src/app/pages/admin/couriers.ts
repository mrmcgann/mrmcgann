import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { COURIER_PAGE, courierFacts, courierPickup, type CourierBooking } from '@/lib/courier';
import { moneyAuto } from '@/lib/format';
import { COURIERS_ADMIN, staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

interface Row {
  id: number; ref: string; route: string; contents: string; carrier: string; status: string; state: string; day: string; price: number; cost: number;
  trouble: string | null; trouble_note: string | null; problem: string | null; at: string; user: string; who: string | null;
}
/** GET /api/admin/couriers (admin_couriers()). */
export interface CouriersAdmin {
  on: boolean; why_off: { why: string } | null; wanted: boolean; percent: number | null; least: number | null;
  mark: { supplier?: string | null; at?: string } | null;
  examples: { cost: number; price: number | null }[] | null;
  months: { month: string; n: number; paid: number; cost: number; back: number }[] | null;
  counts: { trouble: number; waiting: number; way: number; all: number };
  bookings: Row[];
}
/** GET /api/admin/couriers/{id} (admin_courier()): what its member sees, with what it cost us and what's gone wrong. */
type One = CourierBooking & {
  user: string; who: string | null; cost: number; charged: number | null; supplier: string | null; reference: string | null; checked_at: string | null;
  trouble: string | null; trouble_note: string | null; dealt_at: string | null; dealt_note: string | null; dealt_by: string | null;
  refund: { amount: number; refunded: number; left: number } | null;
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/**
 * Couriers (/admin/couriers; migration 162): whether they can be booked and why not, what goes on top of the courier's price with
 * what that makes of some, what's been booked by the month, and the bookings, those that need a hand first. One at ?id= (the
 * queue's "courier" opens it): dealt with, its money given back, or an extra charge passed on or left with us, each saying why.
 * Finance keeps what goes on top; support deals with bookings.
 */
@Component({
  selector: 'tb-admin-couriers',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ac-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px;align-items:start}
    .ac-card{display:flex;flex-direction:column;gap:12px;align-items:flex-start;min-width:0}
    h2{font-size:22px;font-weight:800}
    td.num,th.num{text-align:right}
  `,
  template: `
    @if (openId(); as id) {
      <span class="muted"><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{}" data-testid="couriers-back">‹ {{ w.back }}</a></span>
      @if (said(); as s) { <div class="notice ok" role="status" data-testid="couriers-said">{{ s.text }}</div> }
      <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
      @if (one.data(); as b) {
        <h1 class="d2">{{ b.ref }}</h1>
        <div class="admin-card ac-card" data-testid="courier-one">
          <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h2>{{ b.title }}</h2><span class="status-pill" style="background:var(--panel)">{{ w.status[b.status] ?? b.status }}</span></span>
          <span>{{ b.line }}</span>
          <dl class="facts" style="margin:0;overflow-wrap:anywhere">
            <dt>{{ w.member }}</dt><dd>@if (staff.canOpen('/admin/users')) { <a class="blue" [routerLink]="['/admin/users', b.user]">{{ b.who || b.user }}</a> } @else { {{ b.who || b.user }} }</dd>
            @for (f of facts(b); track f[0]) { <dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd> }
            <dt>{{ w.cost }}</dt><dd>{{ money(b.cost) }}</dd>
            @if (b.charged) { <dt>{{ w.charged }}</dt><dd>{{ money(b.charged) }}</dd> }
            @if (b.number) { <dt>{{ tracking }}</dt><dd>{{ b.number }}</dd> }
            @if (b.reference) { <dt>{{ w.supplier }}</dt><dd>{{ reference(b) }}</dd> }
            <dt>{{ w.checked }}</dt><dd>{{ when(b.checked_at) }}</dd>
          </dl>
          @if (b.lot && staff.canOpen('/admin/listings')) { <a class="blue" [routerLink]="['/admin/listings', b.lot]" style="font-weight:700">{{ w.listing }}</a> }
          @if (b.refund?.refunded) { <span class="muted" data-testid="courier-one-refunded">{{ refunded(b.refund!.refunded) }}</span> }
        </div>
        @if (b.trouble) {
          <div [class]="b.dealt_at ? 'notice' : 'notice bad'" style="display:flex;flex-direction:column;gap:6px" data-testid="courier-one-trouble">
            <b>{{ w.trouble[b.trouble] ?? b.trouble }}</b><span>{{ b.trouble_note }}</span>
            @if (b.dealt_at) { <span class="muted">{{ dealt(b) }} ({{ when(b.dealt_at) }})</span> }
          </div>
        }
        @if (b.events.length) {
          <div class="admin-card ac-card"><h2>{{ events }}</h2>@for (e of b.events; track $index) { <span><span class="muted">{{ when(e.at, '') }}</span> {{ e.what }}</span> }</div>
        }
        @if (staff.can('courier')) {
          <span class="pill-row" style="align-items:center" data-testid="courier-one-actions">
            @if (b.trouble && !b.dealt_at) { <tb-staff-action action="courier" [payload]="{ bookingId: b.id, do: 'dealt' }" [label]="w.dealtDo" tone="blue" [field]="{ name: 'note', placeholder: w.dealtWhy }" testid="courier-dealt" (done)="after($event)" /> }
            @if (b.charged && b.charged > (b.extra ?? 0)) {
              <tb-staff-action action="courier" [payload]="{ bookingId: b.id, do: 'extra' }" [label]="w.extra" tone="soft" [field]="{ name: 'note', placeholder: w.extraWhy }" testid="courier-extra" (done)="after($event)" />
              <tb-staff-action action="courier" [payload]="{ bookingId: b.id, do: 'waive' }" [label]="w.waive" tone="soft" [field]="{ name: 'note', placeholder: w.waiveWhy }" testid="courier-waive" (done)="after($event)" />
            }
            @if (b.refund && b.refund.left > 0) { <tb-staff-action action="courier" [payload]="{ bookingId: b.id, do: 'refund' }" [label]="w.refund" tone="bad" [field]="{ name: 'note', placeholder: w.refundWhy }" testid="courier-refund" (done)="after($event)" /> }
          </span>
        }
      }
    } @else {
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
      <tb-staff-state [loading]="!page()" [failed]="list.failed()" (again)="list.load()" />
      @if (page(); as d) {
        @if (said(); as s) { <div [class]="s.ok ? 'notice ok' : 'notice bad'" [attr.role]="s.ok ? 'status' : 'alert'" data-testid="couriers-said">{{ s.text }}</div> }
        <div class="ac-two">
          <div class="admin-card ac-card" data-testid="couriers-state">
            <span style="display:flex;gap:10px;align-items:center"><h2>{{ w.state }}</h2><span class="status-pill" [style.background]="d.on ? 'var(--mint)' : 'var(--panel)'" data-testid="couriers-on">{{ d.on ? w.on : w.off }}</span></span>
            <p class="muted" style="margin:0" data-testid="couriers-why">{{ d.on ? w.onLine : w.why[d.why_off?.why ?? 'supplier'] }}</p>
            @if (d.mark?.supplier) { <span class="hint" style="margin:0">{{ d.mark!.supplier }}</span> }
            @if (staff.can('courier-settings')) { <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" [disabled]="busy()" (click)="save({ on: !d.wanted })" data-testid="couriers-switch">{{ d.wanted ? w.turnOff : w.turnOn }}</button> }
          </div>
          <div class="admin-card ac-card" data-testid="couriers-top">
            <h2>{{ w.top }}</h2>
            <span class="hint" style="margin:0">{{ w.topLead }}</span>
            <div class="ac-two" style="width:100%;gap:10px">
              <label class="field"><span>{{ w.percent }}</span><input class="input" inputmode="decimal" [value]="percent()" [disabled]="!staff.can('courier-settings')" (input)="percent.set($any($event.target).value)" data-testid="couriers-percent" /><span class="hint">{{ w.percentHint }}</span></label>
              <label class="field"><span>{{ w.least }}</span><input class="input" inputmode="decimal" [value]="least()" [disabled]="!staff.can('courier-settings')" (input)="least.set($any($event.target).value)" data-testid="couriers-least" /><span class="hint">{{ w.leastHint }}</span></label>
            </div>
            @if (staff.can('courier-settings')) { <button type="button" class="btn btn-dark" style="height:44px" [disabled]="busy()" (click)="save({ percent: percent(), least: least() })" data-testid="couriers-save">{{ busy() ? w.saving : w.save }}</button> }
            @if (d.examples?.length) {
              <table class="table" data-testid="couriers-examples"><thead><tr>@for (c of w.exampleColumns; track c) { <th class="num">{{ c }}</th> }</tr></thead>
                <tbody>@for (x of d.examples; track x.cost) { <tr><td class="num">{{ money(x.cost) }}</td><td class="num">{{ x.price === null ? '-' : money(x.price) }}</td><td class="num">{{ x.price === null ? '-' : money(cents(x.price - x.cost)) }}</td></tr> }</tbody></table>
            }
          </div>
        </div>

        <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="couriers-months">
          <h2>{{ w.months }}</h2>
          <div style="overflow-x:auto"><table class="table"><thead><tr>@for (c of w.monthColumns; track c; let i = $index) { <th [class.num]="i > 0">{{ c }}</th> }</tr></thead>
            <tbody>@for (m of d.months ?? []; track m.month) { <tr><td>{{ month(m.month) }}</td><td class="num">{{ m.n }}</td><td class="num">{{ money(m.paid) }}</td><td class="num">{{ money(m.cost) }}</td><td class="num">{{ money(cents(m.paid - m.cost)) }}</td><td class="num">{{ m.back }}</td></tr> }</tbody></table></div>
          <span class="hint" style="margin:0">{{ w.monthsNote }}</span>
        </div>

        <div class="admin-card" style="display:flex;flex-direction:column;gap:12px">
          <h2>{{ w.bookings }}</h2>
          <div class="pill-row" role="tablist">
            @for (t of w.tabs; track t[0]) {
              <a class="btn" style="height:42px;font-size:14px" [class.btn-dark]="tab() === t[0]" [class.btn-soft]="tab() !== t[0]" [routerLink]="[]" [queryParams]="{ show: t[0] || 'all' }" role="tab" [attr.aria-selected]="tab() === t[0]" [attr.data-testid]="'couriers-tab-' + (t[0] || 'all')">{{ t[1] }} ({{ count(d, t[0]) }})</a>
            }
          </div>
          @if (d.bookings.length) {
            <div style="overflow-x:auto"><table class="table" data-testid="couriers-list"><thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
              <tbody>@for (b of d.bookings; track b.id) {
                <tr [attr.data-testid]="'couriers-row-' + b.id">
                  <td><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{ id: b.id }">{{ b.ref }}</a><br /><span class="muted">{{ b.contents }}, {{ b.route }}</span></td>
                  <td>@if (staff.canOpen('/admin/users')) { <a class="blue" [routerLink]="['/admin/users', b.user]">{{ b.who || b.user }}</a> } @else { {{ b.who || b.user }} }</td>
                  <td>{{ pickup(b.day) }}<br /><span class="muted">{{ b.carrier }}</span></td>
                  <td>{{ money(b.price) }}<br /><span class="muted">{{ money(b.cost) }}</span></td>
                  <td>{{ w.status[b.status] ?? b.status }}@if (b.trouble) { <br /><span class="errmsg">{{ b.trouble_note || w.trouble[b.trouble] }}</span> } @else if (b.problem) { <br /><span class="muted">{{ b.problem }}</span> }</td>
                </tr>
              }</tbody></table></div>
          } @else { <p class="muted" style="margin:0" data-testid="couriers-empty">{{ w.none[tab()] }}</p> }
        </div>
      }
    }
  `,
})
export class AdminCouriersPage {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  readonly w = COURIERS_ADMIN;
  readonly tracking = COURIER_PAGE.tracking;
  readonly events = COURIER_PAGE.events;
  readonly money = moneyAuto;
  readonly when = staffWhen;
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => ({ id: q.get('id'), show: q.get('show') }))), { initialValue: { id: null, show: null } });
  readonly openId = computed(() => { const id = this.query().id; return id && /^\d{1,12}$/.test(id) ? Number(id) : null; });
  /** those that need a hand first; '' is all of them */
  readonly tab = computed(() => { const s = this.query().show; return s === 'all' ? '' : s === 'way' ? 'way' : 'trouble'; });
  readonly list = staffData(() => firstValueFrom(this.api.get<CouriersAdmin>('/api/admin/couriers', this.tab() ? { show: this.tab() } : {})));
  readonly one = staffData(() => firstValueFrom(this.api.get<One>(`/api/admin/couriers/${this.openId()}`)));
  readonly page = this.list.data;
  readonly percent = signal('');
  readonly least = signal('');
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);

  constructor() {
    privatePage(`${COURIERS_ADMIN.title} · Admin`);
    // the list, or the booking the address names, each time it changes
    effect(() => {
      const id = this.openId();
      this.tab();
      this.said.set(null);
      if (id) { this.one.data.set(null); void this.one.load(); } else { void this.list.load(); }
    });
    effect(() => { const d = this.list.data(); if (d) { this.percent.set(d.percent == null ? '' : String(d.percent)); this.least.set(d.least == null ? '' : String(d.least)); } });
  }

  /** the member's own facts, said about them */
  facts(b: One): [string, string][] { return courierFacts(b).map(([k, v]) => [k === COURIER_PAGE.price ? this.w.paid : k, v]); }
  cents(n: number): number { return Math.round(n * 100) / 100; }
  month(m: string): string { const [y, n] = m.split('-').map(Number); return `${MONTHS[n - 1] ?? ''} ${y}`; }
  pickup(day: string): string { return courierPickup(day); }
  count(d: CouriersAdmin, tab: string): number { return tab === 'trouble' ? d.counts.trouble : tab === 'way' ? d.counts.way + d.counts.waiting : d.counts.all; }
  reference(b: One): string { return b.supplier ? fill(this.w.reference, { supplier: b.supplier, reference: b.reference ?? '' }) : (b.reference ?? ''); }
  dealt(b: One): string { return fill(this.w.dealt, { name: b.dealt_by || 'our team', note: b.dealt_note ?? '' }); }
  refunded(n: number): string { return fill(this.w.refunded, { amount: moneyAuto(n) }); }

  after(answer: unknown): void {
    this.said.set({ ok: true, text: saidNote(answer) ?? '' });
    void this.one.load();
  }

  async save(p: { on: boolean } | { percent: string; least: string }): Promise<void> {
    this.busy.set(true);
    this.said.set(null);
    try {
      const a = await firstValueFrom(this.api.post<{ note?: string }>('/api/admin/courier-settings', p));
      this.said.set({ ok: true, text: a.note ?? '' });
      await this.list.load();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}
