import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, type ParamMap } from '@angular/router';
import { distinctUntilChanged, firstValueFrom } from 'rxjs';
import { INBOX_KINDS, INBOX_PAGE, LEAD_KIND_TAG, LEAD_STATUS, leadFrom, leadReplyHref, leadStatusName, type InboxKind, type InboxLead, type InboxList, type LeadStatus, type LeadView } from '@/lib/dealerWords';
import { enquiryWhen, tradeLines } from '@/lib/enquiries';
import { phoneTel } from '@/lib/buyWords';
import { ago, dateTime, money } from '@/lib/format';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { SellerQuestions, type SellerQuestion } from '../../shared/seller-parts';
import { DealerData } from './data';
import { Photo } from '../../shared/photo';
import { ScamWarning } from '../../shared/scam-warning';

const leadOf = (m: ParamMap) => { const n = Number(m.get('lead')); return Number.isInteger(n) && n > 0 ? n : null; };
const tabOf = (m: ParamMap) => (m.get('tab') === 'questions' ? 'questions' : 'emails');

/**
 * The leads inbox (/dealer/inbox; migration 78): the emails buyers sent the business from its listings, newest first,
 * found by where they're up to or by a name, email, listing or stock number; one opened beside the list (?lead=, on a
 * phone in its place), with "Reply by email" (the business's own email app), where it's up to and a private note; the
 * questions on its listings (?tab=questions), answered on the listing. The emails stay 12 months, and download as a
 * spreadsheet. Each change sets the menu's number again (DealerData.loadInbox()).
 */
