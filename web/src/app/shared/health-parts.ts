import { NgTemplateOutlet } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injectable, input, OnInit, output, signal, untracked, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { mdBlocks, type MdBlock, type MdInline } from '@/lib/staffViews';
import { HEALTH_PAGE, type StaffHost } from '@/lib/staffWords';
import { STAFF_ROLE_SHELL } from '@/lib/staffRoles';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Session } from '../core/session';
import { Staff } from '../core/staff';

/** What an "Ask Claude" press is about: an error, a check, or the site in general, with a question to start with. */
export interface HealthFocus { errorId?: number | null; checkKey?: string | null; question?: string | null }

/** A job handed to Claude Code (fix_requests), with what fix-sync adds while it's on screen. */
export interface Fix {
  id: number; title: string; status: string; issue_number: number | null; issue_url: string | null; branch: string | null; pr_number: number | null; pr_url: string | null;
  last_update: string | null; last_update_at: string | null; created_at: string; updated_at: string; error_id: number | null;
  checks?: { state: string; failing: string[] } | null; preview?: string | null; mergeable?: boolean | null; head_sha?: string | null; additions?: number; deletions?: number; files?: number;
  changed?: string[]; sensitive?: string[]; waitingTooLong?: boolean;
}

const SMALL = 'height:38px;font-size:13px;padding:0 14px';
const W = HEALTH_PAGE;
/** "18 Dec, 1:40 pm" (Brisbane time). */
const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Site health's own messages between its parts: Ask Claude presses (to the panel) and what a button just did (the toast). */
@Injectable({ providedIn: 'root' })
export class HealthBus {
  /** the latest Ask Claude press (a new object each time, so the same press twice still opens the panel) */
  readonly asked = signal<{ focus: HealthFocus } | null>(null);
  readonly toastText = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  ask(focus: HealthFocus): void { this.asked.set({ focus }); }

  toast(text: string): void {
    this.toastText.set(text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.toastText.set(''), 9000);
  }
}

/** POST /api/admin/health { action, … }: what it said, or its refusal as an error. */
async function healthPost<T = { message?: string }>(api: Api, body: Record<string, unknown>): Promise<T> {
  return firstValueFrom(api.post<T>('/api/admin/health', body));
}

/** A Site health button (the first website's HealthButton): a step to confirm when it asks one, then what happened. */
@Component({
  selector: 'tb-health-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span style="display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap">
      @if (asking()) { <span style="font-size:13px;font-weight:600">{{ confirmText() }}</span> }
      <button type="button" [class]="'btn btn-' + tone()" [style]="small" [disabled]="busy()" [attr.data-testid]="testid()" (click)="press()">{{ busy() ? w.working : asking() ? w.yes : label() }}</button>
      @if (asking() && !busy()) { <button type="button" class="linkbtn" style="font-size:13px" (click)="asking.set(false)">{{ w.cancel }}</button> }
      @if (said(); as m) { <span role="status" [class]="m.ok ? 'okmsg' : 'errmsg'" style="font-size:13px">{{ m.text }}</span> }
    </span>
  `,
})
export class HealthButton {
  private readonly api = inject(Api);
  private readonly bus = inject(HealthBus);
  readonly w = W.button;
  readonly small = SMALL;
  readonly action = input.required<string>();
  readonly payload = input<Record<string, unknown>>({});
  readonly label = input.required<string>();
  readonly tone = input<'blue' | 'soft' | 'dark'>('soft');
  readonly confirmText = input<string | null>(null);
  readonly testid = input<string | null>(null);
  readonly done = output<unknown>();
  readonly asking = signal(false);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);

  press(): void {
    if (this.confirmText() && !this.asking()) { this.asking.set(true); return; }
    void this.run();
  }

  private async run(): Promise<void> {
    this.busy.set(true);
    this.said.set(null);
    try {
      const d = await healthPost(this.api, { action: this.action(), ...this.payload() });
      const text = d?.message || this.w.done;
      this.said.set({ ok: true, text });
      this.asking.set(false);
      // the row may go once it's fixed, so the result is shown at the bottom of the screen too
      this.bus.toast(text);
      this.done.emit(d);
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}

/** Opens Ask Claude's panel about an error or a check (or the site), with a question to start with. */
@Component({
  selector: 'tb-ask-claude',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button type="button" [class]="'btn btn-' + tone()" [style]="small" (click)="ask()" [attr.data-testid]="testid()">{{ label() }}</button>`,
})
export class AskClaudeButton {
  private readonly bus = inject(HealthBus);
  readonly small = SMALL;
  readonly label = input<string>(W.ask);
  readonly tone = input<'blue' | 'soft' | 'dark'>('soft');
  readonly errorId = input<number | null>(null);
  readonly checkKey = input<string | null>(null);
  readonly question = input<string | null>(null);
  readonly testid = input<string | null>(null);
  ask(): void { this.bus.ask({ errorId: this.errorId(), checkKey: this.checkKey(), question: this.question() }); }
}

