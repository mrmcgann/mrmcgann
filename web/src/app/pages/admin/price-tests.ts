import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { CAT } from '@/lib/vehicles';
import { priceDay } from '@/lib/staffWords';
import {
  PRICE_TEST_PRODUCTS, PRICE_TEST_STATES, PRICE_TESTS_PAGE, brisbaneDayOf, priceTestProblem, priceTestView,
  type PriceTest, type PriceTestForm, type PriceTestItem,
} from '@/lib/priceTests';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import type { CatalogueProduct } from './prices';

/** A price and its band as one value for the picker ("auction.standard|0", "extra.feature|") */
const keyOf = (p: { code: string; band: number | null }) => `${p.code}|${p.band ?? ''}`;
/** "YYYY-MM-DD" days later */
function daysAfter(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const categoryName = (c: string) => CAT[c]?.label ?? c;

/** What checking a test said (admin_price_test_plan with dry): its prices against the usual, a rise, and the email */
interface TestCheck {
  dry: boolean; rise: boolean; earliest: string; members: number; group: number; title: string | null; body: string | null;
  items: (PriceTestItem & { rise: boolean })[];
}

/**
 * Planning a price test (POST /api/admin/price-test-plan { test, dry }): its prices (a listing's packages and promotions,
 * each at a price of its own), where, how many members and when, checked here first (priceTestProblem(), the database's
 * own words), then by the database with dry (nothing done: each price against the usual one, and for a higher price, the
 * email its test group will get), then planned exactly as checked. Changing anything after the check asks for it again.
 */
@Component({
  selector: 'tb-price-test-plan',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (checked(); as c) {
      <div style="display:flex;flex-direction:column;gap:10px" data-testid="test-preview">
        @for (x of c.said.items; track $index) { <span>{{ w.itemLine(x) }}</span> }
        <p style="margin:0"><b>{{ c.said.rise ? w.rise(c.said.group) : w.lower(c.said.group, c.said.members) }}</b></p>
        @if (c.said.rise && c.said.title) {
          <blockquote style="margin:0;padding:12px 16px;border-left:4px solid var(--ink);background:var(--panel2);display:flex;flex-direction:column;gap:6px" data-testid="test-email">
            <b>{{ c.said.title }}</b><span>{{ c.said.body }}</span>
          </blockquote>
        }
        <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button type="button" class="btn btn-dark" style="height:40px;font-size:14px;padding:0 16px" [disabled]="busy()" (click)="plan()" data-testid="test-confirm">{{ busy() ? '…' : w.confirm(c.said.rise, c.said.group) }}</button>
          <button type="button" class="linkbtn" style="font-size:14px" (click)="edit()" data-testid="test-edit">{{ w.edit }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
        </span>
      </div>
    } @else {
      <form (submit)="check($event)" (input)="error.set(null)" (change)="error.set(null)" novalidate style="display:flex;flex-direction:column;gap:12px;max-width:640px" data-testid="test-form">
        <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.name }}
          <input class="input" maxlength="60" style="height:42px" [placeholder]="w.namePlaceholder" [value]="name()" (input)="name.set($any($event.target).value)" data-testid="test-name" />
        </label>
        <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.why }}
          <input class="input" maxlength="300" style="height:42px" [value]="why()" (input)="why.set($any($event.target).value)" data-testid="test-why" />
        </label>
        <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px">
          <legend class="hint" style="padding:0;margin-bottom:4px">{{ w.prices }}</legend>
          @for (r of rows(); track $index; let i = $index) {
            <span style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap" [attr.data-testid]="'test-row-' + i">
              <label class="hint" style="display:flex;flex-direction:column;gap:4px;flex:1 1 260px;min-width:0">{{ w.price }}
                <select class="input" style="height:42px" [value]="r.key" (change)="setRow(i, 'key', $any($event.target).value)" [attr.data-testid]="'test-product-' + i">
                  <option value="">{{ w.choose }}</option>
                  @for (p of options(); track keyOf(p)) { <option [value]="keyOf(p)" [selected]="keyOf(p) === r.key">{{ w.option(p.name, p.words) }}</option> }
                </select>
              </label>
              <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.amount }}
                <input class="input" type="number" inputmode="decimal" min="0" step="0.01" style="height:42px;width:140px" [value]="r.amount" (input)="setRow(i, 'amount', $any($event.target).value)" [attr.data-testid]="'test-amount-' + i" />
              </label>
              @if (rows().length > 1) { <button type="button" class="linkbtn" style="font-size:13px;height:42px" (click)="removeRow(i)" [attr.data-testid]="'test-remove-' + i">{{ w.remove }}</button> }
            </span>
          }
          @if (rows().length < max) { <span><button type="button" class="linkbtn" style="font-size:14px" (click)="addRow()" data-testid="test-add">{{ w.add }}</button></span> }
        </fieldset>
        <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:6px">
          <legend class="hint" style="padding:0;margin-bottom:4px">{{ w.categories }}</legend>
          <label style="display:flex;gap:8px;align-items:center"><input type="radio" name="test-where" [checked]="!some()" (change)="some.set(false)" data-testid="test-every" /> {{ w.everyCategory }}</label>
          <label style="display:flex;gap:8px;align-items:center"><input type="radio" name="test-where" [checked]="some()" (change)="some.set(true)" data-testid="test-some" /> {{ w.onlySome }}</label>
          @if (some()) {
            <span style="display:flex;gap:6px 16px;flex-wrap:wrap;padding-left:24px">
              @for (c of categories(); track c) {
                <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" [checked]="cats().includes(c)" (change)="toggleCat(c)" [attr.data-testid]="'test-cat-' + c" /> {{ catName(c) }}</label>
              }
            </span>
          }
        </fieldset>
        <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.share }}
          <input class="input" type="number" inputmode="numeric" min="1" max="50" step="1" style="height:42px;width:120px" [value]="share()" (input)="share.set($any($event.target).value)" data-testid="test-share" />
          <span>{{ w.shareHint }}</span>
        </label>
        <span style="display:flex;gap:12px;flex-wrap:wrap">
          <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.starts }}
            <input class="input" type="date" [min]="tomorrow()" style="height:42px;width:200px" [value]="starts()" (input)="starts.set($any($event.target).value)" data-testid="test-starts" />
          </label>
          <label class="hint" style="display:flex;flex-direction:column;gap:4px">{{ w.ends }}
            <input class="input" type="date" [min]="starts()" style="height:42px;width:200px" [value]="ends()" (input)="ends.set($any($event.target).value)" data-testid="test-ends" />
          </label>
        </span>
        <span class="hint" style="margin-top:-6px">{{ w.daysHint }}</span>
        <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:40px;font-size:14px;padding:0 16px" [disabled]="busy()" data-testid="test-check">{{ busy() ? w.checking : w.check }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="test-error">{{ e }}</span> }
        </span>
      </form>
    }
  `,
})
export class PriceTestPlanForm {
  private readonly api = inject(Api);
  readonly w = PRICE_TESTS_PAGE;
  readonly keyOf = keyOf;
  readonly catName = categoryName;
  readonly max = 12;
  readonly products = input.required<CatalogueProduct[]>();
  readonly categories = input.required<string[]>();
  /** today in Brisbane, as the API gives it */
  readonly today = input.required<string>();
  readonly planned = output<unknown>();
  readonly name = signal('');
  readonly why = signal('');
  readonly rows = signal<{ key: string; amount: string }[]>([{ key: '', amount: '' }]);
  readonly some = signal(false);
  readonly cats = signal<string[]>([]);
  readonly share = signal('10');
  readonly starts = signal('');
  readonly ends = signal('');
  readonly checked = signal<{ test: PriceTestForm; said: TestCheck } | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  /** a listing's packages and promotions, and a part's, each in its band */
  readonly options = computed(() => this.products().filter((p) => (PRICE_TEST_PRODUCTS as readonly string[]).includes(p.code)));
  readonly tomorrow = computed(() => daysAfter(this.today(), 1));

  constructor() {
    // tomorrow for 2 weeks, until staff choose otherwise
    effect(() => {
      const t = this.today();
      if (!this.starts()) { this.starts.set(daysAfter(t, 1)); this.ends.set(daysAfter(t, 14)); }
    });
  }

  setRow(i: number, field: 'key' | 'amount', value: string): void {
    this.rows.update((r) => r.map((x, j) => (j === i ? { ...x, [field]: value } : x)));
  }
  addRow(): void { this.rows.update((r) => (r.length < this.max ? [...r, { key: '', amount: '' }] : r)); }
  removeRow(i: number): void { this.rows.update((r) => r.filter((_, j) => j !== i)); }
  toggleCat(c: string): void { this.cats.update((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c])); }

  /** the test as it's sent: each price by its code and band, its amount a number */
  private form(): PriceTestForm {
    return {
      name: this.name().trim(), why: this.why().trim(), share: this.share().trim() === '' ? '' : Number(this.share()),
      starts_on: this.starts(), ends_on: this.ends(), categories: this.some() ? this.cats() : null,
      items: this.rows().map((r) => {
        const [code, band] = r.key.split('|');
        return { product: code ?? '', band: band ? Number(band) : null, amount: r.amount.trim() === '' ? '' : Number(r.amount) };
      }),
    };
  }

  edit(): void {
    this.checked.set(null);
    this.error.set(null);
  }

  async check(e: Event): Promise<void> {
    e.preventDefault();
    const test = this.form();
    const problem = priceTestProblem(test, this.today(), this.categories());
    if (problem) { this.error.set(problem); return; }
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ test: TestCheck }>('/api/admin/price-test-plan', { test, dry: true }));
      this.checked.set({ test, said: r.test });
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
      this.planned.emit(await firstValueFrom(this.api.post<unknown>('/api/admin/price-test-plan', { test: c.test })));
      this.checked.set(null);
      this.name.set('');
      this.why.set('');
      this.rows.set([{ key: '', amount: '' }]);
      this.some.set(false);
      this.cats.set([]);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}

/** One test's lines: its prices, when, how many, where, who was told and who's seen it, and why it stopped */
@Component({
  selector: 'tb-price-test-lines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let t = test();
    <span><b>{{ t.name }}</b>&ngsp;<span class="tag" style="margin-left:6px" [attr.data-testid]="'test-state-' + t.id">{{ states[t.state] }}</span></span>
    @for (x of t.items; track $index) { <span>{{ w.itemLine(x) }}</span> }
    <span class="muted">{{ w.dates(day(t.starts_on), day(t.ends_on)) }}. {{ w.shareLine(t.share) }}. {{ w.inCategories(names(t.categories)) }}.</span>
    @if (t.rise && t.told_at) { <span>{{ w.toldLine(t.told, day(t.told_at)) }}</span> }
    <span class="muted">{{ w.seenLine(t.seen.test, t.seen.control) }}</span>
    @if (t.stopped_at && t.stop_why) { <span>{{ w.stoppedLine(t.state === 'cancelled', day(t.stopped_at), t.stop_why, t.stopped_by) }}</span> }
    <span class="muted">{{ t.why }}</span>
  `,
})
export class PriceTestLines {
  readonly w = PRICE_TESTS_PAGE;
  readonly states = PRICE_TEST_STATES;
  readonly test = input.required<PriceTest>();
  day(d: string): string { return priceDay(brisbaneDayOf(d)); }
  names(c: string[] | null): string[] | null { return c ? c.map(categoryName) : null; }
}

