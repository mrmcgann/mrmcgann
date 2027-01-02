import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, PLATFORM_ID, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CHAT_LIMITS, CHAT_REPORT_REASONS, CHAT_WORDS, DEALER_CHAT_PAGE, chatEndedLine, chatFrom, chatLength, chatProblem, chatWhen, fillChat, type ChatDoc, type ChatMessage } from '@/lib/chatWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Photo } from './photo';
import { ScamWarning } from './scam-warning';

/** The business, before there's a chat to say it (a listing's: chat_open()'s store). */
export interface ChatStore { name: string; online: boolean; greeting: string | null; logo_url?: string | null; colour?: string | null }

type Asking = 'share' | 'end' | 'report' | 'block';

/**
 * One live chat (migration 137), as either side has it: the buyer (on the listing, and in My Tyrebiter's Chats) or the
 * business's team (the dealer dashboard's Live chat). Its messages, who wrote each (the buyer reads "Sam at Westside
 * Trucks", the team the buyer's first name) and when on the reader's own clock, whether the other side has seen the
 * last one, and writing in it (Enter sends, Shift+Enter is a new line). While it's open it asks what's new every 3
 * seconds, every 10 once nothing's happened for 2 minutes or while the page is hidden, and only for messages after the
 * last it has. The buyer shares their mobile and email once, ends it, or reports it; the team ends it, stops the member
 * chatting with the business, or reports it: each asked on the page first. A buyer with no chat yet writes the first
 * message about the listing (lotId), which starts it. Messages are text, never markup.
 */
