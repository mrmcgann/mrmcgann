import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, type ParamMap } from '@angular/router';
import { distinctUntilChanged, firstValueFrom, map } from 'rxjs';
import { CHAT_LIMITS, CHAT_WORDS, DEALER_CHAT_PAGE, chatLastLine, chatWhen, fillChat, greetingClean, onlineLine, type ChatLine, type DealerChats } from '@/lib/chatWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { ChatThread } from '../../shared/chat-thread';
import { DealerData } from './data';

type Show = 'waiting' | 'open' | 'closed';
const chatOf = (m: ParamMap) => { const n = Number(m.get('c')); return Number.isInteger(n) && n > 0 ? n : null; };
const showOf = (m: ParamMap): Show => { const s = m.get('show'); return s === 'open' || s === 'closed' ? s : 'waiting'; };

/** Whether they said they're answering, on this browser (so it carries on next time they open the page). */
const ANSWERING = 'tb-chat-answering';
function answeringSaved(): boolean {
  try { return localStorage.getItem(ANSWERING) === '1'; } catch { return false; }
}
function saveAnswering(on: boolean): void {
  try { if (on) localStorage.setItem(ANSWERING, '1'); else localStorage.removeItem(ANSWERING); } catch { /* a convenience only */ }
}

/**
 * Live chat (/dealer/chat; migration 137), for the owner and anyone on the team whose role has the inbox: whether
 * they're answering (buyers see someone's online while one of them has this page open and the switch on: it says so
 * every 30 seconds), who else is, the chats waiting on an answer, open and ended (each with the buyer's first name, the
 * listing and the last thing said; asked again every 5 seconds while the page is showing), one opened beside them
 * (?c=, on a phone in their place) to answer, end, stop the member chatting with the business or report, and the members
 * stopped. The owner and managers turn it on and set its greeting here too. Every chat is also a lead in the inbox.
 */
