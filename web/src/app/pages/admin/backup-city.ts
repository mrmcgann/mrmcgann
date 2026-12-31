import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  BACKUP_KINDS, CITY_PAGE, backupFacts, backupsSet, behindBy, cityName, moveLines, moveName, moveNow, notNowLine, type BackupKind, type BackupRun, type CityPage,
} from '@/lib/cityWords';
import { queueWhen } from '@/lib/queueWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** How often it's asked again while everyone's being moved, and while nobody is. */
const BUSY = 2_000, QUIET = 60_000;

/**
 * Backup city (/admin/backup-city = GET /api/admin/backup-city: admin_city(), migration 179; the new website only): which city everyone's in,
 * whether the other one's ready to take over, moving everyone to it (an owner's to press) and how that's going, and every backup of the
 * database with whether it could be put back. When the city everyone's in has gone, this page has too: that's what GitHub's for.
 */
@Component({
  selector: 'tb-admin-backup-city',
  imports: [StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .bc-card{display:grid;gap:10px;justify-items:start}
    .bc-card h2{font-size:20px;font-weight:800;margin:0}
    .bc-card>*{max-width:100%}
    .bc-card>.muted{max-width:680px}
    .bc-going{border-left:6px solid var(--sky)}
    .bc-list{margin:0;padding-left:18px;display:grid;gap:4px;overflow-wrap:anywhere}
    .bc-rows{list-style:none;margin:0;padding:0;width:100%}
    .bc-rows li{display:grid;gap:4px;padding:12px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
    .bc-rows li:first-child{border-top:0;padding-top:0}
    .bc-row{display:flex;gap:4px 16px;flex-wrap:wrap}
    .bc-bad{color:#B4123E}
  `],
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    @if (said(); as n) { <div class="notice ok" role="status" data-testid="city-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (!d.set.ready) { <div class="notice" data-testid="city-not-ready">{{ w.notReady }}</div> }
      @else if (!d.set.two) { <div class="notice" data-testid="city-one">{{ w.one }}</div> }

      @if (d.going; as g) {
        <div class="admin-card bc-card bc-going" role="region" aria-labelledby="bc-going-h" data-testid="city-going">
          <h2 id="bc-going-h">{{ g.kind === 'lost' ? w.goneTitle(name(g.from_city), name(g.to_city)) : w.goingTitle(name(g.from_city), name(g.to_city)) }}</h2>
          <b style="font-size:17px" role="status" data-testid="city-step">{{ now(g) }}</b>
          <span class="muted">{{ w.by(g.by ?? '', when(g.asked_at)) }}</span>
          <span>{{ g.why }}</span>
          @if (g.status === 'asked' && !g.began_at && owner()) {
            <tb-staff-action action="city-cancel" [label]="w.letGo" tone="soft" testid="city-cancel" (done)="after($event)" />
          }
        </div>
      }

      @if (d.set.two) {
        <div class="admin-card bc-card" role="region" aria-labelledby="bc-here-h" data-testid="city-here">
          <h2 id="bc-here-h">{{ w.hereTitle(name(here())) }}</h2>
          <span class="muted">{{ d.city && d.city.turn > 1 && d.city.since ? w.since(when(d.city.since)) : w.first }}</span>
        </div>

        <div class="admin-card bc-card" role="region" aria-labelledby="bc-other-h" data-testid="city-other">
          @if (d.check; as c) {
            <h2 id="bc-other-h">{{ c.problems.length ? w.notReadyTitle(name(other())) : w.readyTitle(name(other())) }}</h2>
            @if (c.problems.length) { <ul class="bc-list bc-bad" data-testid="city-problems">@for (p of c.problems; track $index) { <li>{{ p }}</li> }</ul> }
            @if (c.behind != null) { <span data-testid="city-behind">{{ w.behind(behind(c.behind)) }}</span> }
            @else if (c.backup) { <span data-testid="city-from-backup">{{ w.fromBackup(when(c.backup)) }}</span> }
            <span class="muted">{{ w.looked(when(c.at)) }}</span>
          } @else {
            <h2 id="bc-other-h">{{ w.noLookTitle(name(other())) }}</h2>
            <span class="muted" data-testid="city-no-look">{{ w.noLook }}</span>
          }
        </div>

        @if (!d.going && d.check) {
          <div class="admin-card bc-card" role="region" aria-labelledby="bc-move-h" data-testid="city-move">
            <h2 id="bc-move-h">{{ w.moveTitle(name(other())) }}</h2>
            @if (d.check.behind == null) { <span class="muted" data-testid="city-move-backup">{{ w.moveFromBackup }}</span> }
            @else {
              <span class="muted">{{ w.moveLead }}</span>
              @if (notNow(); as n) { <span data-testid="city-not-now">{{ n }}</span> }
              @else if (owner()) {
                <tb-staff-action action="city-move" [payload]="{ to: other() }" [label]="w.move(name(other()))" tone="dark" [field]="{ name: 'why', placeholder: w.moveWhy }" testid="city-move-btn" (done)="after($event)" />
              } @else { <span data-testid="city-owners">{{ w.owners }}</span> }
              <span class="muted" data-testid="city-hurry">{{ w.hurry(name(here())) }}</span>
            }
            <span class="muted" data-testid="city-gone">{{ w.gone(name(here())) }}</span>
          </div>
        }

        <div class="admin-card bc-card" role="region" aria-labelledby="bc-moves-h">
          <h2 id="bc-moves-h">{{ w.movesTitle }}</h2>
          @if (d.moves.length) {
            <ul class="bc-rows" data-testid="city-moves">
              @for (m of d.moves; track m.id) {
                <li [attr.data-testid]="'city-move-' + m.id">
                  <span class="bc-row"><b [class.bc-bad]="m.status === 'stopped'">{{ moved(m) }}</b><span class="muted">{{ w.by(m.by ?? '', when(m.asked_at)) }}</span></span>
                  <span>{{ m.why }}</span>
                  @for (l of lines(m); track $index) { <span class="muted">{{ l }}</span> }
                </li>
              }
            </ul>
          } @else { <span class="muted">{{ w.none }}</span> }
        </div>
      }

      <div class="admin-card bc-card" role="region" aria-labelledby="bc-backups-h">
        <h2 id="bc-backups-h">{{ w.backupsTitle }}</h2>
        <span class="muted">{{ w.backupsLead }}</span>
        <ul class="bc-rows" data-testid="backups">
          @for (k of all; track k) {
            <li [attr.data-testid]="'backup-' + k">
              <b>{{ kinds[k].name }}</b>
              <span class="muted" style="max-width:680px">{{ kinds[k].what }}</span>
              @if (!isSet(k)) { <span>{{ w.off }}</span> }
              @else {
                @if (d.last[k]; as b) { <span>{{ w.lastGood(when(b.ended_at!)) }}@if (facts(b); as f) {<span class="muted">, {{ f }}</span>}</span> }
                @else { <span>{{ w.never }}</span> }
                @if (wrong(k); as b) { <span class="bc-bad">{{ when(b.ended_at!) }}: {{ b.words }}</span> }
              }
            </li>
          }
        </ul>
      </div>

      @if (d.backups.length) {
        <div class="admin-card bc-card" role="region" aria-labelledby="bc-runs-h">
          <h2 id="bc-runs-h">{{ w.runsTitle }}</h2>
          <ul class="bc-rows" data-testid="backup-runs">
            @for (b of d.backups.slice(0, 20); track b.id) {
              <li>
                <span class="bc-row"><b>{{ kinds[b.kind].name }}</b><span [class.bc-bad]="b.ok === false">{{ b.ended_at ? (b.ok ? w.went.ok : w.went.bad) : w.went.going }}</span><span class="muted">{{ when(b.started_at) }}</span></span>
                @if (b.words) { <span class="muted">{{ b.words }}</span> }
              </li>
            }
          </ul>
        </div>
      }
    }
  `,
})
export class AdminBackupCityPage {
  private readonly api = inject(Api);
  private readonly staff = inject(Staff);
  readonly w = CITY_PAGE;
  readonly kinds = BACKUP_KINDS;
  readonly all = Object.keys(BACKUP_KINDS) as BackupKind[];
  readonly name = cityName;
  readonly when = queueWhen;
  readonly now = moveNow;
  readonly moved = moveName;
  readonly lines = moveLines;
  readonly facts = backupFacts;
  readonly behind = behindBy;
  readonly page = staffData(async () => firstValueFrom(this.api.get<CityPage>('/api/admin/backup-city')));
  readonly said = signal<string | null>(null);
  readonly here = computed(() => this.page.data()?.city?.city ?? this.page.data()?.set.cities[0] ?? '');
  readonly other = computed(() => this.page.data()?.set.cities.find((c) => c !== this.here()) ?? '');
  readonly notNow = computed(() => notNowLine(this.page.data()?.not_now ?? null));
  readonly owner = computed(() => this.staff.can('city-move'));

  constructor() {
    privatePage(this.w.title);
    void this.page.load();
    // it's followed while it goes: nobody has to press anything to see how it's doing
    const gone = inject(DestroyRef);
    afterNextRender(() => {
      let last = Date.now();
      const timer = setInterval(() => {
        if (document.hidden || Date.now() - last < (this.page.data()?.going ? BUSY : QUIET)) return;
        last = Date.now();
        void this.page.load();
      }, 500);
      gone.onDestroy(() => clearInterval(timer));
    });
  }

  isSet(k: BackupKind): boolean {
    const d = this.page.data();
    return !!d && backupsSet(d.set).includes(k);
  }

  /** The newest of a kind, when it went wrong. */
  wrong(k: BackupKind): BackupRun | null {
    const b = this.page.data()?.backups.find((x) => x.kind === k && x.ended_at);
    return b?.ok === false ? b : null;
  }

  after(answer: unknown): void {
    this.said.set(saidNote(answer));
    const page = (answer as { page?: CityPage } | null)?.page;
    if (page) this.page.data.set(page);
    else void this.page.load();
  }

}
