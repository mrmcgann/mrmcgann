import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { VALUE_LIMITS } from '@/lib/carValue';
import { moneyAuto } from '@/lib/format';
import { VEHICLE_CHECKS_ADMIN, staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Staff, staffData } from '../../core/staff';
import { StaffState } from '../../shared/staff-state';

type Off = { why: string; prices?: string[] | null } | null;
type Kind = 'checks' | 'reports' | 'value' | 'plates';
/** What each turns on and off: Value my car's place in the menus is a switch of its own. */
type Switch = Kind | 'value_show';
/** GET /api/admin/vehicle-checks (admin_vehicle_checks()). */
export interface VehicleChecksAdmin {
  checks: { on: boolean; owing: boolean; wanted: boolean; off: Off; mark: { supplier?: string | null; at?: string } | null };
  reports: { on: boolean; wanted: boolean; off: Off; mark: { supplier?: string | null; at?: string } | null };
  /** Value my car (migration 161): the page, its place in the menus, and valuing by number plate */
  value: { on: boolean; plates: boolean; shown: boolean; models: number; wanted: boolean; show: boolean; needed: number; plates_wanted: boolean; plates_off: string | null; mark: { supplier?: string | null; at?: string } | null; spent: number };
  costs: { records?: number; owing?: number; report?: number; value?: number; value_month?: number };
  prices: { product: string; name: string; band: number | null; band_words: string | null; amount: number; needs: number | null; spare: number | null; covered: boolean | null; test: number | null }[] | null;
  months: { month: string; reads: { why: string; records: number; owing: number; cost: number | null }[]; reports: { n: number; cost: number | null }; plates: { n: number; cost: number }; sold: { kind: string; n: number; refunded: number; net: number }[] }[] | null;
  latest: { id: string; what: string; status: string; at: string; problem: string | null; ref: string; amount: number; refunded: boolean; member: { id: string; name: string | null } }[];
  partners: { inspection?: number; mechanic?: number };
}
/** What saving the costs does, or would do (admin_vehicle_costs()). */
interface CostCheck { checks: boolean; report: boolean; dry: boolean; short: { name: string; band_words: string | null; amount: number; least: number; test: number | null }[] }