@Component({
  selector: 'tb-chat-thread',
  imports: [RouterLink, Photo, ScamWarning],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  styles: `
    .ct{display:flex;flex-direction:column;gap:12px;min-width:0}
    .ct-head{display:flex;gap:12px;align-items:center;min-width:0}
    .ct-logo{width:44px;height:44px;border-radius:12px;object-fit:contain;background:#FFFFFF;border:1px solid var(--line);flex:none}
    .ct-initial{width:44px;height:44px;border-radius:12px;flex:none;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;color:#FFFFFF;background:var(--ink)}
    .ct-who{display:flex;flex-direction:column;gap:2px;min-width:0}
    .ct-who b{font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ct-status{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:var(--ink2)}
    .ct-dot{width:9px;height:9px;border-radius:50%;background:var(--line);flex:none}
    .ct-dot.on{background:#16A34A}
    .ct-small{margin:0;font-size:14px;color:var(--muted)}
    .ct-links{display:flex;gap:6px 16px;flex-wrap:wrap;font-size:14px;font-weight:700}
    .ct-log{display:flex;flex-direction:column;gap:12px;overflow-y:auto;max-height:440px;min-height:120px;padding:12px;border-radius:18px;background:#FFFFFF;border:1px solid var(--line);overscroll-behavior:contain}
    .ct-log.compact{max-height:340px}
    .ct-msg{display:flex;flex-direction:column;gap:3px;max-width:88%;align-self:flex-start;min-width:0}
    .ct-msg.mine{align-self:flex-end;align-items:flex-end}
    .ct-bubble{margin:0;padding:10px 14px;border-radius:18px;background:var(--panel);font-size:15px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
    .ct-msg.mine .ct-bubble{background:var(--ink);color:#FFFFFF}
    .ct-meta{font-size:12px;color:var(--muted)}
    .ct-meta b{color:var(--ink2)}
    .ct-note{margin:0;align-self:center;text-align:center;font-size:13px;color:var(--muted);max-width:92%;white-space:pre-wrap;overflow-wrap:anywhere}
    .ct-form{display:flex;flex-direction:column;gap:6px}
    .ct-compose{display:flex;gap:8px;align-items:flex-end}
    .ct-compose textarea{flex:1;min-width:0;min-height:52px;max-height:180px;resize:vertical;font-size:16px;line-height:1.4;background:#FFFFFF}
    .ct-compose .btn{height:52px;flex:none}
    .ct-count{font-size:12px;color:var(--muted);align-self:flex-end}
    .ct-actions{display:flex;gap:8px 18px;flex-wrap:wrap}
    .ct-actions .linkbtn{font-size:14px}
    .ct-ask{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:16px;background:var(--panel)}
    .ct-ask .row{display:flex;gap:10px;flex-wrap:wrap}
    .ct-ask textarea{min-height:70px;background:#FFFFFF}
    .ct-ask fieldset{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
    .ct-ask legend{font-weight:700;margin-bottom:4px;padding:0}
  `,
  template: `
    <div class="ct" [attr.data-testid]="'chat-' + side()">
      @if (side() === 'buyer') {
        <div class="ct-head">
          @if (storeView().logo_url; as logo) { <img class="ct-logo" [tbPhoto]="logo" photoSizes="44px" alt="" width="44" height="44" /> }
          @else { <span class="ct-initial" [style.background]="storeView().colour || null" aria-hidden="true">{{ storeInitial() }}</span> }
          <span class="ct-who">
            <b>{{ fill(w.title, { store: storeView().name }) }}</b>
            <span class="ct-status" data-testid="chat-online"><i class="ct-dot" [class.on]="storeView().online" aria-hidden="true"></i>{{ storeView().online ? w.online : w.offline }}</span>
          </span>
        </div>
        <p class="ct-small">{{ fill(w.people, { store: storeView().name }) }}</p>
        @if (showListing() && doc()?.listing; as g) {
          <div class="ct-links">
            @if (g.id && g.status === 'live') { <a class="blue" [routerLink]="['/lot', g.id]" data-testid="chat-listing">{{ fill(w.about, { title: g.title }) }}</a> }
            @else { <span class="muted">{{ fill(w.about, { title: g.title }) }}</span> }
          </div>
        }
      } @else if (doc(); as d) {
        <div class="ct-head">
          <span class="ct-initial" aria-hidden="true">{{ buyerInitial() }}</span>
          <span class="ct-who">
            <b data-testid="chat-buyer">{{ buyerName() }}</b>
            @if (d.buyer?.member && !d.buyer?.forgotten) { <span class="ct-small">{{ fill(t.member, { member: d.buyer!.member! }) }}</span> }
            @if (open()) { <span class="ct-status" data-testid="chat-here"><i class="ct-dot" [class.on]="!!d.buyer?.here" aria-hidden="true"></i>{{ d.buyer?.here ? t.here : t.gone }}</span> }
          </span>
        </div>
        <div class="ct-links">
          @if (d.listing.id) { <a class="blue" [routerLink]="['/lot', d.listing.id]" data-testid="chat-listing">{{ d.listing.title }}</a> } @else { <span>{{ d.listing.title }}</span> }
          @if (d.lead) { <a class="blue" routerLink="/dealer/inbox" [queryParams]="{ lead: d.lead }" data-testid="chat-inbox">{{ t.inbox }}</a> }
        </div>
        @if (d.answered_by) { <p class="ct-small" data-testid="chat-answered">{{ fill(t.answeredBy, { name: d.answered_by }) }}</p> }
        @if (d.buyer?.forgotten) { <p class="notice" style="margin:0" data-testid="chat-forgotten">{{ t.forgotten }}</p> }
        @else if (d.buyer?.blocked) { <p class="notice" style="margin:0" data-testid="chat-blocked">{{ t.blocked }}</p> }
      }

      @if (failed(); as f) {
        <div class="empty" data-testid="chat-failed"><span class="muted">{{ f }}</span><button type="button" class="btn btn-dark" (click)="reload()">{{ w.again }}</button></div>
      } @else if (loading() && !doc()) {
        <p class="muted" data-testid="chat-loading">{{ w.loading }}</p>
      } @else {
        <div #log class="ct-log" [class.compact]="compact()" role="log" aria-live="polite" aria-relevant="additions" [attr.aria-label]="w.chats" tabindex="0" data-testid="chat-log">
          @if (side() === 'buyer' && storeView().greeting; as hi) {
            <div class="ct-msg" data-testid="chat-greeting"><span class="ct-meta"><b>{{ storeView().name }}</b></span><p class="ct-bubble">{{ hi }}</p></div>
          }
          @for (m of messages(); track m.id) {
            @if (m.from === 'note') {
              <p class="ct-note" [attr.data-testid]="'chat-note-' + m.kind">{{ noteLine(m) }}</p>
            } @else {
              <div class="ct-msg" [class.mine]="m.mine" [attr.data-testid]="'chat-msg-' + m.id">
                <span class="ct-meta"><b>{{ from(m) }}</b> · <time [attr.datetime]="m.at">{{ when(m.at) }}</time></span>
                <p class="ct-bubble">{{ m.body }}</p>
                @if (m.warning) { <tb-scam-warning [warning]="m.warning" /> }
                @if (m.id === seenId()) { <span class="ct-meta" data-testid="chat-seen">{{ w.seen }}</span> }
              </div>
            }
          }
        </div>
        @if (side() === 'buyer' && open() && !storeView().online) { <p class="ct-small" data-testid="chat-away">{{ w.away }}</p> }

        @if (canWrite()) {
          <form class="ct-form" (submit)="send($event)">
            <div class="ct-compose">
              <textarea class="input" rows="2" [value]="draft()" (input)="draft.set($any($event.target).value)" (keydown)="key($event)"
                [attr.aria-label]="side() === 'team' ? t.reply : w.placeholder" [placeholder]="side() === 'team' ? t.reply : w.placeholder" [attr.maxlength]="max * 2"
                data-testid="chat-input"></textarea>
              <button class="btn btn-dark" [disabled]="busy() || !draft().trim()" data-testid="chat-send">{{ busy() ? w.sending : w.send }}</button>
            </div>
            @if (length() > max - 200) { <span class="ct-count" [class.errmsg]="length() > max" data-testid="chat-count">{{ length() }} / {{ maxText }}</span> }
          </form>
        }
        @if (error(); as e) { <p class="errmsg" role="alert" style="margin:0" data-testid="chat-error">{{ e }}</p> }
        <div role="status" class="sr-only">{{ said() }}</div>

        @if (asking(); as a) {
          <div class="ct-ask" role="group" [attr.data-testid]="'chat-ask-' + a">
            @switch (a) {
              @case ('share') {
                <span style="font-weight:600">{{ fill(w.shareAsk, { store: storeView().name }) }}</span>
                <span class="row">
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="act('share')" data-testid="chat-share-yes">{{ w.shareYes }}</button>
                  <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.notNow }}</button>
                </span>
              }
              @case ('end') {
                <span style="font-weight:600">{{ side() === 'team' ? t.endAsk : w.endAsk }}</span>
                <span class="row">
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="act('close')" data-testid="chat-end-yes">{{ w.endYes }}</button>
                  <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.keep }}</button>
                </span>
              }
              @case ('report') {
                <span>{{ w.reportLede }}</span>
                <fieldset>
                  <legend>{{ w.report }}</legend>
                  @for (r of reasons; track r[0]) {
                    <label class="checkrow"><input type="radio" name="chat-report" [value]="r[0]" [checked]="reason() === r[0]" (change)="reason.set(r[0])" [attr.data-testid]="'chat-reason-' + r[0]" />{{ r[1] }}</label>
                  }
                </fieldset>
                <label style="display:flex;flex-direction:column;gap:6px"><b>{{ w.reportNote }}</b>
                  <textarea class="input" [attr.maxlength]="noteMax" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="chat-report-note"></textarea></label>
                <span class="row">
                  <button type="button" class="btn btn-dark" [disabled]="busy() || !reason()" (click)="report()" data-testid="chat-report-send">{{ w.reportSend }}</button>
                  <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.notNow }}</button>
                </span>
              }
              @case ('block') {
                <span style="font-weight:600">{{ t.blockAsk }}</span>
                <label style="display:flex;flex-direction:column;gap:6px"><b>{{ t.blockWhy }}</b>
                  <textarea class="input" [attr.maxlength]="whyMax" [value]="why()" (input)="why.set($any($event.target).value)" data-testid="chat-block-why"></textarea></label>
                <span class="row">
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="block(true)" data-testid="chat-block-yes">{{ t.blockYes }}</button>
                  <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.notNow }}</button>
                </span>
              }
            }
          </div>
        } @else if (doc(); as d) {
          <div class="ct-actions">
            @if (side() === 'buyer') {
              @if (open() && !d.shared) { <button type="button" class="linkbtn" (click)="ask('share')" data-testid="chat-share">{{ w.share }}</button> }
              @if (d.shared) { <span class="muted" style="font-size:14px" data-testid="chat-shared">{{ w.shared }}</span> }
              @if (open()) { <button type="button" class="linkbtn" (click)="ask('end')" data-testid="chat-end">{{ w.end }}</button> }
              @else if (canRestart()) { <button type="button" class="btn btn-dark" (click)="restart.emit()" data-testid="chat-new">{{ w.newChat }}</button> }
            } @else {
              @if (open()) { <button type="button" class="linkbtn" (click)="ask('end')" data-testid="chat-end">{{ t.end }}</button> }
              @if (d.buyer && !d.buyer.forgotten) {
                @if (d.buyer.blocked) { <button type="button" class="linkbtn" [disabled]="busy()" (click)="block(false)" data-testid="chat-unblock">{{ t.unblock }}</button> }
                @else { <button type="button" class="linkbtn" (click)="ask('block')" data-testid="chat-block">{{ t.block }}</button> }
              }
            }
            @if (d.reported) { <span class="muted" style="font-size:14px" data-testid="chat-reported">{{ w.reported }}</span> }
            @else { <button type="button" class="linkbtn" style="color:var(--muted)" (click)="ask('report')" data-testid="chat-report">{{ w.report }}</button> }
          </div>
        }
        @if (side() === 'buyer') {
          <p class="ct-small">{{ w.safe }} <a class="blue" routerLink="/help" fragment="h-scams" style="font-weight:700">{{ w.safeLink }}</a></p>
        }
      }
    </div>
  `,
})
export class ChatThread {
  private readonly api = inject(Api);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  /** whose side it is */
  readonly side = input.required<'buyer' | 'team'>();
  /** the chat to show; none (a buyer's first message starts one about lotId) */
  readonly chatId = input<number | null>(null);
  /** the listing a buyer's first message is about */
  readonly lotId = input<number | null>(null);
  /** the business, before there's a chat to say it */
  readonly store = input<ChatStore | null>(null);
  /** the chat as it's already been read (chat_open()'s), so it isn't asked for again */
  readonly initial = input<ChatDoc | null>(null);
  /** in a listing's side column: fewer messages in view */
  readonly compact = input(false);
  /** the link to the listing (not on the listing itself) */
  readonly showListing = input(true);
  /** a buyer can start a new chat once this one has ended (on the listing, while it's live) */
  readonly canRestart = input(false);
  /** anything that changed it: sent, ended, shared, reported, stopped */
  readonly changed = output<ChatDoc>();
  /** "Start a new chat", once it has ended */
  readonly restart = output<void>();

