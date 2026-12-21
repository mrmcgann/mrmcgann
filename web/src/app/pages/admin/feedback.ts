import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, RATINGS, type Rating } from '@/lib/feedback';
import { FEEDBACK_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffFeedback {
  id: number; rating: Rating; comment: string; reply: string | null; created_at: string; reported_at: string | null; report_note: string | null; report_done_at: string | null;
  removed_at: string | null; removed_reason: string | null; from_role: string; lot_id: number; from_id: string; to_id: string;
}

/**
 * Feedback (/admin/feedback = GET /api/admin/feedback; migration 48): reports from the member feedback is about,
 * decided within 7 days (the complaints process the digital intermediary defence needs; register section 26). Feedback
 * comes down only for breaking the rules, never for being negative.
 */
@Component({
  selector: 'tb-admin-feedback',
  imports: [NgTemplateOutlet, RouterLink, OnlyOne, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ notRemoved }} {{ w.decide }}</p>
    <div class="admin-card"><b>{{ w.rules }}</b><ul style="margin:8px 0 0;padding-left:18px">@for (r of rules; track r) { <li>{{ r }}</li> }</ul></div>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="feedback-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (only()) {
        @let it = one(d);
        <tb-only-one [found]="!!it" />
        @if (it) { <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="feedback-one"><ng-container *ngTemplateOutlet="row; context: { $implicit: it }" /></div> }
      } @else {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="feedback-reported">
        <h2 style="font-size:22px;font-weight:800">{{ w.reported(d.reported.length) }}</h2>
        @for (f of d.reported; track f.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: f }" /> }
        @if (!d.reported.length) { <span class="muted">{{ w.nothing }}</span> }
      </div>
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="feedback-latest">
        <h2 style="font-size:22px;font-weight:800">{{ w.latest }}</h2>
        @for (f of d.recent; track f.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: f }" /> }
      </div>
      }
    }
    <ng-template #row let-f>
      <div class="vw-row" [attr.data-testid]="'feedback-' + f.id">
        <span>
          <span class="tag" [style.background]="rating(f.rating).colour">{{ rating(f.rating).label }}</span> {{ f.comment }}
          @if (f.reply) { <br /><span class="muted">{{ w.reply }} {{ f.reply }}</span> }
          <br /><span class="muted">{{ w.line(nameOf(f.from_id), role(f.from_role), nameOf(f.to_id)) }} · <a class="blue" [routerLink]="['/admin/listings', f.lot_id]">{{ w.listing(f.lot_id) }}</a> · {{ when(f.created_at) }}</span>
          @if (f.reported_at) { <br /><b [style.color]="overdue(f) ? 'var(--urgent)' : null">{{ w.reportedOn(when(f.reported_at)) }}{{ overdue(f) ? w.overdue : '' }}:</b> {{ f.report_note }} }
          @if (f.removed_at) { <br /><span class="muted">{{ w.takenDown(when(f.removed_at), f.removed_reason || '') }}</span> }
        </span>
        @if (!f.removed_at) {
          <span class="pill-row">
            <tb-staff-action action="feedback" [payload]="{ id: f.id, decision: 'remove' }" [label]="w.remove" tone="bad" [field]="{ name: 'note', placeholder: w.removeWhy }" testid="feedback-remove" (done)="after($event)" />
            @if (f.reported_at && !f.report_done_at) { <tb-staff-action action="feedback" [payload]="{ id: f.id, decision: 'keep' }" [label]="w.keep" [field]="{ name: 'note', placeholder: w.keepWhy }" testid="feedback-keep" (done)="after($event)" /> }
          </span>
        }
      </div>
    </ng-template>
  `,
})
export class AdminFeedbackPage {
  private readonly api = inject(Api);
  readonly w = FEEDBACK_PAGE;
  readonly rules = FEEDBACK_RULES;
  readonly notRemoved = FEEDBACK_NOT_REMOVED;
  readonly page = staffData(() => firstValueFrom(this.api.get<{ reported: StaffFeedback[]; recent: StaffFeedback[]; names: Record<string, string> }>('/api/admin/feedback')));
  readonly notice = signal<string | null>(null);
  readonly when = dateTime;
  /** opened from the queue: just that one */
  readonly only = onlyOneId();

  constructor() {
    privatePage(`${FEEDBACK_PAGE.title} · Admin`);
    void this.page.load();
  }

  /** the one from the queue, reported or since decided */
  one(d: { reported: StaffFeedback[]; recent: StaffFeedback[] }): StaffFeedback | null {
    const id = this.only();
    return id ? d.reported.find((f) => String(f.id) === id) ?? d.recent.find((f) => String(f.id) === id) ?? null : null;
  }

  rating(r: Rating) {
    return RATINGS[r] ?? { label: r, colour: 'var(--panel)' };
  }

  nameOf(id: string): string {
    return this.page.data()?.names[id] || this.w.noName;
  }

  role(r: string): string {
    return this.w.roles[r] || r;
  }

  /** five days after it was reported: two left of the seven */
  overdue(f: StaffFeedback): boolean {
    return !!f.reported_at && Date.now() - new Date(f.reported_at).getTime() > 5 * 86400000;
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.page.load();
  }
}
