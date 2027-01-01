import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TWO_PAGE } from '@/lib/staffRoles';
import { staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** What somebody's asked to do that takes two, as admin_staff_asks() (migration 182) gives it. */
export interface StaffAsk { id: number; who?: string | null; what: string; at: string; until?: string; yes?: boolean; ok: boolean | null; by: string | null; note: string | null; link?: string | null; used: boolean }
interface TwoData { waiting: StaffAsk[]; mine: StaffAsk[]; done: StaffAsk[] }

/**
 * Two people (/admin/two-people = GET /api/admin/two-people; everybody on the team, each with what their role could say yes to): what's waiting
 * for an answer, who asked and what it is in words, with a yes (asked on the page: have they spoken to them?) or a no saying why
 * ('staff-ask'); what they've asked for themselves and where it's up to; and what's been answered.
 */
@Component({
  selector: 'tb-admin-two-people',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="two-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="two-waiting">
        <h2 style="font-size:22px;font-weight:800">{{ w.waiting }}</h2>
        @for (x of d.waiting; track x.id) {
          <div style="display:flex;flex-direction:column;gap:8px;padding-top:14px;border-top:1px solid var(--line)" [attr.data-testid]="'two-' + x.id">
            <b style="font-size:17px">{{ x.what }}</b>
            <span class="muted">{{ w.asked(x.who || '', when(x.at)) }} · {{ w.until(when(x.until)) }}</span>
            @if (!x.yes) { <span class="muted" data-testid="two-not-yet">{{ w.notYet }}</span> }
            <span class="pill-row">
              @if (x.yes) { <tb-staff-action action="staff-ask" [payload]="{ id: x.id, ok: true }" [label]="w.yes" tone="blue" [confirmText]="w.yesAsk" [testid]="'two-yes-' + x.id" (done)="after(w.saidYes)" /> }
              <tb-staff-action action="staff-ask" [payload]="{ id: x.id, ok: false }" [label]="w.no" tone="bad" [field]="{ name: 'note', placeholder: w.noWhy }" [testid]="'two-no-' + x.id" (done)="after(w.saidNo)" />
            </span>
          </div>
        } @empty { <span class="muted" data-testid="two-nothing">{{ w.nothing }}</span> }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="two-mine">
        <h2 style="font-size:22px;font-weight:800">{{ w.mine }}</h2>
        @for (x of d.mine; track x.id) {
          <span [attr.data-testid]="'two-mine-' + x.id">{{ x.what }}<br /><span class="muted" style="font-size:14px">{{ when(x.at) }} · {{ w.state(x) }}@if (x.ok && !x.used && x.link; as to) { · <a class="blue" [routerLink]="path(to)" [queryParams]="query(to)">{{ w.goBack }} ›</a> }</span></span>
        } @empty { <span class="muted">{{ w.mineNone }}</span> }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="two-done">
        <h2 style="font-size:22px;font-weight:800">{{ w.done }}</h2>
        @for (x of d.done; track x.id) {
          <span>{{ x.who }}: {{ x.what }}<br /><span class="muted" style="font-size:14px">{{ when(x.at) }} · {{ w.stateTheirs(x) }}</span></span>
        } @empty { <span class="muted">{{ w.doneNone }}</span> }
      </div>
    }
  `,
})
export class AdminTwoPeoplePage {
  private readonly api = inject(Api);
  readonly w = TWO_PAGE;
  readonly page = staffData(() => firstValueFrom(this.api.get<TwoData>('/api/admin/two-people')));
  readonly notice = signal<string | null>(null);

  constructor() {
    privatePage(`${TWO_PAGE.title} · Admin`);
    void this.page.load();
  }

  when(iso: string | null | undefined): string { return staffWhen(iso ?? null, ''); }
  path(link: string): string { return link.split(/[?#]/)[0]; }
  query(link: string): Record<string, string> { return Object.fromEntries(new URLSearchParams(link.split('#')[0].split('?')[1] ?? '')); }

  after(said: string): void {
    this.notice.set(said);
    void this.page.load();
  }
}
