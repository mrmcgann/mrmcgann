import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { listingStatus } from '@/lib/adminActions';
import { QUESTIONS_PAGE } from '@/lib/staffWords';
import { SCREEN_PAGE, screenReasonsLine } from '@/lib/screenWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import { OnlyOne, onlyOneId } from '../../shared/only-one';

export interface StaffQuestion {
  id: string; lot_id: number; question: string; answer: string | null; status: string; public: boolean; created_at: string;
  lots: { id: number; title: string; status: string } | null;
  profiles: { first_name: string | null; last_name: string | null } | null;
  /** what the automatic checks found, while it's waiting on a person (migration 98) */
  check: { id: number; status: string; verdict: string | null; reasons: string[]; note: string | null; checked_at: string | null } | null;
}

/**
 * Questions on listings (/admin/questions?status= = GET /api/admin/questions; ?id= the one from the queue). In the
 * marketplace members ask the seller and the seller answers on the listing (migration 51): staff never answer for a
 * seller, they only hide a question, with its answer, that breaks the rules. What the automatic checks flagged, or
 * couldn't check, shows under it (migration 98): it looks fine, or check it again.
 */
@Component({
  selector: 'tb-admin-questions',
  imports: [RouterLink, StaffAction, StaffState, OnlyOne],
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
      @if (only()) { <tb-only-one [found]="rows.length > 0" /> }
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="questions-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (x of rows; track x.id) {
              <tr [attr.data-testid]="'question-' + x.id">
                <td><a [routerLink]="['/admin/listings', x.lots?.id ?? x.lot_id]" style="font-weight:700">{{ x.lots?.title }}</a><br /><span class="muted">{{ lotStatus(x) }}</span></td>
                <td>{{ x.question }}<br /><span class="muted">{{ asker(x) }} · {{ when(x.created_at) }}</span>
                  @if (x.check; as c) {
                    <div class="notice bad" style="margin-top:8px;display:flex;flex-direction:column;gap:6px" data-testid="question-check">
                      <span><b>{{ checkLine(c) }}</b>@if (c.verdict === 'flag' && c.note) {. {{ c.note }}}</span>
                      <span class="pill-row">
                        <tb-staff-action action="screen" [payload]="{ do: 'clear', checkId: c.id }" [label]="s.fine" tone="soft" [field]="{ name: 'note', placeholder: s.fineWhy }" testid="question-check-fine" says (done)="page.load()" />
                        <tb-staff-action action="screen" [payload]="{ do: 'again', checkId: c.id }" [label]="s.again" tone="soft" testid="question-check-again" says (done)="page.load()" />
                      </span>
                    </div>
                  }
                </td>
                <td>@if (x.answer) { {{ x.answer }} } @else { <span class="muted">{{ w.notYet }}</span> }@if (x.public && x.status === 'answered') {<br /><span class="status-pill">{{ w.onListing }}</span>}</td>
                <td>@if (x.status !== 'hidden') { <tb-staff-action action="hide-question" [payload]="{ questionId: x.id }" [label]="w.hide" [confirmText]="w.hideConfirm" tone="bad" testid="question-hide" says (done)="page.load()" /> }</td>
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
  readonly s = SCREEN_PAGE;
  readonly status = computed(() => { const s = this.query()?.get('status') ?? 'open'; return QUESTIONS_PAGE.tabs.some(([k]) => k === s) ? s : 'open'; });
  /** opened from the queue: just that one, whatever it's at */
  readonly only = onlyOneId();
  readonly page = staffData(async () => {
    const id = this.only();
    return (await firstValueFrom(this.api.get<{ rows: StaffQuestion[] }>('/api/admin/questions', id ? { id } : { status: this.status() }))).rows ?? [];
  });
  readonly when = dateTime;

  constructor() {
    privatePage(`${QUESTIONS_PAGE.title} · Admin`);
    effect(() => { this.status(); this.only(); void this.page.load(); });
  }

  /** what the automatic checks found, or why they couldn't */
  checkLine(c: NonNullable<StaffQuestion['check']>): string {
    return c.status === 'failed' ? this.s.failed(c.note ?? '') : `${this.s.flag(c.checked_at ? dateTime(c.checked_at) : '')}: ${screenReasonsLine(c.reasons) || this.s.flagged}`;
  }

  lotStatus(x: StaffQuestion): string {
    return x.lots ? listingStatus(x.lots.status) : '';
  }

  /** who asked, as the listing shows them: first name and initial */
  asker(x: StaffQuestion): string {
    return `${x.profiles?.first_name || ''} ${x.profiles?.last_name ? `${x.profiles.last_name.slice(0, 1)}.` : ''}`.trim();
  }
}
