import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS, PASSWORD_MIN, cleanEmail, codeDigits, emailOk } from '@/lib/authWords';
import { dateLong, maskMobile, money } from '@/lib/format';
import {
  ACCOUNT_ROWS, MEMBERSHIP_WORDS, PURCHASES_EMPTY, PURCHASES_TITLE, SELLING_LINE, SETTINGS_WORDS, accountStatus, membershipLine, purchaseTag, suspendedLine,
} from '@/lib/memberWords';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';
import { MemberNameForm } from '../../shared/member-name-form';
import { NotifySettings } from '../../shared/notify-settings';
import { Tick } from '../../shared/tick';
import { saleWhat } from '@/lib/buyWords';

/** A purchase as the account page lists it (GET /api/purchases). */
export interface Purchase {
  id: string; ref: string; status: string; price: number; total: number; created_at: string; due_at: string | null;
  buyer_says_paid_at: string | null; pay_method: string; lot_id: number; lots: { title: string } | null;
  /** how many, from a Buy Now only listing (migration 89) */
  quantity?: number;
}

interface Row { n: number; label: string; ok: boolean; detail: string; link: { path: string; query: Record<string, string> | null; label: string } | null }

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);
const H2 = 'font-size:36px;margin-bottom:8px';

/**
 * My Tyrebiter, the account page: what's left to do to bid and sell, the steps (each a "Finish" back into joining),
 * what they've won and bought, the alerts they get, their member name, their membership (a business's details, or
 * switching to one for good: migration 87), and the account's settings.
 */
