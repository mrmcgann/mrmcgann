import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import {
  QUEUE_KINDS, QUEUE_PAGE, queueClaimLine, queueDetail, queueDue, queueFromLine, queueKind, queueLink, queueTitle, queueWaiting, queueWhen,
  type QueueItem, type QueuePageData,
} from '@/lib/queueWords';
import { atRisk } from '@/lib/riskWords';
import { NOTES_WORDS } from '@/lib/noteWords';
import { QUEUE_ROLES, staffHas } from '@/lib/staffRoles';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, staffData } from '../../core/staff';
import { RiskChip } from '../../shared/risk-chip';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/**
 * The queue (/admin/queue = GET /api/admin/queue?kind=: admin_queue(), migration 97): everything members are waiting on
 * our team for, what's ready first and most urgent first, then what's waiting on a member; each opened on its own page
 * (just that one), and "I'm on it" so two people don't work the same thing. ?kind= asks for one kind; ?show=overdue and
 * ?show=mine narrow what's here. Each item carries its member's risk while it's elevated or high (migration 100), and
 * ?show=risk is only those, the riskiest first.
 */
@Component({
  selector: 'tb-admin-queue',
  imports: [RouterLink, NgTemplateOutlet, RiskChip, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .q-bar{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
    .q-list{list-style:none;margin:0;padding:0;display:grid;gap:12px}
    .q-item{display:grid;gap:6px;border-left:6px solid var(--line)}
    .q-item.late{border-left-color:#B4123E}
    .q-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .q-due{font-size:14px;font-weight:700}
    .q-due.late{color:#B4123E}
    .q-due.soon{color:#B35900}
    .q-title{font-size:18px;overflow-wrap:anywhere}
    .q-detail{margin:0;overflow-wrap:anywhere}
    .q-meta,.q-claim{margin:0;font-size:14px}
    .q-claim{font-weight:700}
    .q-acts{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px}
    .q-why ul{margin:8px 0 0;padding-left:18px;display:grid;gap:4px}
    .q-note{margin:0;padding:8px 12px;border-left:4px solid var(--sun);background:var(--panel);border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere}
  `],
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted">{{ w.lede }}@if (staff.canOpen('/admin/waits')) {&nbsp;<a class="blue" routerLink="/admin/waits" style="font-weight:700" data-testid="queue-waits">{{ w.waits }}</a>}</p>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="admin-card q-bar">
        <b data-testid="queue-summary">{{ w.summary(d.ready, d.overdue, d.mine) }}</b>
        <button type="button" class="btn btn-soft" style="height:36px;font-size:13px;padding:0 14px" (click)="page.load()" data-testid="queue-refresh">{{ w.refresh }}</button>
      </div>
      <div class="pill-row" role="tablist" data-testid="queue-tabs">
        <a class="btn" [class.btn-dark]="!kind() && !show()" [class.btn-soft]="kind() || show()" [routerLink]="[]" [queryParams]="{}" role="tab"
           [attr.aria-selected]="!kind() && !show()" data-testid="queue-tab-all">{{ w.all }} ({{ d.total }})</a>
        <a class="btn" [class.btn-dark]="show() === 'overdue'" [class.btn-soft]="show() !== 'overdue'" [routerLink]="[]" [queryParams]="{ show: 'overdue' }" role="tab"
           [attr.aria-selected]="show() === 'overdue'" data-testid="queue-tab-overdue">{{ w.overdue }} ({{ d.overdue }})</a>
        <a class="btn" [class.btn-dark]="show() === 'mine'" [class.btn-soft]="show() !== 'mine'" [routerLink]="[]" [queryParams]="{ show: 'mine' }" role="tab"
           [attr.aria-selected]="show() === 'mine'" data-testid="queue-tab-mine">{{ w.mine }} ({{ d.mine }})</a>
        <a class="btn" [class.btn-dark]="show() === 'risk'" [class.btn-soft]="show() !== 'risk'" [routerLink]="[]" [queryParams]="{ show: 'risk' }" role="tab"
           [attr.aria-selected]="show() === 'risk'" data-testid="queue-tab-risk">{{ w.riskiest }} ({{ d.risky ?? 0 }})</a>
        @for (k of kinds; track k.key) {
          @if (d.counts[k.key]?.open || kind() === k.key) {
            <a class="btn" [class.btn-dark]="kind() === k.key" [class.btn-soft]="kind() !== k.key" [routerLink]="[]" [queryParams]="{ kind: k.key }" role="tab"
               [attr.aria-selected]="kind() === k.key" [attr.data-testid]="'queue-tab-' + k.key">{{ k.tab }} ({{ d.counts[k.key]?.open ?? 0 }})</a>
          }
        }
      </div>

      @if (show() === 'risk') { <p class="muted" style="margin:0" data-testid="queue-risk-lead">{{ w.riskiestLead }}</p> }
      @if (!ready().length && !waiting().length) {
        <div class="admin-card"><span class="muted" data-testid="queue-none">{{ d.total ? w.noneHere : w.none }}</span></div>
      }
      @if (ready().length) {
        <h2 style="font-size:22px;font-weight:800;margin:0">{{ w.ready }}</h2>
        <ul class="q-list" data-testid="queue-ready">
          @for (it of ready(); track it.kind + ':' + it.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: it }" /> }
        </ul>
      }
      @if (waiting().length) {
        <h2 style="font-size:22px;font-weight:800;margin:0">{{ w.waiting }}</h2>
        <p class="muted" style="margin:0">{{ w.waitingLead }}</p>
        <ul class="q-list" data-testid="queue-waiting">
          @for (it of waiting(); track it.kind + ':' + it.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: it }" /> }
        </ul>
      }
      @if (shownOf(d); as more) { <p class="hint" data-testid="queue-more">{{ more }}</p> }
      <details class="admin-card q-why">
        <summary style="font-weight:800;cursor:pointer">{{ w.why }}</summary>
        <ul>@for (k of kinds; track k.key) { <li><b>{{ k.tab }}:</b> {{ k.basis }}</li> }</ul>
      </details>
    }

    <ng-template #row let-it>
      <li class="admin-card q-item" [class.late]="dueOf(it).state === 'late' && !isWaiting(it)" [attr.data-testid]="'queue-' + it.kind + '-' + it.id">
        <div class="q-head">
          <span class="tag" [style.background]="'var(--' + (kindOf(it)?.colour ?? 'panel') + ')'">{{ kindOf(it)?.label }}</span>
          @if (it.kind !== 'risk') { <tb-risk-chip [risk]="it.risk" testid="queue-risk" /> }
          @if (isWaiting(it)) {
            <span class="q-due" data-testid="queue-due">{{ w.waitingLine(when(it.ready)) }}</span>
          } @else {
            <span class="q-due" [class.late]="dueOf(it).state === 'late'" [class.soon]="dueOf(it).state === 'soon'" data-testid="queue-due">{{ dueOf(it).text }}</span>
          }
        </div>
        <b class="q-title">{{ title(it) }}</b>
        @if (detail(it); as dt) { <p class="q-detail">{{ dt }}</p> }
        @for (n of it.pinned ?? []; track n.id) { <p class="q-note" data-testid="queue-note">{{ nw.queueLine(n.text, n.by, when(n.at)) }}</p> }
        <p class="muted q-meta">@if (from(it); as f) {<span>{{ f }} · </span>}{{ w.came(when(it.came)) }}</p>
        @if (claim(it); as cl) { <p class="q-claim" data-testid="queue-claim">{{ cl }}</p> }
        <div class="q-acts">
          <a class="btn btn-dark" style="height:38px;font-size:13px;padding:0 14px" [routerLink]="link(it).path" [queryParams]="link(it).query" data-testid="queue-open">{{ w.open }}</a>
          @if (!it.claim) {
            <tb-staff-action action="queue" [payload]="{ do: 'take', queueItem: key(it) }" [label]="w.take" tone="soft" testid="queue-take" says (done)="page.load()" />
          } @else if (it.claim.me) {
            <tb-staff-action action="queue" [payload]="{ do: 'release', queueItem: key(it) }" [label]="w.release" tone="soft" testid="queue-release" says (done)="page.load()" />
          } @else {
            <tb-staff-action action="queue" [payload]="{ do: 'take', queueItem: key(it), force: true }" [label]="w.takeOver" [confirmText]="w.takeOverAsk(it.claim.name)"
              tone="soft" testid="queue-take-over" says (done)="page.load()" />
          }
        </div>
      </li>
    </ng-template>
  `,
})
export class AdminQueuePage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = QUEUE_PAGE;
  readonly nw = NOTES_WORDS;
  readonly staff = inject(Staff);
  /** the kinds their roles deal with (staff roles, migration 128: the database sends only those) */
  readonly kinds = QUEUE_KINDS.filter((k) => staffHas(this.staff.roles(), QUEUE_ROLES[k.key]));
  private readonly query = toSignal(this.route.queryParamMap.pipe(map((q) => ({ kind: q.get('kind'), show: q.get('show') }))), { initialValue: { kind: null, show: null } });
  readonly kind = computed(() => { const k = this.query().kind; return k && queueKind(k) ? k : null; });
  readonly show = computed(() => { const s = this.query().show; return s === 'overdue' || s === 'mine' || s === 'risk' ? s : null; });
  readonly page = staffData(() => firstValueFrom(this.api.get<QueuePageData>('/api/admin/queue', this.kind() ? { kind: this.kind()! } : {})));
  /** the items here, ready first, then waiting on a member (the database's order within each, or the riskiest first) */
  private readonly shown = computed(() => {
    const d = this.page.data();
    if (!d) return [];
    const show = this.show();
    const items = d.items.filter((it) => show === 'overdue' ? !queueWaiting(it, d.now) && Date.parse(it.due) <= Date.parse(d.now)
      : show === 'mine' ? !!it.claim?.me : show === 'risk' ? atRisk(it.risk) : true);
    return show === 'risk' ? [...items].sort((a, b) => (b.risk?.score ?? 0) - (a.risk?.score ?? 0)) : items;
  });
  readonly ready = computed(() => { const d = this.page.data(); return d ? this.shown().filter((it) => !queueWaiting(it, d.now)) : []; });
  readonly waiting = computed(() => { const d = this.page.data(); return d ? this.shown().filter((it) => queueWaiting(it, d.now)) : []; });

  constructor() {
    privatePage(`${QUEUE_PAGE.title} · Admin`);
    // asked again each time the kind in the address changes
    effect(() => {
      this.kind();
      untracked(() => { this.page.data.set(null); void this.page.load(); });
    });
  }

  kindOf(it: QueueItem) { return queueKind(it.kind); }
  isWaiting(it: QueueItem) { const d = this.page.data(); return !!d && queueWaiting(it, d.now); }
  dueOf(it: QueueItem) { return queueDue(it.due, this.page.data()?.now ?? new Date()); }
  title(it: QueueItem) { return queueTitle(it); }
  detail(it: QueueItem) { return queueDetail(it); }
  from(it: QueueItem) { return queueFromLine(it); }
  claim(it: QueueItem) { return queueClaimLine(it.claim); }
  link(it: QueueItem) { return queueLink(it); }
  key(it: QueueItem) { return `${it.kind}:${it.id}`; }
  when(iso: string | null) { return iso ? queueWhen(iso) : '–'; }
  shownOf(d: QueuePageData): string | null {
    const total = this.kind() ? d.counts[this.kind() as keyof QueuePageData['counts']]?.open ?? 0 : d.total;
    return d.items.length < total ? this.w.more(d.items.length, total) : null;
  }
}