/**
 * Price tests on Admin → Prices (migration 145): each test with where it's up to (stopped or cancelled asked on the
 * page, saying why), planning one, and one test (?test=<id>) with what came of it: each group side by side, whether the
 * test group listed more or less often and earned us more or less, and what each chose (priceTestView()).
 */
@Component({
  selector: 'tb-price-tests',
  imports: [RouterLink, StaffAction, StaffState, PriceTestPlanForm, PriceTestLines],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="price-tests">
      <h2 style="font-size:22px;font-weight:800">{{ w.head }}</h2>
      <p class="muted" style="margin:0">{{ w.lede }}</p>
      <p class="muted" style="margin:0">{{ w.rules }}</p>
      @if (notice(); as n) { <div class="notice ok" role="status" data-testid="tests-notice">{{ n }}</div> }
      @if (openId()) {
        <span><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{ test: null }" queryParamsHandling="merge" data-testid="test-back">{{ w.back }}</a></span>
        <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
        @if (one.data(); as t) {
          <div style="display:flex;flex-direction:column;gap:6px" data-testid="test-one">
            <tb-price-test-lines [test]="t" />
            @if (t.state === 'planned' || t.state === 'running') { <span>@let running = t.state === 'running';
              <tb-staff-action action="price-test-stop" [payload]="{ id: t.id }" [label]="w.stop(running)" tone="bad" [confirmText]="w.stopAsk(running, t.told)"
                [field]="{ name: 'why', placeholder: w.stopWhy }" testid="test-stop" (done)="stopped($event)" /></span> }
          </div>
          @if (view(); as v) {
            <h3 style="font-size:18px;font-weight:800;margin-top:8px">{{ w.results }}</h3>
            <p class="muted" style="margin:0">{{ w.resultsLede }}</p>
            @if (v.earlyLine) { <div class="notice" data-testid="test-early">{{ v.earlyLine }}</div> }
            <div style="overflow-x:auto">
              <table class="table" data-testid="test-results">
                <thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}</th> }</tr></thead>
                <tbody>@for (r of v.rows; track $index) { <tr><td>{{ r.label }}</td><td style="font-variant-numeric:tabular-nums">{{ r.test }}</td><td style="font-variant-numeric:tabular-nums">{{ r.control }}</td></tr> }</tbody>
              </table>
            </div>
            @if (!v.early) {
              <p style="margin:0" data-testid="test-listed"><b>{{ v.listed.line }}</b></p>
              <p style="margin:0" data-testid="test-earned"><b>{{ v.earned.line }}</b></p>
            }
            <p class="muted" style="margin:0;font-size:13px">{{ w.how }}</p>
          }
        }
      } @else {
        @for (t of tests(); track t.id) {
          <div style="display:flex;flex-direction:column;gap:4px;padding:10px 0;border-top:1px solid var(--line)" [attr.data-testid]="'test-' + t.id">
            <tb-price-test-lines [test]="t" />
            <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <a class="btn btn-soft" style="height:36px;font-size:13px;padding:0 14px" [routerLink]="[]" [queryParams]="{ test: t.id }" queryParamsHandling="merge" [attr.data-testid]="'test-open-' + t.id">{{ w.open }}</a>
              @if (t.state === 'planned' || t.state === 'running') { @let running = t.state === 'running';
                <tb-staff-action action="price-test-stop" [payload]="{ id: t.id }" [label]="w.stop(running)" tone="bad" [confirmText]="w.stopAsk(running, t.told)"
                  [field]="{ name: 'why', placeholder: w.stopWhy }" [testid]="'test-stop-' + t.id" (done)="stopped($event)" /> }
            </span>
          </div>
        } @empty { <p class="muted" style="margin:0">{{ w.none }}</p> }
        <h3 style="font-size:18px;font-weight:800;margin-top:8px">{{ w.plan }}</h3>
        <tb-price-test-plan [products]="products()" [categories]="categories()" [today]="today()" (planned)="planned($event)" />
      }
    </div>
  `,
})
export class PriceTestsPanel {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = PRICE_TESTS_PAGE;
  readonly tests = input.required<PriceTest[]>();
  readonly products = input.required<CatalogueProduct[]>();
  readonly categories = input.required<string[]>();
  readonly today = input.required<string>();
  /** planned or stopped: Admin → Prices reads them again */
  readonly changed = output<void>();
  readonly notice = signal<string | null>(null);
  /** the test opened (?test=<id>) */
  private readonly asked = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('test'))), { initialValue: null });
  readonly openId = computed(() => { const a = this.asked(); return a && /^\d{1,12}$/.test(a) ? Number(a) : null; });
  readonly one = staffData(() => firstValueFrom(this.api.get<PriceTest>(`/api/admin/prices/tests/${this.openId()}`)));
  readonly view = computed(() => {
    const t = this.one.data();
    return t?.results ? priceTestView(t.results, t.items) : null;
  });

  constructor() {
    effect(() => {
      if (this.openId()) { this.one.data.set(null); void this.one.load(); }
    });
  }

  planned(answer: unknown): void {
    const told = Number((answer as { test?: { told?: unknown } } | null)?.test?.told) || 0;
    this.notice.set(this.w.done(told));
    this.changed.emit();
  }

  stopped(answer: unknown): void {
    this.notice.set(saidNote(answer) || this.w.stopped(Number((answer as { test?: { stoppedTold?: unknown } } | null)?.test?.stoppedTold) || 0));
    if (this.openId()) void this.one.load();
    this.changed.emit();
  }
}