@Component({
  selector: 'tb-account',
  imports: [RouterLink, AccountNav, MemberNameForm, NotifySettings, Tick],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="account" [profile]="me()?.profile ?? null" />
        @if (me(); as m) {
          @let p = m.profile!;
          <div style="display:flex;flex-direction:column;gap:40px;max-width:860px;min-width:0" data-testid="account">
            <h1 class="d2">Hi{{ p.first_name ? ', ' + p.first_name : '' }}.</h1>
            <div class="soft" style="padding:28px" [style.background]="m.missing.length ? 'var(--sun)' : 'var(--mint)'" data-testid="acct-market-status">
              <h2 class="boxh" style="font-size:22px;letter-spacing:-0.02em">{{ status().title }}</h2>
              <span>{{ status().body }}</span>
              @if (p.suspended) { <span class="notice bad" data-testid="acct-suspended">{{ suspended() }}</span> }
            </div>

            <div>
              <h2 class="d3" [style]="h2">Your account.</h2>
              @for (r of rows(); track r.n) {
                <div class="check" style="padding:18px 0" [attr.data-testid]="'acct-row-' + r.n">
                  <span class="tick" [style.background]="r.ok ? 'var(--mint)' : 'var(--panel2)'">@if (r.ok) { <tb-tick /> } @else { <b style="font-size:13px">{{ r.n }}</b> }</span>
                  <span style="display:flex;flex-direction:column;flex-grow:1;min-width:0"><b>{{ r.label }}</b><span class="muted" style="font-size:14px">{{ r.detail }}</span></span>
                  @if (r.link) {
                    <a class="btn" [class.btn-soft]="r.ok" [class.btn-blue]="!r.ok" [routerLink]="r.link.path" [queryParams]="r.link.query" style="height:42px;font-size:14px;padding:0 18px">{{ r.link.label }}</a>
                  }
                </div>
              }
            </div>

            <div id="invoices">
              <h2 class="d3" style="font-size:36px;margin-bottom:16px">{{ purchasesTitle }}</h2>
              @if (purchases(); as list) {
                @if (list.length) {
                  <div class="ss" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))" data-testid="purchases">
                    @for (inv of list; track inv.id) {
                      @let tag = tagOf(inv);
                      <a [routerLink]="['/account/invoices', inv.id]" class="soft" style="background:#FFFFFF" [style.border]="'2px solid ' + tag[0]">
                        <span style="display:flex;justify-content:space-between;gap:8px"><b>{{ inv.ref }}</b><span class="tag" [style.background]="tag[0]">{{ tag[1] }}</span></span>
                        <span style="font-weight:700">{{ saleWhat(inv.lots?.title || '', inv.quantity || 1) }}</span>
                        <span class="muted">{{ cents(inv.total) }} · {{ dateLong(inv.created_at) }}</span>
                      </a>
                    }
                  </div>
                } @else { <p class="muted">{{ purchasesEmpty }}</p> }
              } @else { <p class="muted">Loading…</p> }
            </div>

            <tb-notify-settings [notify]="p.notify" [remindDefault]="p.remind_default ?? null" />

            <div class="soft" style="gap:10px" data-testid="account-member-name">
              <h2 class="d3" style="font-size:36px;margin-bottom:4px">Member name.</h2>
              @if (memberName()) { <span>Your feedback and listings are at <a class="blue" [routerLink]="['/members', memberName()]" style="font-weight:700">your profile ›</a></span> }
              <tb-member-name-form [current]="memberName()" (changed)="memberName.set($event)" />
            </div>

            <div class="soft" id="business" style="gap:12px" data-testid="account-membership">
              <h2 class="d3" style="font-size:36px;margin-bottom:4px">{{ ms.title }}</h2>
              <b data-testid="membership-kind">{{ p.membership === 'business' ? ms.business : ms.personal }}</b>
              <span class="muted">{{ membershipText() }}</span>
              @if (membershipMsg(); as x) { <div class="notice" [class.ok]="x.ok" [class.bad]="!x.ok" role="status" data-testid="membership-msg">{{ x.text }}</div> }
              @if (p.membership === 'business' || switching()) {
                <form (submit)="saveBusiness($event)" novalidate style="display:flex;flex-direction:column;gap:12px" data-testid="business-form">
                  @if (p.membership !== 'business') { <span><b>{{ ms.switchTitle }}</b> {{ ms.switchLine }}</span> }
                  <div class="row2">
                    <label class="field"><span>{{ ms.name }}</span><input class="input" name="company" maxlength="120" autocomplete="organization" [value]="p.company_name || ''" style="background:#FFFFFF" data-testid="business-name" /></label>
                    <label class="field"><span>{{ ms.abn }}</span><input class="input" name="abn" inputmode="numeric" maxlength="14" [value]="p.abn || ''" style="background:#FFFFFF" data-testid="business-abn" /></label>
                  </div>
                  <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="gst" [checked]="!!p.gst_registered" style="width:20px;height:20px;flex-shrink:0" /><span>{{ ms.gst }}</span></label>
                  @if (p.membership !== 'business') {
                    <label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="agree" style="width:20px;height:20px;flex-shrink:0;margin-top:1px" data-testid="business-agree" /><span>{{ ms.switchAgree }}</span></label>
                  }
                  <span style="display:flex;gap:10px;flex-wrap:wrap">
                    <button class="btn btn-dark" style="height:44px" [disabled]="busy()" data-testid="business-go">{{ p.membership === 'business' ? ms.save : ms.switchGo }}</button>
                    @if (p.membership !== 'business') { <button type="button" class="btn btn-soft" style="height:44px;background:#FFFFFF" (click)="switching.set(false)">{{ ms.notNow }}</button> }
                  </span>
                </form>
              } @else {
                <span><b>{{ ms.switchTitle }}</b> {{ ms.switchLine }}</span>
                <button class="btn btn-soft" style="align-self:flex-start;height:44px;background:#FFFFFF" (click)="switching.set(true)" data-testid="membership-switch">{{ ms.switchGo }}</button>
              }
            </div>

            <div style="display:flex;flex-direction:column;gap:20px" data-testid="account-settings">
              <h2 class="d3" style="font-size:36px;margin-bottom:0">Account settings.</h2>
              @if (msg(); as x) { <div class="notice" [class.ok]="x.ok" [class.bad]="!x.ok" role="status" data-testid="settings-msg">{{ x.text }}</div> }
              <form class="soft" method="post" (submit)="changePassword($event)" novalidate>
                <b>Change password</b>
                <input class="input" type="password" name="pw" autocomplete="new-password" [placeholder]="'New password (' + passwordMin + '+ characters)'" style="background:#FFFFFF" aria-label="New password" />
                <button class="btn btn-dark" style="align-self:flex-start;height:44px" [disabled]="busy()">Change password</button>
              </form>
              @if (emailCode()) {
                <form class="soft" (submit)="confirmEmail($event)" novalidate data-testid="email-code">
                  <b>Change email</b>
                  <input class="input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" style="background:#FFFFFF;letter-spacing:.3em" [attr.aria-label]="labels.code" />
                  <span style="display:flex;gap:10px;flex-wrap:wrap">
                    <button class="btn btn-dark" style="height:44px" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
                    <button type="button" class="btn btn-soft" style="height:44px" (click)="emailCode.set(false)">{{ labels.back }}</button>
                  </span>
                </form>
              } @else {
                <form class="soft" (submit)="changeEmail($event)" novalidate>
                  <b>Change email</b>
                  <input class="input" type="email" name="email" placeholder="New email" style="background:#FFFFFF" aria-label="New email" />
                  <button class="btn btn-dark" style="align-self:flex-start;height:44px" [disabled]="busy()">Change email</button>
                </form>
              }
              @if (deleting()) {
                <form class="soft" (submit)="deleteAccount($event)" novalidate style="border:2px solid var(--berry)" data-testid="delete-confirm">
                  <b>{{ words.deleteConfirm }}</b>
                  <label class="field"><span>{{ words.deleteType }}</span><input class="input" name="confirm" autocomplete="off" style="background:#FFFFFF" /></label>
                  <span style="display:flex;gap:10px;flex-wrap:wrap">
                    <button class="btn btn-dark" style="height:44px;background:#B4123E" [disabled]="busy()">Delete my account</button>
                    <button type="button" class="btn btn-soft" style="height:44px" (click)="deleting.set(false)">Keep it</button>
                  </span>
                </form>
              } @else {
                <button class="linkbtn" style="align-self:flex-start;color:#B4123E;font-weight:700" (click)="startDelete()" data-testid="delete-start">Delete my account</button>
              }
            </div>

            <div>
              <h2 class="d3" style="font-size:36px;margin-bottom:12px">Selling.</h2>
              <div class="soft">
                <span>{{ sellingLine }}</span>
                <span style="display:flex;gap:10px;flex-wrap:wrap">
                  <a class="btn btn-blue" routerLink="/sell/new" style="height:46px;font-size:15px">List an item</a>
                  <a class="btn btn-soft" routerLink="/sell/dashboard" style="height:46px;font-size:15px;background:#FFFFFF">My listings</a>
                </span>
              </div>
            </div>
          </div>
        } @else {
          <p class="muted" data-testid="account-loading">Loading…</p>
        }
      </div>
    </div>
  `,
})
export class AccountPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly fragment = inject(ActivatedRoute).snapshot.fragment;
  readonly purchasesTitle = PURCHASES_TITLE;
  readonly purchasesEmpty = PURCHASES_EMPTY;
  readonly sellingLine = SELLING_LINE;
  readonly words = SETTINGS_WORDS;
  readonly ms = MEMBERSHIP_WORDS;
  readonly passwordMin = PASSWORD_MIN;
  readonly h2 = H2;
  readonly cents = cents;
  readonly saleWhat = saleWhat;
  readonly dateLong = dateLong;
  readonly tagOf = purchaseTag;

  readonly me = signal<Me | null>(null);
  readonly purchases = signal<Purchase[] | null>(null);
  readonly memberName = signal<string | null>(null);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  readonly membershipMsg = signal<{ ok: boolean; text: string } | null>(null);
  /** a personal member filling in their business to switch (for good) */
  readonly switching = signal(false);
  readonly busy = signal(false);
  readonly deleting = signal(false);
  /** a code went to the new email (our own sign-in): it's entered here */
  readonly emailCode = signal(false);
  readonly labels = AUTH_LABELS;

  readonly status = computed(() => { const m = this.me(); return accountStatus(m?.profile ?? {}, m?.missing.length ?? 0); });
  readonly suspended = computed(() => suspendedLine(this.me()?.profile?.suspended_reason));
  readonly membershipText = computed(() => { const p = this.me()?.profile; return membershipLine(p?.membership, p?.business_since); });
  readonly rows = computed<Row[]>(() => {
    const m = this.me();
    const p = m?.profile;
    if (!m || !p) return [];
    const back = (n: number, ok: boolean) => ({ path: '/join', query: { step: String(n), next: '/account' }, label: ok ? 'Update' : 'Finish' });
    return [
      { n: 1, label: 'Account', ok: true, detail: m.user?.email || '', link: null },
      { n: 2, label: ACCOUNT_ROWS.details.label, ok: !!p.details_done, link: back(2, !!p.details_done),
        detail: p.details_done ? `${p.first_name} ${p.last_name} · ${p.suburb} ${p.state} ${p.postcode}` : ACCOUNT_ROWS.details.todo },
      { n: 3, label: ACCOUNT_ROWS.mobile.label, ok: !!p.mobile_verified, link: back(3, !!p.mobile_verified),
        detail: p.mobile_verified ? ACCOUNT_ROWS.mobile.done.replace('{mobile}', maskMobile(p.mobile)) : ACCOUNT_ROWS.mobile.todo },
      { n: 4, label: ACCOUNT_ROWS.authenticated.label, ok: !!p.authenticated,
        link: { path: '/account/balance', query: null, label: p.authenticated ? 'Balance' : 'Top up' },
        detail: p.authenticated ? ACCOUNT_ROWS.authenticated.done : ACCOUNT_ROWS.authenticated.todo.replace('{min}', money(10)) },
    ];
  });

  constructor() {
    privatePage('Your account');
    afterNextRender(() => void this.start());
  }

  private async start() {
    const me = await this.session.member('/account');
    if (!me) return;
    this.me.set(me);
    this.memberName.set(me.memberName);
    const list = await firstValueFrom(this.api.get<Purchase[]>('/api/purchases')).catch(() => []);
    this.purchases.set(list);
    // /account#invoices and #notifications: there once the page has what it shows
    if (this.fragment) setTimeout(() => document.getElementById(this.fragment!)?.scrollIntoView());
  }

  private async act(work: () => Promise<string>, said = this.msg) {
    this.busy.set(true);
    said.set(null);
    try {
      said.set({ ok: true, text: await work() });
    } catch (x) {
      said.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  /** A business's details, or a personal member switching to a business membership (their word first: it's for good). */
  saveBusiness(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const switching = this.me()?.profile?.membership !== 'business';
    if (switching && f.get('agree') !== 'on') { this.membershipMsg.set({ ok: false, text: MEMBERSHIP_WORDS.agreeError }); return; }
    return this.act(async () => {
      await firstValueFrom(this.api.post('/api/account/business', { company: f.get('company'), abn: f.get('abn'), gst: f.get('gst') === 'on', switch: switching }));
      this.me.set(await this.session.load(true));
      this.switching.set(false);
      return switching ? MEMBERSHIP_WORDS.switched : MEMBERSHIP_WORDS.saved;
    }, this.membershipMsg);
  }

  changePassword(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const password = String(new FormData(form).get('pw') || '');
    if (password.length < PASSWORD_MIN) { this.msg.set({ ok: false, text: AUTH_WORDS.shortPassword }); return; }
    return this.act(async () => {
      const d = await firstValueFrom(this.api.post<{ message?: string }>('/api/auth/password', { password }));
      form.reset();
      return d.message || AUTH_WORDS.passwordChanged;
    });
  }

  changeEmail(e: Event) {
    e.preventDefault();
    const email = cleanEmail(new FormData(e.target as HTMLFormElement).get('email'));
    if (!emailOk(email)) { this.msg.set({ ok: false, text: AUTH_WORDS.badEmail }); return; }
    return this.act(async () => {
      const d = await firstValueFrom(this.api.post<{ message?: string; code?: boolean }>('/api/auth/email', { email }));
      // our own sign-in emails a code to the new address, entered here; Supabase's emails links
      if (d.code) this.emailCode.set(true);
      return d.message || AUTH_WORDS.emailCheck.replace('{email}', email).replace('{old}', this.me()?.user?.email || '');
    });
  }

  confirmEmail(e: Event) {
    e.preventDefault();
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (code.length !== 6) { this.msg.set({ ok: false, text: AUTH_WORDS.sixDigits }); return; }
    return this.act(async () => {
      const d = await firstValueFrom(this.api.post<{ message?: string }>('/api/auth/email/verify', { code }));
      this.emailCode.set(false);
      this.me.set(await this.session.load(true));
      return d.message || AUTH_WORDS.emailChanged;
    });
  }

  /** Deleted straight away when nothing is in progress; otherwise what to finish first. */
  async startDelete() {
    this.msg.set(null);
    const check = await firstValueFrom(this.api.get<{ blockers?: string[] }>('/api/account/delete')).catch(() => ({ blockers: [] as string[] }));
    if (check.blockers?.length) { this.msg.set({ ok: false, text: SETTINGS_WORDS.deleteBlocked.replace('{blockers}', check.blockers.join(' ')) }); return; }
    this.deleting.set(true);
  }

  async deleteAccount(e: Event) {
    e.preventDefault();
    if (String(new FormData(e.target as HTMLFormElement).get('confirm') || '').trim() !== 'DELETE') { this.msg.set({ ok: false, text: SETTINGS_WORDS.deleteType }); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/account/delete', { confirm: 'DELETE' }));
      await this.session.signOut();
    } catch (x) {
      const blockers = (x as { error?: { blockers?: string[] } })?.error?.blockers;
      this.msg.set({ ok: false, text: blockers?.length ? SETTINGS_WORDS.deleteBlocked.replace('{blockers}', blockers.join(' ')) : errorText(x) });
      this.busy.set(false);
    }
  }
}