/** Claude's answers as a little Markdown (src/lib/staffViews.ts): never as HTML. */
@Component({
  selector: 'tb-md',
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="md">
      @for (b of blocks(); track $index) {
        @switch (b.kind) {
          @case ('ul') { <ul>@for (it of items(b); track $index) {<li><ng-container *ngTemplateOutlet="inl; context: { $implicit: it }" /></li>}</ul> }
          @case ('ol') { <ol>@for (it of items(b); track $index) {<li><ng-container *ngTemplateOutlet="inl; context: { $implicit: it }" /></li>}</ol> }
          @case ('pre') { <pre>{{ pre(b) }}</pre> }
          @default { <p>@for (line of lines(b); track $index; let first = $first) {@if (!first) {<br />}<ng-container *ngTemplateOutlet="inl; context: { $implicit: line }" />}</p> }
        }
      }
    </div>
    <ng-template #inl let-parts>@for (x of asParts(parts); track $index) {@switch (x.kind) {@case ('b') {<b>{{ x.text }}</b>}@case ('code') {<code>{{ x.text }}</code>}@case ('a') {<a class="blue" [href]="href(x)" target="_blank" rel="noreferrer">{{ x.text }}</a>}@default {<span>{{ x.text }}</span>}}}</ng-template>
  `,
})
export class Md {
  readonly text = input.required<string>();
  readonly blocks = computed(() => mdBlocks(this.text() || ''));
  items(b: MdBlock): MdInline[][] { return b.kind === 'ul' || b.kind === 'ol' ? b.items : []; }
  lines(b: MdBlock): MdInline[][] { return b.kind === 'p' ? b.lines : []; }
  pre(b: MdBlock): string { return b.kind === 'pre' ? b.text : ''; }
  asParts(parts: unknown): MdInline[] { return parts as MdInline[]; }
  href(x: MdInline): string { return x.kind === 'a' ? x.href : ''; }
}

/** "Send to Claude Code": the job to write (or Claude's draft to change), exactly what's sent, and sending it. */
@Component({
  selector: 'tb-send-claude-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!open()) {
      <button type="button" class="btn btn-soft" [style]="small" (click)="open.set(true)" data-testid="open-send">{{ label() || w.open }}</button>
    } @else {
      <div class="sendcc" data-testid="send-cc">
        <label style="font-weight:700;font-size:14px" [attr.for]="fieldId()">{{ w.what }}</label>
        <textarea [id]="fieldId()" class="input" rows="5" [value]="task()" (input)="task.set($any($event.target).value)" [placeholder]="w.placeholder" data-testid="send-cc-task"></textarea>
        <p class="hint" style="margin:0">{{ w.note }}</p>
        @if (!githubReady()) { <p class="errmsg" style="margin:0;font-size:13px">{{ w.noGithub }}</p> }
        <div class="pill-row">
          <button type="button" class="btn btn-blue" [style]="small" [disabled]="busy() || !githubReady() || task().trim().length < 10" (click)="send()" data-testid="send-cc-go">{{ busy() ? w.sending : w.go }}</button>
          <button type="button" class="btn btn-soft" [style]="small" (click)="showPreview()" data-testid="send-cc-preview">{{ w.preview }}</button>
          <button type="button" class="linkbtn" style="font-size:13px" (click)="cancel()">{{ w.cancel }}</button>
        </div>
        @if (said(); as m) { <span role="status" [class]="m.ok ? 'okmsg' : 'errmsg'" style="font-size:13px" data-testid="send-cc-said">{{ m.text }}</span> }
        @if (preview() && isPublic()) { <p class="errmsg" style="margin:0;font-size:13px">{{ w.publicNote }}</p> }
        @if (preview(); as p) { <pre class="ccpreview" data-testid="cc-preview">{{ p }}</pre> }
      </div>
    }
  `,
})
export class SendToClaudeCode implements OnInit {
  private readonly api = inject(Api);
  readonly w = W.send;
  readonly small = SMALL;
  readonly errorId = input<number | null>(null);
  readonly checkKey = input<string | null>(null);
  readonly defaultTask = input<string>('');
  readonly githubReady = input<boolean>(false);
  readonly label = input<string | null>(null);
  readonly startOpen = input<boolean>(false);
  readonly sent = output<void>();
  readonly open = signal(false);
  readonly task = signal('');
  readonly preview = signal<string | null>(null);
  readonly isPublic = signal(false);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly fieldId = computed(() => `cc-${this.errorId() || this.checkKey() || 'x'}`);

