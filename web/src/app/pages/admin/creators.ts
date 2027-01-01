import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { formatAbn } from '@/lib/abn';
import { creatorLink, lineLabel, monthKey, monthLabel, payByLabel, prevMonth, sitePath, STATUS_WORDS } from '@/lib/creators';
import { money } from '@/lib/format';
import { CREATORS_PAGE, staffDay } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Site } from '../../core/site';
import { Staff, saidNote, staffData } from '../../core/staff';
import { CreatorForm, type StaffCreator } from '../../shared/creator-form';
import { StaffAction } from '../../shared/staff-action';
import { Shown } from '../../shared/shown';
import { StaffState } from '../../shared/staff-state';

interface CreatorDue {
  creator_id: string; code: string; name: string; email: string | null; abn: string | null; gst_registered: boolean; lines: number;
  amount: number; gst: number; withheld: number; to_pay: number; below_minimum: boolean; through_month: string;
}
interface CreatorStats { creator_id: string; joined: number; joined_30d: number; pending: number; unpaid: number; paid: number; last_joined: string | null }
interface CreatorsData { creators: StaffCreator[]; due: CreatorDue[]; overview: CreatorStats[]; settings: { min_payout?: number } }
interface CreatorMember { id: number; member_id: string; via: string; reason: string | null; created_at: string; first_name: string | null; last_name: string | null; email: string | null }
interface CreatorLine { id: number; kind: string; title: string | null; note: string | null; status: string; month: string | null; base: number; rate: number; amount: number; gst: number }
interface CreatorPayment { number: string; paid_at: string; amount: number; withheld: number; paid: number; ref: string }
interface CreatorDetail { creator: StaffCreator; stats: CreatorStats | null; members: CreatorMember[]; lines: CreatorLine[]; payments: CreatorPayment[]; months: string[] }

/** Something in their numbers to show: money only once any has been earned. */
const anyMoney = (s: CreatorStats | null | undefined) => !!s && (Number(s.pending) > 0 || Number(s.unpaid) > 0 || Number(s.paid) > 0);

/**
 * One creator, opened from the list (?c=<id> = GET /api/admin/creators/{id}): their link to copy (and to one listing),
 * their details, ending or reinstating their agreement, counting a member for them, the members counted (staff only;
 * taking one off), and anything paid or earned from before.
 */
