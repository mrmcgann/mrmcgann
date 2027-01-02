import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CHAT_REPORT_REASONS, CHAT_STAFF, DEALER_CHAT_PAGE, chatEndedLine, fillChat, type ChatEnder } from '@/lib/chatWords';
import { dateTime } from '@/lib/format';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** A chat someone reported, as our team reads it (GET /api/admin/chats/{id} = admin_chat()). */
interface StaffChat {
  id: number; status: 'open' | 'closed'; started_at: string; last_at: string; closed_at: string | null; closed_by: ChatEnder | null;
  title: string; lot: number | null; shared: boolean; forgotten: boolean; blocked: boolean;
  store: { id: number; name: string; slug: string; owner: string } | null;
  buyer: { id: string; name: string; member: string | null } | null;
  messages: { id: number; from: 'buyer' | 'team' | 'note'; name: string | null; body: string; kind: string; at: string }[];
  reports: { id: number; by: 'buyer' | 'team'; reason: string; note: string | null; at: string; status: 'open' | 'dealt'; outcome: string | null;
    dealt_at: string | null; dealt_note: string | null; dealt_by: string | null }[];
}

const REASONS: Record<string, string> = Object.fromEntries(CHAT_REPORT_REASONS);

/**
 * A chat someone reported (/admin/chats/:id; migration 137), opened from the queue (trust and safety's): who it's
 * between, the listing, every message as it was written (the buyer's gone if they deleted their account), each report
 * (what's wrong, who said it, their words), and dealing with them: it looks fine, or it ends (both sides see Tyrebiter
 * ended it), saying what was checked or why, which closes every report waiting. Readable only while a report waits, and
 * 90 days after it was dealt with.
 */
