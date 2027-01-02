import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import {
  ONCALL_LIMITS, ONCALL_PAGE, ONCALL_ROLES, brisbaneInput, brisbaneLocal, incidentEventLine, nextPageLine, onCallDuration, onCallWhen, problemStarted, roleLabel,
  type Incident, type OnCallShift,
} from '@/lib/onCallWords';
import type { Cause } from '@/lib/earlyWords';
import { QUICK_FIXES, type QuickFix } from '@/lib/healthChecks';
import { HEALTH_PAGE } from '@/lib/staffWords';
import { WATCH_CARD, WATCH_WHAT, namesLine, watchersSeen, type WatcherMark, type WhatKey } from '@/lib/watchWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { HealthButton } from '../../shared/health-parts';
import { LikelyCause } from '../../shared/likely-cause';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** A problem, with why it might have happened as far as it's been worked out (migration 180). */
type Problem = Incident & { cause?: Cause | null };
type OnCallPerson = { id: string; name: string; until: string; me: boolean; texts: boolean };
/** admin_oncall(): who's on now, the rota, the team, the problem that's open, and the last 30 days. */
interface OnCallData {
  now: string; alerts: boolean; texts: boolean;
  on: { primary?: OnCallPerson; backup?: OnCallPerson };
  shifts: OnCallShift[];
  staff: { id: string; name: string; me: boolean; texts: boolean; email: boolean }[];
  open: Problem | null;
  recent: { id: number; title: string; status: string; checks: number; opened_at: string; ack_at: string | null; ack: string | null; resolved_at: string | null }[];
  /** what's failing that can wait, so nobody's told of it until the morning */
  waiting?: string[];
  /** the outside watchers (GitHub's and Cloudflare's): whether their secret is set, and their last check-in (the mark 'watcher') */
  watcher?: { set: boolean; at: string | null; value: WatcherMark | null };
  /** replying to the text (register section 58): whether replies can come back, and when one last did, or was turned away */
  replies?: { set: boolean; last: string | null; refused: string | null };
}

/**
 * On call (/admin/on-call = GET /api/admin/on-call: admin_oncall(), migration 101; the new website only): the problem
 * that's open, with "I'm on it" (the paging stops and the others are told), who's on call now and the backup, the rota
 * (add a shift, end the one that's on, delete one that hasn't started; Brisbane time), the last 30 days, and how the
 * paging works. ?i=<id> opens one problem from the last 30 days.
 */