  ngOnInit(): void {
    this.open.set(this.startOpen());
    this.task.set(this.defaultTask());
  }

  cancel(): void {
    this.open.set(false);
    this.preview.set(null);
    this.said.set(null);
  }

  async showPreview(): Promise<void> {
    try {
      const d = await healthPost<{ title: string; body: string; publicRepo?: boolean }>(this.api, { action: 'fix-preview', task: this.task(), errorId: this.errorId(), checkKey: this.checkKey() });
      this.preview.set(`${d.title}\n\n${d.body}`);
      this.isPublic.set(!!d.publicRepo);
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, W.button.failed) });
    }
  }

  async send(): Promise<void> {
    this.busy.set(true);
    this.said.set(null);
    try {
      const d = await healthPost(this.api, { action: 'fix-create', task: this.task(), errorId: this.errorId(), checkKey: this.checkKey() });
      this.said.set({ ok: true, text: d?.message || W.button.done });
      this.sent.emit();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, W.button.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}

type ChatEvent = { type: 'step' | 'text' | 'error'; text: string } | { type: 'action'; fix: string; label: string; why: string }
  | { type: 'draft'; task: string; errorId: number | null; checkKey: string | null } | { type: 'done' };
type Turn = { role: 'user'; text: string } | { role: 'assistant'; events: ChatEvent[]; text: string; busy: boolean };

/**
 * Ask Claude's panel (the first website's HealthChat): opened by any Ask Claude button, it keeps the conversation while
 * the page is open. The answer comes a line of JSON at a time (POST /api/admin/health/ask): the steps Claude took, its
 * answer, and the buttons it suggests (a one-press fix, or a job drafted for Claude Code), which a person presses.
 */
@Component({
  selector: 'tb-claude-chat',
  imports: [HealthButton, Md, SendToClaudeCode],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div class="chat" role="dialog" [attr.aria-label]="w.label" data-testid="claude-chat">
        <div class="chat-head">
          <div style="display:flex;flex-direction:column;gap:2px">
            <b style="font-size:17px">{{ w.title }}</b>
            <span class="muted" style="font-size:13px">{{ w.about(focus().errorId, focus().checkKey) }}</span>
          </div>
          <div style="display:flex;gap:6px">
            @if (turns().length) { <button type="button" class="linkbtn" style="font-size:13px" (click)="fresh()" [disabled]="busy()">{{ w.fresh }}</button> }
            <button type="button" class="icon-btn" [attr.aria-label]="w.close" (click)="shut()">✕</button>
          </div>
        </div>
        <div class="chat-body" role="log" [attr.aria-label]="w.title" [attr.aria-busy]="busy()" tabindex="0">
          @if (!claudeReady()) { <p class="errmsg" style="margin:0" data-testid="claude-no-key">{{ w.noKey[host()] }}</p> }
          @if (claudeReady() && !turns().length) {
            <div style="display:flex;flex-direction:column;gap:8px">
              <span class="muted" style="font-size:14px">{{ w.try }}</span>
              @for (q of w.ideas; track q) { <button type="button" class="chip" (click)="send(q, focus(), [])">{{ q }}</button> }
            </div>
          }
          @for (t of turns(); track $index) {
            @if (t.role === 'user') { <div class="bubble me">{{ t.text }}</div> }
            @else {
              <div class="bubble them" data-testid="claude-answer">
                @for (e of steps(t); track $index) { <div class="step">{{ e }}</div> }
                @if (t.busy && !t.text) { <div class="step working">{{ w.thinking }}</div> }
                @if (t.text) { <tb-md [text]="t.text" /> }
                @for (e of t.events; track $index) {
                  @switch (e.type) {
                    @case ('error') { <p class="errmsg" style="margin:0">{{ $any(e).text }}</p> }
                    @case ('action') {
                      <div class="suggest" data-testid="claude-action">
                        <span style="font-size:13px"><b>{{ w.suggested }}</b>&nbsp;{{ $any(e).why }}</span>
                        <tb-health-button action="quick-fix" [payload]="{ fix: $any(e).fix }" [label]="$any(e).label" tone="blue" [confirmText]="$any(e).label + '?'" />
                      </div>
                    }
                    @case ('draft') {
                      <div class="suggest" data-testid="claude-draft">
                        <span style="font-size:13px"><b>{{ w.drafted }}</b>&nbsp;{{ w.draftedNote }}</span>
                        <tb-send-claude-code [errorId]="$any(e).errorId" [checkKey]="$any(e).checkKey" [defaultTask]="$any(e).task" [githubReady]="githubReady()" [startOpen]="true" />
                      </div>
                    }
                  }
                }
              </div>
            }
          }
          <div #end></div>
        </div>
        <div class="chat-foot">
          <textarea #box class="input" rows="2" [attr.aria-label]="w.placeholder" [value]="draft()" [disabled]="!claudeReady()" [placeholder]="w.placeholder" (input)="draft.set($any($event.target).value)" (keydown)="key($event)" data-testid="claude-input"></textarea>
          <button type="button" class="btn btn-blue" [style]="small" (click)="submit()" [disabled]="busy() || !claudeReady() || !draft().trim()" data-testid="claude-send">{{ busy() ? '…' : w.send }}</button>
        </div>
      </div>
    }
  `,
})
export class ClaudeChat {
  private readonly bus = inject(HealthBus);
  private readonly session = inject(Session);
  readonly w = W.chat;
  readonly small = SMALL;
  readonly claudeReady = input<boolean>(false);
  readonly githubReady = input<boolean>(false);
  readonly host = input<StaffHost>('cloud');
  readonly open = signal(false);
  readonly focus = signal<HealthFocus>({});
  readonly turns = signal<Turn[]>([]);
  readonly draft = signal('');
  readonly busy = signal(false);
  private readonly end = viewChild<ElementRef<HTMLElement>>('end');
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  constructor() {
    // an Ask Claude press: open, about that, and ask its question straight away
    effect(() => {
      const a = this.bus.asked();
      if (!a) return;
      untracked(() => {
        if (!this.open()) this.from = document.activeElement as HTMLElement | null;
        this.open.set(true);
        this.focus.set(a.focus);
        if (a.focus.question && this.claudeReady()) void this.send(a.focus.question, a.focus, []);
        else setTimeout(() => this.box()?.nativeElement.focus(), 50);
      });
    });
    // the newest words in view
    effect(() => { this.turns(); setTimeout(() => this.end()?.nativeElement.scrollIntoView({ block: 'end' }), 0); });
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && this.open()) this.shut(); };
      window.addEventListener('keydown', esc);
      destroy.onDestroy(() => window.removeEventListener('keydown', esc));
    });
  }

  /** what was pressed to open it, which has the keyboard back when it's closed */
  private from: HTMLElement | null = null;
  shut(): void {
    this.open.set(false);
    if (this.from?.isConnected) this.from.focus({ preventScroll: true });
  }

  steps(t: Turn): string[] { return t.role === 'assistant' ? t.events.filter((e) => e.type === 'step').map((e) => (e as { text: string }).text) : []; }

  fresh(): void {
    this.turns.set([]);
    this.focus.set({});
  }

  key(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.submit(); }
  }

  submit(): void {
    const t = this.draft().trim();
    if (!t || this.busy()) return;
    this.draft.set('');
    void this.send(t, this.focus(), this.turns());
  }

  async send(text: string, f: HealthFocus, prior: Turn[]): Promise<void> {
    const history: Turn[] = [...prior, { role: 'user', text }];
    const events: ChatEvent[] = [];
    let answer = '';
    const paint = (busy: boolean) => this.turns.set([...history, { role: 'assistant', events: [...events], text: answer, busy }]);
    paint(true);
    this.busy.set(true);
    const messages = history.map((t) => ({ role: t.role, text: t.text })).filter((m) => m.text);
    const body = JSON.stringify({ messages, errorId: f.errorId ?? null, checkKey: f.checkKey ?? null });
    const ask = () => fetch('/api/admin/health/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, credentials: 'same-origin' });
    try {
      let res = await ask();
      // a pass that ran out: refreshed once, then asked again
      if (res.status === 401 && (await this.session.refresh())) res = await ask();
      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { error?: string }).error || this.w.noAnswer);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) {
          if (!l.trim()) continue;
          const ev = JSON.parse(l) as ChatEvent;
          if (ev.type === 'text') answer = ev.text;
          else if (ev.type !== 'done') events.push(ev);
          paint(true);
        }
      }
    } catch (e) {
      events.push({ type: 'error', text: e instanceof Error && e.message ? e.message : this.w.noAnswer });
    }
    paint(false);
    this.busy.set(false);
  }
}

/** One job handed to Claude Code (the first website's FixCard), kept up to date while it's on screen. */
@Component({
  selector: 'tb-fix-card',
  imports: [Md],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let f = fix();
    <div class="ins fix" [id]="'fix-' + f.id" data-testid="fix-card">
      <span [class]="'sev ' + (w.sev[f.status] || 'info')"><i aria-hidden="true"></i>{{ w.status[f.status] || f.status }}</span>
      <div style="display:flex;flex-direction:column;gap:8px;min-width:0">
        <b style="font-size:15px;overflow-wrap:anywhere">{{ f.title }}</b>
        <span class="muted" style="font-size:13px">
          {{ w.sent(when(f.created_at)) }}
          @if (f.issue_url) {&nbsp;·&nbsp;<a class="blue" [href]="f.issue_url" target="_blank" rel="noreferrer">{{ w.issue(f.issue_number) }}</a>}
          @if (f.pr_url) {&nbsp;·&nbsp;<a class="blue" [href]="f.pr_url" target="_blank" rel="noreferrer">{{ w.change(f.pr_number) }}</a>}
          @if (f.branch && !f.pr_url && f.issue_url) {&nbsp;·&nbsp;<a class="blue" [href]="compare(f)" target="_blank" rel="noreferrer">{{ w.seeChange }}</a>}
          @if (f.error_id) {&nbsp;·&nbsp;<span>{{ w.error(f.error_id) }}</span>}
        </span>
        @if (f.waitingTooLong) { <p class="errmsg" style="margin:0;font-size:13px">{{ w.waiting }}</p> }
        @if (f.last_update) {
          <details class="ccupdate" [open]="f.status === 'ready' || f.status === 'failed'"><summary>{{ w.update(f.last_update_at ? when(f.last_update_at) : null) }}</summary><tb-md [text]="f.last_update" /></details>
        }
        @if (f.status === 'pr') {
          <span style="font-size:13px" data-testid="fix-pr-state">{{ f.checks ? w.tests(f.checks.state, f.checks.failing) : '' }}{{ f.files != null ? w.files(f.files, f.additions || 0, f.deletions || 0) : '' }}@if (f.preview) {&nbsp;<a class="blue" [href]="f.preview" target="_blank" rel="noreferrer">{{ w.tryPreview }}</a><span>{{ w.beforeLive }}</span>}</span>
          @if (f.changed?.length) {
            <details class="ccupdate"><summary>{{ w.changed }}</summary>
              <ul style="margin:6px 0 0;padding-left:18px;font-size:13px">@for (x of f.changed!; track x) {<li><code>{{ x }}</code>@if (f.sensitive?.includes(x)) {<b style="color:#B42323">{{ w.checkThis }}</b>}</li>}</ul>
            </details>
          }
          @if (f.sensitive?.length) { <p class="errmsg" style="margin:0;font-size:13px">{{ w.sensitive(f.sensitive!.length) }}</p> }
        }
        @if (showReply()) {
          <div style="display:flex;flex-direction:column;gap:6px">
            <textarea class="input" rows="3" [attr.aria-label]="w.replyPlaceholder" [value]="reply()" (input)="reply.set($any($event.target).value)" [placeholder]="w.replyPlaceholder"></textarea>
            <div class="pill-row">
              <button type="button" class="btn btn-blue" [style]="small" [disabled]="!!busy() || reply().trim().length < 3" (click)="sendReply()">{{ w.sendReply }}</button>
              <button type="button" class="linkbtn" style="font-size:13px" (click)="showReply.set(false)">{{ w.cancel }}</button>
            </div>
          </div>
        }
        @if (said(); as m) { <span role="status" [class]="m.ok ? 'okmsg' : 'errmsg'" style="font-size:13px">{{ m.text }}</span> }
      </div>
      <div class="pill-row" style="justify-content:flex-end">
        @if (live() && githubReady() && (f.status === 'ready' || f.status === 'failed' || f.status === 'pr') && !showReply()) {
          <button type="button" class="btn btn-soft" [style]="small" (click)="showReply.set(true)">{{ w.reply }}</button>
        }
        @if (f.status === 'ready' && f.branch && !f.pr_number) {
          <button type="button" class="btn btn-blue" [style]="small" [disabled]="!!busy()" (click)="act('fix-pr')" data-testid="fix-pr">{{ busy() === 'fix-pr' ? w.opening : w.ready }}</button>
        }
        @if (f.status === 'pr' && !staff.can('health', { action: 'fix-merge' })) {
          <span class="muted" style="font-size:13px" data-testid="fix-owner-live">{{ ownerLive }}</span>
        } @else if (f.status === 'pr') {
          @if (confirmMerge()) {
            <span style="font-size:13px;font-weight:600">{{ w.liveAsk }}</span>
            <button type="button" class="btn btn-blue" [style]="small" [disabled]="!!busy()" (click)="act('fix-merge', { sha: f.head_sha })" data-testid="fix-merge-yes">{{ busy() === 'fix-merge' ? w.liveGoing : w.liveYes }}</button>
            <button type="button" class="linkbtn" style="font-size:13px" (click)="confirmMerge.set(false)">{{ w.cancel }}</button>
          } @else {
            <button type="button" class="btn btn-blue" [style]="small" [disabled]="!!busy() || f.checks?.state !== 'passing' || f.mergeable === false || !f.head_sha" (click)="confirmMerge.set(true)" data-testid="fix-merge">{{ w.live }}</button>
          }
        }
        @if (live()) { <button type="button" class="linkbtn" style="font-size:13px" [disabled]="!!busy()" (click)="act('fix-close')" data-testid="fix-close">{{ w.close }}</button> }
      </div>
    </div>
  `,
})
export class FixCard implements OnInit {
  private readonly api = inject(Api);
  /** an owner puts a fix live (staff roles, migration 128) */
  readonly staff = inject(Staff);
  readonly ownerLive = STAFF_ROLE_SHELL.ownerLive;
  readonly w = W.fix;
  readonly small = SMALL;
  readonly when = when;
  readonly initial = input.required<Fix>();
  readonly githubReady = input<boolean>(false);
  readonly changed = output<void>();
  readonly fix = signal<Fix>({} as Fix);
  readonly busy = signal('');
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly reply = signal('');
  readonly showReply = signal(false);
  readonly confirmMerge = signal(false);
  readonly live = computed(() => !['merged', 'closed'].includes(this.fix().status));

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      // kept up to date while it's on screen: every 15 seconds while Claude Code works, else every 45
      let ticks = 0;
      const timer = setInterval(() => {
        ticks++;
        const s = this.fix().status;
        if (!this.live() || !this.githubReady() || document.visibilityState !== 'visible') return;
        if (s === 'working' || s === 'sent' || ticks % 3 === 0) void this.refresh();
      }, 15_000);
      if (this.live() && this.githubReady()) void this.refresh();
      destroy.onDestroy(() => clearInterval(timer));
    });
  }

  ngOnInit(): void { this.fix.set(this.initial()); }

  compare(f: Fix): string { return `${(f.issue_url || '').replace(/\/issues\/\d+$/, '')}/compare/${encodeURIComponent(f.branch || '')}`; }

  private async refresh(): Promise<void> {
    try {
      const d = await healthPost<{ fix?: Partial<Fix> }>(this.api, { action: 'fix-sync', id: this.fix().id });
      if (d?.fix) this.fix.update((x) => ({ ...x, ...d.fix }));
    } catch {
      // tried again next time
    }
  }

  async act(action: string, extra: Record<string, unknown> = {}): Promise<void> {
    this.busy.set(action);
    this.said.set(null);
    try {
      const d = await healthPost<{ fix?: Partial<Fix>; message?: string }>(this.api, { action, id: this.fix().id, ...extra });
      if (d?.fix) this.fix.update((x) => ({ ...x, ...d.fix }));
      this.said.set({ ok: true, text: d?.message || W.button.done });
      await this.refresh();
      this.changed.emit();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, W.button.failed) });
    } finally {
      this.busy.set('');
      this.confirmMerge.set(false);
    }
  }

  async sendReply(): Promise<void> {
    await this.act('fix-reply', { text: this.reply() });
    if (this.said()?.ok) { this.reply.set(''); this.showReply.set(false); }
  }
}

