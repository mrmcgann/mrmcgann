import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { CHAT_LIMITS, CHAT_WORDS, chatLastLine, chatWhen, fillChat, type ChatLine } from '@/lib/chatWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';
import { ChatThread } from '../../shared/chat-thread';
import { Photo } from '../../shared/photo';

/** GET /api/chats (my_chats()): how many of the businesses' answers they haven't read, and their chats, latest first. */
interface MyChats { unread: number; chats: ChatLine[] }

/**
 * Chats (/account/chats and /account/chats/:id; migration 137): a member's live chats with businesses about their
 * listings, latest first, each with its business, its listing, the last thing said and how many answers they haven't
 * read; one opened beside them (on a phone, in their place), where they go on writing. The list asks again every 10
 * seconds while the page is showing. Kept 12 months after the last message.
 */
@Component({
  selector: 'tb-chats',
  imports: [RouterLink, AccountNav, ChatThread, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .mc{display:flex;flex-direction:column;gap:22px;min-width:0}
    .mc-grid{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:20px;align-items:start}
    .mc-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
    .mc-row{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:4px 12px;padding:12px 14px;border-radius:18px;border:1px solid var(--line);background:#FFFFFF;color:var(--ink);align-items:center}
    .mc-row.on{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
    .mc-logo{width:44px;height:44px;border-radius:12px;object-fit:contain;background:#FFFFFF;border:1px solid var(--line);grid-row:span 2}
    .mc-initial{width:44px;height:44px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;font-weight:800;color:#FFFFFF;background:var(--ink);grid-row:span 2}
    .mc-top{display:flex;flex-direction:column;min-width:0}
    .mc-top b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .mc-title{font-size:13px;font-weight:600;color:var(--ink2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .mc-last{grid-column:2/4;font-size:14px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .mc-row.unread .mc-last{color:var(--ink);font-weight:700}
    .mc-side{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
    .mc-when{font-size:12px;color:var(--muted);white-space:nowrap}
    .mc-n{min-width:22px;height:22px;padding:0 7px;border-radius:11px;background:var(--blue-fill);color:#FFFFFF;font-size:12px;font-weight:800;display:inline-flex;align-items:center;justify-content:center}
    .mc-ended{font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:var(--panel2);color:var(--ink2)}
    .mc-pane{padding:20px;border-radius:24px;background:var(--panel);position:sticky;top:96px;min-width:0}
    .mc-back{display:none;font-weight:700;margin-bottom:12px}
    @media (max-width:900px){
      .mc-grid{grid-template-columns:minmax(0,1fr)}
      .mc-pane{position:static;padding:16px}
      .mc-grid.mc-open .mc-list{display:none}
      .mc-grid:not(.mc-open) .mc-pane{display:none}
      .mc-back{display:inline-block}
    }
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="chats" [profile]="session.me()?.profile ?? null" />
        <div class="mc" data-testid="chats-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.chats }}.</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.chatsLede }}</p>
          </div>
          @if (failed()) {
            <div class="empty" data-testid="chats-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (!data()) {
            <p class="muted">{{ w.loading }}</p>
          } @else {
            <div class="mc-grid" [class.mc-open]="chatId() !== null">
              <div class="mc-list">
                <ul class="mc-rows" data-testid="chats-list">
                  @for (c of data()!.chats; track c.id) {
                    <li><a class="mc-row" [routerLink]="['/account/chats', c.id]" [class.on]="c.id === chatId()" [class.unread]="c.unread > 0"
                        [attr.aria-current]="c.id === chatId() ? 'true' : null" [attr.data-testid]="'chats-row-' + c.id">
                      @if (c.store?.logo_url; as logo) { <img class="mc-logo" [tbPhoto]="logo" photoSizes="auto, 44px" alt="" width="44" height="44" loading="lazy" /> }
                      @else { <span class="mc-initial" [style.background]="c.store?.colour || null" aria-hidden="true">{{ letter(c) }}</span> }
                      <span class="mc-top"><b>{{ c.store?.name }}</b><span class="mc-title">{{ c.title }}</span></span>
                      <span class="mc-side">
                        <span class="mc-when">{{ when(c.last_at) }}</span>
                        @if (c.unread > 0) { <span class="mc-n" [attr.data-testid]="'chats-unread-' + c.id"><span aria-hidden="true">{{ c.unread }}</span><span class="sr-only">{{ unreadLine(c.unread) }}</span></span> }
                        @else if (c.status === 'closed') { <span class="mc-ended">{{ w.ended }}</span> }
                      </span>
                      <span class="mc-last">{{ last(c) }}</span>
                    </a></li>
                  } @empty {
                    <li class="empty" data-testid="chats-none"><span class="muted">{{ w.none }}</span><a class="btn btn-dark" routerLink="/auctions">{{ w.browse }}</a></li>
                  }
                </ul>
              </div>
              <div class="mc-pane" role="region" [attr.aria-label]="w.chats">
                @if (chatId(); as id) {
                  <a class="mc-back blue" routerLink="/account/chats" data-testid="chats-back">‹ {{ w.chats }}</a>
                  <tb-chat-thread side="buyer" [chatId]="id" (changed)="load()" />
                } @else {
                  <p class="muted" style="margin:0">{{ w.pick }}</p>
                }
              </div>
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class ChatsPage {
  private readonly api = inject(Api);
  readonly session = inject(Session);
  readonly w = CHAT_WORDS;
  readonly chatId = toSignal(inject(ActivatedRoute).paramMap.pipe(map((m) => { const n = Number(m.get('id')); return Number.isInteger(n) && n > 0 ? n : null; })), { initialValue: null });
  readonly data = signal<MyChats | null>(null);
  readonly failed = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private gone = false;
  private zone = 'Australia/Brisbane';

  constructor() {
    privatePage(CHAT_WORDS.chats);
    inject(DestroyRef).onDestroy(() => { this.gone = true; if (this.timer) clearTimeout(this.timer); });
    afterNextRender(async () => {
      this.zone = Intl.DateTimeFormat().resolvedOptions().timeZone || this.zone;
      const back = this.chatId() ? `/account/chats/${this.chatId()}` : '/account/chats';
      if (!(await this.session.member(back))) return;
      await this.load();
    });
  }

  /** Their chats, and again every 10 seconds while the page is showing. */
  async load(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.data() || !document.hidden) {
      try {
        this.data.set(await firstValueFrom(this.api.get<MyChats>('/api/chats')));
        this.failed.set(false);
      } catch {
        if (!this.data()) this.failed.set(true);
      }
    }
    if (this.timer) clearTimeout(this.timer);
    if (!this.gone) this.timer = setTimeout(() => void this.load(), CHAT_LIMITS.pollQuiet * 1000);
  }

  letter(c: ChatLine): string { return (c.store?.name.trim()[0] ?? '').toUpperCase(); }
  when(at: string): string { return chatWhen(at, this.zone); }
  last(c: ChatLine): string { return chatLastLine(c, 'buyer', c.store?.name ?? '', null); }
  unreadLine(n: number): string { return fillChat(CHAT_WORDS.unread, { n }); }
}
