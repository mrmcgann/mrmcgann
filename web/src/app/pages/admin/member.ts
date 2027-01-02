import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import type { LocksData } from '@/lib/alarmWords';
import { dateTime, money } from '@/lib/format';
import { PRICE_WAYS } from '@/lib/priceWays';
import { MEMBERS_PAGE } from '@/lib/staffWords';
import { CASHOUT_WORDS, LINK_KINDS, MEMBER_PAGE, PATTERN_KINDS, patternLabel, patternLine, riskLine, type CashoutRisk, type LinkKind, type PatternKind } from '@/lib/patternWords';
import { RISK_PAGE, cardRating, cardRatingLook, riskReasonLine, type MemberRisk, type RiskReason } from '@/lib/riskWords';
import { NOTES_WORDS, type MemberNote } from '@/lib/noteWords';
import { cardLine, type SavedCard } from '@/lib/savedCards';
import { SCAM_STAFF, scamSignsLine } from '@/lib/scamWords';
import { AUTOPAY_STAFF, chargeLine, staffAutoPayLine, type StaffAutoPay } from '@/lib/autopay';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Staff, saidNote, staffData } from '../../core/staff';
import { RiskChip } from '../../shared/risk-chip';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import { Shown } from '../../shared/shown';
import { LostEmail, type AccountLift } from './lost-email';
import { LOOKS, staffHas } from '@/lib/staffRoles';
import { MemberLocks } from './member-locks';
import { MemberNotes } from './member-notes';
import { FeeRefunds, type FeeRefundsData } from '../../shared/fee-refunds';
import { PRICE_TESTS_PAGE, brisbaneDayOf, type PriceTestState } from '@/lib/priceTests';
import { priceDay } from '@/lib/staffWords';

/** Once somebody on the team looked at them (admin_staff_looks(), migration 182). */
export interface StaffLook { at: string; who: string | null; kind: string; page: string; what: string | null }
type Someone = { id: string; name: string | null; member_name: string | null } | null;
/** admin_member() (migration 99): a member's history for our team. */
export interface StaffMemberHistory {
  profile: {
    id: string; first_name: string | null; last_name: string | null; email: string | null; mobile: string | null; mobile_verified: boolean; member_name: string | null;
    membership: string | null; company_name: string | null; abn: string | null; suburb: string | null; state: string | null; created_at: string; authenticated_at: string | null;
    role: string; suspended: boolean; suspended_reason: string | null; suspended_at: string | null; deleted_at: string | null; balance: number; banned: boolean;
  };
  links: { id: string; name: string | null; member_name: string | null; kinds: string[]; since: string; suspended: boolean; deleted: boolean }[];
  patterns: { id: number; kind: string; status: 'open' | 'cleared'; as: 'member' | 'other'; member: Someone; other: Someone; facts: Record<string, unknown>;
    opened_at: string; evidence_at: string; cleared_at: string | null; cleared_by: string | null; cleared_note: string | null }[];
  listings: { id: number; title: string; status: string; method: string; created_at: string; ends_at: string | null; bids: number | null; price: number | null }[];
  bids: { lot: number; title: string; status: string; bid: number | null; at: string; removed: boolean; won: boolean; seller: Someone }[];
  purchases: { id: string; ref: string | null; lot: number; title: string; price: number; status: string; created_at: string }[];
  sales: { id: string; ref: string | null; lot: number; title: string; price: number; status: string; created_at: string }[];
  topups: { id: number; amount: number; method: string; status: string; at: string; card_brand: string | null; card_last4: string | null; card_country: string | null }[];
  cashouts: { id: number; amount: number; payout: number; status: string; at: string; paid_at: string | null; held_at: string | null; held_reason: string | null;
    account_name: string | null; account_end: string | null; risks: CashoutRisk[] }[];
  reports: { id: string; lot: number | null; title: string | null; type: string; status: string; at: string; by_them: boolean }[];
  /** messages of theirs that read like a known scam (migration 186: admin_member_warnings()) */
  warnings?: { id: number; source: string; at: string; signs: string[]; lot: number | null; title: string | null; to: { id: string; name: string | null }; state: 'fine' | 'reported' | null; shown: boolean; words: string | null }[];
  disputes: { id: number; lot: number; reason: string; status: string; outcome: string | null; as: 'buyer' | 'seller'; at: string }[];
  feedback: { positive: number; neutral: number; negative: number };
  audit: { action: string; outcome: string; at: string; by: string | null }[];
  /** their risk, worked out as the page opens (migration 100: admin_member_risk()) */
  risk?: MemberRisk | null;
  /** our team's notes about them, pinned first (migration 129: admin_member_notes()) */
  notes?: MemberNote[];
  /** their card payments to us, top-ups included, each with its card and Stripe's rating (migration 130: admin_member_cards()) */
  cards?: StaffCardPayment[];
  /** card payments to us Stripe blocked as too risky, with the card tried (migration 147: admin_member_card_blocks()) */
  card_blocks?: StaffCardBlock[];
  /** the cards they've saved to pay with (migration 132: admin_member_saved_cards(), never Stripe's ids) */
  saved?: (SavedCard & { country: string | null })[];
  /** their AutoPay (migration 133: admin_member_autopay()) */
  autopay?: StaffAutoPay | null;
  /** who on the team has looked at them (owners and trust & safety are given it: migration 182) */
  looks?: StaffLook[];
  /** their account on its way to another email address, or their second steps coming off (migration 181) */
  lift?: AccountLift | null;
  /** each time they've told us a change to their account wasn't them, and whether it's locked now (migration 184: admin_account_locks()) */
  locks?: LocksData | null;
  /** the fees we took from them, what's left of each, and the refunds (migration 142: admin_fees()) */
  fee_refunds?: FeeRefundsData | null;
  /** the price tests they saw or were told of, and those planned or running they're in (migration 145: admin_member_price_tests()) */
  price_tests?: { id: number; name: string; state: PriceTestState; starts_on: string; ends_on: string; grp: string | null; seen: string | null; told: boolean }[];
}

