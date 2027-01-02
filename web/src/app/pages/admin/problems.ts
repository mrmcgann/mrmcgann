import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { FAILED_SALE_REASONS } from '@/lib/marketplace';
import { FELL_THROUGH_LIMITS } from '@/lib/fellThrough';
import { PROBLEMS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { StaffAction } from '../../shared/staff-action';
import { Shown } from '../../shared/shown';
import { StaffState } from '../../shared/staff-state';

/** A sale that fell through (sale_problems, migration 44), with its invoice and listing; since migration 142, whether
 *  it was paid, when it's cancelled by itself if the buyer doesn't answer, the buyer's answer and how it ended. */
export interface SaleProblem {
  id: number; invoice_id: string; lot_id: number; reported_by: string; reason: string; note: string | null; status: string; created_at: string; decision_note: string | null; banned: boolean; relist_lot_id: number | null;
  paid?: boolean; auto_at?: string | null; answer?: string | null; answer_note?: string | null; answered_at?: string | null; how?: string | null;
  invoices: { ref: string; price: number; due_at: string | null; buyer_id: string; buyer_says_paid_at: string | null; balance_paid_at?: string | null; status: string } | null;
  lots: { title: string } | null;
}
type Person = { first_name: string | null; last_name: string | null; mobile: string | null };

/**
 * Marketplace sales that fell through (/admin/sales-problems = GET /api/admin/sales-problems; the reference site's way, migration
 * 142): the seller tells us, the buyer is asked to confirm, and before it's paid it's cancelled by itself if they agree
 * or don't answer within 3 days. Ours to decide: the buyer says it's going ahead, or a paid one they agreed to cancel
 * isn't confirmed within the 3 days. Cancel it (a free relist for the seller, and a ban for a buyer who didn't pay or
 * pulled out) or say the sale stands. It decides Tyrebiter's record only, never their rights against each other.
 */
@Component({
  selector: 'tb-admin-problems',
  imports: [NgTemplateOutlet, RouterLink, OnlyOne, StaffAction, StaffState, Shown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="problems-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data()) {
      @if (only()) { <tb-only-one [found]="open().length + waiting().length + decided().length > 0" /> }
      @if (open().length || !only()) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="problems-open">
        <h2 style="font-size:22px;font-weight:800">{{ w.toDecide(open().length) }}</h2>
        @for (p of open(); track p.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: p }" /> }
        @if (!open().length) { <span class="muted">{{ w.nothing }}</span> }
      </div>
      }
      @if (waiting().length) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="problems-waiting">
        <h2 style="font-size:22px;font-weight:800">{{ w.waiting(waiting().length) }}</h2>
        @for (p of waiting(); track p.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: p }" /> }
      </div>
      }
      @if (decided().length || !only()) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="problems-decided">
        <h2 style="font-size:22px;font-weight:800">{{ w.decided }}</h2>
        @for (p of decided(); track p.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: p }" /> }
      </div>
      }
    }
    <ng-template #row let-p>
      <div class="vw-row" [attr.data-testid]="'problem-' + p.id">
        <span>
          <b>{{ p.lots?.title }}</b> · <a class="blue" [routerLink]="['/admin/listings', p.lot_id]">{{ w.listing(p.lot_id) }}</a> · {{ p.invoices?.ref }} · {{ money(p.invoices?.price || 0) }}
          <br /><span>{{ reason(p.reason) }}{{ p.note ? ': ' + p.note : '' }}</span>
          <br /><span class="muted">{{ w.seller }} {{ person(p.reported_by) }}@if (mobile(p.reported_by); as m) {&nbsp;(<tb-shown [value]="m" [about]="p.reported_by" what="mobile" page="sales-problems" [who]="person(p.reported_by)" />)} @else { ({{ w.noMobile }})} · {{ w.buyer }} {{ person(p.invoices?.buyer_id) }}@if (mobile(p.invoices?.buyer_id); as m) {&nbsp;(<tb-shown [value]="m" [about]="p.invoices?.buyer_id" what="mobile" page="sales-problems" [who]="person(p.invoices?.buyer_id)" />)} @else { ({{ w.noMobile }})} · {{ w.said(when(p.created_at)) }}{{ p.invoices?.due_at ? w.due(when(p.invoices.due_at)) : '' }}</span>
          @if (p.invoices?.buyer_says_paid_at) { <br /><b>{{ w.saysPaid(when(p.invoices.buyer_says_paid_at)) }}</b> }
          @if (p.status === 'open') {
            @if (p.answer === 'going_ahead') { <br /><b [attr.data-testid]="'problem-answer-' + p.id">{{ w.buyerSays(p.answer_note || '') }}</b> }
            @else if (p.paid) { <br /><span>{{ w.paid }}</span><br /><span class="muted">{{ w.staffAt(when(staffAt(p))) }}</span> }
            @else if (p.auto_at) { <br /><span class="muted" [attr.data-testid]="'problem-auto-' + p.id">{{ w.autoAt(when(p.auto_at)) }}</span> }
          }
          @if (p.status !== 'open') { <br /><span class="muted">{{ outcome(p) }}</span> }
        </span>
        @if (p.status === 'open') {
          <span class="pill-row">
            <tb-staff-action action="failed-sale" [payload]="{ id: p.id, approve: true, ban: bans(p) }" [label]="bans(p) ? w.cancelBan : w.cancel" tone="bad"
              [field]="{ name: 'note', placeholder: w.whatYouSaw }" [confirmText]="w.twoDays" testid="problem-cancel" (done)="after($event)" />
            @if (bans(p)) { <tb-staff-action action="failed-sale" [payload]="{ id: p.id, approve: true, ban: false }" [label]="w.noBan" [field]="{ name: 'note', placeholder: w.noBanWhy }" testid="problem-no-ban" (done)="after($event)" /> }
            <tb-staff-action action="failed-sale" [payload]="{ id: p.id, approve: false, ban: false }" [label]="w.reject" [field]="{ name: 'note', placeholder: w.rejectWhy }" testid="problem-reject" (done)="after($event)" />
          </span>
        }
      </div>
    </ng-template>
  `,
})
export class AdminProblemsPage {
  private readonly api = inject(Api);
  readonly w = PROBLEMS_PAGE;
  readonly page = staffData(() => firstValueFrom(this.api.get<{ rows: SaleProblem[]; people: Record<string, Person> }>('/api/admin/sales-problems')));
  /** opened from the queue: just that one */
  readonly only = onlyOneId();
  private readonly rows = computed(() => { const all = this.page.data()?.rows ?? []; const id = this.only(); return id ? all.filter((p) => String(p.id) === id) : all; });
  /** ours to decide (the queue's): the buyer says it's going ahead, or a paid one isn't confirmed within the 3 days;
   *  the rest wait on the buyer (and are cancelled by themselves if they agree or don't answer) */
  readonly open = computed(() => this.rows().filter((p) => p.status === 'open' && this.ours(p)));
  readonly waiting = computed(() => this.rows().filter((p) => p.status === 'open' && !this.ours(p)));
  readonly decided = computed(() => this.rows().filter((p) => p.status !== 'open'));
  readonly notice = signal<string | null>(null);
  readonly money = (n: number | null | undefined) => money(n);
  readonly when = dateTime;

  constructor() {
    privatePage(`${PROBLEMS_PAGE.title} · Admin`);
    void this.page.load();
  }

  /** a buyer who didn't pay or pulled out (and hadn't paid) is banned when it's cancelled (unless staff say why not) */
  bans(p: SaleProblem): boolean {
    return (p.reason === 'no_pay' || p.reason === 'pulled_out') && !p.paid;
  }

  /** when a paid one the buyer hasn't confirmed becomes ours (failed_sale_view()'s staff_at) */
  staffAt(p: SaleProblem): string {
    return new Date(Date.parse(p.created_at) + FELL_THROUGH_LIMITS.answerDays * 86400000).toISOString();
  }

  ours(p: SaleProblem): boolean {
    return p.answer === 'going_ahead' || (!p.answer && !p.auto_at && Date.parse(this.staffAt(p)) <= Date.now());
  }

  reason(r: string): string {
    return FAILED_SALE_REASONS.find(([k]) => k === r)?.[1] ?? r;
  }

  person(id: string | null | undefined): string {
    const p = id ? this.page.data()?.people[id] : null;
    return p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '–';
  }

  mobile(id: string | null | undefined): string | null {
    return (id ? this.page.data()?.people[id]?.mobile : null) ?? null;
  }

  outcome(p: SaleProblem): string {
    if (p.status === 'withdrawn') return this.w.withdrawn;
    if (p.how === 'paid') return this.w.paidClosed;
    const what = p.status === 'approved'
      ? `${this.w.cancelled}${this.w.how[p.how ?? ''] ?? ''}${p.banned ? this.w.banned : ''}${p.relist_lot_id ? this.w.relisted(p.relist_lot_id) : ''}`
      : this.w.rejected;
    return `${what}${p.decision_note ? `: ${p.decision_note}` : ''}`;
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
  }
}
