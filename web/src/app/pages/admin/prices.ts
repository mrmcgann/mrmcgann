import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { agoFrom } from '@/lib/staffViews';
import { PRICES_PAGE, priceDay } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import type { PriceTest } from '@/lib/priceTests';
import { PriceTestsPanel } from './price-tests';

/** A price in the catalogue (catalogue_products, in a band where it has bands), with the price in force today. */
export interface CatalogueProduct {
  code: string; band: number | null; name: string; kind: 'amount' | 'rate'; limit: 'min' | 'cap' | null;
  plannable: boolean; notice: number; earliest: string; account: string;
  amount: number | null; rate: number | null; lim: number | null; since: string | null; launch: boolean; words: string | null;
}
/** A change planned and not started yet. */
export interface PlannedPrice {
  id: number; product: string; band: number | null; name: string; starts_on: string; words: string; why: string; rise: boolean;
  told_at: string | null; told: number; planned_at: string;
}
/** A change that started, or was cancelled before it did. */
export interface ChangedPrice { id: number; name: string; starts_on: string; words: string; why: string; rise: boolean; cancelled: boolean; at: string }
/** GET /api/admin/prices: catalogue_now(), with the price tests (migration 145) and the categories a test can be in. */
export interface StaffPrices {
  today: string; members: number; products: CatalogueProduct[]; planned: PlannedPrice[]; changed: ChangedPrice[];
  check: { at: string; value: Record<string, unknown> } | null;
  tests?: PriceTest[]; categories?: string[];
}
/** What checking a change said (admin_price_plan with dry): whether it's a rise, and what members would be told. */
interface PlanCheck { dry: boolean; rise: boolean; earliest: string; title: string | null; body: string | null; members: number; was: string | null; price: string }

/** A price and its band as one value for the picker ("auction.basic|0", "topup.fee|"). */
const keyOf = (p: { code: string; band: number | null }) => `${p.code}|${p.band ?? ''}`;

