import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { NOTIFICATIONS_EMPTY, NOTIFICATIONS_LINE } from '@/lib/memberWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { routeOf } from '../../shared/links';

/** Something we sent the member (GET /api/notifications: the latest 60). */
export interface Notice { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

/** Everything we've sent the member, newest first; opening the page marks them read. */
@Component({
  selector: 'tb-notifications',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:820px;padding:clamp(40px,6vw,72px) 16px;display:flex;flex-direction:column;gap:18px">
      <h1 class="d2">Notifications.</h1>
      <p class="muted">{{ line }} <a class="blue" routerLink="/account" fragment="notifications">Change what we send ›</a></p>
      @if (list(); as list) {
        @if (!list.length) { <div class="empty"><span class="muted">{{ empty }}</span></div> }
        @for (n of list; track n.id) {
          <div class="soft" style="gap:6px" [style.background]="n.read_at ? 'var(--panel)' : '#FFFFFF'" [style.border]="n.read_at ? '0' : '1px solid var(--line)'" data-testid="notification">
            <span style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b>{{ n.title }}</b><span class="muted" style="font-size:13px">{{ when(n.created_at) }}</span></span>
            @if (n.body) { <span class="muted" style="white-space:pre-wrap">{{ n.body }}</span> }
            @if (link(n.link); as l) { <a class="blue" [routerLink]="l.path" [queryParams]="l.query" [fragment]="l.fragment" style="font-weight:700">Open ›</a> }
          </div>
        }
      } @else { <p class="muted" data-testid="notifications-loading">Loading…</p> }
    </div>
  `,
})
export class NotificationsPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly line = NOTIFICATIONS_LINE;
  readonly empty = NOTIFICATIONS_EMPTY;
  readonly when = dateTime;
  readonly list = signal<Notice[] | null>(null);

  constructor() {
    privatePage('Notifications');
    afterNextRender(() => void this.start());
  }

  /** A notice's link, when it's a page on this site (they always are; anything else isn't shown). */
  link(href: string | null) {
    return href && href.startsWith('/') && !href.startsWith('//') ? routeOf(href) : null;
  }

  private async start() {
    if (!(await this.session.member('/account/notifications'))) return;
    this.list.set(await firstValueFrom(this.api.get<Notice[]>('/api/notifications')).catch(() => []));
    // seen: the unread count in the header and the menu goes back to nothing
    await firstValueFrom(this.api.post('/api/notifications/read')).catch(() => undefined);
    await this.session.load(true);
  }
}