/** A card payment to us on a member's page (admin_member_cards()). */
export interface StaffCardPayment {
  kind: 'topup' | 'listing_fee' | 'store' | 'billing'; id: number; amount: number; at: string; what: string | null; lot: number | null;
  brand: string | null; last4: string | null; country: string | null; risk: string | null; score: number | null;
}

/** A card payment to us Stripe blocked as too risky, on a member's page (admin_member_card_blocks(), migration 147). */
export interface StaffCardBlock {
  id: number; kind: 'topup' | 'listing_fee' | 'store' | 'billing' | 'other'; amount: number; currency: string; at: string; what: string | null; lot: number | null;
  brand: string | null; last4: string | null; country: string | null; reason: string; risk: string | null; score: number | null;
}

const fullName = (p: { first_name: string | null; last_name: string | null }) => `${p.first_name || ''} ${p.last_name || ''}`.trim() || MEMBER_PAGE.title;
const someone = (s: Someone) => (s ? s.name || s.member_name || MEMBER_PAGE.title : MEMBER_PAGE.title);
const BIDDING: string[] = ['linked_bidder', 'bid_circle', 'bid_shield'];

/**
 * A member's history for our team (/admin/users/:id = GET /api/admin/members/{id}, admin_member(); migration 99): who
 * they are, who they're linked to and how (never the details themselves), the patterns the database found about them or
 * with them, and the latest of their listings, bids, purchases, sales, top-ups (a card by its brand and last four),
 * cash-outs, reports and dispute reports, with what our team has done. A pattern of theirs is dealt with here: "Looks
 * fine", saying what was checked, or a bidder's bids taken off the seller's live auctions; one about someone else opens
 * that member. Opened from the queue as ?pattern=<id>, that one is picked out. Their risk comes first (migration 100):
 * the score, each reason with its points, how it's worked out, and "Looks fine" while it's elevated or high. Our
 * team's notes about them come next (migration 129: member-notes.ts), and the pinned ones show at the very top. Their
 * card payments to us (migration 130) follow their top-ups: what each paid for, the card, and Stripe's rating, elevated
 * and highest in red; the card payments Stripe blocked as too risky (migration 147), each with what it was for, the card
 * tried and why, in red; then the cards they've saved (migration 132), each by its brand, last four digits and expiry.
 */
