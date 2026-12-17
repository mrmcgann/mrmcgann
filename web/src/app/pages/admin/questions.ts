import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { listingStatus } from '@/lib/adminActions';
import { QUESTIONS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface StaffQuestion {
  id: number; lot_id: number; question: string; answer: string | null; status: string; public: boolean; created_at: string;
  lots: { id: number; title: string; status: string } | null;
  profiles: { first_name: string | null; last_name: string | null } | null;
}

/**
 * Questions on listings (/admin/questions?status= = GET /api/admin/questions). In the marketplace members ask the
 * seller and the seller answers on the listing (migration 51): staff never answer for a seller, they only hide a
 * question, with its answer, that breaks the rules.
 */
@Component({
  selector: 'tb-admin-questions',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted">{{ w.lede }}</p>
    <div class="pill-row" data-testid="questions-tabs">
      @for (t of w.tabs; track t[0]) {
        <a class="pill pill-soft" routerLink="/admin/questions" [queryParams]="{ status: t[0] }" [style.background]="status() === t[0] ? 'var(--ink)' : null" [style.color]="status() === t[0] ? '#FFFFFF' : null">{{ t[1] }}</a>
      }
    </div>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as rows) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="questions-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}</th> }</tr></thead>
            <tbody>@for (x of rows; track x.id) {
              <tr [attr.data-testid]="'question-' + x.id">
                <td><a [routerLink]="['/admin/listings', x.lots?.id ?? x.lot_id]" style="font-weight:700">{{ x.lots?.title }}</a><br /><span class="muted">{{ lotStatus(x) }}</span></td>
                <td>{{ x.question }}<br /><span class="muted">{{ asker(x) }} · {{ when(x.created_at) }}</span></td>
                <td>@if (x.answer) { {{ x.answer }} } @else { <span class="muted">{{ w.notYet }}</span> }@if (x.public && x.status === 'answered') {<br /><span class="status-pill">{{ w.onListing }}</span>}</td>
                <td>@if (x.status !== 'hidden') { <tb-staff-action action="hide-question" [payload]="{ questionId: x.id }" [label]="w.hide" [confirmText]="w.hideConfirm" tone="bad" testid="question-hide" (done)="page.load()" /> }</td>
              </tr>
            }</tbody></table>
        }
      </div>
    }
  `,
})
export class AdminQuestionsPage {
  private readonly api = inject(Api);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = QUESTIONS_PAGE;
  readonly status = computed(() => { const s = this.query()?.get('status') ?? 'open'; return QUESTIONS_PAGE.tabs.some(([k]) => k === s) ? s : 'open'; });
  readonly page = staffData(async () => (await firstValueFrom(this.api.get<{ rows: StaffQuestion[] }>('/api/admin/questions', { status: this.status() }))).rows ?? []);
  readonly when = dateTime;

  constructor() {
    privatePage(`${QUESTIONS_PAGE.title} · Admin`);
    effect(() => { this.status(); void this.page.load(); });
  }

  lotStatus(x: StaffQuestion): string {
    return x.lots ? listingStatus(x.lots.status) : '';
  }

  /** who asked, as the listing shows them: first name and initial */
  asker(x: StaffQuestion): string {
    return `${x.profiles?.first_name || ''} ${x.profiles?.last_name ? `${x.profiles.last_name.slice(0, 1)}.` : ''}`.trim();
  }
}
