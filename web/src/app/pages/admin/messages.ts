import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { MESSAGES_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { OnlyOne, onlyOneId } from '../../shared/only-one';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

export interface ContactMessage { id: string; name: string; email: string; topic: string | null; message: string; status: string; created_at: string }

/** What people sent through Contact us (/admin/messages = GET /api/admin/messages: the latest 200), marked done once answered. */
@Component({
  selector: 'tb-admin-messages',
  imports: [OnlyOne, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as all) {
      @let rows = shown(all);
      @if (only()) { <tb-only-one [found]="rows.length > 0" /> }
      @if (rows.length || !only()) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="messages-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (m of rows; track m.id) {
              <tr [attr.data-testid]="'message-' + m.id">
                <td><b>{{ m.name }}</b><br /><a class="blue" [href]="'mailto:' + m.email">{{ m.email }}</a><br /><span class="muted">{{ m.topic }} · {{ when(m.created_at) }}</span></td>
                <td style="white-space:pre-wrap">{{ m.message }}</td>
                <td>@if (m.status === 'new') { <tb-staff-action action="contact-done" [payload]="{ id: m.id }" [label]="w.done" tone="soft" testid="message-done" says (done)="page.load()" /> } @else { <span class="muted">{{ w.done }}</span> }</td>
              </tr>
            }</tbody></table>
        }
      </div>
      }
    }
  `,
})
export class AdminMessagesPage {
  private readonly api = inject(Api);
  readonly w = MESSAGES_PAGE;
  readonly page = staffData(async () => (await firstValueFrom(this.api.get<{ rows: ContactMessage[] }>('/api/admin/messages'))).rows ?? []);
  readonly when = dateTime;
  /** opened from the queue: just that one */
  readonly only = onlyOneId();

  constructor() {
    privatePage(`${MESSAGES_PAGE.title} · Admin`);
    void this.page.load();
  }

  shown(rows: ContactMessage[]): ContactMessage[] { const id = this.only(); return id ? rows.filter((m) => String(m.id) === id) : rows; }
}
