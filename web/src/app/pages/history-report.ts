import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, firstValueFrom, map, of, switchMap } from 'rxjs';
import { BACKGROUND, IDENTITY, cleanPlate, cleanVin, plateProblem, recordDay, vinProblem } from '@/lib/background';
import { moneyAuto } from '@/lib/format';
import { STATE_PLACES } from '@/lib/stores';
import { REPORT_PAGE, SAMPLE_REPORT, reportFoot, reportSections } from '@/lib/vehicleReport';
import { Api, type LotBundle } from '../core/api';
import { pageMeta } from '../core/meta';
import { Session } from '../core/session';
import { vehicleConfig } from '../core/vehicle';
import { ReportView } from '../shared/report-view';
import { ServicePay, type ServiceBought, type ServiceWhat } from '../shared/service-pay';
import type { ReportRow } from './member/reports';

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/**
 * Buying a vehicle history report (/history-report; migration 160), as the reference site sells one beside its background
 * check: for a listing (?lot=, from the row under its check), or by number plate and state, or VIN. What's in one, a whole
 * example to read first, what it costs, and paying for it by someone who's logged in; it opens as soon as it's paid for.
 * Off (no supplier connected, or a price that doesn't cover it), it says so and where to search the PPSR themselves.
 */
@Component({
  selector: 'tb-history-report-page',
  imports: [RouterLink, ReportView, ServicePay],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .hr{max-width:1080px;padding-block:clamp(36px,5vw,64px);display:flex;flex-direction:column;gap:clamp(40px,5vw,64px)}
    /* buying one beside what it is; on a phone, straight after what it is, and before what's in it */
    .hr-top{display:grid;grid-template:"say buy" auto "in buy" 1fr / minmax(0,1fr) minmax(0,440px);gap:24px clamp(28px,5vw,64px);align-items:start}
    .hr-say,.hr-in{display:flex;flex-direction:column;gap:18px}
    .hr-say{grid-area:say}.hr-in{grid-area:in}.hr-buy{grid-area:buy}
    .hr-has{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:9px;font-size:17px;max-width:56ch}
    .hr-buy{gap:16px}
    .hr-price{font-size:26px;font-weight:800;letter-spacing:-0.03em}
    .hr-example{padding-block:0;display:flex;flex-direction:column;gap:14px;scroll-margin-top:110px}
    .hr-paper{border:1px solid var(--line);border-radius:28px;padding:clamp(20px,3vw,34px);max-width:760px}
    @media (max-width:860px){.hr-top{grid-template:"say" "buy" "in" / minmax(0,1fr);row-gap:28px}}
  `,
  template: `
    <div class="wrap hr">
      <div class="hr-top">
        <div class="hr-say">
          <h1 class="d2">{{ w.title }}</h1>
          <p class="lede" style="margin:0">{{ w.lede }}</p>
        </div>
        <div class="hr-in">
          <h2 style="font-size:20px;font-weight:800;margin:0">{{ w.hasTitle }}</h2>
          <ul class="hr-has" data-testid="report-has">@for (h of w.has; track h) { <li>{{ h }}</li> }</ul>
          <a class="blue" [routerLink]="[]" queryParamsHandling="preserve" fragment="example" style="font-weight:700;align-self:flex-start" data-testid="report-sample-link">{{ w.sample }}</a>
        </div>

        <div class="soft hr-buy" data-testid="report-buy">
          @if (!config()) {
            <span class="muted" aria-busy="true">One moment…</span>
          } @else if (price() === null) {
            <b style="font-size:20px" data-testid="report-off">{{ w.off }}</b>
            <span>{{ w.offPpsr }} <a class="blue" [href]="ppsr.ppsrLink" target="_blank" rel="noopener noreferrer" style="font-weight:700">{{ ppsr.ppsr }}</a></span>
            @if (session.signedIn()) { <a class="blue" routerLink="/account/reports" style="font-weight:700" data-testid="report-mine">{{ w.mine }} ›</a> }
          } @else {
            @if (listing(); as l) {
              <span style="display:flex;flex-direction:column;gap:3px"><b style="font-size:20px;letter-spacing:-0.02em" data-testid="report-for">{{ forListing(l.lot.title) }}</b><a class="blue" [routerLink]="['/lot', l.lot.id]" style="font-weight:700;font-size:15px">{{ w.listing }}</a></span>
            } @else {
              @if (noId()) { <div class="notice" data-testid="report-none">{{ w.noneForListing }}</div> }
              <h2 class="boxh" style="font-size:20px">{{ w.lookup }}</h2>
              <div class="chips" role="group" [attr.aria-label]="w.lookup">
                <button type="button" [attr.aria-pressed]="by() === 'plate'" (click)="by.set('plate')" data-testid="report-by-plate">{{ w.byPlate }}</button>
                <button type="button" [attr.aria-pressed]="by() === 'vin'" (click)="by.set('vin')" data-testid="report-by-vin">{{ w.byVin }}</button>
              </div>
              @if (by() === 'plate') {
                <div class="grid2">
                  <label class="field"><span>{{ w.byPlate }}</span><input class="input" [value]="plate()" (input)="plate.set($any($event.target).value)" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" data-testid="report-plate" /></label>
                  <label class="field"><span>{{ w.plateState }}</span>
                    <select class="input" (change)="state.set($any($event.target).value)" data-testid="report-state">
                      <option value="" [selected]="!state()"></option>
                      @for (s of states; track s[0]) { <option [value]="s[0]" [selected]="state() === s[0]">{{ s[1] }}</option> }
                    </select></label>
                </div>
              } @else {
                <label class="field"><span>{{ w.byVin }}</span><input class="input" [value]="vin()" (input)="vin.set($any($event.target).value)" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="24" data-testid="report-vin" />
                  <span class="hint">{{ w.vinHint }}</span></label>
              }
              <span class="hint" style="margin:0">{{ w.vinBetter }}</span>
            }
            @if (before(); as b) {
              <div class="notice ok" data-testid="report-again">{{ again(b) }} <a class="blue" [routerLink]="['/account/reports', b.id]" style="font-weight:700">{{ w.againGo }}</a></div>
            }
            <span class="hr-price" data-testid="report-price">{{ priceLine() }}</span>
            @if (session.signedIn()) {
              <tb-service-pay [price]="price()!" [what]="what()" [problem]="problem()" [back]="here()" (bought)="done($event)" />
            } @else {
              <a class="btn btn-blue" routerLink="/signin" [queryParams]="{ next: here() }" data-testid="report-signin">{{ w.signIn }}</a>
            }
            <span class="muted" style="font-size:14px">{{ w.time }}</span>
            <span class="muted" style="font-size:14px">{{ w.isnt }} @if (config()?.inspections) { <a class="blue" routerLink="/inspections" [queryParams]="listing() ? { lot: listing()!.lot.id } : {}" style="font-weight:700" data-testid="report-inspect">{{ w.isntGo }}</a> }</span>
          }
        </div>
      </div>

      <section class="hr-example" id="example" data-testid="report-example">
        <h2 class="d3">{{ w.sampleTitle }}</h2>
        <p class="muted" style="margin:0">{{ w.sampleNote }}</p>
        <div class="hr-paper">
          <b style="font-size:26px;letter-spacing:-0.03em">{{ sample.what }}</b>
          <tb-report-view [sections]="sampleSections" [foot]="sampleFoot" style="margin-top:18px" />
        </div>
      </section>
    </div>
  `,
})
export class HistoryReportPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly session = inject(Session);
  readonly w = REPORT_PAGE;
  readonly ppsr = BACKGROUND;
  readonly states = Object.entries(STATE_PLACES);
  readonly sample = SAMPLE_REPORT;
  readonly sampleSections = reportSections(SAMPLE_REPORT.content, SAMPLE_REPORT.at);
  readonly sampleFoot = reportFoot(SAMPLE_REPORT.at);
  readonly config = vehicleConfig();

  /** the listing it's for (?lot=), as anyone sees it */
  private readonly lotId = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => Number(q.get('lot'))), map((id) => (Number.isSafeInteger(id) && id > 0 ? id : null))), { initialValue: null });
  private readonly bundle = toSignal<LotBundle | null>(inject(ActivatedRoute).queryParamMap.pipe(
    map((q) => Number(q.get('lot'))),
    switchMap((id) => (Number.isSafeInteger(id) && id > 0 ? this.api.lot(id).pipe(catchError(() => of(null))) : of(null))),
  ), { initialValue: null });
  /** ...while it gives something to look up */
  readonly listing = computed(() => { const b = this.bundle(); return b?.report ? b : null; });
  readonly noId = computed(() => !!this.bundle() && !this.listing());
  readonly price = computed(() => this.listing()?.report?.price ?? this.config()?.report ?? null);

  readonly by = signal<'plate' | 'vin'>('plate');
  readonly plate = signal('');
  readonly state = signal('');
  readonly vin = signal('');
  readonly what = computed<ServiceWhat>(() => {
    const l = this.listing();
    if (l) return { kind: 'report', lotId: l.lot.id };
    return this.by() === 'vin' ? { kind: 'report', vin: cleanVin(this.vin()) } : { kind: 'report', plate: cleanPlate(this.plate()), state: this.state() };
  });
  /** what's wrong with what they typed, as the database would say it */
  readonly problem = computed<string | null>(() => {
    if (this.listing()) return null;
    if (this.by() === 'vin') return cleanVin(this.vin()) ? vinProblem(this.vin()) : REPORT_PAGE.needIt;
    if (!cleanPlate(this.plate())) return REPORT_PAGE.needIt;
    return plateProblem(this.plate()) ?? (this.state() ? null : IDENTITY.noState);
  });
  readonly here = computed(() => (this.lotId() ? `/history-report?lot=${this.lotId()}` : '/history-report'));
  readonly priceLine = computed(() => fill(REPORT_PAGE.price, { price: moneyAuto(this.price() ?? 0) }));

  /** the reports they've bought: one for this listing is said, so they don't buy it twice by mistake */
  private readonly bought = signal<ReportRow[]>([]);
  readonly before = computed(() => { const id = this.listing()?.lot.id; return (id && this.bought().find((r) => r.lot === id && r.status !== 'failed')) || null; });

  constructor() {
    const meta = pageMeta();
    effect(() => {
      const c = this.config();
      untracked(() => meta({ title: REPORT_PAGE.title, description: REPORT_PAGE.description, path: '/history-report', noindex: !!c && c.report === null }));
    });
    effect(() => { if (this.noId()) untracked(() => this.by.set('vin')); });
    effect(() => { if (this.session.signedIn()) untracked(() => void this.mine()); });
  }

  forListing(title: string): string { return fill(REPORT_PAGE.forListing, { title }); }
  again(r: ReportRow): string { return fill(REPORT_PAGE.again, { day: recordDay(r.at) }); }

  private async mine(): Promise<void> {
    const d = await firstValueFrom(this.api.get<{ reports: ReportRow[] }>('/api/reports')).catch(() => null);
    this.bought.set(d?.reports ?? []);
  }

  done(b: ServiceBought): void {
    void this.router.navigate(b.report ? ['/account/reports', b.report.id] : ['/account/reports']);
  }
}
