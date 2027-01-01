import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ALARMS_PAGE, DOORS, DOOR_ORDER, type AlarmsData, type DoorKey, type DoorRow } from '@/lib/alarmWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** How often it's asked again while something's gone off or is shut, and while nothing is. */
const BUSY = 15_000, QUIET = 60_000;

/**
 * Alarms (/admin/alarms = GET /api/admin/alarms: admin_alarms(), migration 184; the new website only; trust & safety and tech): what's gone off
 * and hasn't been explained, the first few minutes for somebody who's just been woken up, each door that can be shut with one press (only an
 * owner opens one again), how many wrong passwords are being tried, and what the last ones turned out to be.
 */
@Component({
  selector: 'tb-admin-alarms',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .al-card{display:grid;gap:10px;justify-items:start}
    .al-card h2{font-size:20px;font-weight:800;margin:0}
    .al-card>*{max-width:100%}
    .al-open{border-left:6px solid var(--sun)}
    .al-open.now{border-left-color:#B4123E}
    .al-open p{margin:0;max-width:760px;overflow-wrap:anywhere}
    .al-first{margin:0;padding-left:22px;display:grid;gap:8px;max-width:760px}
    .al-rows{list-style:none;margin:0;padding:0;width:100%}
    .al-rows li{display:grid;gap:6px;justify-items:start;padding:16px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
    .al-rows li:first-child{border-top:0;padding-top:4px}
    .al-door{display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline;margin:0;font-size:17px;font-weight:800}
    .al-door span{font-size:14px;font-weight:700}
    .al-shut{color:#B4123E}
  `],
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    @if (said(); as n) { <div class="notice ok" role="status" data-testid="alarms-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @for (a of d.open; track a.id) {
        <div class="admin-card al-card al-open" [class.now]="a.level === 'now'" role="region" [attr.aria-labelledby]="'al-' + a.id" [attr.data-testid]="'alarm-' + a.id">
          <h2 [id]="'al-' + a.id">{{ a.title }}</h2>
          <span class="muted">{{ w.level[a.level] }} · {{ w.when(a.at, a.last_at, a.times) }}</span>
          @if (a.detail) { <p>{{ a.detail }}</p> }
          <span class="muted" style="font-size:14px">{{ w.closeAsk }}</span>
          <tb-staff-action action="alarm-close" [payload]="{ alarmId: a.id }" [label]="w.close" tone="dark" [field]="{ name: 'note', placeholder: w.closeWhy }" [testid]="'alarm-close-' + a.id" (done)="after($event)" />
        </div>
      } @empty {
        <div class="admin-card al-card" data-testid="alarms-none"><h2>{{ w.none }}</h2><span class="muted">{{ w.noneLead }}</span></div>
      }

      <div class="admin-card al-card" role="region" aria-labelledby="al-first-h" data-testid="alarms-first">
        <h2 id="al-first-h">{{ w.firstTitle }}</h2>
        <ol class="al-first">@for (x of w.first; track $index) { <li>{{ x }}</li> }</ol>
        <a class="blue" style="font-weight:700" routerLink="/admin/on-call">{{ w.onCall }}</a>
      </div>

      <div class="admin-card al-card" role="region" aria-labelledby="al-doors-h" data-testid="alarms-doors">
        <h2 id="al-doors-h">{{ w.doorsTitle }}</h2>
        <span class="muted" style="max-width:760px">{{ w.doorsLead }}</span>
        <ul class="al-rows">
          @for (x of doors(d); track x.key) {
            <li [attr.data-testid]="'door-' + x.key">
              <h3 class="al-door">{{ door[x.key].name }}@if (x.key !== 'everyone') { <span [class.al-shut]="x.shut" [attr.data-testid]="'door-now-' + x.key">{{ x.shut ? door[x.key].shutNow : door[x.key].openNow }}</span> }</h3>
              <span class="muted" style="max-width:760px">{{ door[x.key].does }}</span>
              @if (x.last; as at) { <span class="muted" style="font-size:14px">{{ w.lastOut(at) }}</span> }
              @if (x.shut; as s) {
                <span [attr.data-testid]="'door-why-' + x.key">{{ w.shutBy(s.by, s.at, s.why) }}</span>
                @if (d.owner) {
                  <tb-staff-action action="door" [payload]="{ door: x.key, open: true }" [label]="door[x.key].again" tone="dark" [field]="{ name: 'why', placeholder: w.why }" [testid]="'door-open-' + x.key" (done)="after($event)" />
                } @else { <span class="muted" style="font-size:14px">{{ w.ownerOpens }}</span> }
              } @else if (x.can) {
                <tb-staff-action action="door" [payload]="{ door: x.key, open: false }" [label]="door[x.key].press" tone="bad" [confirmText]="door[x.key].ask" [field]="{ name: 'why', placeholder: w.why }" [testid]="'door-shut-' + x.key" (done)="after($event)" />
              } @else { <span class="muted" style="font-size:14px">{{ w.cantShut }}</span> }
            </li>
          }
        </ul>
      </div>

      <div class="admin-card al-card" data-testid="alarms-guesses">
        <span>{{ w.guesses(d.guesses.wrong, d.guesses.asked, d.guesses.turned) }}</span>
        @if (d.locks) { <span data-testid="alarms-locks">{{ w.locks(d.locks) }} <a class="blue" style="font-weight:700" routerLink="/admin/queue" [queryParams]="{ kind: 'locked' }">{{ w.locksGo }}</a></span> }
      </div>

      <div class="admin-card al-card" role="region" aria-labelledby="al-closed-h" data-testid="alarms-closed">
        <h2 id="al-closed-h">{{ w.closedTitle }}</h2>
        @if (d.closed.length) {
          <ul class="al-rows">@for (a of d.closed; track a.id) { <li><b>{{ a.title }}</b><span>{{ a.note }}</span><span class="muted" style="font-size:14px">{{ w.closedLine(a.closed_by, a.closed_at) }}</span></li> }</ul>
        } @else { <span class="muted">{{ w.closedNone }}</span> }
      </div>

      <div class="admin-card al-card" role="region" aria-labelledby="al-log-h" data-testid="alarms-log">
        <h2 id="al-log-h">{{ w.logTitle }}</h2>
        @if (d.log.length) {
          <ul class="al-rows">@for (x of d.log; track $index) { <li><b>{{ w.logLine(x.door, x.opened) }}</b><span class="muted" style="font-size:14px">{{ w.shutBy(x.by, x.at, x.why) }}</span></li> }</ul>
        } @else { <span class="muted">{{ w.logNone }}</span> }
      </div>
    }
  `,
})
export class AdminAlarmsPage {
  private readonly api = inject(Api);
  readonly w = ALARMS_PAGE;
  readonly door = DOORS;
  readonly page = staffData(() => firstValueFrom(this.api.get<AlarmsData>('/api/admin/alarms')));
  readonly said = signal<string | null>(null);

  constructor() {
    privatePage(`${ALARMS_PAGE.title} · Admin`);
    void this.page.load();
    // (left open on somebody's desk, it says so by itself)
    const gone = inject(DestroyRef);
    afterNextRender(() => {
      let last = Date.now();
      const timer = setInterval(() => {
        const d = this.page.data();
        if (document.hidden || Date.now() - last < (d?.open.length || d?.doors.some((x) => x.shut) ? BUSY : QUIET)) return;
        last = Date.now();
        void this.page.load();
      }, 1_000);
      gone.onDestroy(() => clearInterval(timer));
    });
  }

  /** In the order they're reached for. */
  doors(d: AlarmsData): DoorRow[] {
    const at = (k: DoorKey) => DOOR_ORDER.indexOf(k);
    return d.doors.filter((x) => x.key in DOORS).sort((a, b) => at(a.key) - at(b.key));
  }

  after(answer: unknown): void {
    this.said.set(saidNote(answer));
    const page = (answer as { page?: AlarmsData } | null)?.page;
    if (page) this.page.data.set(page);
    else void this.page.load();
  }
}
