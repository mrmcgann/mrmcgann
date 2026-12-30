import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CHAT_WHY, CHAT_WORDS, fillChat, type ChatOpen, type ChatWhy } from '@/lib/chatWords';
import type { StoreCard } from '@/lib/stores';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Session } from '../core/session';
import { ChatThread } from './chat-thread';
import { Photo } from './photo';

/**
 * "Chat with {store}" on a live listing of a business that has live chat on (migration 137), the way the reference site's
 * dealers offer live chat on their listings: whether anyone on its team is answering now, and the chat itself opened in
 * place (never a pop-up) once a logged-in member asks for it, its code loaded only then. Their open chat about the
 * listing, if they have one; else their first message starts one. Why they can't, when they can't (their own business's
 * listing, live chat off, or stopped from chatting with it).
 */
@Component({
  selector: 'tb-chat-card',
  imports: [RouterLink, ChatThread, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .cc{display:flex;flex-direction:column;gap:12px;scroll-margin-top:96px}
    .cc-head{display:flex;gap:12px;align-items:center;min-width:0}
    .cc-logo{width:44px;height:44px;border-radius:12px;object-fit:contain;background:#FFFFFF;border:1px solid var(--line);flex:none}
    .cc-initial{width:44px;height:44px;border-radius:12px;flex:none;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;color:#FFFFFF;background:var(--ink)}
    .cc-who{display:flex;flex-direction:column;gap:2px;min-width:0}
    .cc-who b{font-size:17px}
    .cc-status{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:var(--ink2)}
    .cc-dot{width:9px;height:9px;border-radius:50%;background:var(--line);flex:none}
    .cc-dot.on{background:#16A34A}
    .cc .btn{height:46px;font-size:15px}
  `,
  template: `
    <section class="soft cc" id="chat" [attr.aria-label]="title()" data-testid="lot-chat">
      @if (!opened()) {
        <div class="cc-head">
          @if (store().logo_url; as logo) { <img class="cc-logo" [tbPhoto]="logo" photoSizes="auto, 44px" alt="" width="44" height="44" loading="lazy" /> }
          @else { <span class="cc-initial" [style.background]="store().colour || null" aria-hidden="true">{{ letter() }}</span> }
          <span class="cc-who">
            <b>{{ title() }}</b>
            <span class="cc-status" data-testid="lot-chat-online"><i class="cc-dot" [class.on]="!!store().chat?.online" aria-hidden="true"></i>{{ store().chat?.online ? w.online : w.offline }}</span>
          </span>
        </div>
        <p class="muted" style="margin:0;font-size:14px">{{ fill(w.people, { store: store().name }) }}</p>
        @if (session.signedIn() === false) {
          <a class="btn btn-dark" routerLink="/signin" [queryParams]="{ next: '/lot/' + lotId() }" data-testid="lot-chat-login">{{ w.logIn }}</a>
        } @else {
          <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="open()" data-testid="lot-chat-open">{{ title() }}</button>
        }
        @if (error(); as e) { <p class="errmsg" role="alert" style="margin:0">{{ e }}</p> }
      } @else if (state(); as s) {
        @if (s.chat || s.can) {
          @defer (on immediate) {
            <tb-chat-thread side="buyer" [chatId]="s.chat?.id ?? null" [lotId]="lotId()" [initial]="s.chat"
              [store]="{ name: s.store?.name ?? store().name, online: !!s.store?.online, greeting: s.store?.greeting ?? null, logo_url: s.store?.logo_url ?? store().logo_url ?? null, colour: s.store?.colour ?? store().colour }"
              [compact]="true" [showListing]="false" [canRestart]="s.can" (restart)="again()" />
          } @placeholder { <p class="muted" style="margin:0">{{ w.loading }}</p> }
        } @else {
          <div class="cc-head"><span class="cc-who"><b>{{ title() }}</b></span></div>
          <p class="notice" style="margin:0" data-testid="lot-chat-why">{{ whyLine(s.why) }}</p>
        }
      }
    </section>
  `,
})
export class ChatCard {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly session = inject(Session);
  readonly lotId = input.required<number>();
  readonly store = input.required<StoreCard>();
  readonly w = CHAT_WORDS;
  readonly fill = fillChat;
  readonly title = computed(() => fillChat(CHAT_WORDS.button, { store: this.store().name }));
  readonly letter = computed(() => (this.store().name.trim()[0] ?? '').toUpperCase());
  readonly opened = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly state = signal<ChatOpen | null>(null);

  whyLine(why: ChatWhy | null): string {
    return why ? CHAT_WHY[why] : CHAT_WHY.off;
  }

  /** Their chat about the listing (or none yet): logged out, to log in first and back here after. */
  async open(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const me = await this.session.load().catch(() => null);
      if (!me?.user) {
        await this.router.navigate(['/signin'], { queryParams: { next: `/lot/${this.lotId()}` } });
        return;
      }
      this.state.set(await firstValueFrom(this.api.extra<ChatOpen>(`/api/chats/lot/${this.lotId()}`)));
      this.opened.set(true);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** "Start a new chat" once theirs has ended: an empty one, written into as the first. */
  again(): void {
    const s = this.state();
    if (s) this.state.set({ ...s, chat: null });
  }
}