/** The day after a "YYYY-MM-DD" day, the same way. */
function dayAfter(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Planning a change (POST /api/admin/price-plan): the price, what it becomes and the day it starts, checked first with
 * dry (nothing done: whether it's a rise, and the email every member would get), then planned exactly as checked.
 * Changing anything after the check asks for it to be checked again.
 */
@Component({
  selector: 'tb-price-plan',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (checked(); as c) {
      <div style="display:flex;flex-direction:column;gap:10px" data-testid="plan-preview">
        <p style="margin:0"><b>{{ c.said.rise ? w.rise(c.said.members) : w.cut }}</b></p>
        @if (c.said.rise && c.said.title) {
          <blockquote style="margin:0;padding:12px 16px;border-left:4px solid var(--ink);background:var(--panel2);display:flex;flex-direction:column;gap:6px" data-testid="plan-email">
            <b>{{ c.said.title }}</b><span>{{ c.said.body }}</span>
          </blockquote>
        }
        <p style="margin:0">{{ w.fromTo(c.said.was, c.said.price) }}</p>
        <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button type="button" class="btn btn-dark" style="height:40px;font-size:14px;padding:0 16px" [disabled]="busy()" (click)="plan()" data-testid="plan-confirm">{{ busy() ? '…' : w.confirm(c.said.rise, c.said.members) }}</button>
          <button type="button" class="linkbtn" style="font-size:14px" (click)="edit()" data-testid="plan-edit">{{ w.edit }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
        </span>
      </div>
    } @else {
      <form (submit)="check($event)" (input)="changed()" (change)="changed()" novalidate style="display:flex;flex-direction:column;gap:12px;max-width:560px" data-testid="plan-form">
        <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.product }}
          <select class="input" name="product" style="height:42px" [value]="choice()" (change)="choice.set($any($event.target).value)" data-testid="plan-product">
            <option value="">{{ w.choose }}</option>
            @for (p of options(); track keyOf(p)) { <option [value]="keyOf(p)">{{ w.option(p.name, p.words) }}</option> }
          </select>
        </label>
        @if (chosen(); as p) {
          @if (p.kind === 'amount') {
            <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.amount }}
              <input class="input" name="amount" type="number" inputmode="decimal" min="0" step="0.01" style="height:42px;width:200px" [value]="last()['amount'] ?? ''" data-testid="plan-amount" />
            </label>
          } @else {
            <span style="display:flex;gap:12px;flex-wrap:wrap">
              <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.rate }}
                <input class="input" name="rate" type="number" inputmode="decimal" min="0" step="0.01" style="height:42px;width:160px" [value]="last()['rate'] ?? ''" data-testid="plan-rate" />
              </label>
              <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.limit(p.limit) }}
                <input class="input" name="lim" type="number" inputmode="decimal" min="0" step="0.01" style="height:42px;width:160px" [value]="last()['lim'] ?? ''" data-testid="plan-lim" />
              </label>
            </span>
          }
          <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.starts }}
            <input class="input" name="starts" type="date" [min]="tomorrow()" style="height:42px;width:200px" [value]="last()['starts'] ?? ''" data-testid="plan-starts" />
            <span>{{ w.earliest(p.earliest) }}</span>
          </label>
          <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.whyLabel }}
            <input class="input" name="why" maxlength="300" style="height:42px" [value]="last()['why'] ?? ''" data-testid="plan-why" />
          </label>
        }
        <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:40px;font-size:14px;padding:0 16px" [disabled]="busy()" data-testid="plan-check">{{ busy() ? w.checking : w.check }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
        </span>
      </form>
    }
  `,
})
export class PricePlanForm {
  private readonly api = inject(Api);
  readonly w = PRICES_PAGE;
  readonly keyOf = keyOf;
  readonly products = input.required<CatalogueProduct[]>();
  /** today in Brisbane, as the API gives it: a change starts after it */
  readonly today = input.required<string>();
  readonly planned = output<unknown>();
  readonly choice = signal('');
  /** what was last typed, so changing it after a check starts from there */
  readonly last = signal<Record<string, string>>({});
  readonly checked = signal<{ payload: Record<string, unknown>; said: PlanCheck } | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly options = computed(() => this.products().filter((p) => p.plannable));
  readonly chosen = computed(() => this.options().find((p) => keyOf(p) === this.choice()) ?? null);
  readonly tomorrow = computed(() => dayAfter(this.today()));

  /** anything changed after a check is checked again */
  changed(): void {
    this.error.set(null);
  }

  edit(): void {
    this.checked.set(null);
    this.error.set(null);
  }

  async check(e: Event): Promise<void> {
    e.preventDefault();
    const p = this.chosen();
    if (!p) { this.error.set(this.w.chooseFirst); return; }
    const f = new FormData(e.target as HTMLFormElement);
    const field = (k: string) => String(f.get(k) ?? '').trim();
    this.last.set({ amount: field('amount'), rate: field('rate'), lim: field('lim'), starts: field('starts'), why: field('why') });
    const payload: Record<string, unknown> = { product: p.code, band: p.band, starts: field('starts'), why: field('why') };
    if (p.kind === 'amount') payload['amount'] = field('amount');
    else {
      // staff type a percentage; the catalogue keeps the share (3 → 0.03)
      payload['rate'] = field('rate') === '' ? '' : Number(field('rate')) / 100;
      payload['lim'] = field('lim');
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ plan: PlanCheck }>('/api/admin/price-plan', { ...payload, dry: true }));
      this.checked.set({ payload, said: r.plan });
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  /** planned exactly as it was checked */
  async plan(): Promise<void> {
    const c = this.checked();
    if (!c) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.planned.emit(await firstValueFrom(this.api.post<unknown>('/api/admin/price-plan', c.payload)));
      this.checked.set(null);
      this.last.set({});
      this.choice.set('');
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * Prices (/admin/prices; migration 74, the money engine's catalogue): everything Tyrebiter charges, what members pay
 * today and since when, the changes planned (each one cancellable until it starts, telling the members emailed about a
 * rise), planning one, what changed before, and the settings held to the catalogue (Check now; put the catalogue's
 * prices back when one was changed any other way, which Site health shows too). Price tests (migration 145) have their
 * own part: PriceTestsPanel.
 */
@Component({
  selector: 'tb-admin-prices',
  imports: [StaffAction, StaffState, PricePlanForm, PriceTestsPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    <p class="muted" style="margin:0">{{ w.notice }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="prices-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="prices-check">
        <h2 style="font-size:22px;font-weight:800">{{ w.settingsHead }}</h2>
        <p class="muted" style="margin:0">{{ w.checkLede }}</p>
        @if (d.check; as c) {
          @if (wrong(c.value); as bad) {
            @if (bad.length) {
              <div class="notice bad" role="alert" style="display:flex;flex-direction:column;gap:6px">
                <b>{{ w.checkBad(bad.length) }}</b>
                @for (x of bad; track $index) { <span>{{ w.wrongLine(x) }}</span> }
              </div>
              <span><tb-staff-action action="prices-restore" [label]="w.restore" [confirmText]="w.restoreAsk" testid="prices-restore" (done)="restored($event)" /></span>
            } @else { <p style="margin:0">{{ w.checkOk(since(c.at)) }}</p> }
          }
        } @else { <p class="muted" style="margin:0">{{ w.notChecked }}</p> }
        <span><tb-staff-action action="prices-check" [label]="w.checkNow" tone="soft" testid="prices-check-now" (done)="checkedNow($event)" /></span>
      </div>

      <div class="admin-card" style="overflow-x:auto" data-testid="prices-list">
        <table class="table">
          <thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
          <tbody>@for (p of d.products; track keyOf(p)) {
            <tr [attr.data-testid]="'price-' + p.code + (p.band === null ? '' : '-' + p.band)">
              <td>{{ p.name }}</td>
              <td style="font-variant-numeric:tabular-nums;font-weight:700">{{ p.words ?? w.noPrice }}</td>
              <td>{{ p.launch ? w.atLaunch : p.since ? day(p.since) : '–' }}</td>
              <td>
                @if (nextOf(d, p); as n) { {{ w.next(n.words, n.starts_on) }} }
                @else if (!p.plannable) { <span class="muted">{{ w.withBilling }}</span> }
              </td>
            </tr>
          }</tbody>
        </table>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="prices-planned">
        <h2 style="font-size:22px;font-weight:800">{{ w.planned }}</h2>
        @for (x of d.planned; track x.id) {
          <div style="display:flex;flex-direction:column;gap:4px;padding:10px 0;border-top:1px solid var(--line)" [attr.data-testid]="'planned-' + x.id">
            <b>{{ x.name }}: {{ w.next(x.words, x.starts_on) }}</b>
            <span>{{ x.rise && x.told_at ? w.toldLine(x.told, x.told_at) : w.cutLine }}</span>
            <span class="muted">{{ w.why(x.why) }}</span>
            <span><tb-staff-action action="price-cancel" [payload]="{ id: x.id }" [label]="w.cancel" tone="bad" [confirmText]="w.cancelAsk(x.rise)"
              [testid]="'cancel-' + x.id" (done)="cancelled($event)" /></span>
          </div>
        } @empty { <p class="muted" style="margin:0">{{ w.nonePlanned }}</p> }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="prices-plan">
        <h2 style="font-size:22px;font-weight:800">{{ w.plan }}</h2>
        <p class="muted" style="margin:0">{{ w.planLede }}</p>
        <tb-price-plan [products]="d.products" [today]="d.today" (planned)="planned($event)" />
      </div>

      <tb-price-tests [tests]="d.tests ?? []" [products]="d.products" [categories]="d.categories ?? []" [today]="d.today" (changed)="page.load()" />

      @if (d.changed.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:6px" data-testid="prices-changed">
          <h2 style="font-size:22px;font-weight:800">{{ w.changed }}</h2>
          @for (x of d.changed; track x.id) {
            <p style="margin:0" [attr.data-testid]="'changed-' + x.id"><b>{{ x.name }}:</b> {{ w.changedLine(x) }} <span class="muted">{{ w.why(x.why) }}</span></p>
          }
        </div>
      }
    }
  `,
})
export class AdminPricesPage {
  private readonly api = inject(Api);
  readonly w = PRICES_PAGE;
  readonly keyOf = keyOf;
  readonly page = staffData(() => firstValueFrom(this.api.get<StaffPrices>('/api/admin/prices')));
  readonly notice = signal<string | null>(null);

  constructor() {
    privatePage(`${PRICES_PAGE.title} · Admin`);
    void this.page.load();
  }

  /** the change waiting for a price, if one is */
  nextOf(d: StaffPrices, p: CatalogueProduct): PlannedPrice | null {
    return d.planned.find((x) => x.product === p.code && x.band === p.band) ?? null;
  }

  /** the prices the settings hold that aren't the catalogue's, from the latest check */
  wrong(v: Record<string, unknown>): Record<string, unknown>[] {
    const list = v['products'];
    return Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : [];
  }

  day(d: string): string {
    return priceDay(d);
  }

  since(at: string): string {
    return `${agoFrom(at)} ago`;
  }

  planned(answer: unknown): void {
    const told = Number((answer as { plan?: { told?: unknown } } | null)?.plan?.told) || 0;
    this.notice.set(this.w.done(told));
    void this.page.load();
  }

  cancelled(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.cancelled(Number((answer as { cancelled?: { told?: unknown } } | null)?.cancelled?.told) || 0));
    void this.page.load();
  }

  restored(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.restored(Number((answer as { check?: { restored?: unknown } } | null)?.check?.restored) || 0));
    void this.page.load();
  }

  checkedNow(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.checked);
    void this.page.load();
  }
}