  readonly w = CHAT_WORDS;
  readonly t = DEALER_CHAT_PAGE;
  readonly reasons = CHAT_REPORT_REASONS;
  readonly max = CHAT_LIMITS.message;
  readonly maxText = CHAT_LIMITS.message.toLocaleString('en-AU');
  readonly noteMax = CHAT_LIMITS.note;
  readonly whyMax = CHAT_LIMITS.why;
  readonly fill = fillChat;

  readonly doc = signal<ChatDoc | null>(null);
  readonly messages = signal<ChatMessage[]>([]);
  readonly loading = signal(false);
  readonly failed = signal<string | null>(null);
  readonly draft = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal('');
  readonly asking = signal<Asking | null>(null);
  readonly reason = signal('');
  readonly note = signal('');
  readonly why = signal('');
  readonly length = computed(() => chatLength(this.draft()));
  readonly open = computed(() => (this.doc()?.status ?? 'open') === 'open');
  /** the business as the chat has it, else as the listing said it */
  readonly storeView = computed<ChatStore>(() => {
    const s = this.doc()?.store ?? this.store();
    return { name: s?.name ?? '', online: !!s?.online, greeting: s?.greeting ?? null, logo_url: s?.logo_url ?? null, colour: s?.colour ?? null };
  });
  readonly storeInitial = computed(() => (this.storeView().name.trim()[0] ?? '').toUpperCase());
  readonly buyerName = computed(() => {
    const b = this.doc()?.buyer;
    return b?.forgotten ? this.t.aMember : b?.first_name || this.t.aMember;
  });
  readonly buyerInitial = computed(() => (this.buyerName().trim()[0] ?? '').toUpperCase());
  /** writing: a buyer's new chat, or an open one */
  readonly canWrite = computed(() => (this.doc() ? this.open() : this.side() === 'buyer' && this.lotId() !== null));
  /** "Seen" under their own last message, once the other side has read that far */
  readonly seenId = computed(() => {
    const d = this.doc();
    if (!d) return null;
    const mine = [...this.messages()].reverse().find((m) => m.mine && m.from !== 'note');
    if (!mine) return null;
    return (this.side() === 'buyer' ? d.read.team : d.read.buyer) >= mine.id ? mine.id : null;
  });

