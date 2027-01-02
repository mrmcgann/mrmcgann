import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import {
  MONTH_END, bookDay, bookMonth, brisbaneDay, left, monthFill, monthReport, monthState, monthStep, stepView, stuck, type MonthEndData, type ReportTable,
} from '@/lib/monthEnd';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Staff, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** One of the report's tables: its first column in words, the rest amounts lined up on the right (what was done by hand is words). */
@Component({
  selector: 'tb-report-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:flex;flex-direction:column;gap:8px;min-width:0}
    .tw{overflow-x:auto}
    td.num,th.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    tr.total td{font-weight:800}
    td{font-size:15px}
    p{margin:0;font-size:14px;color:var(--muted);line-height:1.5}
  `,
  template: `
    @if (t().rows.length) {
      <div class="tw"><table class="table" [attr.aria-label]="t().title">
        @if (t().columns.length > 2) { <thead><tr>@for (c of t().columns; track $index; let i = $index) { <th [class.num]="amount(i)">{{ c }}</th> }</tr></thead> }
        <tbody>@for (r of t().rows; track $index) { <tr [class.total]="r.total">@for (c of r.cells; track $index; let i = $index) { <td [class.num]="amount(i)">{{ c }}</td> }</tr> }</tbody>
      </table></div>
    }
    @for (n of t().notes; track n) { <p>{{ n }}</p> }
  `,
})
export class ReportTableView {
  readonly t = input.required<ReportTable>();
  /** which columns are amounts */
  amount(i: number): boolean { return this.t().key === 'hand' ? i === 2 : i > 0; }
}

/**
 * Month-end (/admin/month-end?m=YYYY-MM = GET /api/admin/month-end: admin_month_end(), migration 172): what's left to do
 * before a month is done, each step with where it's done; closing it (from then on nothing's posted into it), saying why if
 * something's left; its report, as the accountant gets it (monthReport(), the PDF's own tables), with the PDF, the
 * spreadsheets and the file for Xero; how GST is reported; and what's been closed. An owner can open the last one again.
 */
@Component({
  selector: 'tb-admin-month-end',
  imports: [RouterLink, ReportTableView, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    h2{font-size:22px;font-weight:800}
    .card{display:flex;flex-direction:column;gap:12px;min-width:0}
    .todo{list-style:none;margin:0;padding:0;display:grid}
    .todo li{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--line);font-size:16px;line-height:1.45}
    .todo li:last-child{border-bottom:0}
    .mark{flex:none;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:14px;font-weight:800;border:2px solid var(--ink)}
    .fin .mark{background:var(--mint);border-color:var(--mint)}
    .peek .mark{background:var(--sun);border-color:var(--sun)}
    .todo .what{flex:1;min-width:0;display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline}
    .shut{--field:#FFFFFF;display:flex;flex-direction:column;gap:12px;background:var(--panel);border-radius:16px;padding:16px}
    .shut p{margin:0;font-size:16px;line-height:1.5}
    .go{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .files{display:grid;gap:0}
    .files a{display:flex;align-items:center;min-height:44px;font-weight:700}
    .log{list-style:none;margin:0;padding:0;display:grid;gap:10px;font-size:15px;line-height:1.5}
    details>summary{cursor:pointer;font-size:22px;font-weight:800;min-height:44px;display:flex;align-items:center}
    details>summary::before{content:"+";content:"+" / "";display:inline-block;width:24px;font-weight:700}
    details[open]>summary::before{content:"–";content:"–" / ""}
  `,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <nav class="pill-row" [attr.aria-label]="w.title" data-testid="month-nav">
        @if (d.first && d.month > d.first) { <a class="pill pill-soft" [routerLink]="[]" [queryParams]="{ m: step(d.month, -1) }" [attr.aria-label]="month(step(d.month, -1)) + ', ' + w.earlier" data-testid="month-earlier"><span aria-hidden="true">‹</span> {{ month(step(d.month, -1)) }}</a> }
        <span class="pill" style="background:var(--ink);color:#FFFFFF" aria-current="page">{{ month(d.month) }}</span>
        @if (d.month < d.last) { <a class="pill pill-soft" [routerLink]="[]" [queryParams]="{ m: step(d.month, 1) }" [attr.aria-label]="month(step(d.month, 1)) + ', ' + w.later" data-testid="month-later">{{ month(step(d.month, 1)) }} <span aria-hidden="true">›</span></a> }
      </nav>
      @if (said(); as s) { <div class="notice ok" role="status" data-testid="month-said">{{ s }}</div> }

      <section class="admin-card card" data-testid="month-steps">
        <h2>{{ d.closed ? month(d.month) : w.todo }}</h2>
        <p style="margin:0;font-weight:700" data-testid="month-state">{{ state(d).text }}</p>
        @if (d.closed; as c) {
          @if (c.undone.length) { <p style="margin:0" data-testid="month-undone">{{ fill(w.undone, { list: undone(d) }) }} @if (c.note) { {{ fill(w.undoneWhy, { why: c.note }) }} }</p> }
          @else if (c.note) { <p style="margin:0">{{ c.note }}</p> }
          @if (c.latest) {
            @if (staff.can('month-reopen')) {
              <span><tb-staff-action action="month-reopen" [payload]="{ month: d.month }" [label]="w.open" tone="soft" [confirmText]="w.openAsk" [field]="{ name: 'why', placeholder: w.openWhy }" testid="month-reopen" (done)="reopened(d)" /></span>
            } @else { <p class="muted" style="margin:0;font-size:14px">{{ w.ownerOpens }}</p> }
          }
        } @else {
          <ul class="todo">
            @for (s of steps(); track s.key) {
              <li [class.fin]="s.state === 'done'" [class.peek]="s.state === 'look'" [attr.data-testid]="'step-' + s.key">
                <span class="mark" aria-hidden="true">{{ s.state === 'done' ? '✓' : s.state === 'look' ? '!' : '' }}</span>
                <span class="what"><span>{{ s.text }}</span>
                  @if (s.path) { <a class="blue" [routerLink]="s.path" [queryParams]="s.query" style="font-weight:700">{{ s.go }}</a> }
                  @if (s.action === 'check') { <tb-staff-action action="ledger-check" [label]="s.go!" tone="soft" testid="step-check" says (done)="page.load()" /> }
                </span>
              </li>
            }
          </ul>
          @if (d.ended && !held()) {
            @if (asking()) {
              <form class="shut" (submit)="close($event, d)" novalidate data-testid="month-ask">
                <p>{{ fill(w.closeAsk, { month: month(d.month) }) }}</p>
                @if (some()) {
                  <label class="label" for="why">{{ w.anywayWhy }}</label>
                  <textarea class="input" id="why" rows="2" maxlength="500" style="height:auto;min-height:84px;padding:12px 16px" [value]="note()" (input)="note.set($any($event.target).value)" aria-describedby="why-hint" data-testid="month-note"></textarea>
                  <span class="hint" id="why-hint" style="margin:0">{{ w.anywayHint }}</span>
                }
                <span class="go">
                  <button class="btn btn-dark" [disabled]="busy()" data-testid="month-close-yes">{{ busy() ? w.closing : w.closeYes }}</button>
                  <button type="button" class="linkbtn" (click)="asking.set(false)">{{ w.notYet }}</button>
                  @if (error(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
                </span>
              </form>
            } @else {
              <span><button type="button" [class]="some() ? 'btn btn-soft' : 'btn btn-dark'" (click)="ask()" data-testid="month-close">{{ some() ? w.anyway : fill(w.close, { month: month(d.month) }) }}</button></span>
            }
          }
        }
      </section>

      @if (tables(); as t) {
        <section class="admin-card card" data-testid="month-earned"><h2>{{ t[0].title }}</h2><tb-report-table [t]="t[0]" /></section>
        <div class="dash2">
          <section class="admin-card card" data-testid="month-held"><h2>{{ t[1].title }}</h2><tb-report-table [t]="t[1]" /></section>
          <section class="admin-card card" data-testid="month-bas"><h2>{{ t[2].title }}</h2><tb-report-table [t]="t[2]" /></section>
        </div>
        <section class="admin-card card" data-testid="month-hand"><h2>{{ t[3].title }}</h2><tb-report-table [t]="t[3]" /></section>
        <details class="admin-card" data-testid="month-accounts"><summary>{{ t[4].title }}</summary><tb-report-table [t]="t[4]" /></details>
      }

      <div class="dash2">
        <section class="admin-card card" data-testid="month-send">
          <h2>{{ w.send }}</h2>
          <span><a class="btn btn-dark" [href]="file(d.month, 'report')" data-testid="month-pdf">{{ w.pdf }}</a></span>
          <div class="files">
            @for (s of sheets(); track s.name) { <a class="blue" [href]="s.href" [attr.data-testid]="'sheet-' + s.what">{{ s.name }}</a> }
          </div>
          <p class="muted" style="margin:0;font-size:15px" data-testid="month-xero">{{ xero(d) }} <a class="blue" routerLink="/admin/money" [queryParams]="{ m: d.month }" style="font-weight:700">{{ w.xeroGo }}</a></p>
        </section>
        <section class="admin-card card" data-testid="month-settings">
          <h2>{{ w.settings }}</h2>
          <p class="muted" style="margin:0;font-size:15px">{{ w.settingsHint }}</p>
          <div class="go">
            <label class="label" for="every">{{ w.every }}</label>
            <select class="input" id="every" style="width:auto" [disabled]="saving()" (change)="save({ every: $any($event.target).value })">@for (c of w.everyChoices; track c[0]) { <option [value]="c[0]" [selected]="c[0] === d.bas.every">{{ c[1] }}</option> }</select>
            <label class="label" for="basis">{{ w.basis }}</label>
            <select class="input" id="basis" style="width:auto" [disabled]="saving()" (change)="save({ basis: $any($event.target).value })">@for (c of w.basisChoices; track c[0]) { <option [value]="c[0]" [selected]="c[0] === d.bas.basis">{{ c[1] }}</option> }</select>
          </div>
          @if (saved(); as s) { <span class="hint" style="margin:0" [attr.role]="s.ok ? 'status' : 'alert'" [class.errmsg]="!s.ok" data-testid="month-saved">{{ s.text }}</span> }
        </section>
      </div>

      <section class="admin-card card" data-testid="month-log">
        <h2>{{ w.record }}</h2>
        @if (d.log.length) {
          <ul class="log">@for (l of d.log; track $index) {
            <li><b>{{ logged(l) }}</b>@if (l.by) { {{ fill(w.recordBy, { by: l.by }) }}}.@if (l.why) { {{ l.why }} }</li>
          }</ul>
        } @else { <p class="muted" style="margin:0">{{ w.recordNone }}</p> }
      </section>
    }
  `,
})
export class AdminMonthEndPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly staff = inject(Staff);
  readonly w = MONTH_END;
  readonly m = toSignal(this.route.queryParamMap.pipe(map((q) => (/^20\d\d-(0[1-9]|1[0-2])$/.test(q.get('m') ?? '') ? q.get('m')! : ''))), { initialValue: '' });
  readonly page = staffData(async () => firstValueFrom(this.api.get<MonthEndData>(`/api/admin/month-end${this.m() ? `?m=${this.m()}` : ''}`)));
  readonly month = bookMonth;
  readonly step = monthStep;
  readonly state = monthState;
  readonly fill = monthFill;
  /** what a button did, said at the top until another month's opened */
  readonly said = signal<string | null>(null);
  readonly asking = signal(false);
  readonly note = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly saved = signal<{ ok: boolean; text: string } | null>(null);
  readonly steps = computed(() => { const d = this.page.data(); return d ? d.steps.map((s) => stepView(s, d.month)) : []; });
  /** it can't be closed yet, whatever's said: it's still going, an earlier one is open, or the books don't add up */
  readonly held = computed(() => stuck(this.page.data()?.steps ?? []));
  /** something's left that can be closed over by saying why */
  readonly some = computed(() => left(this.page.data()?.steps ?? []).length > 0);
  readonly tables = computed(() => { const d = this.page.data(); return d ? monthReport(d) : null; });
  readonly sheets = computed(() => {
    const d = this.page.data();
    if (!d) return [];
    return this.w.sheets.flatMap(([what, name]) => what === 'journals' && d.parts > 1
      ? Array.from({ length: d.parts }, (_, i) => ({ what: `${what}-${i + 1}`, name: monthFill(this.w.sheetPart, { n: i + 1, all: d.parts }), href: `${this.file(d.month, what)}&part=${i + 1}` }))
      : [{ what, name, href: this.file(d.month, what) }]);
  });

  constructor() {
    privatePage(this.w.title);
    effect(() => { this.m(); untracked(() => { this.said.set(null); this.saved.set(null); this.asking.set(false); void this.page.load(); }); });
  }

  file(month: string, what: string): string { return `/api/admin-export/month-end?m=${month}&what=${what}`; }
  undone(d: MonthEndData): string { return (d.closed?.undone ?? []).map((k) => this.w.names[k].toLowerCase()).join(', '); }
  xero(d: MonthEndData): string {
    return !d.xero.at ? this.w.xeroNever : monthFill(d.xero.after ? this.w.xeroSince : this.w.xeroStale, { day: bookDay(brisbaneDay(d.xero.at)) });
  }
  logged(l: MonthEndData['log'][number]): string {
    return monthFill(l.what === 'closed' ? this.w.recordClosed : this.w.recordOpened, { month: bookMonth(l.month), day: bookDay(brisbaneDay(l.at)) });
  }

  ask(): void { this.error.set(null); this.asking.set(true); }

  async close(e: Event, d: MonthEndData): Promise<void> {
    e.preventDefault();
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/month-close', { month: d.month, anyway: this.some(), note: this.note() }));
      this.asking.set(false);
      this.note.set('');
      this.said.set(monthFill(this.w.closedNow, { month: bookMonth(d.month) }));
      await this.stay(d.month);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async reopened(d: MonthEndData): Promise<void> {
    this.said.set(monthFill(this.w.openedNow, { month: bookMonth(d.month) }));
    await this.stay(d.month);
  }

  /** the same month again: without one asked for, the page would go on to the next that's open */
  private async stay(month: string): Promise<void> {
    if (this.m()) return this.page.load();
    this.page.data.set(await firstValueFrom(this.api.get<MonthEndData>(`/api/admin/month-end?m=${month}`)));
  }

  async save(change: { every?: string; basis?: string }): Promise<void> {
    this.saving.set(true);
    this.saved.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/month-settings', change));
      const d = this.page.data();
      if (d) await this.stay(d.month);
      this.saved.set({ ok: true, text: this.w.savedSettings });
    } catch (x) {
      this.saved.set({ ok: false, text: errorText(x) });
    } finally {
      this.saving.set(false);
    }
  }
}