/** One of the cards at the top: whether it's on, why or why not, and what turns it. */
interface Card { key: Kind; title: string; on: boolean; wanted: boolean; why: string; from: string | null }

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Vehicle checks (/admin/vehicle-checks, migrations 159 and 160): whether background checks and history reports are on and
 * why not, what each costs us (checked against our prices before it's saved), what each price has left once its checks are
 * paid for, what we've asked for and sold by the month, the latest reports, and who there is to book with. Every check is
 * paid for before it's asked for: while a price doesn't cover them, neither is on. Finance keeps the costs; support can
 * turn either off when a supplier's having trouble. Value my car is here too (migration 161): it costs nothing by make and
 * model, and by number plate it stays within the most our team would spend in a month.
 */
@Component({
  selector: 'tb-admin-vehicle-checks',
  imports: [RouterLink, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .vc-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px}
    .vc-card{display:flex;flex-direction:column;gap:12px;align-items:flex-start}
    h2{font-size:22px;font-weight:800}
    td.num,th.num{text-align:right}
  `,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    <tb-staff-state [loading]="!shown()" [failed]="page.failed()" (again)="page.load()" />
    @if (shown(); as d) {
      <div class="vc-two">
        @for (c of cards(d); track c.key) {
          <div class="admin-card vc-card" [attr.data-testid]="'vehicle-' + c.key">
            <span style="display:flex;gap:10px;align-items:center"><h2>{{ c.title }}</h2><span class="status-pill" [style.background]="c.on ? 'var(--mint)' : 'var(--panel)'" [attr.data-testid]="'vehicle-' + c.key + '-on'">{{ c.on ? w.on : w.off }}</span></span>
            <p class="muted" style="margin:0" [attr.data-testid]="'vehicle-' + c.key + '-why'">{{ c.why }}</p>
            @if (c.from) { <span class="hint" style="margin:0">{{ c.from }}</span> }
            @if (c.key === 'plates' && spent(d); as s) { <span class="hint" style="margin:0" data-testid="vehicle-plates-spent">{{ s }}</span> }
            @if (staff.can('vehicle-switch')) {
              <span class="pill-row">
                <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" [disabled]="busy()" (click)="turn(c.key, !c.wanted)" [attr.data-testid]="'vehicle-' + c.key + '-switch'">{{ c.wanted ? w.turnOff : w.turnOn }}</button>
                @if (c.key === 'value' && c.on && (d.value.show || !d.value.shown)) {
                  <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" [disabled]="busy()" (click)="turn('value_show', !d.value.show)" data-testid="vehicle-value-show">{{ d.value.show ? w.valueWait : w.valueShow }}</button>
                }
              </span>
            }
            @if (c.key === 'value' && c.on) { <a class="blue" routerLink="/value-my-car" style="font-weight:700">{{ w.valueOpen }}</a> }
          </div>
        }
      </div>
      @if (said(); as s) { <div [class]="s.ok ? 'notice ok' : 'notice bad'" [attr.role]="s.ok ? 'status' : 'alert'" data-testid="vehicle-said">{{ s.text }}</div> }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="vehicle-costs">
        <h2>{{ w.costs }}</h2>
        <span class="hint" style="margin:0">{{ w.costsLead }}</span>
        <div class="grid3">
          @for (f of w.costFields; track f[0]) {
            <label class="field"><span>{{ f[1] }}</span><input class="input" inputmode="decimal" [value]="costs()[f[0]]" [disabled]="!staff.can('vehicle-costs')" (input)="cost(f[0], $any($event.target).value)" [attr.data-testid]="'vehicle-cost-' + f[0]" /><span class="hint">{{ f[2] }}</span></label>
          }
        </div>
        @if (staff.can('vehicle-costs')) {
          <span class="pill-row" style="align-items:center">
            <button type="button" class="btn btn-soft" style="height:44px" [disabled]="busy()" (click)="save(true)" data-testid="vehicle-costs-check">{{ busy() === 'check' ? w.checking : w.check }}</button>
            <button type="button" class="btn btn-dark" style="height:44px" [disabled]="busy()" (click)="save(false)" data-testid="vehicle-costs-save">{{ busy() === 'save' ? w.saving : w.save }}</button>
          </span>
          @if (would(); as c) {
            <div class="notice" [class.ok]="!c.short.length" role="status" data-testid="vehicle-would">
              {{ c.short.length ? w.would.off : w.would.on }}
              @if (c.short.length) { <ul style="margin:8px 0 0;padding-left:20px">@for (x of c.short; track $index) { <li>{{ least(x) }}</li> }</ul> }
            </div>
          }
        }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="vehicle-prices">
        <h2>{{ w.prices }}</h2>
        <span class="hint" style="margin:0">{{ w.pricesLead }}</span>
        <div style="overflow-x:auto"><table class="table"><thead><tr>@for (c of w.priceColumns; track c; let i = $index) { <th [class.num]="i > 0">{{ c }}</th> }</tr></thead>
          <tbody>@for (p of d.prices ?? []; track p.product + '-' + p.band + '-' + p.test) {
            <tr><td>{{ p.name }}{{ band(p.band_words) }}{{ p.test !== null ? w.tested : '' }}</td><td class="num">{{ money(p.amount) }}</td><td class="num">{{ p.needs === null ? w.notYet : money(p.needs) }}</td>
              <td class="num" [style.color]="p.covered === false ? 'var(--berry-ink)' : null" [style.font-weight]="p.covered === false ? 700 : null">{{ p.spare === null ? w.notYet : p.covered === false ? w.short : money(p.spare) }}</td></tr>
          }</tbody></table></div>
        @if (staff.canOpen('/admin/prices')) { <a class="blue" routerLink="/admin/prices" style="font-weight:700;align-self:flex-start">{{ w.plan }}</a> }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="vehicle-used">
        <h2>{{ w.used }}</h2>
        @if (used(d).length) {
          <div style="overflow-x:auto"><table class="table"><thead><tr>@for (c of w.usedColumns; track c; let i = $index) { <th [class.num]="i > 1">{{ c }}</th> }</tr></thead>
            <tbody>@for (u of used(d); track $index) { <tr><td>{{ u.month }}</td><td>{{ u.what }}</td><td class="num">{{ u.records }}</td><td class="num">{{ u.owing }}</td><td class="num">{{ u.cost }}</td></tr> }</tbody></table></div>
        } @else { <p class="muted" style="margin:0">{{ w.usedNone }}</p> }
        @if (sold(d).length) { <h3 style="font-size:17px;font-weight:800;margin:6px 0 0">{{ w.sold }}</h3> @for (l of sold(d); track l) { <span>{{ l }}</span> } }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="vehicle-latest">
        <h2>{{ w.latest }}</h2>
        @if (d.latest.length) {
          <div style="overflow-x:auto"><table class="table"><thead><tr>@for (c of w.latestColumns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>@for (r of d.latest; track r.id) {
              <tr><td>{{ when(r.at) }}</td><td>{{ r.what }}</td>
                <td>@if (staff.canOpen('/admin/users')) { <a class="blue" [routerLink]="['/admin/users', r.member.id]">{{ r.member.name || r.member.id }}</a> } @else { {{ r.member.name || r.member.id }} }</td>
                <td>{{ money(r.amount) }}<br /><span class="muted">{{ r.ref }}{{ r.refunded ? ', ' + w.refunded : '' }}</span></td>
                <td>{{ w.reportStatus[r.status] ?? r.status }}@if (r.problem) { <br /><span class="muted">{{ r.problem }}</span> }</td></tr>
            }</tbody></table></div>
        } @else { <p class="muted" style="margin:0">{{ w.latestNone }}</p> }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:8px" data-testid="vehicle-book">
        <h2>{{ w.book }}</h2>
        <span>{{ booking('inspection', d) }}</span>
        <span>{{ booking('mechanic', d) }}</span>
        @if (staff.canOpen('/admin/partners')) { <a class="blue" routerLink="/admin/partners" style="font-weight:700;align-self:flex-start">{{ w.bookGo }}</a> }
      </div>
    }
  `,
})
export class AdminVehicleChecksPage {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  readonly w = VEHICLE_CHECKS_ADMIN;
  readonly money = moneyAuto;
  readonly when = staffWhen;
  readonly page = staffData(() => firstValueFrom(this.api.get<VehicleChecksAdmin>('/api/admin/vehicle-checks')));
  /** the page as it's shown: what was loaded, or what turning something on or off answered */
  readonly shown = signal<VehicleChecksAdmin | null>(null);
  readonly costs = signal<Record<string, string>>(Object.fromEntries(VEHICLE_CHECKS_ADMIN.costFields.map(([k]) => [k, ''])));
  readonly busy = signal<'' | 'check' | 'save' | 'turn'>('');
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly would = signal<CostCheck | null>(null);

  constructor() {
    privatePage(`${VEHICLE_CHECKS_ADMIN.title} · Admin`);
    effect(() => {
      const d = this.page.data();
      if (!d) return;
      untracked(() => {
        this.shown.set(d);
        this.costs.set(Object.fromEntries(VEHICLE_CHECKS_ADMIN.costFields.map(([k]) => [k, d.costs[k] != null ? String(d.costs[k]) : ''])));
      });
    });
    void this.page.load();
  }

  /** the cards at the top, in order */
  cards(d: VehicleChecksAdmin): Card[] {
    const v = d.value, n = String(v.models), one = v.models === 1 ? 0 : 1;
    return [
      { key: 'checks', title: this.w.checks, on: d.checks.on, wanted: d.checks.wanted, why: this.why('checks', d), from: d.checks.mark?.supplier ?? null },
      { key: 'reports', title: this.w.reports, on: d.reports.on, wanted: d.reports.wanted, why: this.why('reports', d), from: d.reports.mark?.supplier ?? null },
      { key: 'value', title: this.w.value, on: v.on, wanted: v.wanted, why: !v.on ? this.w.valueTeam : fill((v.shown ? this.w.valueIn : this.w.valueWaits)[one], { n, needed: String(v.needed) }), from: null },
      { key: 'plates', title: this.w.plates, on: v.plates, wanted: v.plates_wanted, from: v.mark?.supplier ?? null,
        why: v.plates ? fill(this.w.platesOn, { n: String(VALUE_LIMITS.plates), days: String(VALUE_LIMITS.plateDays) }) : this.w.platesWhy[v.plates_off ?? 'page'] ?? '' },
    ];
  }
  /** what's gone on number plates this month, once there's an amount to keep within */
  spent(d: VehicleChecksAdmin): string { return d.costs.value_month ? fill(this.w.platesSpent, { spent: moneyAuto(d.value.spent), most: moneyAuto(d.costs.value_month) }) : ''; }
  /** what a switched-on one does, or why it's off */
  private why(k: 'checks' | 'reports', d: VehicleChecksAdmin): string {
    const s = d[k];
    if (s.on) return k === 'reports' ? this.w.reportsOn : d.checks.owing ? this.w.checksOn : `${this.w.checksOn} ${this.w.checksNoOwing}`;
    return fill(this.w.why[s.off?.why ?? 'supplier'] ?? '', { prices: (s.off?.prices ?? []).join(', ') });
  }
  band(words: string | null): string { return words ? fill(this.w.band, { band: words }) : ''; }
  least(x: CostCheck['short'][number]): string { return fill(this.w.would.least, { name: x.name, band: this.band(x.band_words) + (x.test !== null ? this.w.tested : ''), amount: moneyAuto(x.amount), least: moneyAuto(x.least) }); }
  cost(k: string, value: string): void {
    this.costs.update((c) => ({ ...c, [k]: value }));
    this.would.set(null);
  }

  private month(m: string): string { const [y, n] = m.split('-').map(Number); return `${MONTHS[n - 1] ?? ''} ${y}`; }
  /** the table of what we've asked for: each month's, by what paid for it, then its reports */
  used(d: VehicleChecksAdmin): { month: string; what: string; records: string; owing: string; cost: string }[] {
    const n = (v: number) => v.toLocaleString('en-AU'), c = (v: number | null) => (v === null ? this.w.notYet : moneyAuto(v));
    return (d.months ?? []).flatMap((m) => [
      ...m.reads.map((r) => ({ month: this.month(m.month), what: this.w.usedWhy[r.why] ?? r.why, records: n(r.records), owing: n(r.owing), cost: c(r.cost) })),
      ...(m.reports.n ? [{ month: this.month(m.month), what: `${this.w.usedReports}: ${n(m.reports.n)}`, records: this.w.notYet, owing: this.w.notYet, cost: c(m.reports.cost) }] : []),
      ...(m.plates.n ? [{ month: this.month(m.month), what: `${this.w.usedPlates}: ${n(m.plates.n)}`, records: this.w.notYet, owing: this.w.notYet, cost: c(m.plates.cost) }] : []),
    ]);
  }
  sold(d: VehicleChecksAdmin): string[] {
    return (d.months ?? []).flatMap((m) => m.sold.map((s) => fill(this.w.soldLine, {
      month: this.month(m.month), n: `${s.n.toLocaleString('en-AU')} ${this.w.soldNames[s.kind]?.[s.n === 1 ? 0 : 1] ?? s.kind}`, net: moneyAuto(s.net), back: s.refunded ? fill(this.w.soldBack, { n: String(s.refunded) }) : '',
    })));
  }
  booking(k: 'inspection' | 'mechanic', d: VehicleChecksAdmin): string {
    const n = d.partners[k] ?? 0;
    return n ? fill(this.w.bookLine[k][n === 1 ? 0 : 1], { n: String(n) }) : this.w.bookNone[k];
  }

  async turn(what: Switch, on: boolean): Promise<void> {
    this.busy.set('turn');
    this.said.set(null);
    try {
      const a = await firstValueFrom(this.api.post<{ page: VehicleChecksAdmin; note?: string }>('/api/admin/vehicle-switch', { what, on }));
      this.shown.set(a.page);
      this.said.set({ ok: true, text: a.note ?? '' });
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.busy.set('');
    }
  }

  async save(dry: boolean): Promise<void> {
    this.busy.set(dry ? 'check' : 'save');
    this.said.set(null);
    this.would.set(null);
    try {
      const a = await firstValueFrom(this.api.post<{ check: CostCheck; note?: string }>('/api/admin/vehicle-costs', { ...this.costs(), dry }));
      this.would.set(a.check);
      if (!dry) {
        this.said.set({ ok: true, text: a.note ?? '' });
        void this.page.load();
      }
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.busy.set('');
    }
  }
}