  private readonly log = viewChild<ElementRef<HTMLElement>>('log');
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last = 0;
  private quietSince = Date.now();
  private asked = 0;
  private zone = 'Australia/Brisbane';
  private readonly visible = () => { if (!document.hidden && this.doc()?.status === 'open') void this.read(); };

  constructor() {
    if (this.browser) {
      this.zone = Intl.DateTimeFormat().resolvedOptions().timeZone || this.zone;
      document.addEventListener('visibilitychange', this.visible);
    }
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      this.asked++;
      if (this.browser) document.removeEventListener('visibilitychange', this.visible);
    });
    effect(() => {
      const id = this.chatId();
      const init = this.initial();
      untracked(() => this.begin(id, init));
    });
  }

  /** The chat to show (again): what's already been read, or asked for; the one in view already, kept as it is. */
  private begin(id: number | null, init: ChatDoc | null): void {
    if (id !== null && this.doc()?.id === id) { this.schedule(); return; }
    this.stop();
    this.asked++;
    this.error.set(null);
    this.failed.set(null);
    this.asking.set(null);
    this.draft.set('');
    if (init && (id === null || init.id === id)) { this.take(init, true); this.schedule(); return; }
    this.doc.set(null);
    this.messages.set([]);
    this.last = 0;
    if (id !== null && this.browser) void this.read(true);
  }

  reload(): Promise<void> { return this.read(true); }

  /** What's new (after the last message it has), or the whole chat. */
  private async read(whole = false): Promise<void> {
    const id = this.doc()?.id ?? this.chatId();
    if (!id) return;
    const mine = this.asked;
    if (whole) { this.loading.set(true); this.failed.set(null); }
    try {
      const d = await firstValueFrom(whole || !this.last ? this.api.get<ChatDoc>(`/api/chats/${id}`) : this.api.poll<ChatDoc>(`/api/chats/${id}`, { after: String(this.last) }));
      if (mine !== this.asked) return;
      this.take(d, whole);
    } catch (e) {
      if (mine === this.asked && whole) this.failed.set(errorText(e, this.w.failed));
    } finally {
      if (mine === this.asked) { this.loading.set(false); this.schedule(); }
    }
  }

  /** A chat as the API answered it: its messages added to those in view (or all of them), kept scrolled to the end. */
  private take(d: ChatDoc, whole = false): void {
    const had = whole ? [] : this.messages();
    const seen = new Set(had.map((m) => m.id));
    const added = d.messages.filter((m) => !seen.has(m.id));
    if (added.length && !whole) this.quietSince = Date.now();
    if (whole || added.length) this.messages.set([...had, ...added].sort((a, b) => a.id - b.id));
    this.last = Math.max(whole ? 0 : this.last, d.last ?? 0, ...this.messages().map((m) => m.id));
    this.doc.set(d);
    if (whole || added.length) this.toEnd(whole);
  }

  private toEnd(always: boolean): void {
    if (!this.browser) return;
    const el = this.log()?.nativeElement;
    const near = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (!always && !near) return;
    setTimeout(() => { const box = this.log()?.nativeElement; if (box) box.scrollTop = box.scrollHeight; });
  }

  /** Asking again in 3 seconds, or 10 once it's quiet or the page is hidden; never once it's ended. */
  private schedule(): void {
    if (!this.browser) return;
    this.stop();
    if (this.doc()?.status !== 'open') return;
    const quiet = Date.now() - this.quietSince > CHAT_LIMITS.quietAfter * 1000;
    const secs = document.hidden || quiet ? CHAT_LIMITS.pollQuiet : CHAT_LIMITS.poll;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (document.hidden) this.schedule();
      else void this.read();
    }, secs * 1000);
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  from(m: ChatMessage): string {
    return chatFrom(m, this.side(), this.storeView().name, this.doc()?.buyer?.first_name);
  }

  when(at: string): string {
    return chatWhen(at, this.zone);
  }

  /** What happened, between the messages: the chat ended (and who ended it), or the buyer shared their details. */
  noteLine(m: ChatMessage): string {
    if (m.kind === 'ended') return chatEndedLine(m.body, this.side(), this.storeView().name, this.doc()?.buyer?.first_name);
    if (m.kind === 'shared') {
      const head = this.side() === 'buyer' ? this.w.shared : fillChat(this.t.shared, { name: this.buyerName() });
      return `${head}\n${m.body}`;
    }
    return m.body;
  }

  /** Enter sends; Shift+Enter (or Enter while a word's still being typed in another script) is a new line. */
  key(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) void this.send(e);
  }

  ask(a: Asking): void {
    this.error.set(null);
    this.reason.set('');
    this.note.set('');
    this.why.set('');
    this.asking.set(a);
  }

  /** The message: the first one starts the chat about the listing. */
  async send(e?: Event): Promise<void> {
    e?.preventDefault();
    if (this.busy()) return;
    const problem = chatProblem(this.draft());
    if (problem) { this.error.set(problem); return; }
    this.busy.set(true);
    this.error.set(null);
    const d = this.doc();
    try {
      const next = d
        ? await firstValueFrom(this.api.post<ChatDoc>(`/api/chats/${d.id}`, { op: 'send', body: this.draft(), after: this.last }))
        : await firstValueFrom(this.api.post<ChatDoc>('/api/chats', { lotId: this.lotId(), body: this.draft() }));
      this.draft.set('');
      this.quietSince = Date.now();
      this.take(next, !d);
      this.toEnd(true);
      this.changed.emit(next);
    } catch (err) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
      this.schedule();
    }
  }

  /** Sharing their details, ending it or reporting it (as either side). */
  async act(op: 'share' | 'close' | 'report', extra: Record<string, unknown> = {}): Promise<void> {
    const d = this.doc();
    if (!d || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const next = await firstValueFrom(this.api.post<ChatDoc>(`/api/chats/${d.id}`, { op, after: this.last, ...extra }));
      this.take(next);
      this.asking.set(null);
      this.said.set(op === 'report' ? this.w.reported : '');
      this.changed.emit(next);
    } catch (err) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
      this.schedule();
    }
  }

  report(): Promise<void> {
    return this.act('report', { reason: this.reason(), note: this.note() });
  }

  /** The team stops the member chatting with the business (this chat ends), or lets them again. */
  async block(on: boolean): Promise<void> {
    const d = this.doc();
    if (!d || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const next = await firstValueFrom(this.api.post<ChatDoc>('/api/dealer/chats', { op: 'block', id: d.id, block: on, why: on ? this.why() : null }));
      this.take(next, true);
      this.asking.set(null);
      this.changed.emit(next);
    } catch (err) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
      this.schedule();
    }
  }
}
