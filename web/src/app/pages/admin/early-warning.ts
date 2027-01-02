import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  CAUSE_WORDS, DATE_IDEAS, EARLY_PAGE, SWITCHES, SWITCH_KEYS, answered, causeHeading, hourSaid, keptDateProblem, membersLine, scoreLine, thirtyDays, thirtySaid,
  type EarlyCheck, type EarlyPage, type KeptDate,
} from '@/lib/earlyWords';
import { queueWhen } from '@/lib/queueWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** How often it's asked again while it's open. */
const EVERY = 30_000;

/**
 * Early warning (/admin/early-warning = GET /api/admin/early-warning: admin_early(), migration 180; the new website only): whether what
 * members do here is working, held to what's usual, with the last 30 days; our own robot's rounds; what's going to run out, and the dates
 * the team keeps; the parts that can be turned off in a hurry; and why things went wrong, with how often that was right.
 */
@Component({
  selector: 'tb-admin-early-warning',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ew-card{display:grid;gap:10px;justify-items:start}
    .ew-card h2{font-size:20px;font-weight:800;margin:0}
    .ew-card h3{font-size:16px;font-weight:800;margin:6px 0 0}
    .ew-card>*{max-width:100%}
    .ew-card>.muted{max-width:760px}
    .ew-rows{list-style:none;margin:0;padding:0;width:100%}
    .ew-rows>li{display:grid;gap:4px;padding:12px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
    .ew-rows>li:first-child{border-top:0;padding-top:0}
    .ew-row{display:flex;gap:6px 14px;flex-wrap:wrap;align-items:center}
    .ew-did{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 20px;align-items:center;width:100%}
    .ew-month{display:grid;gap:4px;justify-items:end;font-size:13px}
    .ew-days{display:flex;gap:2px;align-items:flex-end;height:20px}
    /* (how tall each is says it too, for whoever can't tell the colours apart) */
    .ew-day{width:7px;height:4px;border-radius:2px;background:var(--line)}
    .ew-day.good{height:9px;background:var(--mint)}
    .ew-day.some{height:14px;background:var(--tangerine)}
    .ew-day.bad{height:20px;background:#B4123E}
    .ew-key{display:flex;gap:6px 16px;flex-wrap:wrap;font-size:13px;align-items:center}
    .ew-key span{display:inline-flex;gap:6px;align-items:center}
    .ew-pill{font-size:12px;font-weight:800;padding:2px 10px;border-radius:999px;white-space:nowrap;background:var(--panel2);color:var(--ink)}
    .ew-pill.act{background:#B4123E;color:#fff}
    .ew-pill.watch{background:var(--sun);color:var(--ink)}
    .ew-pill.good{background:var(--mint)}
    .ew-dots{display:flex;gap:6px;flex-wrap:wrap;list-style:none;margin:0;padding:0}
    .ew-form{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;width:100%}
    .ew-form .field{min-width:180px;flex:1 1 200px}
    .ew-ideas{margin:0;padding-left:18px;display:grid;gap:4px;font-size:14px}
    @media (max-width:640px){.ew-did{grid-template-columns:minmax(0,1fr)}.ew-month{justify-items:start}}
  `],
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    @if (said(); as n) { <div class="notice ok" role="status" data-testid="early-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="admin-card ew-card" role="region" aria-labelledby="ew-do-h" data-testid="early-members">
        <h2 id="ew-do-h">{{ w.membersTitle }}</h2>
        @if (state(); as s) { <div [class]="s.bad ? 'notice bad' : 'notice ok'" style="width:100%" role="status" data-testid="early-state">{{ d.since ? s.line : w.nothing }}</div> }
        <span class="muted">{{ w.membersLead }}</span>
        @if (d.since && (d.weeks ?? 0) < 2) { <span data-testid="early-counting">{{ w.counting(d.since) }}</span> }
        <ul class="ew-rows">
          @for (n of d.names; track n.key) {
            <li [attr.data-testid]="'did-' + n.key">
              <div class="ew-did">
                <div style="display:grid;gap:4px;min-width:0">
                  <span class="ew-row"><b>{{ n.name }}</b>@if (check('journeys.' + n.key); as c) { @if (c.status !== 'ok') { <span [class]="'ew-pill ' + pill(c)[0]">{{ pill(c)[1] }}</span> } }</span>
                  @if (check('journeys.' + n.key); as c) { @if (c.status !== 'ok') { <span style="font-weight:600">{{ c.title }}</span> @if (c.detail) { <span class="muted">{{ c.detail }}</span> } @if (c.fix) { <span class="muted">{{ c.fix }}</span> } } }
                  <span class="muted" style="font-size:14px">{{ hour(d.journeys[n.key]?.hour ?? null, n.how) }}</span>
                </div>
                @if (n.how === 'done') {
                  <div class="ew-month">
                    @if (share(d.journeys[n.key]?.month ?? null); as p) { <b>{{ w.month(p) }}</b> }
                    <span class="ew-days" role="img" [attr.aria-label]="w.days + '. ' + spoken(days(n.key))">@for (x of days(n.key); track x.day) { <span [class]="'ew-day ' + x.went" [title]="x.said"></span> }</span>
                  </div>
                }
              </div>
            </li>
          }
        </ul>
        <span class="ew-key muted">{{ w.days }}: @for (k of kinds; track k) { <span><i [class]="'ew-day ' + k"></i>{{ w.key[k] }}</span> }</span>
      </div>

      <div class="admin-card ew-card" role="region" aria-labelledby="ew-rounds-h" data-testid="early-rounds">
        <h2 id="ew-rounds-h">{{ w.roundsTitle }}</h2>
        <span class="muted">{{ w.roundsLead }}</span>
        @if (!d.rounds.last.length) { <span data-testid="rounds-none">{{ d.set.on ? w.roundsNone : w.roundsOff }}</span> }
        @else {
          @if (check('rounds.site'); as c) { @if (c.status !== 'ok') { <div class="notice bad" style="width:100%">{{ c.title }}. {{ c.detail }}</div> } }
          <span>{{ w.roundsDay(d.rounds.day.n, d.rounds.day.bad) }}</span>
          @if (d.rounds.last[0]; as r) {
            <span><b>{{ when(r.at) }}</b>: {{ r.ok ? w.roundOk(r.ms) : w.roundBad(r.steps) }}</span>
          }
          @if (d.rounds.bad.length) {
            <h3>{{ w.roundsBadTitle }}</h3>
            <ul class="ew-rows">@for (r of d.rounds.bad; track r.at) { <li><span><b>{{ when(r.at) }}</b>: {{ w.roundBad(r.steps) }}</span></li> }</ul>
          }
        }
      </div>

      <div class="admin-card ew-card" role="region" aria-labelledby="ew-coming-h" data-testid="early-coming">
        <h2 id="ew-coming-h">{{ w.comingTitle }}</h2>
        <span class="muted">{{ w.comingLead }}</span>
        @if (d.coming; as c) {
          <ul class="ew-rows">
            @for (x of c.items; track x.key) {
              <li [attr.data-testid]="'coming-' + x.key"><span class="ew-row"><b>{{ x.title }}</b><span [class]="'ew-pill ' + pillOf(x.status)[0]">{{ pillOf(x.status)[1] }}</span></span>@if (x.detail) { <span class="muted">{{ x.detail }}</span> }@if (x.status !== 'ok' && x.fix) { <span>{{ x.fix }}</span> }</li>
            }
          </ul>
          <span class="muted" style="font-size:13px">{{ w.comingAt(when(c.at)) }}</span>
        } @else { <span data-testid="coming-none">{{ w.comingNone }}</span> }

        <h3>{{ w.datesTitle }}</h3>
        <span class="muted">{{ w.datesLead }}</span>
        @if (d.dates.length) {
          <ul class="ew-rows" data-testid="early-dates">
            @for (k of d.dates; track k.id) {
              <li [attr.data-testid]="'date-' + k.id">
                <span class="ew-row"><b>{{ k.what }}</b>@if (k.days <= 30) { <span [class]="'ew-pill ' + (k.days <= 3 ? 'act' : 'watch')">{{ w.dueLine(k) }}</span> } @else { <span class="muted">{{ w.dueLine(k) }}</span> }</span>
                @if (k.note) { <span class="muted">{{ k.note }}</span> }
                @if (k.done_at) { <span class="muted" style="font-size:13px">{{ w.doneLine(k.done_by, when(k.done_at)) }}</span> }
                <span class="ew-row">
                  <tb-staff-action action="kept-date" [payload]="{ 'do': 'done', dateId: k.id }" [label]="w.done" tone="soft" [confirmText]="w.doneConfirm(k)" [testid]="'date-done-' + k.id" (done)="after($event)" />
                  <button type="button" class="linkbtn" (click)="edit(k)" [attr.data-testid]="'date-change-' + k.id">{{ w.change }}</button>
                  <tb-staff-action action="kept-date" [payload]="{ 'do': 'remove', dateId: k.id }" [label]="w.remove" tone="bad" [confirmText]="w.removeConfirm" [testid]="'date-remove-' + k.id" (done)="after($event)" />
                </span>
              </li>
            }
          </ul>
        } @else {
          <span>{{ w.datesNone }}</span>
          <ul class="ew-ideas">@for (i of ideas; track i) { <li>{{ i }}</li> }</ul>
        }
        <div class="ew-form" data-testid="date-form">
          <label class="field"><span>{{ w.what }}</span><input class="input" maxlength="80" [value]="what()" (input)="what.set($any($event.target).value)" data-testid="date-what" /></label>
          <label class="field"><span>{{ w.dueOn }}</span><input class="input" type="date" [value]="dueOn()" (input)="dueOn.set($any($event.target).value)" data-testid="date-due" /></label>
          <label class="field"><span>{{ w.note }}</span><input class="input" maxlength="300" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="date-note" /></label>
          <label style="flex:1 1 100%;display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" [checked]="every() === 'year'" (change)="every.set($any($event.target).checked ? 'year' : 'once')" data-testid="date-every" /> {{ w.every.year }}</label>
          @if (problem(); as p) { <span class="errmsg" role="alert" style="flex:1 1 100%" data-testid="date-problem">{{ p }}</span> }
          @else {
            <tb-staff-action action="kept-date" [payload]="{ 'do': 'save', dateId: editing(), what: what(), dueOn: dueOn(), every: every(), note: note() }" [label]="editing() ? w.saveDate : w.addDate" tone="dark" testid="date-save" (done)="after($event); clear()" />
          }
          @if (editing()) { <button type="button" class="linkbtn" (click)="clear()">{{ w.never }}</button> }
        </div>
      </div>

      <div class="admin-card ew-card" role="region" aria-labelledby="ew-off-h" data-testid="early-switches">
        <h2 id="ew-off-h">{{ w.switchesTitle }}</h2>
        <span class="muted">{{ w.switchesLead }}</span>
        <ul class="ew-rows">
          @for (k of switchKeys; track k) {
            <li [attr.data-testid]="'switch-' + k">
              <span class="ew-row"><b>{{ switches[k].name }}</b><span [class]="'ew-pill ' + (isOn(k) ? 'good' : 'act')">{{ isOn(k) ? w.on : w.off }}</span></span>
              @if (!isOn(k) && d.switches[k]?.said; as s) { <span style="font-weight:600">{{ w.offBy(s) }}</span> }
              <span class="muted">{{ switches[k].without }}</span>
              <span class="muted" style="font-size:13px">{{ w.whenTo }} {{ switches[k].when }}</span>
              <span class="ew-row"><tb-staff-action action="switch" [payload]="{ part: k, on: !isOn(k) }" [label]="isOn(k) ? w.turnOff : w.turnOn" [tone]="isOn(k) ? 'bad' : 'dark'" [field]="{ name: 'why', placeholder: w.why }" [testid]="'switch-btn-' + k" (done)="after($event)" /></span>
            </li>
          }
        </ul>
      </div>

      <div class="admin-card ew-card" role="region" aria-labelledby="ew-why-h" data-testid="early-causes">
        <h2 id="ew-why-h">{{ w.causesTitle }}</h2>
        <span class="muted">{{ w.causesLead }}</span>
        <span data-testid="early-score">{{ d.set.claude ? score(d.score) + ' ' + w.mostADay(d.set.most) : w.noClaude }}</span>
        @if (d.causes.length) {
          <ul class="ew-rows">
            @for (c of d.causes; track c.id) {
              <li [attr.data-testid]="'cause-' + c.incident">
                <span class="ew-row"><b>{{ c.title }}</b><span class="muted">{{ when(c.at) }}</span></span>
                <span>{{ heading(c) ?? cw.waiting }}@if (c.cause && c.sure !== 'cant_tell') {: {{ c.cause }}}</span>
                @if (c.verdict) { <span class="muted">{{ cw.ask }} {{ cw.verdicts[c.verdict] }}</span> }
                <a class="blue" style="font-weight:700" routerLink="/admin/on-call" [queryParams]="{ i: c.incident }" [attr.aria-label]="w.open + ': ' + c.title + ', ' + when(c.at)">{{ w.open }}</a>
              </li>
            }
          </ul>
        } @else { <span class="muted">{{ w.causesNone }}</span> }
      </div>
    }
  `,
})
export class AdminEarlyWarningPage {
  private readonly api = inject(Api);
  readonly w = EARLY_PAGE;
  readonly cw = CAUSE_WORDS;
  readonly switches = SWITCHES;
  readonly switchKeys = SWITCH_KEYS;
  readonly ideas = DATE_IDEAS;
  readonly kinds = ['good', 'some', 'bad', 'none'] as const;
  readonly when = queueWhen;
  readonly hour = hourSaid;
  readonly spoken = thirtySaid;
  readonly score = scoreLine;
  readonly heading = causeHeading;
  readonly page = staffData(() => firstValueFrom(this.api.get<EarlyPage>('/api/admin/early-warning')));
  readonly said = signal<string | null>(null);
  readonly state = computed(() => { const d = this.page.data(); return d ? membersLine(d.checks) : null; });
  private readonly byKey = computed(() => new Map((this.page.data()?.checks ?? []).map((c) => [c.key, c])));
  private readonly months = computed(() => { const d = this.page.data(); return new Map(d ? d.names.map((n) => [n.key, thirtyDays(d.journeys[n.key]?.days ?? null, d.at)]) : []); });
  // the date being added or changed
  readonly editing = signal<number | null>(null);
  readonly what = signal('');
  readonly dueOn = signal('');
  readonly note = signal('');
  readonly every = signal<KeptDate['every']>('year');
  /** nothing's said until they've started */
  readonly problem = computed(() => (this.what() || this.dueOn() ? keptDateProblem({ what: this.what(), due_on: this.dueOn(), note: this.note() }) : null));

  constructor() {
    privatePage(`${EARLY_PAGE.title} · Admin`);
    void this.page.load();
    const gone = inject(DestroyRef);
    afterNextRender(() => {
      const timer = setInterval(() => { if (!document.hidden) void this.page.load(); }, EVERY);
      gone.onDestroy(() => clearInterval(timer));
    });
  }

  check(key: string): EarlyCheck | undefined { return this.byKey().get(key); }
  pill(c: EarlyCheck): [string, string] { return EARLY_PAGE.pill[c.status]; }
  pillOf(s: EarlyCheck['status']): [string, string] { return EARLY_PAGE.pill[s]; }
  days(key: string) { return this.months().get(key) ?? []; }
  share(m: EarlyPage['journeys'][string]['month']) { return m ? answered(m[0], m[3]) : null; }
  isOn(k: string): boolean { return this.page.data()?.switches[k]?.on !== false; }

  edit(k: KeptDate): void {
    this.editing.set(k.id);
    this.what.set(k.what);
    this.dueOn.set(k.due_on);
    this.note.set(k.note ?? '');
    this.every.set(k.every);
  }

  clear(): void {
    this.editing.set(null);
    this.what.set('');
    this.dueOn.set('');
    this.note.set('');
    this.every.set('year');
  }

  after(answer: unknown): void {
    this.said.set(saidNote(answer));
    const page = (answer as { page?: EarlyPage } | null)?.page;
    if (page) this.page.data.set(page);
    else void this.page.load();
  }
}
