import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { queueWhen } from '@/lib/queueWords';
import {
  UPDATES_PAGE, UPDATE_PATH, UPDATE_SERVICES, UPDATE_STATUS, shortRelease, updateBeside, updateMinutes, updateQuiet, updateStep, updateWhenLine,
  type UpdateDoc, type UpdatePage, type UpdatesPage,
} from '@/lib/updateWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** How often it's asked again while one's going up or back, and while nothing is. */
const BUSY = 5_000, QUIET = 60_000;

/**
 * Updates (/admin/updates = GET /api/admin/updates: admin_updates(), migration 178; the new website only): what everyone's on, the
 * version that's going up now and what's happened to it, the one that's waiting and until when, and those before. Our team can hold them,
 * send one now, or have one put back; the updater does the rest by itself. One of them opened is ?u=<id> (admin_update()).
 */
@Component({
  selector: 'tb-admin-updates',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .up-card{display:grid;gap:10px;justify-items:start}
    .up-card h2{font-size:20px;font-weight:800;margin:0}
    .up-card>*{max-width:100%}
    .up-going{border-left:6px solid var(--sky)}
    .up-going.back{border-left-color:#B4123E}
    .up-path{display:flex;gap:6px 18px;flex-wrap:wrap;list-style:none;margin:0;padding:0;font-size:14px;color:var(--ink2)}
    .up-path li[aria-current]{color:var(--ink);font-weight:800}
    .up-log{list-style:none;margin:0;padding:0;display:grid;gap:8px;width:100%}
    .up-log li{display:grid;grid-template-columns:auto 1fr;gap:12px;overflow-wrap:anywhere}
    .up-log time{color:var(--ink2);white-space:nowrap;font-variant-numeric:tabular-nums}
    .up-log b{font-weight:700}
    code{font-family:inherit;font-weight:800}
    .up-minutes :is(td,th){white-space:nowrap}
    .up-minutes .num{text-align:right}
    .up-rows{list-style:none;margin:0;padding:0;width:100%}
    .up-rows li{display:grid;gap:4px;padding:12px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
    .up-rows li:first-child{border-top:0;padding-top:0}
    .up-row{display:flex;gap:4px 16px;flex-wrap:wrap}
  `],
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    @if (said(); as n) { <div class="notice ok" role="status" data-testid="updates-notice">{{ n }}</div> }
    @if (picked(); as id) {
      <a class="blue" style="font-weight:700" routerLink="/admin/updates" data-testid="updates-back">‹ {{ w.back }}</a>
      <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
      @if (one.data(); as u) {
        <div class="admin-card up-card" data-testid="update-one">
          <h2>{{ name(u) }}</h2>
          <span class="muted">{{ status[u.status] }}@if (u.ended_at) { {{ when(u.ended_at) }}@if (minutes(u); as m) {, {{ w.took(m) }}} }</span>
          <span class="muted">{{ w.sentBy(u.asked_by, when(u.asked_at)) }}</span>
          @if (u.why) { <p style="margin:0;overflow-wrap:anywhere"><b>{{ u.why }}</b></p> }
          @if (u.changes.length) {
            <b>{{ w.whatsIn }}</b>
            <ul style="margin:0;padding-left:18px;display:grid;gap:4px">@for (c of u.changes; track $index) { <li>{{ c }}</li> }</ul>
          }
        </div>
        <div class="admin-card up-card">
          <h2>{{ w.happened }}</h2>
          <ol class="up-log" data-testid="update-log">@for (e of u.events; track $index) { <li><time>{{ clock(e.at) }}</time><span>{{ e.words }}</span></li> }</ol>
        </div>
        @if (u.minutes.length) {
          <div class="admin-card up-card">
            <h2>{{ w.answers }}</h2>
            <span class="muted">{{ w.answersLead }}</span>
            <div style="overflow-x:auto;width:100%"><table class="table up-minutes" data-testid="update-minutes">
              <thead><tr><th><span class="sr-only">{{ w.minute }}</span></th><th><span class="sr-only">{{ w.part }}</span></th><th class="num">{{ w.newOne }}</th><th class="num">{{ w.oldOne }}</th></tr></thead>
              <tbody>@for (m of beside(u.minutes); track $index) {
                <tr><td>{{ clock(m.at) }}</td><td>{{ service(m.service) }}</td>
                  @for (v of [m.new, m.old]; track $index) { <td class="num">{{ v ? v.asked.toLocaleString('en-AU') : '' }}@if (v?.failed; as n) {<b style="color:#B4123E">, {{ w.failed(n) }}</b>}</td> }</tr>
              }</tbody></table></div>
          </div>
        }
      }
    } @else {
      <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
      @if (page.data(); as d) {
        @if (!d.ready) { <div class="notice" data-testid="updates-off">{{ w.off }}</div> }
        @if (d.going; as g) {
          <div class="admin-card up-card up-going" [class.back]="g.step === 'undoing' || g.undo" role="region" aria-labelledby="up-going-h" data-testid="update-going">
            <h2 id="up-going-h">{{ w.goingTitle }}: <code>{{ short(g.release) }}</code></h2>
            <b style="font-size:17px" data-testid="update-share">{{ w.goingLede(g.share, g.step) }}</b>
            <div class="progress" style="width:min(520px,100%)" role="progressbar" [attr.aria-label]="w.goingLede(g.share, g.step)" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="g.share || 0"><i [style.width.%]="g.share || 0"></i></div>
            <ol class="up-path">@for (s of path; track s) { <li [attr.aria-current]="stepOf(g) === s ? 'step' : null">{{ s }}</li> }</ol>
            @if (quiet(g)) { <div class="notice bad" data-testid="update-quiet">{{ w.quiet(when(g.seen_at!)) }}</div> }
            @if (g.undo; as x) { <div class="notice" data-testid="update-undoing">{{ w.undoing(x.by, when(x.at), x.why) }}</div> }
            @else if (g.step !== 'undoing') {
              <tb-staff-action action="update-undo" [payload]="{ updateId: g.id }" [label]="w.undo" tone="bad" [field]="{ name: 'why', placeholder: w.undoWhy }" testid="update-undo" (done)="after($event)" />
            }
            <h3 style="font-size:16px;font-weight:800;margin:6px 0 0">{{ w.happened }}</h3>
            <ol class="up-log" data-testid="update-log">@for (e of latest(); track $index) { <li><time>{{ clock(e.at) }}</time><span>{{ e.words }}</span></li> }</ol>
          </div>
        }
        <div class="admin-card up-card" role="region" aria-labelledby="up-live-h" data-testid="update-live">
          <h2 id="up-live-h">{{ d.going?.share ? w.restTitle : w.liveTitle }}</h2>
          @if (d.live; as l) {
            <span style="font-size:17px"><b>{{ w.version(l.release) }}</b><span class="muted">&nbsp;{{ w.since(when(l.since)) }}</span></span>
            @if (d.last?.took_over; as b) { <span class="muted">{{ w.before(b) }}</span> }
            @if (d.last?.undo; as x) { <div class="notice" data-testid="update-undoing">{{ w.undoing(x.by, when(x.at), x.why) }}</div> }
            @else if (d.last?.took_over && !d.going) {
              <span class="muted" style="max-width:640px">{{ w.undoLead }}</span>
              <tb-staff-action action="update-undo" [payload]="{ updateId: d.last!.id }" [label]="w.undo" tone="bad" [field]="{ name: 'why', placeholder: w.undoWhy }" testid="update-undo" (done)="after($event)" />
            }
          } @else { <span class="muted" data-testid="updates-none-yet">{{ w.notYet }}</span> }
        </div>
        @if (d.waiting; as x) {
          <div class="admin-card up-card" role="region" aria-labelledby="up-wait-h" data-testid="update-waiting">
            <h2 id="up-wait-h">{{ w.waitingTitle }}: <code>{{ short(x.release) }}</code></h2>
            <span data-testid="update-when">{{ whenLine(x.when) }}</span>
            <span class="muted">{{ w.sentBy(x.asked_by, when(x.asked_at)) }}</span>
            @if (x.changes.length) {
              <ul style="margin:0;padding-left:18px;display:grid;gap:4px">@for (c of x.changes.slice(0, 12); track $index) { <li>{{ c }}</li> }</ul>
            }
            @if (!x.when.ok && x.when.why !== 'hold') {
              <span class="muted" style="max-width:640px">{{ w.nowLead }}</span>
              <tb-staff-action action="update-now" [payload]="{ updateId: x.id }" [label]="w.now" tone="dark" [field]="{ name: 'why', placeholder: w.nowWhy }" testid="update-now" (done)="after($event)" />
            }
          </div>
        }
        <div class="admin-card up-card" role="region" aria-labelledby="up-hold-h" data-testid="updates-hold">
          <h2 id="up-hold-h">{{ d.hold ? w.heldTitle : w.holdTitle }}</h2>
          @if (d.hold; as h) {
            <span data-testid="updates-held">{{ w.held(h.by, when(h.at), h.why) }}</span>
            <tb-staff-action action="update-hold" [payload]="{ on: false }" [label]="w.letGo" tone="dark" testid="updates-let-go" (done)="after($event)" />
          } @else {
            <span class="muted" style="max-width:640px">{{ w.holdLead }}</span>
            <tb-staff-action action="update-hold" [payload]="{ on: true }" [label]="w.hold" tone="soft" [field]="{ name: 'why', placeholder: w.holdWhy }" testid="updates-hold-btn" (done)="after($event)" />
          }
        </div>
        <div class="admin-card up-card" role="region" aria-labelledby="up-recent-h">
          <h2 id="up-recent-h">{{ w.recentTitle }}</h2>
          @if (d.recent.length) {
            <ul class="up-rows" data-testid="updates-recent">
              @for (u of d.recent; track u.id) {
                <li [attr.data-testid]="'update-row-' + u.id">
                  <span class="up-row">
                    <a class="blue" style="font-weight:700" [routerLink]="[]" [queryParams]="{ u: u.id }">{{ name(u) }}</a>
                    <b [style.color]="u.status === 'done' ? null : '#B4123E'">{{ status[u.status] }}</b>
                    <span class="muted">{{ when(u.ended_at!) }}</span>
                    @if (!u.why && u.changes.length) { <span class="muted">{{ w.changes(u.changes.length) }}</span> }
                  </span>
                  @if (u.why) { <span class="muted">{{ u.why }}</span> }
                </li>
              }
            </ul>
          } @else { <span class="muted">{{ w.none }}</span> }
        </div>
      }
    }
  `,
})
export class AdminUpdatesPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = UPDATES_PAGE;
  readonly path = UPDATE_PATH;
  readonly status = UPDATE_STATUS;
  readonly when = queueWhen;
  readonly short = shortRelease;
  readonly minutes = updateMinutes;
  readonly quiet = updateQuiet;
  readonly whenLine = updateWhenLine;
  readonly picked = toSignal(this.route.queryParamMap.pipe(map((q) => { const n = Number(q.get('u')); return Number.isSafeInteger(n) && n > 0 ? n : 0; })), { initialValue: 0 });
  readonly page = staffData(async () => firstValueFrom(this.api.get<UpdatesPage>('/api/admin/updates')));
  readonly one = staffData(async () => firstValueFrom(this.api.get<UpdatePage>(`/api/admin/updates/${this.picked()}`)));
  readonly said = signal<string | null>(null);
  /** The newest first, while it's going: what's just happened is what's wanted. */
  readonly latest = computed(() => [...(this.page.data()?.going?.events ?? [])].reverse());

  constructor() {
    privatePage(this.w.title);
    effect(() => { const id = this.picked(); untracked(() => void (id ? this.one.load() : this.page.load())); });
    // it's followed while it goes: nobody has to press anything to see how it's doing
    const gone = inject(DestroyRef);
    afterNextRender(() => {
      let last = Date.now();
      const timer = setInterval(() => {
        const d = this.page.data();
        if (document.hidden || this.picked() || Date.now() - last < (d?.going || d?.last?.undo ? BUSY : QUIET)) return;
        last = Date.now();
        void this.page.load();
      }, 1_000);
      gone.onDestroy(() => clearInterval(timer));
    });
  }

  name(u: UpdateDoc) {
    return u.what === 'settings' ? `${this.w.settings} (${shortRelease(u.release)})` : this.w.version(u.release);
  }
  stepOf(u: UpdateDoc) { return updateStep(u.step); }
  service(s: string) { return UPDATE_SERVICES[s] ?? s; }
  readonly beside = updateBeside;
  /** The time of day (Brisbane's), as the queue says it. */
  clock(iso: string) { const s = queueWhen(iso); return s.slice(s.lastIndexOf(', ') + 2); }

  after(answer: unknown) {
    this.said.set(saidNote(answer));
    const page = (answer as { page?: UpdatesPage } | null)?.page;
    if (page) this.page.data.set(page);
    else void this.page.load();
  }
}