@Component({
  selector: 'tb-admin-chat',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sc-log{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:16px;border:1px solid var(--line);background:#FFFFFF;max-height:560px;overflow-y:auto}
    .sc-msg{display:flex;flex-direction:column;gap:3px;max-width:88%;align-self:flex-start}
    .sc-msg.team{align-self:flex-end;align-items:flex-end}
    .sc-msg p{margin:0;padding:10px 14px;border-radius:16px;background:var(--panel);white-space:pre-wrap;overflow-wrap:anywhere}
    .sc-msg.team p{background:var(--panel2)}
    .sc-meta{font-size:12px;color:var(--muted)}
    .sc-note{margin:0;align-self:center;text-align:center;font-size:13px;color:var(--muted);white-space:pre-wrap}
  `,
  template: `
    <a class="blue" routerLink="/admin/queue" [queryParams]="{ kind: 'chat' }" style="font-size:14px;font-weight:700" data-testid="admin-chat-back">{{ w.back }}</a>
    <tb-staff-state [loading]="!page.data() && !missing()" [failed]="page.failed() && !missing()" (again)="page.load()" />
    @if (missing()) { <div class="empty" data-testid="admin-chat-missing"><span class="muted">{{ w.missing }}</span></div> }
    @if (page.data(); as c) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="admin-chat">
        <h1 class="d3" style="margin:0">{{ w.title }}</h1>
        <p class="hint" style="margin:0">{{ w.lede }}</p>
        <dl class="facts" style="margin:0">
          <dt>{{ fill(w.between, { buyer: buyerName(), store: c.store?.name ?? '' }) }}</dt>
          <dd>
            @if (c.buyer) { <a class="blue" [routerLink]="['/admin/users', c.buyer.id]" data-testid="admin-chat-buyer">{{ c.buyer.name }}</a>@if (c.buyer.member) {<span class="muted"> · {{ c.buyer.member }}</span>} · }
            @if (c.store) { <a class="blue" [routerLink]="['/admin/users', c.store.owner]">{{ c.store.name }}</a> }
          </dd>
          <dt>{{ fill(w.about, { title: c.title }) }}</dt>
          <dd>@if (c.lot) { <a class="blue" [routerLink]="['/admin/listings', c.lot]" data-testid="admin-chat-listing">{{ w.listing }}</a> }</dd>
          <dt>{{ fill(w.started, { when: when(c.started_at) }) }}</dt>
          <dd data-testid="admin-chat-status">{{ c.status === 'open' ? w.open : fill(w.ended, { when: when(c.closed_at) }) + ' ' + endedLine(c) }}</dd>
        </dl>
        @if (c.forgotten) { <p class="notice" style="margin:0">{{ w.forgotten }}</p> }
        @if (c.blocked) { <p class="notice" style="margin:0">{{ w.blocked }}</p> }
        @if (c.shared) { <p class="muted" style="margin:0">{{ w.shared }}</p> }

        <h2 style="font-size:18px;font-weight:800;margin:6px 0 0">{{ w.messages }}</h2>
        <div class="sc-log" data-testid="admin-chat-log">
          @for (m of c.messages; track m.id) {
            @if (m.from === 'note') {
              <p class="sc-note">{{ m.kind === 'ended' ? ended(m.body, c) : m.body }}</p>
            } @else {
              <div class="sc-msg" [class.team]="m.from === 'team'" [attr.data-testid]="'admin-chat-msg-' + m.id">
                <span class="sc-meta"><b>{{ m.from === 'team' ? (m.name || c.store?.name) + ' (' + (c.store?.name ?? '') + ')' : buyerName() }}</b> · {{ when(m.at) }}</span>
                <p>{{ m.body }}</p>
              </div>
            }
          }
        </div>

        <h2 style="font-size:18px;font-weight:800;margin:6px 0 0">{{ w.reports }}</h2>
        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px" data-testid="admin-chat-reports">
          @for (r of c.reports; track r.id) {
            <li [attr.data-testid]="'admin-chat-report-' + r.id"><b>{{ reportLine(r) }}</b>@if (r.note) {<br /><span>{{ r.note }}</span>}
              @if (r.status === 'dealt') {<br /><span class="muted">{{ w.dealtLine(r.outcome ?? '', r.dealt_by || 'Staff', when(r.dealt_at), r.dealt_note || '') }}</span>}</li>
          }
        </ul>
        @if (waiting()) {
          <span class="pill-row" style="align-items:center">
            <tb-staff-action action="chat" [payload]="{ chatId: c.id, do: 'fine' }" [label]="w.fine" tone="blue" [confirmText]="w.fineConfirm"
              [field]="{ name: 'note', placeholder: w.fineWhy }" testid="admin-chat-fine" says (done)="page.load()" />
            <tb-staff-action action="chat" [payload]="{ chatId: c.id, do: 'close' }" [label]="w.close" tone="bad" [confirmText]="w.closeConfirm"
              [field]="{ name: 'note', placeholder: w.closeWhy }" testid="admin-chat-close" says (done)="page.load()" />
          </span>
        }
      </div>
    }
  `,
})
export class AdminChatPage {
  private readonly api = inject(Api);
  readonly w = CHAT_STAFF;
  readonly fill = fillChat;
  private readonly id = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  readonly missing = signal(false);
  readonly page = staffData(async () => {
    try {
      return await firstValueFrom(this.api.get<StaffChat>(`/api/admin/chats/${this.id}`));
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 404) this.missing.set(true);
      throw e;
    }
  });
  readonly waiting = computed(() => !!this.page.data()?.reports.some((r) => r.status === 'open'));
  readonly buyerName = computed(() => this.page.data()?.buyer?.name ?? DEALER_CHAT_PAGE.aMember);

  constructor() {
    privatePage(`${CHAT_STAFF.title} · Admin`);
    void this.page.load();
  }

  when(at: string | null): string { return at ? dateTime(at) : ''; }
  reportLine(r: StaffChat['reports'][number]): string { return CHAT_STAFF.reportLine(REASONS[r.reason] ?? r.reason, CHAT_STAFF.by[r.by] ?? r.by, this.when(r.at)); }
  /** Who ended it, as neither side: "Ann ended the chat.", "Westside Trucks ended the chat.", "Tyrebiter ended the chat." */
  ended(by: string, c: StaffChat): string { return chatEndedLine(by, by === 'team' ? 'buyer' : 'team', c.store?.name ?? '', this.buyerName()); }
  endedLine(c: StaffChat): string { return c.closed_by ? this.ended(c.closed_by, c) : ''; }
}