@Component({
  selector: 'tb-dealer-inbox',
  imports: [RouterLink, SellerQuestions, Photo, ScamWarning],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ib-tabs{display:flex;gap:6px;flex-wrap:wrap}
    .ib-tabs a{height:42px;padding:0 18px;border-radius:21px;background:var(--panel);font-size:15px;font-weight:700;color:var(--ink2);display:inline-flex;align-items:center;gap:8px}
    .ib-tabs a.on{background:var(--ink);color:#FFFFFF}
    .ib-n{min-width:22px;height:22px;padding:0 7px;border-radius:11px;background:var(--blue-fill);color:#FFFFFF;font-size:12px;font-weight:800;display:inline-flex;align-items:center;justify-content:center}
    .ib-grid{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:20px;align-items:start}
    .ib-list,.ib-lead{display:flex;flex-direction:column;gap:14px;min-width:0}
    .ib-lead{position:sticky;top:96px;padding:22px;border-radius:24px;background:var(--panel)}
    .ib-steps{display:flex;gap:6px;flex-wrap:wrap}
    .ib-step{height:34px;padding:0 12px;border:0;border-radius:17px;background:var(--panel);font-size:13px;font-weight:700;color:var(--ink2);display:inline-flex;align-items:center;gap:5px}
    .ib-step.on{background:var(--ink);color:#FFFFFF}
    .ib-find{display:flex;gap:8px;min-width:0}
    .ib-find .input{flex:1;min-width:0;height:44px}
    .ib-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
    .ib-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:14px 16px;border-radius:18px;border:1px solid var(--line);background:#FFFFFF;color:var(--ink)}
    .ib-row.on{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
    .ib-row-top{display:contents}
    .ib-from{font-size:15px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;gap:8px}
    .ib-row.unread .ib-from{font-weight:800}
    .ib-dot{width:9px;height:9px;border-radius:50%;background:var(--blue-fill);flex:none}
    .ib-when{font-size:13px;color:var(--muted);white-space:nowrap}
    .ib-row-title{grid-column:1/-1;font-size:14px;font-weight:600;color:var(--ink2);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ib-preview{font-size:14px;color:var(--muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ib-pill{font-size:12px;font-weight:800;padding:3px 10px;border-radius:999px;background:var(--panel2);color:var(--ink2);justify-self:end;align-self:center;white-space:nowrap}
    .ib-pill[data-s="new"]{background:var(--blue-fill);color:#FFFFFF}
    .ib-pill[data-s="contacted"]{background:var(--sun);color:var(--ink)}
    .ib-pill[data-s="sold"]{background:var(--mint);color:var(--ink)}
    .ib-none{padding:28px 16px;text-align:center;border-radius:18px;background:var(--panel)}
    .ib-mail{display:flex;flex-direction:column;gap:16px;min-width:0}
    .ib-back{display:none;font-weight:700}
    .ib-mail-head{display:flex;flex-direction:column;gap:2px}
    .ib-listing{display:flex;gap:12px;align-items:center;padding:10px;border-radius:16px;background:#FFFFFF;color:var(--ink);min-width:0}
    .ib-listing img{width:96px;height:72px;object-fit:cover;border-radius:10px;flex:none;background:var(--panel2)}
    .ib-listing span{display:flex;flex-direction:column;gap:2px;min-width:0}
    .ib-listing b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ib-message{margin:0;padding:16px 18px;border-radius:16px;background:#FFFFFF;font-size:16px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
    .ib-actions{display:flex;gap:10px;flex-wrap:wrap}
    .ib-up{display:flex;flex-direction:column;gap:8px;align-items:flex-start}
    .ib-up .seg{justify-content:flex-start;background:#FFFFFF}
    .ib-up .seg button{height:38px;padding:0 14px;font-size:14px}
    .ib-up .seg button.on{background:var(--ink);color:#FFFFFF}
    .ib-note{display:flex;flex-direction:column;gap:8px}
    .ib-note textarea{min-height:76px;background:#FFFFFF}
    .ib-others ul{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
    @media (max-width:900px){
      .ib-grid{grid-template-columns:minmax(0,1fr)}
      .ib-lead{position:static;padding:18px}
      .ib-grid.ib-open .ib-list{display:none}
      .ib-grid:not(.ib-open) .ib-lead{display:none}
      .ib-back{display:inline}
      .ib-up .seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%}
    }
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px"><h2>{{ w.title }}</h2><p class="muted" style="margin:0;max-width:780px">{{ w.lede }}</p></div>
    <nav class="ib-tabs" [attr.aria-label]="w.title">
      <a [routerLink]="[]" [queryParams]="{ tab: null, lead: null }" queryParamsHandling="merge" [class.on]="tab() === 'emails'"
        [attr.aria-current]="tab() === 'emails' ? 'page' : null" data-testid="inbox-tab-emails">{{ w.emails }}@if (list()?.counts?.new) {<span class="ib-n">{{ list()!.counts.new }}</span>}</a>
      <a [routerLink]="[]" [queryParams]="{ tab: 'questions', lead: null }" queryParamsHandling="merge" [class.on]="tab() === 'questions'"
        [attr.aria-current]="tab() === 'questions' ? 'page' : null" data-testid="inbox-tab-questions">{{ w.questions }}@if (list()?.questions) {<span class="ib-n">{{ list()!.questions }}</span>}</a>
    </nav>

    @if (tab() === 'questions') {
      <p class="muted" style="margin:0;max-width:780px">{{ w.questionsLede }}</p>
      @if (questions(); as qs) { <tb-seller-questions [questions]="qs" base="/api/dealer/questions" (answered)="loadQuestions()" /> } @else { <p class="muted" data-testid="inbox-questions-loading">{{ w.loading }}</p> }
    } @else {
      <div class="ib-grid" [class.ib-open]="leadId() !== null">
        <div class="ib-list" role="region" [attr.aria-label]="w.emails">
          <div class="ib-steps" role="group" [attr.aria-label]="w.statusHead">
            <button type="button" class="ib-step" [class.on]="status() === null" [attr.aria-pressed]="status() === null" (click)="pick(null)" data-testid="inbox-step-all">{{ w.all }} <span style="opacity:.7">{{ list()?.counts?.all ?? 0 }}</span></button>
            @for (s of steps; track s[0]) {
              <button type="button" class="ib-step" [class.on]="status() === s[0]" [attr.aria-pressed]="status() === s[0]" (click)="pick(s[0])" [attr.data-testid]="'inbox-step-' + s[0]">{{ s[1] }} <span style="opacity:.7">{{ list()?.counts?.[s[0]] ?? 0 }}</span></button>
            }
          </div>
          <label style="display:flex;align-items:center;gap:10px;font-size:14px;font-weight:700"><span>{{ w.kindLabel }}</span>
            <select class="input" style="height:40px;flex:1;min-width:0;font-size:14px" (change)="pickKind($any($event.target).value)" data-testid="inbox-kind">
              <option value="" [selected]="kind() === null">{{ w.kindAll }}</option>
              @for (k of kinds; track k[0]) { <option [value]="k[0]" [selected]="kind() === k[0]">{{ k[1] }} ({{ list()?.kinds?.[k[0]] ?? 0 }})</option> }
            </select>
          </label>
          <form class="ib-find" role="search" (submit)="find($event)">
            <input class="input" type="search" [value]="typed()" (input)="typed.set($any($event.target).value)" [attr.aria-label]="w.find" [placeholder]="w.findPlaceholder" maxlength="100" data-testid="inbox-find" />
            <button class="btn btn-soft" style="height:44px;flex:none" data-testid="inbox-find-go">{{ w.findButton }}</button>
            @if (asked()) { <button type="button" class="btn btn-soft" style="height:44px;flex:none" (click)="clear()" data-testid="inbox-find-clear">{{ w.clear }}</button> }
          </form>
          @if (failed()) {
            <div class="empty" data-testid="inbox-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (list(); as page) {
            <ul class="ib-rows" data-testid="inbox-list">
              @for (l of page.leads; track l.id) {
                <li><a class="ib-row" [routerLink]="[]" [queryParams]="{ lead: l.id }" queryParamsHandling="merge" [class.unread]="!l.read" [class.on]="l.id === leadId()"
                    [attr.aria-current]="l.id === leadId() ? 'true' : null" [attr.data-testid]="'inbox-row-' + l.id">
                  <span class="ib-row-top"><span class="ib-from">@if (!l.read) {<span class="ib-dot" aria-hidden="true"></span><span class="sr-only">{{ w.unread }}: </span>}{{ from(l) }}</span><span class="ib-when">{{ ago(l.at) }}</span></span>
                  <span class="ib-row-title">@if (l.kind && l.kind !== 'general') {<span class="tag" style="margin-right:6px;font-size:11px;background:var(--panel2)" [attr.data-testid]="'inbox-tag-' + l.id">{{ tag(l.kind) }}</span>}{{ l.title }}@if (l.stock_ref) {<span>&nbsp;· {{ w.stock(l.stock_ref) }}</span>}</span>
                  <span class="ib-preview">{{ preview(l) }}</span>
                  <span class="ib-pill" [attr.data-s]="l.status">{{ stepName(l.status) }}</span>
                </a></li>
              } @empty {
                <li class="muted ib-none" data-testid="inbox-none">{{ asked() ? w.noneFound : status() ? w.noneStatus(stepName(status()!)) : kind() ? w.noneKind(kindName(kind()!)) : w.none }}</li>
              }
            </ul>
            @if (page.more) { <button type="button" class="btn btn-soft" style="align-self:center" [disabled]="loadingMore()" (click)="load(true)" data-testid="inbox-more">{{ w.more }}</button> }
          } @else {
            <p class="muted" data-testid="inbox-loading">{{ w.loading }}</p>
          }
        </div>

        <div class="ib-lead" role="region" [attr.aria-label]="w.title">
          @if (leadId() === null) {
            <p class="muted" style="margin:0" data-testid="inbox-pick">{{ w.pick }}</p>
          } @else if (leadFailed(); as e) {
            <a class="ib-back blue" [routerLink]="[]" [queryParams]="{ lead: null }" queryParamsHandling="merge">‹ {{ w.back }}</a>
            <p class="notice bad" style="margin:0" role="alert" data-testid="inbox-lead-failed">{{ e }}</p>
          } @else if (lead(); as l) {
            <article class="ib-mail" [attr.data-testid]="'inbox-lead-' + l.id">
              <a class="ib-back blue" [routerLink]="[]" [queryParams]="{ lead: null }" queryParamsHandling="merge" data-testid="inbox-back">‹ {{ w.back }}</a>
              <header class="ib-mail-head">
                <h3 style="font-size:22px;font-weight:800;letter-spacing:-0.02em;margin:0">{{ from(l) }}</h3>
                @if (l.email) { <span style="font-size:15px;font-weight:600;overflow-wrap:anywhere" data-testid="inbox-email">{{ l.email }}</span> }
                <span class="muted">{{ w.received(when(l.at)) }}</span>
              </header>
              @if (l.listing; as g) {
                <a class="ib-listing" [routerLink]="['/lot', g.id]" data-testid="inbox-listing">
                  @if (g.cover_url) { <img [tbPhoto]="g.cover_url" photoSizes="auto, 96px" alt="" width="96" height="72" loading="lazy" /> }
                  <span><b>{{ g.title }}</b><span class="muted">{{ listingLine(g) }}</span><span class="blue">{{ w.openListing }}</span></span>
                </a>
              } @else {
                <p class="muted" style="margin:0" data-testid="inbox-listing-gone">{{ l.title }} · {{ w.listingGone }}</p>
              }
              @if (l.kind === 'viewing' && l.viewing_at) {
                <div class="ib-message" style="display:flex;flex-direction:column;gap:4px" data-testid="inbox-viewing">
                  <b>{{ w.viewingAsked(viewingWhen(l)) }}</b><span class="muted" style="font-size:14px">{{ w.viewingHint }}</span>
                </div>
              }
              @if (l.kind === 'finance' && l.offer) {
                <!-- the finance offer its listing showed, as it was then (migration 163) -->
                <div class="ib-message" style="display:flex;flex-direction:column;gap:2px" data-testid="inbox-finance"><span class="muted" style="font-size:13px;font-weight:700">{{ w.financeHead }}</span><b>{{ l.offer }}</b></div>
              }
              @if (l.kind === 'trade_in' && l.trade_in) {
                <div class="ib-message" style="display:flex;flex-direction:column;gap:2px" data-testid="inbox-trade">
                  <span class="muted" style="font-size:13px;font-weight:700">{{ w.tradeHead }}</span>@for (t of tradeOf(l); track $index) { <span [style.font-weight]="$first ? 800 : 400">{{ t }}</span> }
                </div>
              }
              @if (l.deleted) {
                <p class="notice" style="margin:0" data-testid="inbox-deleted">{{ w.deleted }}</p>
              } @else if (l.message) {
                <p class="ib-message" data-testid="inbox-message">{{ l.message }}</p>
                @if (l.warning) { <tb-scam-warning [warning]="l.warning" /> }
              }
              @if (l.phone) {
                <span style="font-size:15px" data-testid="inbox-phone">{{ w.phone }}: <a class="blue" style="font-weight:700" [href]="'tel:' + tel(l.phone)">{{ l.phone }}</a></span>
              }
              @if (l.replied_at) { <span class="muted" style="font-size:13px" data-testid="inbox-replied">{{ w.replied }}</span> }
              @if (l.kind === 'chat' && l.chat) {
                <div class="ib-actions"><a class="btn btn-dark" style="height:46px" routerLink="/dealer/chat" [queryParams]="{ c: l.chat }" data-testid="inbox-chat">{{ w.openChat }}</a></div>
                <span class="muted" style="font-size:13px;margin-top:-8px">{{ w.chatHint }}</span>
              }
              @if (reply(); as href) {
                <div class="ib-actions">
                  <a class="btn btn-dark" style="height:46px" [href]="href" data-testid="inbox-reply">{{ w.reply }}</a>
                  <button type="button" class="btn btn-soft" style="height:46px;background:#FFFFFF" (click)="copy()" data-testid="inbox-copy">{{ copied() ? w.copied : w.copy }}</button>
                </div>
                <span class="muted" style="font-size:13px;margin-top:-8px">{{ w.replyHint }}</span>
              }
              <div class="ib-up" role="group" [attr.aria-label]="w.statusHead">
                <b>{{ w.statusHead }}</b>
                <div class="seg">
                  @for (s of steps; track s[0]) {
                    <button type="button" [class.on]="l.status === s[0]" [attr.aria-pressed]="l.status === s[0]" [disabled]="busy()" (click)="setStatus(s[0])" [attr.data-testid]="'lead-step-' + s[0]">{{ s[1] }}</button>
                  }
                </div>
              </div>
              <form class="ib-note" (submit)="saveNote($event)">
                <label for="ib-note-text"><b>{{ w.note }}</b><span class="muted">&nbsp; {{ w.noteHint }}</span></label>
                <textarea id="ib-note-text" class="input" maxlength="1000" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="lead-note"></textarea>
                <button class="btn btn-soft" style="background:#FFFFFF;align-self:flex-start;height:42px" [disabled]="busy() || !noteChanged()" data-testid="lead-note-save">{{ w.saveNote }}</button>
              </form>
              @if (said(); as s) { <span class="notice" [class.ok]="s.ok" [class.bad]="!s.ok" role="status" data-testid="lead-said">{{ s.text }}</span> }
              @if (l.others.length) {
                <div class="ib-others" data-testid="inbox-others">
                  <b>{{ w.others }}</b>
                  <ul>
                    @for (o of l.others; track o.id) {
                      <li><a class="blue" [routerLink]="[]" [queryParams]="{ lead: o.id }" queryParamsHandling="merge" [attr.aria-label]="o.title + ', ' + when(o.at)">{{ o.title }}</a><span class="muted">&nbsp; {{ when(o.at) }} · {{ o.kind && o.kind !== 'general' ? tag(o.kind) + ' · ' : '' }}{{ stepName(o.status) }}</span></li>
                    }
                  </ul>
                </div>
              }
            </article>
          } @else {
            <p class="muted" style="margin:0" data-testid="inbox-lead-loading">{{ w.loading }}</p>
          }
        </div>
      </div>
      <p class="muted" style="margin:0;font-size:14px">{{ w.keep }} <a class="blue" href="/api/dealer/inbox.csv" data-testid="inbox-csv">{{ w.download }}</a></p>
    }
  `,
})
export class DealerInboxPage {
  private readonly api = inject(Api);
  private readonly data = inject(DealerData, { optional: true });
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  readonly w = INBOX_PAGE;
  readonly steps = LEAD_STATUS;
  readonly kinds = INBOX_KINDS;
  readonly from = leadFrom;
  readonly stepName = leadStatusName;
  readonly ago = ago;
  readonly when = dateTime;

  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly tab = computed(() => tabOf(this.params()));
  readonly leadId = computed(() => leadOf(this.params()));

  readonly status = signal<LeadStatus | null>(null);
  /** what they're about: emails, viewing requests, trade-ins (migration 79) or finance (migration 163), or everything */
  readonly kind = signal<InboxKind | null>(null);
  /** what's typed in the search box, and what was searched for */
  readonly typed = signal('');
  readonly asked = signal('');
  readonly list = signal<InboxList | null>(null);
  readonly failed = signal(false);
  readonly loadingMore = signal(false);
  readonly lead = signal<LeadView | null>(null);
  readonly leadFailed = signal<string | null>(null);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly note = signal('');
  readonly copied = signal(false);
  readonly questions = signal<SellerQuestion[] | null>(null);
  readonly reply = computed(() => { const l = this.lead(); return l && !l.deleted ? leadReplyHref(l) : null; });
  readonly noteChanged = computed(() => (this.lead()?.note ?? '') !== this.note().trim());
  private asking = 0;

  constructor() {
    afterNextRender(() => {
      void this.load();
      // the email (or the questions) in the address, and again whenever it changes
      this.route.queryParamMap.pipe(distinctUntilChanged((a, b) => tabOf(a) === tabOf(b) && leadOf(a) === leadOf(b)), takeUntilDestroyed(this.destroy))
        .subscribe((m) => {
          const id = leadOf(m);
          if (tabOf(m) === 'questions') void this.loadQuestions();
          if (id) void this.open(id);
          else this.lead.set(null);
        });
    });
  }

  /** The emails, newest first: where they're up to (or all) and what was searched for; more adds the next 30. */
  async load(more = false): Promise<void> {
    const mine = ++this.asking;
    const page = this.list();
    const params: Record<string, string> = {};
    const status = this.status();
    if (status) params['status'] = status;
    const kind = this.kind();
    if (kind) params['kind'] = kind;
    if (this.asked()) params['q'] = this.asked();
    if (more && page?.leads.length) params['before'] = String(page.leads[page.leads.length - 1].id);
    if (more) this.loadingMore.set(true);
    else this.failed.set(false);
    try {
      const next = await firstValueFrom(this.api.get<InboxList>('/api/dealer/inbox', params));
      if (mine !== this.asking) return;
      this.list.set(more && page ? { ...next, leads: [...page.leads, ...next.leads] } : next);
    } catch {
      if (mine === this.asking && !more) this.failed.set(true);
    } finally {
      if (more) this.loadingMore.set(false);
    }
  }

  pick(s: LeadStatus | null): void {
    if (this.status() === s) return;
    this.status.set(s);
    void this.load();
  }

  pickKind(k: string): void {
    const next = (INBOX_KINDS.find(([x]) => x === k)?.[0] ?? null) as InboxKind | null;
    if (this.kind() === next) return;
    this.kind.set(next);
    void this.load();
  }

  tag(k: InboxKind): string { return LEAD_KIND_TAG[k] ?? ''; }
  tel(phone: string): string { return phoneTel(phone); }
  kindName(k: InboxKind): string { return INBOX_KINDS.find(([x]) => x === k)?.[1] ?? ''; }
  viewingWhen(l: Pick<InboxLead, 'viewing_at' | 'viewing_state'>): string { return l.viewing_at ? enquiryWhen(l.viewing_at, l.viewing_state) : ''; }
  tradeOf(l: Pick<InboxLead, 'trade_in'>): string[] { return tradeLines(l.trade_in); }

  /** A row's second line: a viewing's time, what's to be traded in or (without a word of their own) the finance offer they
   *  asked about, then the start of their words. */
  preview(l: InboxLead): string {
    if (l.deleted) return this.w.deleted;
    const head = l.kind === 'viewing' ? this.viewingWhen(l) : l.kind === 'trade_in' ? this.w.tradeShort(l.trade_in) : l.kind === 'finance' && !l.preview ? l.offer ?? '' : '';
    return [head, l.preview].filter(Boolean).join(' · ');
  }

  find(e: Event): void {
    e.preventDefault();
    this.asked.set(this.typed().trim());
    void this.load();
  }

  clear(): void {
    this.typed.set('');
    this.asked.set('');
    void this.load();
  }

  /** One email in full (the API marks it read). */
  async open(id: number): Promise<void> {
    this.said.set(null);
    this.copied.set(false);
    this.leadFailed.set(null);
    if (this.lead()?.id !== id) this.lead.set(null);
    try {
      const l = await firstValueFrom(this.api.get<LeadView>(`/api/dealer/inbox/${id}`));
      if (this.leadId() !== id) return;
      this.lead.set(l);
      this.note.set(l.note ?? '');
      this.patch(l);
    } catch (e) {
      if (this.leadId() === id) this.leadFailed.set(errorText(e));
    }
  }

  setStatus(s: LeadStatus): Promise<void> {
    const l = this.lead();
    if (!l || l.status === s) return Promise.resolve();
    return this.save({ status: s }, this.w.marked(leadStatusName(s)));
  }

  saveNote(e: Event): Promise<void> {
    e.preventDefault();
    return this.save({ note: this.note().trim() }, this.w.noteSaved);
  }

  private async save(body: { status?: LeadStatus; note?: string }, ok: string): Promise<void> {
    const l = this.lead();
    if (!l || this.busy()) return;
    this.busy.set(true);
    this.said.set(null);
    try {
      const v = await firstValueFrom(this.api.post<LeadView>(`/api/dealer/inbox/${l.id}`, body));
      this.lead.set(v);
      this.note.set(v.note ?? '');
      this.patch(v, l.status);
      this.said.set({ ok: true, text: ok });
      if (body.status) void this.data?.loadInbox();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e) });
    } finally {
      this.busy.set(false);
    }
  }

  /** The list as the email now is: read, where it's up to, and the counts (it stays in view until the next search). */
  private patch(v: LeadView, was?: LeadStatus): void {
    const page = this.list();
    if (!page) return;
    const counts = { ...page.counts };
    if (was && was !== v.status) {
      counts[was] = Math.max(0, (counts[was] ?? 0) - 1);
      counts[v.status] = (counts[v.status] ?? 0) + 1;
    }
    this.list.set({ ...page, counts, leads: page.leads.map((x) => (x.id === v.id ? { ...x, status: v.status, read: true, noted: v.noted } : x)) });
  }

  async copy(): Promise<void> {
    const email = this.lead()?.email;
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  /** The questions on the business's listings (the seller's questions), and the menu's number again. */
  async loadQuestions(): Promise<void> {
    try {
      const r = await firstValueFrom(this.api.get<{ questions: SellerQuestion[] }>('/api/dealer/questions'));
      this.questions.set(r.questions ?? []);
    } catch {
      this.questions.set([]);
    }
    const page = this.list();
    if (page) this.list.set({ ...page, questions: (this.questions() ?? []).filter((q) => q.status === 'open').length });
    void this.data?.loadInbox();
  }

  /** The listing's line under its title: its stock number and price. */
  listingLine(g: NonNullable<LeadView['listing']>): string {
    const price = g.price == null || g.price === '' ? null : money(Number(g.price));
    return [g.stock_ref ? this.w.stock(g.stock_ref) : null, price].filter(Boolean).join(' · ');
  }
}