@Component({
  selector: 'tb-admin-on-call',
  imports: [HealthButton, LikelyCause, RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .oc-card{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
    .oc-card h2{font-size:20px;font-weight:800;margin:0}
    .oc-problem{border-left:6px solid #B4123E}
    .oc-problem.on{border-left-color:var(--sun)}
    .oc-title{font-size:20px;overflow-wrap:anywhere}
    .oc-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
    .oc-check{display:grid;gap:2px}
    .oc-check b{overflow-wrap:anywhere}
    .oc-log{margin:0;padding-left:18px;display:grid;gap:4px;font-size:14px}
    .oc-form{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end}
    .oc-form .field{min-width:min(180px,100%);max-width:100%}.oc-form .input{min-width:0;max-width:100%}
    .oc-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  `],
  template: `
    @if (incidentId()) {
      <span class="muted"><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{}" data-testid="oncall-back">{{ w.back }}</a> · {{ w.title }}</span>
    }
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="oncall-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (!d.alerts) { <div class="notice bad" data-testid="oncall-alerts-off">{{ w.alertsOff }}</div> }
      @else if (!d.texts) { <div class="notice" data-testid="oncall-texts-off">{{ w.textsOff }}</div> }

      <div class="admin-card oc-card oc-problem" [class.on]="!!shown()?.ack" role="region" aria-labelledby="oc-problem-h" data-testid="oncall-problem">
        <h2 id="oc-problem-h">{{ w.problemTitle }}</h2>
        @if (shown(); as i) {
          <b class="oc-title" data-testid="oncall-title">{{ i.title }}</b>
          <span class="muted" data-testid="oncall-started">{{ started(i) }}@if (i.resolved_at) { · {{ w.fixedAfter(took(i.opened_at, i.resolved_at)) }}}</span>
          <ul class="oc-list" data-testid="oncall-checks">
            @for (c of i.checks; track c.key) {
              <li class="oc-check" [attr.data-testid]="'oncall-check-' + c.key">
                <b>{{ c.title }}</b>
                <span class="muted">{{ c.failing ? w.stillFailing(c.since ? when(c.since) : null) : w.better }}@if (c.failing && c.detail) { {{ c.detail }}}</span>
                @if (c.failing && c.fix) { <span class="muted">{{ c.fix }}</span> }
                @if (quick(c); as q) { <tb-health-button action="quick-fix" [payload]="{ fix: c.action }" [label]="q.label" tone="blue" [confirmText]="sure(q.does)" [testid]="'oncall-fix-' + c.key" (done)="page.load()" /> }
              </li>
            }
          </ul>
          @if (i.ack; as a) {
            <p style="margin:0" data-testid="oncall-ack-line"><b>{{ w.onItBy(a.name, when(a.at), a.me, a.how) }}</b></p>
          } @else if (i.status === 'open') {
            <p style="margin:0">{{ w.onItLead }}</p>
            <div class="oc-acts">
              <tb-staff-action action="incident-ack" [payload]="{ incidentId: i.id }" [label]="w.onIt" tone="blue" testid="oncall-ack" (done)="after($event)" />
            </div>
            @if (next(i); as n) { <p class="muted" style="margin:0" data-testid="oncall-next">{{ n }}</p> }
          }
          <tb-likely-cause [cause]="i.cause" (done)="after($event)" />
          <a class="blue" style="font-weight:700" routerLink="/admin/health">{{ w.siteHealth }}</a>
          <details data-testid="oncall-history">
            <summary style="cursor:pointer;font-weight:700">{{ w.history }}</summary>
            <ol class="oc-log">
              @for (e of i.events; track $index) { <li>{{ when(e.at) }}: {{ line(e) }}</li> }
            </ol>
          </details>
        } @else {
          <span class="muted" data-testid="oncall-nothing">{{ w.nothing }}</span>
        }
        @if (!incidentId() && d.waiting?.length) { <span data-testid="oncall-waiting">{{ w.waiting(d.waiting!) }} <a class="blue" routerLink="/admin/health">{{ w.siteHealth }}</a></span> }
      </div>

      <div class="admin-card oc-card" role="region" aria-labelledby="oc-now-h" data-testid="oncall-now">
        <h2 id="oc-now-h">{{ w.nowTitle }}</h2>
        @if (d.on.primary; as p) {
          <span data-testid="oncall-primary"><b>{{ roleOf('primary') }}: {{ p.name }}{{ p.me ? w.you : '' }}</b>, {{ w.until(when(p.until)) }}@if (!p.texts) { · {{ w.noTexts }}}</span>
        } @else {
          <span data-testid="oncall-nobody">{{ w.nobody }}</span>
        }
        @if (d.on.backup; as b) {
          <span data-testid="oncall-backup"><b>{{ roleOf('backup') }}: {{ b.name }}{{ b.me ? w.you : '' }}</b>, {{ w.until(when(b.until)) }}@if (!b.texts) { · {{ w.noTexts }}}</span>
        } @else if (d.on.primary) {
          <span class="muted">{{ w.noBackup }}</span>
        }
      </div>

      <div class="admin-card oc-card" style="overflow-x:auto" role="region" aria-labelledby="oc-rota-h" data-testid="oncall-rota">
        <h2 id="oc-rota-h">{{ w.rotaTitle }}</h2>
        <span class="muted">{{ w.rotaLead }}</span>
        @if (!d.shifts.length) { <span class="muted" data-testid="oncall-no-shifts">{{ w.noShifts }}</span> }
        @else {
          <table class="admin-table">
            <thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>
              @for (s of d.shifts; track s.id) {
                <tr [attr.data-testid]="'oncall-shift-' + s.id">
                  <td><b>{{ roleOf(s.role) }}</b>@if (s.now) { <br /><span class="muted">{{ w.nowTag }}</span>} @else if (s.over) { <br /><span class="muted">{{ w.overTag }}</span>}</td>
                  <td>{{ s.staff.name }}{{ s.staff.me ? w.you : '' }}</td>
                  <td>{{ when(s.from) }}</td>
                  <td>{{ when(s.to) }}</td>
                  <td>
                    @if (s.now) {
                      <tb-staff-action action="oncall-shift" [payload]="{ 'do': 'end', shiftId: s.id }" [label]="w.end" tone="soft" [confirmText]="w.endConfirm" [testid]="'oncall-end-' + s.id" (done)="after($event)" />
                    } @else if (!s.over) {
                      <tb-staff-action action="oncall-shift" [payload]="{ 'do': 'delete', shiftId: s.id }" [label]="w.remove" tone="bad" [confirmText]="w.removeConfirm" [testid]="'oncall-delete-' + s.id" (done)="after($event)" />
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </div>

      <div class="admin-card oc-card" role="region" aria-labelledby="oc-add-h" data-testid="oncall-add">
        <h2 id="oc-add-h">{{ w.addTitle }}</h2>
        <div class="oc-form">
          <label class="field"><span>{{ w.who }}</span>
            <select class="input" (change)="who.set($any($event.target).value)" data-testid="oncall-who">
              <option value="" [selected]="!who()">{{ w.pickSomeone }}</option>
              @for (p of d.staff; track p.id) {
                <option [value]="p.id" [selected]="who() === p.id" [disabled]="!p.texts">{{ p.name }}{{ p.me ? w.you : '' }}{{ p.texts ? '' : ' ' + w.noMobile }}</option>
              }
            </select>
          </label>
          <label class="field"><span>{{ w.role }}</span>
            <select class="input" (change)="role.set($any($event.target).value)" data-testid="oncall-role">
              @for (r of roles; track r[0]) { <option [value]="r[0]" [selected]="role() === r[0]">{{ r[1] }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ w.from }}</span>
            <input class="input" type="datetime-local" [value]="from()" (input)="from.set($any($event.target).value)" data-testid="oncall-from" />
          </label>
          <label class="field"><span>{{ w.to }}</span>
            <input class="input" type="datetime-local" [value]="to()" (input)="to.set($any($event.target).value)" data-testid="oncall-to" />
          </label>
          <tb-staff-action action="oncall-shift" [payload]="{ 'do': 'add', staffId: who(), role: role(), from: at(from()), to: at(to()) }" [label]="w.addIt" tone="dark" testid="oncall-add-it" (done)="after($event)" />
        </div>
      </div>

      <div class="admin-card oc-card" style="overflow-x:auto" role="region" aria-labelledby="oc-recent-h" data-testid="oncall-recent">
        <h2 id="oc-recent-h">{{ w.recentTitle }}</h2>
        @if (!d.recent.length) { <span class="muted">{{ w.noneRecent }}</span> }
        @else {
          <table class="admin-table">
            <thead><tr>@for (c of w.recentColumns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>
              @for (r of d.recent; track r.id) {
                <tr [attr.data-testid]="'oncall-recent-' + r.id">
                  <td>{{ when(r.opened_at) }}</td>
                  <td><a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{ i: r.id }">{{ r.title }}</a>@if (r.checks > 1) { {{ w.more(r.checks - 1) }}}</td>
                  <td>{{ r.ack && r.ack_at ? w.onItAfter(r.ack, took(r.opened_at, r.ack_at)) : w.nobodyOnIt }}</td>
                  <td>{{ r.resolved_at ? w.fixedAfter(took(r.opened_at, r.resolved_at)) : w.notYet }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      </div>

      <div class="admin-card oc-card" role="region" aria-labelledby="oc-watch-h" data-testid="oncall-watcher">
        <h2 id="oc-watch-h">{{ ww.title }}</h2>
        <span class="muted">{{ ww.lead }}</span>
        @if (!d.watcher?.at) {
          <div class="notice" data-testid="oncall-watcher-off">{{ d.watcher?.set ? ww.waiting : ww.notSet }}</div>
        } @else {
          <span data-testid="oncall-watcher-checked">@for (w of watchers(d); track w.who) {{{ ww.checked(w.name, took(w.at, d.now)) }} }{{ webDown(d.watcher.value) ? ww.sawWeb : ww.sawOk }}</span>
          @if (watchers(d).length === 1) { <span class="muted" data-testid="oncall-watcher-one">{{ watchers(d)[0].who === 'github' ? ww.hubOnly : ww.minuteOnly }}</span> }
          <span [class.muted]="!cantText(d.watcher.value)" data-testid="oncall-watcher-texts">{{ textsLine(d.watcher.value) }}</span>
          @if (!cantText(d.watcher.value)) { <span data-testid="oncall-watcher-replies">{{ repliesLine(d) }}</span> }
          @if (d.watcher.value?.round; as r) {
            <div class="notice bad" data-testid="oncall-watcher-paging">{{ ww.paging(whatTitle(r.what), when(r.since)) }}</div>
          }
          @if (d.watcher.value?.last; as l) {
            <div data-testid="oncall-watcher-last">
              <b>{{ ww.lastTitle }}:</b> {{ ww.last(when(l.since), when(l.to), took(l.since, l.to)) }} {{ textedLine(l.texted) }}@if (l.ack) { {{ ww.ackBy(l.ack) }}} @else if (l.ack_by) { {{ ww.ackByText(l.ack_by) }}}
              @if (l.issue_url) {&nbsp;<a class="blue" style="font-weight:700" [href]="l.issue_url" target="_blank" rel="noopener noreferrer">{{ ww.record }}</a>}
            </div>
          }
          @if (d.watcher.value?.run_url; as run) { <a class="blue" style="font-weight:700" [href]="run" target="_blank" rel="noopener noreferrer" data-testid="oncall-watcher-run">{{ ww.run }}</a> }
        }
      </div>

      <div class="admin-card oc-card" role="region" aria-labelledby="oc-how-h" data-testid="oncall-how">
        <h2 id="oc-how-h">{{ w.howTitle }}</h2>
        <ul style="margin:0;padding-left:18px;display:grid;gap:6px">@for (h of how; track $index) { <li>{{ h }}</li> }<li data-testid="oncall-replies">{{ d.replies?.set ? w.repliesSet : w.repliesNotSet }}</li></ul>
      </div>
    }
  `,
})
export class AdminOnCallPage {
  private readonly api = inject(Api);
  private readonly staff = inject(Staff);
  private readonly route = inject(ActivatedRoute);
  readonly w = ONCALL_PAGE;
  readonly ww = WATCH_CARD;
  watchers(d: OnCallData) { return watchersSeen(d.watcher?.at, d.watcher?.value); }
  readonly how = ONCALL_PAGE.how(ONCALL_LIMITS);
  readonly sure = HEALTH_PAGE.goAhead;
  /** The button that fixes what's failing, when there is one and they're somebody who may press it: here, where whoever's on call is looking. */
  quick(c: Incident['checks'][number]) { return c.failing && c.action && Object.hasOwn(QUICK_FIXES, c.action) && this.staff.can('health') ? QUICK_FIXES[c.action as QuickFix] : null; }
  readonly roles = ONCALL_ROLES;
  private readonly query = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('i'))), { initialValue: null });
  readonly incidentId = computed(() => { const i = this.query(); return i && /^\d{1,12}$/.test(i) ? Number(i) : null; });
  readonly page = staffData(() => firstValueFrom(this.api.get<OnCallData>('/api/admin/on-call')));
  readonly one = staffData(() => firstValueFrom(this.api.get<Problem>(`/api/admin/on-call/${this.incidentId()}`)));
  /** the problem shown: the one the address names, else the one that's open */
  readonly shown = computed<Problem | null>(() => this.incidentId() ? this.one.data() : this.page.data()?.open ?? null);
  readonly notice = signal<string | null>(null);
  readonly who = signal('');
  readonly role = signal<'primary' | 'backup'>('primary');
  // a week from the next hour, in Brisbane time
  readonly from = signal(brisbaneLocal(Math.ceil(Date.now() / 3_600_000) * 3_600_000));
  readonly to = signal(brisbaneLocal(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 7 * 86_400_000));

  constructor() {
    privatePage(`${ONCALL_PAGE.title} · Admin`);
    effect(() => {
      const id = this.incidentId();
      untracked(() => {
        void this.page.load();
        if (id) { this.one.data.set(null); void this.one.load(); }
      });
    });
    const gone = inject(DestroyRef);
    afterNextRender(() => {
      const timer = setInterval(() => this.follow(), 8_000);
      gone.onDestroy(() => clearInterval(timer));
    });
  }

  /** While somebody's (or something's) still working out why, it's asked again every few seconds. */
  private follow(): void {
    const s = this.shown()?.cause?.status;
    if (document.hidden || (s !== 'waiting' && s !== 'looking')) return;
    void (this.incidentId() ? this.one.load() : this.page.load());
  }

  when(iso: string) { return iso ? onCallWhen(iso) : '–'; }
  took(from: string, to: string) { return onCallDuration(Date.parse(to) - Date.parse(from)); }
  line(e: Incident['events'][number]) { return incidentEventLine(e); }
  next(i: Incident) { return nextPageLine(i); }
  started(i: Incident) { return problemStarted(i); }
  roleOf(r: string) { return roleLabel(r); }
  at(local: string) { return brisbaneInput(local); }
  webDown(v: WatcherMark | null) { return Array.isArray(v?.failing) && v.failing.includes('web'); }
  cantText(v: WatcherMark | null) { return v?.key !== true || !((v?.people ?? 0) > 0); }
  textsLine(v: WatcherMark | null) { return v?.key !== true ? WATCH_CARD.cantKey : !((v?.people ?? 0) > 0) ? WATCH_CARD.nobody : WATCH_CARD.people(v?.people ?? 0); }
  whatTitle(what: string) { return (WATCH_WHAT[what as WhatKey] ?? WATCH_WHAT.unreachable).title; }
  textedLine(names: string[]) { const n = namesLine(Array.isArray(names) ? names : []); return n ? WATCH_CARD.texted(n) : WATCH_CARD.nobodyTexted; }
  /** whether whoever the watcher texts can reply to say they're on it: its key can't read replies, or its texts come from
   *  the on-call number (it reads them), or they don't */
  repliesLine(d: OnCallData) { return d.watcher?.value?.replies === false ? WATCH_CARD.cantReadReplies : d.replies?.set ? WATCH_CARD.readsReplies : WATCH_CARD.noReplies; }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
    if (this.incidentId()) void this.one.load();
  }
}