/** What the last Site health button did, for a few seconds at the bottom of the screen. */
@Component({
  selector: 'tb-health-toast',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bus.toastText(); as t) {
      <div class="htoast" role="status" data-testid="health-toast">
        <span>{{ t }}</span>
        <button type="button" class="linkbtn" style="color:#FFFFFF;font-size:13px" (click)="bus.toastText.set('')" [attr.aria-label]="dismiss">✕</button>
      </div>
    }
  `,
})
export class HealthToast {
  readonly bus = inject(HealthBus);
  readonly dismiss = W.dismiss;
}

/** Who's told when something breaks (settings "health"): admins by email and the app, and by text if they like. */
@Component({
  selector: 'tb-health-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div style="display:flex;flex-direction:column;gap:10px">
      <label class="hcheck"><input type="checkbox" [checked]="alerts()" (change)="alerts.set($any($event.target).checked)" data-testid="health-alerts" />{{ ' ' + w.on }}</label>
      <label class="hcheck"><input type="checkbox" [checked]="sms()" [disabled]="!alerts()" (change)="sms.set($any($event.target).checked)" data-testid="health-sms" />{{ ' ' + w.sms }}</label>
      @if (host() === 'vercel') {
        <label style="display:flex;gap:10px;align-items:center;font-size:15px">{{ w.limit }}
          <input class="input" style="width:90px;height:40px" inputmode="decimal" [value]="limit()" (input)="limit.set($any($event.target).value)" /></label>
      }
      <div class="pill-row">
        <button type="button" class="btn btn-dark" [style]="small" (click)="save()" data-testid="health-settings-save">{{ w.save }}</button>
        @if (said(); as m) { <span role="status" style="font-size:13px" data-testid="health-settings-said">{{ m }}</span> }
      </div>
    </div>
  `,
})
export class HealthSettings implements OnInit {
  private readonly api = inject(Api);
  readonly w = W.alerts;
  readonly small = SMALL;
  readonly value = input<{ alerts?: boolean; sms?: boolean; db_limit_gb?: number }>({});
  readonly host = input<StaffHost>('cloud');
  readonly alerts = signal(true);
  readonly sms = signal(true);
  readonly limit = signal('8');
  readonly said = signal('');

  ngOnInit(): void {
    const v = this.value() ?? {};
    this.alerts.set(v.alerts !== false);
    this.sms.set(v.sms !== false);
    this.limit.set(String(v.db_limit_gb ?? 8));
  }

  async save(): Promise<void> {
    this.said.set('');
    try {
      const d = await healthPost(this.api, { action: 'settings', alerts: this.alerts(), sms: this.sms(), db_limit_gb: Number(this.limit()) });
      this.said.set(d?.message || W.button.done);
    } catch (e) {
      this.said.set(errorText(e, W.button.failed));
    }
  }
}