@Component({
  selector: 'tb-admin-member',
  imports: [RouterLink, RiskChip, StaffAction, StaffState, MemberNotes, MemberLocks, FeeRefunds, Shown, LostEmail],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .mh-head { display: flex; flex-direction: column; gap: 10px; }
    .mh-pattern { display: flex; flex-direction: column; gap: 6px; padding: 14px; border-radius: 14px; border: 2px solid var(--line, #e6e6ef); }
    .mh-pattern.picked { border-color: var(--ink, #14141f); }
    .mh-pattern.open { background: var(--panel, #f6f6fb); }
    .mh-links { display: flex; flex-direction: column; gap: 8px; }
    .mh-chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; background: var(--sky); font-size: 13px; font-weight: 700; }
  `,
  template: `
    <tb-staff-state [loading]="!one.data() && !missing()" [failed]="one.failed() && !missing()" (again)="one.load()" />
    @if (missing()) { <div class="empty" data-testid="admin-member-missing"><b>{{ w.notFound }}</b><a class="btn btn-dark" routerLink="/admin/users">{{ w.back }}</a></div> }
    @if (one.data(); as d) {
      <div class="mh-head">
        <span class="muted"><a class="blue" routerLink="/admin/users">{{ w.back }}</a></span>
        <h1 class="d2" style="font-size:40px" data-testid="admin-member-name">{{ name(d.profile) }}</h1>
        <span class="pill-row">
          @if (d.profile.role === 'admin') { <span class="tag" style="background:var(--sky)">{{ m.admin }}</span> }
          @if (d.profile.membership === 'business') { <span class="tag" style="background:var(--sun)">{{ w.business(d.profile.company_name) }}</span> }
          @if (d.profile.deleted_at) { <span class="tag" style="background:var(--panel)">{{ w.deleted }}</span> }
          @if (d.profile.suspended && !d.profile.deleted_at) { <span class="tag" style="background:var(--berry)" data-testid="admin-member-closed">{{ w.closed(d.profile.suspended_reason) }}</span> }
        </span>
        <span class="muted"><tb-shown [value]="d.profile.email" [about]="d.profile.id" what="email" />&nbsp;·&nbsp;@if (d.profile.mobile) {<tb-shown [value]="d.profile.mobile" [about]="d.profile.id" what="mobile" />{{ d.profile.mobile_verified ? '' : ' ' + w.notChecked }}} @else {{{ w.noMobile }}}@if (!d.profile.deleted_at) {&nbsp;·&nbsp;<tb-shown [value]="where(d)" [about]="d.profile.id" what="address" />} · {{ w.memberName(d.profile.member_name) }}</span>
        <span class="muted">{{ w.joined(when(d.profile.created_at)) }} · {{ w.authenticated(d.profile.authenticated_at ? when(d.profile.authenticated_at) : null) }}
          · {{ w.balance(money(d.profile.balance, true)) }} · {{ w.feedback(d.feedback.positive, d.feedback.neutral, d.feedback.negative) }}</span>
        @for (n of pinned(d); track n.id) {
          <div class="notice" style="margin:0" [attr.data-testid]="'pinned-note-' + n.id"><b>{{ nw.pinnedTitle }}:</b>&nbsp;<span style="white-space:pre-wrap">{{ n.text }}</span>
            <br /><span class="muted" style="font-size:14px">{{ nw.byLine(n.by, when(n.at)) }}</span></div>
        }
        @if (d.profile.banned) { <span class="hint" style="margin:0">{{ w.banned }}</span> }
        @if (!d.profile.suspended && staff.can('ban') && (d.profile.role !== 'admin' || staff.roles().includes('owner'))) {
          <span class="pill-row"><tb-staff-action action="ban" [payload]="{ userId: d.profile.id }" [label]="m.ban" [field]="{ name: 'reason', placeholder: m.banWhy }" tone="bad" testid="member-ban" (done)="after($event)" /></span>
        }
      </div>
      @if (notice(); as n) { <div class="notice ok" role="status" data-testid="admin-member-notice">{{ n }}</div> }

      @if (d.risk; as rk) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-member-risk">
          <h2 style="font-size:22px;font-weight:800">{{ rw.title }}</h2>
          <span class="pill-row"><tb-risk-chip [risk]="rk" [always]="true" testid="member-risk-chip" />&nbsp;<span class="muted">{{ rw.score(rk.score) }}</span></span>
          <p class="hint" style="margin:0">{{ rw.lead }}</p>
          @for (x of rk.reasons; track x.key) {
            <span [attr.data-testid]="'risk-reason-' + x.key"><b>{{ rw.points(x.points) }}</b>&nbsp;{{ reason(x) }}@if (x.facts?.at; as at) {<span class="muted"> · {{ when(at) }}</span>}</span>
          } @empty { <span class="muted">{{ rw.none }}</span> }
          @if (rk.high_since) { <span class="muted" data-testid="risk-high-since">{{ rw.highSince(when(rk.high_since)) }}</span> }
          @if (rk.seen; as s) { <span class="muted" data-testid="risk-seen-line">{{ rw.seen(s.by, when(s.at), s.score, s.note) }}</span> }
          @if (rk.level !== 'normal' && staff.can('risk')) {
            <span class="pill-row"><tb-staff-action action="risk" [payload]="{ 'do': 'seen', userId: d.profile.id }" [label]="rw.seenAction" [field]="{ name: 'note', placeholder: rw.seenWhy }"
              tone="soft" testid="risk-seen" (done)="after($event)" /></span>
          }
          <details>
            <summary style="font-weight:700;cursor:pointer">{{ rw.how }}</summary>
            <ul style="margin:8px 0 0;padding-left:18px;display:grid;gap:4px">@for (l of rw.howLines; track $index) { <li>{{ l }}</li> }</ul>
          </details>
        </div>
      }

      @if (d.locks; as k) { @if (!d.profile.deleted_at && (k.items.length || staff.can('account-lock'))) { <tb-member-locks [user]="d.profile.id" [of]="k" [picked]="lock()" /> } }

      @if (d.lift || staff.can('account-email')) { <tb-lost-email [userId]="d.profile.id" [lift]="d.lift ?? null" [deleted]="!!d.profile.deleted_at" (changed)="after($event)" /> }

      <tb-member-notes [userId]="d.profile.id" [notes]="d.notes ?? []" [deleted]="!!d.profile.deleted_at" (changed)="after($event)" />

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="admin-member-patterns">
        <h2 style="font-size:22px;font-weight:800">{{ w.patterns }}</h2>
        @for (p of d.patterns; track p.id) {
          <div class="mh-pattern" role="region" [attr.aria-label]="label(p.kind)" [class.open]="p.status === 'open'" [class.picked]="picked() === '' + p.id" [attr.data-testid]="'pattern-' + p.id">
            <b>{{ label(p.kind) }}</b>
            <span class="muted">{{ p.as === 'member' ? w.aboutThem : w.aboutOther(someone(p.member)) }}@if (p.as === 'member' && p.other; as o) { ·
              {{ otherRole(p.kind) }}: <a class="blue" [routerLink]="['/admin/users', o.id]">{{ someone(o) }}</a> }
              @if (p.as === 'other' && p.member; as mm) { · <a class="blue" [routerLink]="['/admin/users', mm.id]" [queryParams]="{ pattern: p.id }">{{ someone(mm) }}</a> }</span>
            <span>{{ line(p.kind, p.facts) }}</span>
            <span class="muted" style="font-size:14px">{{ w.found(when(p.opened_at)) }}@if (p.status === 'open' && p.cleared_at) { · {{ w.reopened }} }</span>
            @if (p.cleared_at) { <span class="muted" style="font-size:14px" data-testid="pattern-cleared">{{ w.cleared(p.cleared_by, when(p.cleared_at), p.cleared_note) }}</span> }
            @if (p.status === 'open' && p.as === 'member' && staff.can('pattern')) {
              <span class="hint" style="margin:0">{{ look(p.kind) }}</span>
              <span class="pill-row">
                <tb-staff-action action="pattern" [payload]="{ 'do': 'clear', patternId: p.id }" [label]="w.clear" [field]="{ name: 'note', placeholder: w.clearWhy }" tone="soft" testid="pattern-clear" (done)="after($event)" />
                @if (bidding(p.kind) && liveBids(p.facts)) {
                  <tb-staff-action action="pattern" [payload]="{ 'do': 'remove-bids', patternId: p.id }" [label]="w.removeBids" [field]="{ name: 'note', placeholder: w.removeWhy }" tone="bad" testid="pattern-remove-bids" (done)="after($event)" />
                }
              </span>
            }
          </div>
        } @empty { <p class="muted" style="margin:0">{{ w.noPatterns }}</p> }
      </div>

      @if (d.warnings?.length) {
        <!-- what they've written that reads like a known scam (migration 186): its words only once somebody's reported one, or there are enough to look at -->
        <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="admin-member-warnings">
          <h2 style="font-size:22px;font-weight:800">{{ scam.title }}</h2>
          <p class="hint" style="margin:0">{{ scam.lead }}</p>
          <ul role="list" style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px">
            @for (x of d.warnings; track x.id) {
              <li style="display:flex;flex-direction:column;gap:4px;min-width:0" [attr.data-testid]="'warning-' + x.id">
                <b>{{ signs(x.signs) }}@if (scam.state[x.state ?? 'none']; as said) {<span class="tag" style="margin-left:8px;height:24px" [style.background]="x.state === 'reported' ? 'var(--sun)' : 'var(--panel)'">{{ said }}</span>}</b>
                <span class="muted" style="font-size:14px">{{ scam.from[x.source] }} · <a class="blue" [routerLink]="['/admin/users', x.to.id]">{{ scam.to(x.to.name || 'a member') }}</a>@if (x.lot) { · <a class="blue" [routerLink]="['/admin/listings', x.lot]">{{ x.title }}</a>} · {{ when(x.at) }}</span>
                @if (!x.shown) { <span class="hint" style="margin:0">{{ scam.hidden }}</span> }
                @else if (x.words) { <blockquote style="margin:0;padding:12px 16px;border-radius:14px;background:var(--panel);white-space:pre-wrap;overflow-wrap:anywhere">{{ x.words }}</blockquote> }
                @else { <span class="hint" style="margin:0">{{ scam.lost }}</span> }
              </li>
            }
          </ul>
        </div>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="admin-member-links">
        <h2 style="font-size:22px;font-weight:800">{{ w.links }}</h2>
        <p class="hint" style="margin:0">{{ w.linksLead }}</p>
        <div class="mh-links">
          @for (l of d.links; track l.id) {
            <span [attr.data-testid]="'link-' + l.id"><a class="blue" [routerLink]="['/admin/users', l.id]"><b>{{ l.name || l.member_name || w.title }}</b></a>{{ l.member_name ? ' (' + l.member_name + ')' : '' }}
              @for (k of l.kinds; track k) { <span class="mh-chip">{{ kind(k) }}</span>&nbsp;}
              <span class="muted">{{ w.linkedSince(when(l.since)) }}</span>
              @if (l.suspended && !l.deleted) { <b style="color:var(--urgent)"> · {{ m.suspended }}</b> }
              @if (l.deleted) { <span class="muted"> · {{ w.deleted }}</span> }</span>
          } @empty { <span class="muted">{{ w.noLinks }}</span> }
        </div>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="admin-member-cashouts">
        <h2 style="font-size:22px;font-weight:800">{{ w.cashouts }}</h2>
        @for (c of d.cashouts; track c.id) {
          <div style="display:flex;flex-direction:column;gap:4px" [attr.data-testid]="'cashout-' + c.id">
            <span><b>{{ money(c.payout, true) }}</b> · {{ w.account(c.account_name, c.account_end) }} · {{ c.status }} · <span class="muted">{{ when(c.at) }}</span></span>
            @if (c.held_at) { <span class="muted">{{ cash.held(when(c.held_at), c.held_reason || '') }}</span> }
            @for (r of c.risks; track r.key) { <span class="hint" style="margin:0">{{ risk(r) }}</span> }
          </div>
        } @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.topups }}</h2>
        @for (t of d.topups; track t.id) {
          <span>{{ money(t.amount, true) }} · {{ t.method === 'card' ? w.card(t.card_brand, t.card_last4) + (t.card_country ? ' (' + t.card_country + ')' : '') : t.method }} · {{ t.status }} · <span class="muted">{{ when(t.at) }}</span></span>
        } @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.cardPayments }}</h2>
        <p class="hint" style="margin:0">{{ w.cardPaymentsLead }}</p>
        @for (p of d.cards ?? []; track p.kind + p.id) {
          <span [attr.data-testid]="'card-payment-' + p.kind + '-' + p.id">{{ money(p.amount, true) }} ·
            @if (p.lot) { <a class="blue" [routerLink]="['/admin/listings', p.lot]">{{ w.paidFor(p.kind, p.what) }}</a> } @else { {{ w.paidFor(p.kind, p.what) }} }
            · {{ w.card(p.brand, p.last4) }}{{ p.country ? ' (' + p.country + ')' : '' }}
            @if (rating(p); as r) { · <b [style.color]="redFlag(p) ? 'var(--urgent)' : null" [attr.data-testid]="'card-rating-' + p.kind + '-' + p.id">{{ r }}</b> }
            · <span class="muted">{{ when(p.at) }}</span></span>
        } @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.cardBlocks }}</h2>
        <p class="hint" style="margin:0">{{ w.cardBlocksLead }}</p>
        @for (b of d.card_blocks ?? []; track b.id) {
          <span [attr.data-testid]="'card-block-' + b.id">{{ money(b.amount, true) }} ·
            @if (b.lot) { <a class="blue" [routerLink]="['/admin/listings', b.lot]">{{ w.paidFor(b.kind, b.what) }}</a> } @else { {{ w.paidFor(b.kind, b.what) }} }
            · {{ w.card(b.brand, b.last4) }}{{ b.country ? ' (' + b.country + ')' : '' }}
            · <b style="color:var(--urgent)" [attr.data-testid]="'card-block-why-' + b.id">{{ w.blockedWhy(b.reason, b.score) }}</b>
            · <span class="muted">{{ when(b.at) }}</span></span>
        } @empty { <span class="muted" data-testid="card-blocks-none">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.savedCards }}</h2>
        <p class="hint" style="margin:0">{{ w.savedCardsLead }}</p>
        @for (c of d.saved ?? []; track c.id) {
          <span [attr.data-testid]="'saved-card-' + c.id">{{ c.name }}{{ c.country ? ' (' + c.country + ')' : '' }} · {{ cardLine(c) }} · <span class="muted">{{ w.savedOn(when(c.added_at ?? ''), c.used_at ? when(c.used_at) : null) }}</span></span>
        } @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ ab.title }}</h2>
        <p class="hint" style="margin:0">{{ ab.lead }}</p>
        <span data-testid="admin-member-autopay">{{ abLine(d.autopay) }}</span>
        @for (c of d.autopay?.charges ?? []; track c.id) { <span class="muted" [attr.data-testid]="'admin-autopay-charge-' + c.id">{{ abCharge(c) }}</span> }
        @if (d.autopay?.on && staff.can('autopay-off')) {
          <span class="pill-row"><tb-staff-action action="autopay-off" [payload]="{ userId: d.profile.id }" [label]="ab.turnOff" [field]="{ name: 'why', placeholder: ab.turnOffWhy }" tone="bad" testid="member-autopay-off" (done)="after($event)" /></span>
        }
        <h2 style="font-size:22px;font-weight:800">{{ pt.memberHead }}</h2>
        <p class="hint" style="margin:0">{{ pt.memberLead }}</p>
        @for (t of d.price_tests ?? []; track t.id) {
          <span [attr.data-testid]="'member-test-' + t.id">
            @if (staff.canOpen('/admin/prices')) { <a class="blue" routerLink="/admin/prices" [queryParams]="{ test: t.id }">{{ t.name }}</a> } @else { {{ t.name }} }
            · {{ pt.memberLine(t.state, t.grp, t.seen ? testDay(t.seen) : null, t.told) }}</span>
        } @empty { <span class="muted">{{ w.none }}</span> }
      </div>

      <tb-fee-refunds [data]="d.fee_refunds" (done)="after($event)" />

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;overflow-x:auto" data-testid="admin-member-trading">
        <h2 style="font-size:22px;font-weight:800">{{ w.bids }}</h2>
        @for (b of d.bids; track $index) {
          <span><a class="blue" [routerLink]="['/admin/listings', b.lot]">{{ b.title }}</a> · {{ b.bid ? money(b.bid) : w.noBid }}
            @if (b.seller) { · <a class="blue" [routerLink]="['/admin/users', b.seller.id]">{{ someone(b.seller) }}</a> }
            @if (b.won) { · <b>{{ w.won }}</b> } @if (b.removed) { · {{ w.removed }} } · <span class="muted">{{ when(b.at) }}</span></span>
        } @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.listings }}</h2>
        @for (l of d.listings; track l.id) {
          <span><a class="blue" [routerLink]="['/admin/listings', l.id]">{{ l.title }}</a> · {{ l.status }} · {{ l.method === 'classified' && !l.price ? onApplication : money(l.price) }} · <span class="muted">{{ when(l.created_at) }}</span></span>
        } @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.purchases }}</h2>
        @for (s of d.purchases; track s.id) { <span>{{ s.ref }} · <a class="blue" [routerLink]="['/admin/listings', s.lot]">{{ s.title }}</a> · {{ money(s.price) }} · {{ s.status }}</span> }
        @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.sales }}</h2>
        @for (s of d.sales; track s.id) { <span>{{ s.ref }} · <a class="blue" [routerLink]="['/admin/listings', s.lot]">{{ s.title }}</a> · {{ money(s.price) }} · {{ s.status }}</span> }
        @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.reports }}</h2>
        @for (r of d.reports; track r.id) { <span>{{ r.by_them ? w.reportBy : w.reportAbout }}: {{ r.type }} · {{ r.title }} · {{ r.status }} · <span class="muted">{{ when(r.at) }}</span></span> }
        @empty { <span class="muted">{{ w.none }}</span> }
        <h2 style="font-size:22px;font-weight:800">{{ w.disputes }}</h2>
        @for (x of d.disputes; track x.id) { <span><a class="blue" routerLink="/admin/disputes" [queryParams]="{ d: x.id }">{{ x.as === 'buyer' ? w.asBuyer : w.asSeller }}</a> · {{ x.status }} · <span class="muted">{{ when(x.at) }}</span></span> }
        @empty { <span class="muted">{{ w.none }}</span> }
        <p class="hint" style="margin:0">{{ w.latest }}</p>
      </div>

      @if (seesLooks()) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:8px" data-testid="admin-member-looks">
          <h2 style="font-size:22px;font-weight:800">{{ lw.title }}</h2>
          <p class="hint" style="margin:0">{{ lw.lede }}</p>
          @for (x of d.looks ?? []; track $index) { <span>{{ lw.line(x) }} · <span class="muted">{{ when(x.at) }}</span></span> }
          @empty { <span class="muted">{{ lw.none }}</span> }
        </div>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:8px" data-testid="admin-member-audit">
        <h2 style="font-size:22px;font-weight:800">{{ w.audit }}</h2>
        @for (a of d.audit; track $index) { <span>{{ a.action }} · {{ a.outcome }} · {{ a.by }} · <span class="muted">{{ when(a.at) }}</span></span> }
        @empty { <span class="muted">{{ w.none }}</span> }
      </div>
    }
  `,
})
export class AdminMemberPage {
  private readonly api = inject(Api);
  /** what their roles include (migration 128): banning, risk and patterns are trust & safety's */
  readonly staff = inject(Staff);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  private readonly query = toSignal(this.route.queryParamMap);
  readonly w = MEMBER_PAGE;
  readonly scam = SCAM_STAFF;
  readonly signs = scamSignsLine;
  readonly onApplication = PRICE_WAYS.poa;
  readonly m = MEMBERS_PAGE;
  readonly rw = RISK_PAGE;
  readonly cash = CASHOUT_WORDS;
  readonly nw = NOTES_WORDS;
  readonly lw = LOOKS;
  /** owners and trust & safety see who's looked */
  readonly seesLooks = computed(() => staffHas(this.staff.roles(), ['safety']));
  readonly id = computed(() => this.params()?.get('id') ?? '');
  /** opened from the queue: that pattern, picked out */
  readonly picked = computed(() => this.query()?.get('pattern') ?? '');
  /** or that time they told us something wasn't them */
  readonly lock = computed(() => this.query()?.get('lock') ?? '');
  /** where they live, until it's asked for: the street hidden, the suburb not */
  where(d: StaffMemberHistory): string { return ['•••', [d.profile.suburb, d.profile.state].filter(Boolean).join(' ')].filter(Boolean).join(', '); }
  readonly missing = signal(false);
  readonly notice = signal<string | null>(null);
  readonly one = staffData(async () => {
    this.missing.set(false);
    try {
      return await firstValueFrom(this.api.get<StaffMemberHistory>(`/api/admin/members/${encodeURIComponent(this.id())}`));
    } catch (e) {
      if (e instanceof HttpErrorResponse && (e.status === 404 || e.status === 400)) this.missing.set(true);
      throw e;
    }
  });
  readonly money = (n: number | null | undefined, cents = false) => money(n, cents);
  readonly when = dateTime;
  readonly cardLine = cardLine;
  /** their AutoPay (migration 133) */
  readonly ab = AUTOPAY_STAFF;
  /** price tests (migration 145) */
  readonly pt = PRICE_TESTS_PAGE;
  testDay(at: string): string { return priceDay(brisbaneDayOf(at)); }
  abLine(a: StaffAutoPay | null | undefined): string { return staffAutoPayLine(a, (iso) => this.when(iso)); }
  abCharge(c: StaffAutoPay['charges'][number]): string { return chargeLine(c); }
  readonly name = fullName;
  readonly someone = someone;
  readonly label = patternLabel;
  readonly line = patternLine;
  readonly risk = riskLine;
  readonly reason = (r: RiskReason) => riskReasonLine(r);
  /** Stripe's rating of a card payment, and whether it's one to look at (elevated or highest) */
  readonly rating = (p: StaffCardPayment) => cardRating(p.risk, p.score);
  readonly redFlag = (p: StaffCardPayment) => cardRatingLook(p.risk);

  constructor() {
    privatePage(`${MEMBER_PAGE.title} · Admin`);
    effect(() => { if (this.id()) void this.one.load(); });
  }

  /** the notes pinned to the top of their page */
  pinned(d: StaffMemberHistory): MemberNote[] { return (d.notes ?? []).filter((n) => n.pinned && !n.removed); }

  look(kind: string): string { return Object.hasOwn(PATTERN_KINDS, kind) ? PATTERN_KINDS[kind as PatternKind].look : ''; }
  otherRole(kind: string): string { return (Object.hasOwn(PATTERN_KINDS, kind) ? PATTERN_KINDS[kind as PatternKind].other : null) ?? ''; }
  kind(k: string): string { return Object.hasOwn(LINK_KINDS, k) ? LINK_KINDS[k as LinkKind] : k; }
  bidding(kind: string): boolean { return BIDDING.includes(kind); }
  /** a bidding pattern's bids can come off only while they're on a live auction */
  liveBids(facts: Record<string, unknown>): boolean { return Number(facts['live'] ?? 0) > 0; }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    void this.one.load();
  }
}