@Component({
  selector: 'tb-creator-panel',
  host: { style: 'display:contents' },
  imports: [RouterLink, CreatorForm, StaffAction, StaffState, Shown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:16px;border-color:var(--blue)" data-testid="creator-detail">
      <tb-staff-state [loading]="!one.data()" [failed]="one.failed()" (again)="one.load()" />
      @if (one.data(); as d) {
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
          <h2 style="font-size:24px;font-weight:800">{{ d.creator.name }}&nbsp;<span class="muted" style="font-weight:600">/c/{{ d.creator.code }}</span></h2>
          <a class="blue" routerLink="/admin/creators">{{ w.close }}</a>
        </div>
        @if (d.creator.status !== 'active') { <div class="notice bad" data-testid="creator-ended">{{ w.endedNotice(day(d.creator.ended_at), d.creator.ended_reason) }}</div> }
        @if (notice(); as n) { <div class="notice ok" role="status" data-testid="creator-notice">{{ n }}</div> }
        <span class="muted">{{ w.counted(d.stats?.joined || 0) }}{{ money3(d.stats) }}{{ d.creator.user_id ? w.linked : w.notLinked }}</span>

        <div class="soft" style="gap:12px;min-width:0">
          <b style="font-size:18px">{{ w.link.title }}</b>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;min-width:0">
            <code style="font-size:15px;font-weight:700;background:var(--panel);padding:8px 10px;border-radius:10px;overflow-wrap:anywhere;min-width:0" data-testid="creator-link">{{ link(d.creator.code) }}</code>
            <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="copy(link(d.creator.code))">{{ copied() === link(d.creator.code) ? w.link.copied : w.link.copy }}</button>
          </div>
          <label class="field"><span>{{ w.link.one }}</span>
            <input class="input" [value]="pageAsked()" (input)="pageAsked.set($any($event.target).value)" [placeholder]="w.link.paste(host())" data-testid="creator-page" />
          </label>
          @if (pageAsked().trim()) {
            @if (onePath(); as p) {
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;min-width:0">
                <code style="font-size:15px;font-weight:700;background:var(--panel);padding:8px 10px;border-radius:10px;overflow-wrap:anywhere;min-width:0" data-testid="creator-one-link">{{ link(d.creator.code, p) }}</code>
                <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="copy(link(d.creator.code, p))">{{ copied() === link(d.creator.code, p) ? w.link.copied : w.link.copy }}</button>
              </div>
            } @else { <span class="errmsg">{{ w.link.notOurs }}</span> }
          }
        </div>

        <!-- one form per creator, so opening another starts from them -->
        @for (c of [d.creator]; track c.id) { <tb-creator-form [creator]="c" (saved)="changed()" /> }

        <span class="pill-row">
          @if (staff.can('creator-end') && d.creator.status === 'active') {
            <tb-staff-action action="creator-end" [payload]="{ creatorId: d.creator.id }" [label]="w.end" tone="bad" [field]="{ name: 'reason', placeholder: w.endWhy }" testid="creator-end" (done)="did(w.endedNow)" />
          } @else if (staff.can('creator-reinstate')) {
            <tb-staff-action action="creator-reinstate" [payload]="{ creatorId: d.creator.id }" [label]="w.reinstate" [confirmText]="w.reinstateConfirm" testid="creator-reinstate" (done)="did(w.reinstated)" />
          }
        </span>

        <div style="display:flex;flex-direction:column;gap:8px" data-testid="creator-attach">
          <b>{{ w.attach }}</b>
          <div class="grid2">
            <label class="field"><span>{{ w.attachEmail }}</span><input class="input" type="email" [value]="attachEmail()" (input)="attachEmail.set($any($event.target).value)" data-testid="creator-attach-email" /></label>
            <label class="field"><span>{{ w.attachWhy }}</span><input class="input" [value]="attachWhy()" (input)="attachWhy.set($any($event.target).value)" [placeholder]="w.attachWhyPlaceholder" data-testid="creator-attach-why" /></label>
          </div>
          <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            <button type="button" class="btn btn-soft" style="height:40px" [disabled]="attaching()" (click)="attach(d.creator.id)" data-testid="creator-attach-go">{{ attaching() ? '…' : w.attachGo }}</button>
            @if (attachSaid(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status" data-testid="creator-attach-said">{{ s.text }}</span> }
          </span>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px" data-testid="creator-members">
          <b>{{ w.members(d.stats?.joined || d.members.length) }}</b>
          <span class="hint">{{ w.membersHint }}</span>
          @for (m of d.members; track m.id) {
            <div class="vw-row" [attr.data-testid]="'creator-member-' + m.member_id">
              <span>{{ name(m) }}&nbsp;<span class="muted"><tb-shown [value]="m.email" [about]="m.member_id" what="email" page="creators" /></span><br /><span class="muted">{{ w.joinedBy(day(m.created_at), m.via, m.reason) }}</span></span>
              <tb-staff-action action="creator-detach" [payload]="{ member: m.member_id, creatorId: d.creator.id }" [label]="w.takeOff" tone="bad" [field]="{ name: 'reason', placeholder: w.takeOffWhy }" [testid]="'creator-detach-' + m.member_id" (done)="did(w.takenOff)" />
            </div>
          }
          @if (!d.members.length) { <span class="muted">{{ w.nobody }}</span> }
        </div>

        @if (d.payments.length) {
          <div style="display:flex;flex-direction:column;gap:6px">
            <b>{{ w.payments }}</b>
            @for (p of d.payments; track p.number) { <span class="muted">{{ w.payment(p.number, day(p.paid_at), cents(p.paid), +p.withheld ? cents(p.withheld) : null, p.ref) }}</span> }
          </div>
        }
        @if (d.lines.length) {
          <div style="display:flex;flex-direction:column;gap:6px">
            <b>{{ w.lines }}</b>
            @for (l of d.lines; track l.id) {
              <div class="vw-row">
                <span>{{ label(l) }}<br /><span class="muted">{{ status(l.status) }}{{ l.month ? ' · ' + month(l.month) : '' }}</span></span>
                <b>{{ cents(+l.amount + +l.gst) }}</b>
              </div>
            }
          </div>
        }
      }
    </div>
  `,
})
export class CreatorPanel {
  private readonly api = inject(Api);
  /** what their roles include (migration 128): looking after creators is sales', paying them finance's */
  readonly staff = inject(Staff);
  private readonly site = inject(Site);
  readonly w = CREATORS_PAGE;
  readonly id = input.required<string>();
  /** something changed: the list's numbers too */
  readonly changedOut = output<void>({ alias: 'changed' });
  readonly one = staffData(() => firstValueFrom(this.api.get<CreatorDetail>(`/api/admin/creators/${encodeURIComponent(this.id())}`)));
  readonly notice = signal<string | null>(null);
  readonly pageAsked = signal('');
  readonly copied = signal('');
  readonly attachEmail = signal('');
  readonly attachWhy = signal('');
  readonly attaching = signal(false);
  readonly attachSaid = signal<{ ok: boolean; text: string } | null>(null);
  readonly day = staffDay;
  readonly month = monthLabel;
  readonly label = lineLabel;
  readonly onePath = computed(() => sitePath(this.pageAsked(), this.origin()));

  constructor() {
    effect(() => { this.id(); void this.one.load(); });
  }

  origin(): string { return this.site.config.publicOrigin || (typeof location !== 'undefined' ? location.origin : ''); }
  host(): string { return this.origin().replace(/^https?:\/\//, '').replace(/\/$/, ''); }
  link(code: string, to?: string | null): string { return creatorLink(this.origin(), code, to); }
  cents(n: number): string { return money(n, true); }
  status(s: string): string { return STATUS_WORDS[s] || s; }
  name(m: CreatorMember): string { return [m.first_name, m.last_name].filter(Boolean).join(' ') || this.w.noName; }
  money3(s: CreatorStats | null): string { return anyMoney(s) ? this.w.money(money(s!.pending, true), money(s!.unpaid, true), money(s!.paid, true)) : ''; }

  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(text);
      setTimeout(() => this.copied.set(''), 2000);
    } catch {
      // the clipboard isn't available: the link is there to select by hand
    }
  }

  async attach(creatorId: string): Promise<void> {
    this.attaching.set(true);
    this.attachSaid.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/creator-attach', { creatorId, email: this.attachEmail(), reason: this.attachWhy() }));
      this.attachSaid.set({ ok: true, text: this.w.attachDone });
      this.attachEmail.set('');
      this.attachWhy.set('');
      this.changed();
    } catch (e) {
      this.attachSaid.set({ ok: false, text: errorText(e, this.w.form.failed) });
    } finally {
      this.attaching.set(false);
    }
  }

  did(words: string): void {
    this.notice.set(words);
    this.changed();
  }

  changed(): void {
    void this.one.load();
    this.changedOut.emit();
  }
}

/**
 * Creators (/admin/creators = GET /api/admin/creators; migration 42): adding a creator, everyone with how many
 * members are counted for them, one creator's panel (?c=<id>), and anything owed from before to pay. In the
 * marketplace what creators earn isn't set yet, so nothing is earned for now; the page says so.
 */
@Component({
  selector: 'tb-admin-creators',
  imports: [RouterLink, CreatorForm, CreatorPanel, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    <div class="notice" data-testid="creators-earnings">{{ w.earnings }}</div>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="creators-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @for (c of openRow(); track c) { <tb-creator-panel [id]="c" (changed)="page.load()" /> }
    @if (page.data(); as d) {
      @if (d.due.length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="creators-due">
          <h2 style="font-size:22px;font-weight:800">{{ w.due(payBy) }}</h2>
          <p class="hint" style="margin:0">{{ w.dueNote(lastMonthLabel, cents(d.settings.min_payout ?? 50, false)) }}</p>
          @for (x of d.due; track x.creator_id) {
            <div class="vw-row">
              <span><b>{{ x.name }}</b>&nbsp;<span class="muted">{{ w.dueWho(x.code, x.abn ? abn(x.abn) : null, x.gst_registered) }}</span><br />
                <span class="muted">{{ w.dueLine(x.lines, cents(x.amount), +x.gst ? cents(x.gst) : null, +x.withheld ? cents(x.withheld) : null) }}</span></span>
              <b>{{ cents(x.to_pay) }}</b>
              @if (x.below_minimum) { <span class="muted">{{ w.underMin }}</span> }
              @else if (staff.can('creator-pay')) { <tb-staff-action action="creator-pay" [payload]="{ creatorId: x.creator_id }" [label]="w.markPaid" tone="blue" [field]="{ name: 'ref', placeholder: w.bankRef }" (done)="after($event, w.paid)" /> }
            </div>
          }
        </div>
      }

      <tb-creator-form (saved)="page.load()" />

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="creators-list">
        <h2 style="font-size:22px;font-weight:800">{{ w.all(active(d), d.creators.length - active(d)) }}</h2>
        @for (x of d.creators; track x.id) {
          <div class="vw-row" [attr.data-testid]="'creator-' + x.code">
            <span>
              <b>{{ x.name }}</b>@if (x.status !== 'active') { <span class="tag" style="margin-left:8px;background:var(--panel)">{{ w.ended }}</span> }&nbsp;<span class="muted">/c/{{ x.code }}{{ x.handle ? ' · ' + x.handle : '' }}{{ x.user_id ? '' : w.noAccount }}</span><br />
              <span class="muted">{{ statsLine(d, x.id) }}</span>
            </span>
            <a class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" [routerLink]="[]" [queryParams]="{ c: x.id }" [attr.data-testid]="'creator-open-' + x.code">{{ w.open }}</a>
          </div>
        }
        @if (!d.creators.length) { <span class="muted">{{ w.none }}</span> }
      </div>
    }
  `,
})
export class AdminCreatorsPage {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  private readonly route = inject(ActivatedRoute);
  readonly w = CREATORS_PAGE;
  readonly page = staffData(() => firstValueFrom(this.api.get<CreatorsData>('/api/admin/creators')));
  /** the creator opened (?c=<id>) */
  private readonly asked = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('c'))), { initialValue: null });
  readonly openRow = computed(() => { const c = this.asked(); return c && /^[0-9a-f-]{36}$/i.test(c) ? [c] : []; });
  readonly notice = signal<string | null>(null);
  private readonly lastMonth = prevMonth(monthKey(new Date()));
  readonly payBy = payByLabel(this.lastMonth);
  readonly lastMonthLabel = monthLabel(this.lastMonth);
  readonly abn = formatAbn;

  constructor() {
    privatePage(`${CREATORS_PAGE.title} · Admin`);
    void this.page.load();
  }

  cents(n: number, withCents = true): string { return money(n, withCents); }
  active(d: CreatorsData): number { return d.creators.filter((x) => x.status === 'active').length; }

  statsLine(d: CreatorsData, id: string): string {
    const s = d.overview.find((o) => o.creator_id === id);
    return `${this.w.joined(s?.joined || 0, s?.joined_30d || 0)}${anyMoney(s) ? this.w.money(money(s!.pending), money(s!.unpaid), money(s!.paid)) : ''}`;
  }

  after(answer: unknown, words: string): void {
    this.notice.set(saidNote(answer) ?? words);
    void this.page.load();
  }
}