@Component({
  selector: 'tb-dealer-chat',
  imports: [RouterLink, ChatThread],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .dc-top{display:flex;flex-direction:column;gap:6px;padding:6px 20px 16px;border-radius:20px;background:var(--panel)}
    .dc-top p{margin:0;font-size:14px}
    .dc-tabs{display:flex;gap:6px;flex-wrap:wrap}
    .dc-tabs a{height:42px;padding:0 18px;border-radius:21px;background:var(--panel);font-size:15px;font-weight:700;color:var(--ink2);display:inline-flex;align-items:center;gap:8px}
    .dc-tabs a.on{background:var(--ink);color:#FFFFFF}
    .dc-n{min-width:22px;height:22px;padding:0 7px;border-radius:11px;background:var(--blue-fill);color:#FFFFFF;font-size:12px;font-weight:800;display:inline-flex;align-items:center;justify-content:center}
    .dc-grid{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:20px;align-items:start}
    .dc-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
    .dc-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 12px;padding:12px 16px;border-radius:18px;border:1px solid var(--line);background:#FFFFFF;color:var(--ink)}
    .dc-row.on{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
    .dc-who{font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .dc-row.unread .dc-who{font-weight:800}
    .dc-dot{width:9px;height:9px;border-radius:50%;background:#16A34A;flex:none}
    .dc-when{font-size:13px;color:var(--muted);white-space:nowrap}
    .dc-title{grid-column:1/-1;font-size:13px;font-weight:600;color:var(--ink2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dc-last{font-size:14px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .dc-none{padding:28px 16px;text-align:center;border-radius:18px;background:var(--panel)}
    .dc-pane{padding:20px;border-radius:24px;background:var(--panel);position:sticky;top:96px;min-width:0}
    .dc-back{display:none;font-weight:700;margin-bottom:12px}
    .dc-box{display:flex;flex-direction:column;gap:12px;padding:20px;border-radius:20px;border:1px solid var(--line)}
    .dc-box h3{margin:0;font-size:18px;font-weight:800}
    .dc-box p{margin:0}
    .dc-blocked{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
    .dc-blocked li{display:flex;gap:8px 14px;flex-wrap:wrap;align-items:center;justify-content:space-between}
    @media (max-width:900px){
      .dc-grid{grid-template-columns:minmax(0,1fr)}
      .dc-pane{position:static;padding:16px}
      .dc-grid.dc-open .dc-list{display:none}
      .dc-grid:not(.dc-open) .dc-pane{display:none}
      .dc-back{display:inline-block}
    }
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ t.title }}</h2><p class="muted" style="margin:0;max-width:780px">{{ t.lede }}</p></div>
    @if (failed(); as f) {
      <div class="empty" data-testid="dchat-failed"><span class="muted">{{ f }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (page(); as p) {
      @if (!p.settings.live) { <p class="notice" style="margin:0" data-testid="dchat-not-live">{{ t.notLive }}</p> }
      @else if (!p.settings.on) { <p class="notice" style="margin:0" data-testid="dchat-off">{{ p.manage ? t.off : t.offTeam }}</p> }
      <div class="dc-top">
        <label class="rf-switch"><span>{{ t.available }}</span><input type="checkbox" role="switch" [checked]="answering()" (change)="setAnswering($any($event.target).checked)" data-testid="dchat-available" /></label>
        <p class="muted">{{ t.availableHint }}</p>
        <p style="font-weight:600" data-testid="dchat-online">{{ online(p.online) }}</p>
      </div>
      <nav class="dc-tabs" [attr.aria-label]="t.title">
        @for (s of shows; track s[0]) {
          <a [routerLink]="[]" [queryParams]="{ show: s[0] === 'waiting' ? null : s[0], c: null }" queryParamsHandling="merge" [class.on]="show() === s[0]"
            [attr.aria-current]="show() === s[0] ? 'page' : null" [attr.data-testid]="'dchat-tab-' + s[0]">{{ s[1] }}<span class="dc-n" [style.background]="s[0] === 'waiting' && p.counts.waiting ? null : 'var(--ink2)'">{{ p.counts[s[0]] }}</span></a>
        }
      </nav>
      <div class="dc-grid" [class.dc-open]="chatId() !== null">
        <div class="dc-list" role="region" [attr.aria-label]="tabName()">
          <ul class="dc-rows" data-testid="dchat-list">
            @for (c of p.chats; track c.id) {
              <li><a class="dc-row" [routerLink]="[]" [queryParams]="{ c: c.id }" queryParamsHandling="merge" [class.on]="c.id === chatId()" [class.unread]="c.unread > 0"
                  [attr.aria-current]="c.id === chatId() ? 'true' : null" [attr.data-testid]="'dchat-row-' + c.id">
                <span class="dc-who">@if (c.here && c.status === 'open') {<span class="dc-dot" aria-hidden="true"></span><span class="sr-only">{{ t.here }}: </span>}{{ who(c) }}@if (c.unread > 0) {<span class="dc-n">{{ c.unread }}</span>}</span>
                <span class="dc-when">{{ when(c.last_at) }}</span>
                <span class="dc-title">{{ c.title }}</span>
                <span class="dc-last">{{ last(c) }}</span>
              </a></li>
            } @empty {
              <li class="muted dc-none" data-testid="dchat-none">{{ show() === 'waiting' ? t.noneWaiting : show() === 'open' ? t.noneOpen : t.noneEnded }}</li>
            }
          </ul>
        </div>
        <div class="dc-pane" role="region" [attr.aria-label]="t.title">
          @if (chatId(); as id) {
            <a class="dc-back blue" [routerLink]="[]" [queryParams]="{ c: null }" queryParamsHandling="merge" data-testid="dchat-back">‹ {{ t.back }}</a>
            <tb-chat-thread side="team" [chatId]="id" (changed)="changed()" />
          } @else {
            <p class="muted" style="margin:0" data-testid="dchat-pick">{{ t.pick }}</p>
          }
        </div>
      </div>

      @if (p.blocked.length) {
        <section class="dc-box" data-testid="dchat-blocked">
          <h3>{{ t.blockedList }}</h3>
          <ul class="dc-blocked">
            @for (b of p.blocked; track b.chat ?? $index) {
              <li><span><b>{{ b.first_name || t.aMember }}</b>@if (b.member) {<span class="muted"> · {{ b.member }}</span>}@if (b.why) {<br /><span class="muted" style="font-size:14px">{{ b.why }}</span>}</span>
                @if (b.chat) { <button type="button" class="btn btn-soft" style="height:40px" [disabled]="busy()" (click)="unblock(b.chat)" [attr.data-testid]="'dchat-unblock-' + b.chat">{{ t.unblock }}</button> }</li>
            }
          </ul>
        </section>
      }

      @if (p.manage) {
        <form class="dc-box" (submit)="save($event)" data-testid="dchat-settings">
          <h3>{{ t.settings }}</h3>
          <p class="muted">{{ settingsLede() }}</p>
          <label class="rf-switch"><span>{{ t.on }}</span><input type="checkbox" role="switch" [checked]="on()" (change)="on.set($any($event.target).checked)" data-testid="dchat-on" /></label>
          <label style="display:flex;flex-direction:column;gap:6px"><b>{{ t.greeting }}</b>
            <input class="input" [value]="greeting()" (input)="greeting.set($any($event.target).value)" [attr.maxlength]="greetingMax" [placeholder]="t.greetingPlaceholder" data-testid="dchat-greeting" />
            <span class="hint" style="margin:0">{{ t.greetingHint }}</span></label>
          <p class="muted" style="font-size:14px">{{ t.rules }}</p>
          <button class="btn btn-dark" style="align-self:flex-start" [disabled]="busy()" data-testid="dchat-save">{{ busy() ? t.saving : t.save }}</button>
          @if (said(); as s) { <span class="notice" [class.ok]="s.ok" [class.bad]="!s.ok" role="status" data-testid="dchat-said">{{ s.text }}</span> }
        </form>
      } @else if (said(); as s) {
        <span class="notice" [class.ok]="s.ok" [class.bad]="!s.ok" role="status">{{ s.text }}</span>
      }
    } @else {
      <p class="muted" data-testid="dchat-loading">{{ w.loading }}</p>
    }
  `,
})
export class DealerChatPage {
  private readonly api = inject(Api);
  private readonly data = inject(DealerData, { optional: true });
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  readonly t = DEALER_CHAT_PAGE;
  readonly w = CHAT_WORDS;
  readonly greetingMax = CHAT_LIMITS.greeting;
  readonly shows: [Show, string][] = [['waiting', DEALER_CHAT_PAGE.waiting], ['open', DEALER_CHAT_PAGE.open], ['closed', DEALER_CHAT_PAGE.ended]];
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly chatId = computed(() => chatOf(this.params()));
  readonly show = computed(() => showOf(this.params()));
  readonly tabName = computed(() => this.shows.find(([s]) => s === this.show())?.[1] ?? '');

  readonly page = signal<DealerChats | null>(null);
  readonly failed = signal<string | null>(null);
  readonly answering = signal(false);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly on = signal(false);
  readonly greeting = signal('');
  readonly settingsLede = computed(() => fillChat(DEALER_CHAT_PAGE.settingsLede, { store: this.page()?.store.name ?? '' }));
  private listTimer: ReturnType<typeof setTimeout> | null = null;
  private hereTimer: ReturnType<typeof setInterval> | null = null;
  private gone = false;
  private asking = 0;
  private settingsSet = false;
  private zone = 'Australia/Brisbane';

  constructor() {
    this.destroy.onDestroy(() => {
      this.gone = true;
      if (this.listTimer) clearTimeout(this.listTimer);
      if (this.hereTimer) clearInterval(this.hereTimer);
      // leaving the page: no longer answering (it times out by itself when the browser's closed)
      if (this.answering()) void firstValueFrom(this.api.tell('/api/dealer/chats', { op: 'here', available: false })).catch(() => undefined);
    });
    afterNextRender(() => {
      this.zone = Intl.DateTimeFormat().resolvedOptions().timeZone || this.zone;
      if (answeringSaved()) void this.setAnswering(true);
      // the list, and a different one when the tab changes
      this.route.queryParamMap.pipe(map(showOf), distinctUntilChanged(), takeUntilDestroyed(this.destroy)).subscribe(() => void this.load());
    });
  }

  /** The chats on the tab chosen, and again every 5 seconds while the page is showing (the menu's number too). */
  async load(): Promise<void> {
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    const mine = ++this.asking;
    if (!this.page() || !document.hidden) {
      try {
        const p = await firstValueFrom(this.api.get<DealerChats>('/api/dealer/chats', { show: this.show() }));
        if (mine !== this.asking || this.gone) return;
        this.page.set(p);
        this.failed.set(null);
        if (!this.settingsSet) {
          this.on.set(p.settings.on);
          this.greeting.set(p.settings.greeting ?? '');
          this.settingsSet = true;
          // answering in another tab or window: this one says so too
          if (p.me.available && !this.answering()) void this.setAnswering(true);
        }
        this.data?.inbox.update((c) => ({ new: c?.new ?? 0, questions: c?.questions ?? 0, chats: p.counts.waiting }));
      } catch (e) {
        if (mine !== this.asking || this.gone) return;
        if (!this.page()) this.failed.set(errorText(e, CHAT_WORDS.failed));
      }
    }
    if (mine === this.asking && !this.gone) this.listTimer = setTimeout(() => void this.load(), CHAT_LIMITS.listPoll * 1000);
  }

  /** "I'm answering chats": said now and every 30 seconds while it's on; remembered on this browser. */
  async setAnswering(on: boolean): Promise<void> {
    this.answering.set(on);
    saveAnswering(on);
    if (this.hereTimer) clearInterval(this.hereTimer);
    this.hereTimer = null;
    await this.here(on);
    if (this.page()) void this.load();
    if (on && !this.gone) this.hereTimer = setInterval(() => { if (!document.hidden) void this.here(true); }, CHAT_LIMITS.here * 1000);
  }

  private async here(on: boolean): Promise<void> {
    try {
      await firstValueFrom(this.api.tell('/api/dealer/chats', { op: 'here', available: on }));
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e) });
    }
  }

  /** A chat changed (sent, ended, stopped): the list again. */
  changed(): void {
    void this.load();
  }

  async unblock(chat: number): Promise<void> {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/dealer/chats', { op: 'block', id: chat, block: false }));
      await this.load();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e) });
    } finally {
      this.busy.set(false);
    }
  }

  /** Live chat on or off, and its greeting (the owner's and managers'). */
  async save(e: Event): Promise<void> {
    e.preventDefault();
    this.busy.set(true);
    this.said.set(null);
    try {
      const s = await firstValueFrom(this.api.post<{ on: boolean; greeting: string | null }>('/api/dealer/chat-settings', { on: this.on(), greeting: greetingClean(this.greeting()) }));
      this.on.set(s.on);
      this.greeting.set(s.greeting ?? '');
      this.said.set({ ok: true, text: DEALER_CHAT_PAGE.saved });
      await this.load();
    } catch (err) {
      this.said.set({ ok: false, text: errorText(err) });
    } finally {
      this.busy.set(false);
    }
  }

  online(names: string[]): string { return onlineLine(names); }
  who(c: ChatLine): string { return c.buyer?.forgotten ? DEALER_CHAT_PAGE.aMember : c.buyer?.first_name || DEALER_CHAT_PAGE.aMember; }
  when(at: string): string { return chatWhen(at, this.zone); }
  last(c: ChatLine): string { return chatLastLine(c, 'team', this.page()?.store.name ?? '', this.who(c)); }
}
