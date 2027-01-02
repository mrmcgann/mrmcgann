import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { Meta, Title } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import { AUTH_WORDS, PASSWORD_MIN, codeDigits, joinForm, joinProblems } from '@/lib/authWords';
import { AUTH_FREE, AUTH_UNLOCKS, balanceRules, type BalanceSettings } from '@/lib/balance';
import { BIRTHDAY, INTENTS, JOIN_AGREE, JOIN_DESCRIPTION, JOIN_WORDS, MEMBERSHIPS, MEMBERSHIP_WORDS, SIDE_HEADINGS, joinDone, joinStepList, newName } from '@/lib/memberWords';
import { maskMobile, money } from '@/lib/format';
import { STATES } from '@/lib/grades';
import { safePath } from '@/lib/safePath';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { around, errorText, fieldErrors } from '../../core/errors';
import { AuthSide } from '../../shared/auth-side';
import { CODE_STYLE, Field } from '../../shared/field';
import { TopUp } from '../../shared/top-up';
import { HEADER_WORDS } from '@/lib/marketplace';

const INTENT_COLOURS = ['var(--sun)', 'var(--berry)', 'var(--lime)'];
const H1 = 'font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1';

/**
 * Joining, the reference site's way (the marketplace's four steps): an account (and the code we email), the member's details,
 * their mobile (a code by SMS), then authentication by a top-up of $10 or more, which can wait. Each step is the API's
 * (/api/auth/join, /api/profile, /api/verify, /api/balance); the account page's "Finish" buttons come back to a step.
 * Personal or business is chosen first, as the reference site's Register asks (?as=business keeps it through the emailed code);
 * a business gives its name, ABN and GST with the details, which makes its membership a business one for good
 * (migration 87).
 */
@Component({
  selector: 'tb-join',
  imports: [RouterLink, NgTemplateOutlet, AuthSide, Field, TopUp],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ms-opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
    .ms-opt{display:flex;flex-direction:column;gap:4px;text-align:left;padding:14px 16px;border-radius:18px;border:2px solid var(--line);background:var(--panel);cursor:pointer;font:inherit;color:var(--ink)}
    .ms-opt[aria-checked=true]{border-color:var(--ink);background:var(--sun)}
    .ms-opt b{font-size:17px}
    .ms-opt span{font-size:14px;color:var(--ink2)}
    .ms-biz{padding:16px;display:flex;flex-direction:column;gap:12px;border-radius:20px;border:2px solid var(--line)}
  `],
  template: `
    <div class="wrap"><div class="join">
      <tb-auth-side [heading]="heading" [step]="step() >= 1 && step() <= 4 ? step() : 5" [done]="done()" [steps]="steps()" />
      <div class="formwrap">
        @switch (step()) {
          @case (0) {
            <!-- not known yet: the account form for visitors (the server's page), a moment's wait for members -->
            <span class="when-out"><ng-container [ngTemplateOutlet]="account" /></span>
            <span class="when-in"><p class="muted">Loading…</p></span>
          }
          @case (1) {
            @if (pendingEmail()) {
              <form (submit)="submitEmailCode($event)" novalidate data-testid="join-email-code">
                <h1 [style]="h1">{{ words.emailTitle }}</h1>
                <span class="muted" style="font-size:16px">{{ emailSub[0] }}<b style="color:var(--ink)">{{ pendingEmail() }}</b>{{ emailSub[1] }}</span>
                <tb-field name="emailcode" label="Email code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [error]="errors()['emailcode']" [inputStyle]="codeStyle" testid="join-emailcode" />
                @if (notice()) { <span class="hint">{{ notice() }}</span> }
                <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? 'Checking…' : 'Verify email' }}</button>
                <button type="button" class="linkbtn" style="align-self:center" (click)="resendEmail()">Send a new code</button>
                <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="pendingEmail.set(''); notice.set('')">Use a different email</button>
              </form>
            } @else {
              <ng-container [ngTemplateOutlet]="account" />
            }
          }
          @case (2) {
            <form (submit)="submitDetails($event)" (input)="typedName($event)" novalidate data-testid="join-details">
              <h1 [style]="h1">{{ words.detailsTitle }}</h1>
              <span class="muted" style="font-size:16px">{{ words.detailsSub }}</span>
              <div class="row2">
                <tb-field name="first_name" label="First name" autocomplete="given-name" [value]="p()?.first_name" [error]="errors()['first_name']" />
                <tb-field name="last_name" label="Last name" autocomplete="family-name" [value]="p()?.last_name" [error]="errors()['last_name']" />
              </div>
              <div [class.row2]="askBirthday()">
                @if (askBirthday()) { <tb-field name="dob" [label]="birthday.label" type="date" autocomplete="bday" [error]="errors()['dob']" testid="join-dob" /> }
                <tb-field name="mobile" label="Mobile" type="tel" autocomplete="tel" placeholder="04xx xxx xxx" [value]="p()?.mobile" [error]="errors()['mobile']" />
              </div>
              @if (askBirthday()) { <span class="hint" style="margin-top:-8px" data-testid="join-dob-why">{{ renamed() ? birthday.renamed : birthday.hint }}</span> }
              <tb-field name="street" label="Street address" autocomplete="street-address" [value]="p()?.street" [error]="errors()['street']" />
              <div style="display:grid;grid-template-columns:minmax(0,1fr) 96px 110px;gap:12px">
                <tb-field name="suburb" label="Suburb" autocomplete="address-level2" [value]="p()?.suburb" [error]="errors()['suburb']" />
                <label class="field"><span>State</span>
                  <select class="input" name="state" [attr.aria-invalid]="errors()['state'] ? 'true' : null">
                    @for (s of states; track s) { <option [selected]="s === (p()?.state || 'QLD')">{{ s }}</option> }
                  </select>
                  @if (errors()['state']) { <span class="errmsg">{{ errors()['state'] }}</span> }
                </label>
                <tb-field name="postcode" label="Postcode" inputmode="numeric" [maxlength]="4" [value]="p()?.postcode" [error]="errors()['postcode']" />
              </div>
              @if (asBusiness()) {
                <div class="ms-biz" role="group" aria-labelledby="ms-biz-title" data-testid="join-business">
                  <b id="ms-biz-title" style="font-size:16px">{{ ms.businessTitle }}</b>
                  <span class="hint" style="margin:0">{{ ms.businessSub }}</span>
                  <tb-field name="company" [label]="ms.name" autocomplete="organization" [maxlength]="120" [value]="p()?.company_name" [error]="errors()['company']" testid="join-company" />
                  <tb-field name="abn" [label]="ms.abn" inputmode="numeric" [maxlength]="14" [value]="p()?.abn" [error]="errors()['abn']" testid="join-abn" />
                  @if (!errors()['abn']) { <span class="hint" style="margin-top:-8px">{{ ms.abnHint }}</span> }
                  <label style="display:flex;gap:10px;align-items:center;font-size:15px"><input type="checkbox" name="gst" [checked]="!!p()?.gst_registered" style="width:20px;height:20px;flex-shrink:0" data-testid="join-gst" /><span>{{ ms.gst }}</span></label>
                  @if (p()?.membership !== 'business') {
                    <span class="hint" style="margin:0">{{ ms.forGood }} <button type="button" class="linkbtn" (click)="pick('personal')" data-testid="join-as-personal">{{ ms.personalInstead }}</button></span>
                  }
                </div>
              } @else if (!p()?.details_done) {
                <button type="button" class="linkbtn" style="align-self:flex-start" (click)="pick('business')" data-testid="join-as-business-link">{{ ms.businessInstead }}</button>
              }
              <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px">
                <legend style="font-size:14px;font-weight:700;padding:0;margin-bottom:8px">{{ words.intent }}</legend>
                <div class="chips">
                  @for (i of intents; track i[0]; let n = $index) {
                    <button type="button" [attr.aria-pressed]="intent() === i[0]" (click)="intent.set(i[0])" [style.background]="intent() === i[0] ? colours[n] : 'var(--panel)'">{{ i[1] }}</button>
                  }
                </div>
              </fieldset>
              <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" data-testid="join-details-go">{{ busy() ? 'Saving…' : 'Send my verification code' }}</button>
            </form>
          }
          @case (3) {
            <form (submit)="submitCode($event)" novalidate data-testid="join-mobile">
              <h1 [style]="h1">{{ words.mobileTitle }}</h1>
              <span class="muted" style="font-size:16px">{{ mobileSub[0] }}<b style="color:var(--ink)">{{ mobile() }}</b>{{ mobileSub[1] }} <button type="button" class="linkbtn" (click)="step.set(2)">Change number</button></span>
              <tb-field name="code" label="Verification code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [error]="errors()['code']" [inputStyle]="codeStyle" testid="join-code" />
              @if (me()?.config?.testMode && !me()?.config?.sms) { <div class="notice">{{ words.testCode }}</div> }
              @if (notice()) { <span class="hint">{{ notice() }}</span> }
              <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">Verify mobile</button>
              <button type="button" class="linkbtn" style="align-self:center" (click)="sendCode()">{{ sent() ? 'Resend code' : 'Send code' }}</button>
            </form>
          }
          @case (4) {
            <div style="display:flex;flex-direction:column;gap:16px;width:min(560px,100%)" data-testid="join-topup">
              <h1 [style]="h1">{{ words.topupTitle }}</h1>
              <span class="muted" style="font-size:16px">{{ topupSub() }}</span>
              <ul class="authlist">@for (u of unlocks; track u) { <li>{{ u }}</li> }</ul>
              @if (balanceLoaded()) {
                <tb-top-up [settings]="balanceSettings()" [bank]="bank()" [cardOn]="cardOn()" [back]="topupBack()" [compact]="true" (done)="topupDone($event.paid)" />
              } @else { <p class="muted">Loading…</p> }
              <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="finish()">Do it later: {{ later }}</button>
            </div>
          }
          @default {
            <div style="display:flex;flex-direction:column;gap:16px" data-testid="join-ready">
              <h1 [style]="h1">{{ words.readyTitle }}</h1>
              <span class="muted" style="font-size:16px">{{ words.readySub }}</span>
              <button class="btn btn-blue" (click)="finish()">Continue</button>
            </div>
          }
        }
      </div>
    </div></div>

    <ng-template #account>
      <form method="post" (submit)="submitAccount($event)" novalidate data-testid="join-account">
        <h1 [style]="h1">{{ words.accountTitle }}</h1>
        <span class="muted" style="font-size:16px">Free to sign up. Already have an account? <a class="blue" routerLink="/signin" [queryParams]="next() ? { next: next() } : {}" style="font-weight:700">{{ header.logIn }} ›</a></span>
        <div class="ms-opts" role="radiogroup" [attr.aria-label]="ms.choose" data-testid="join-membership">
          @for (k of kinds; track k[0]) {
            <button type="button" role="radio" class="ms-opt" [attr.aria-checked]="membership() === k[0]" (click)="pick(k[0])" [attr.data-testid]="'join-as-' + k[0]"><b>{{ k[1] }}</b><span>{{ k[2] }}</span></button>
          }
        </div>
        <tb-field name="email" label="Email" type="email" autocomplete="email" [error]="errors()['email']" testid="join-email" />
        <tb-field name="password" label="Password" type="password" autocomplete="new-password" [error]="errors()['password']" testid="join-password" />
        @if (!errors()['password']) { <span class="hint" style="margin-top:-8px">At least {{ passwordMin }} characters.</span> }
        <label class="field"><span>Creator code (optional)</span>
          <input class="input" [class.err]="!!errors()['creator']" [attr.aria-invalid]="errors()['creator'] ? 'true' : null" name="creator" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="30" placeholder="If a creator gave you one" />
          @if (errors()['creator']) { <span class="errmsg">{{ errors()['creator'] }}</span> }
        </label>
        <label style="display:flex;gap:12px;align-items:flex-start;font-size:14px;color:var(--ink2)">
          <input type="checkbox" name="terms" [attr.aria-invalid]="errors()['terms'] ? 'true' : null" [attr.aria-describedby]="errors()['terms'] ? 'join-terms-err' : null" style="width:20px;height:20px;margin:1px 0 0;flex-shrink:0;accent-color:#2F5BFF" data-testid="join-terms" />
          <span>{{ agree.before }}<a class="blue" routerLink="/terms" target="_blank" style="font-weight:700">{{ agree.terms }}</a>{{ agree.between }}<a class="blue" routerLink="/privacy" target="_blank" style="font-weight:700">{{ agree.privacy }}</a>{{ agree.after }}</span>
        </label>
        @if (errors()['terms']) { <span class="errmsg" id="join-terms-err">{{ errors()['terms'] }}</span> }
        <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" data-testid="join-go">{{ busy() ? 'Creating…' : 'Continue' }}</button>
      </form>
    </ng-template>
  `,
})
export class JoinPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly heading = SIDE_HEADINGS.join;
  readonly words = JOIN_WORDS;
  readonly header = HEADER_WORDS;
  readonly agree = JOIN_AGREE;
  readonly intents = INTENTS;
  readonly colours = INTENT_COLOURS;
  readonly states = STATES;
  readonly unlocks = AUTH_UNLOCKS;
  readonly later = AUTH_FREE.charAt(0).toLowerCase() + AUTH_FREE.slice(1);
  readonly passwordMin = PASSWORD_MIN;
  readonly codeStyle = CODE_STYLE;
  readonly h1 = H1;
  readonly emailSub = around(JOIN_WORDS.emailSub, 'email');
  readonly mobileSub = around(JOIN_WORDS.mobileSub, 'mobile');
  readonly kinds = MEMBERSHIPS;
  readonly ms = MEMBERSHIP_WORDS;
  readonly birthday = BIRTHDAY;

  readonly me = signal<Me | null>(null);
  /** 0: not known yet; 1 to 4: the step; 99: done */
  readonly step = signal(0);
  readonly errors = signal<Record<string, string>>({});
  readonly notice = signal('');
  readonly busy = signal(false);
  readonly pendingEmail = signal('');
  readonly intent = signal('buy');
  readonly sent = signal(false);
  readonly balanceSettings = signal<BalanceSettings | null>(null);
  readonly balanceLoaded = signal(false);
  /** personal or business, as chosen on the first step (the address keeps it: ?as=business) */
  readonly membership = signal<'personal' | 'business'>('personal');

  readonly p = computed(() => this.me()?.profile ?? null);
  readonly next = computed(() => { const n = this.route.snapshot.queryParamMap.get('next'); return n ? safePath(n) : ''; });
  readonly min = computed(() => balanceRules(this.balanceSettings()).minTopup);
  readonly steps = computed(() => joinStepList(this.min()));
  readonly done = computed(() => {
    const me = this.me();
    const p = me?.profile;
    return [me?.user ? 1 : 0, p?.details_done ? 2 : 0, p?.mobile_verified ? 3 : 0, p?.authenticated ? 4 : 0].filter(Boolean);
  });
  readonly mobile = computed(() => maskMobile(this.p()?.mobile));
  /** the name as it's being typed, over the one they have */
  private readonly names = signal<{ first_name?: string; last_name?: string }>({});
  readonly renamed = computed(() => {
    const p = this.p();
    return newName(p, this.names().first_name ?? p?.first_name ?? '', this.names().last_name ?? p?.last_name ?? '');
  });
  /** their date of birth's asked for once (it isn't kept: migration 183), and again only when the name on the account changes */
  readonly askBirthday = computed(() => !this.p()?.details_done || this.renamed() || !!this.errors()['dob']);
  /** a business: already one (for good), or chosen as they join */
  readonly asBusiness = computed(() => this.p()?.membership === 'business' || this.membership() === 'business');
  readonly topupSub = computed(() => JOIN_WORDS.topupSub.replace('{min}', money(this.min(), this.min() % 1 !== 0)));
  readonly bank = computed(() => { const b = this.me()?.config?.bank; return b?.bsb && b.account ? b : null; });
  readonly cardOn = computed(() => !!this.me()?.config && (this.me()!.config.stripe || this.me()!.config.testMode));
  readonly topupBack = computed(() => `/join?step=4${this.next() ? `&next=${encodeURIComponent(this.next())}` : ''}`);

  constructor() {
    inject(Title).setTitle(`${HEADER_WORDS.signUp} · Tyrebiter`);
    inject(Meta).updateTag({ name: 'description', content: JOIN_DESCRIPTION });
    if (this.route.snapshot.queryParamMap.get('as') === 'business') this.membership.set('business');
    afterNextRender(() => void this.start());
  }

  /** Personal or business: kept in the address too, so the emailed code's step (or a reload) still knows. */
  pick(kind: 'personal' | 'business') {
    this.membership.set(kind);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { as: kind === 'business' ? 'business' : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private async start() {
    // back from Stripe's page after a top-up: record it now (Stripe's webhook records it too; it counts once)
    const sid = this.route.snapshot.queryParamMap.get('session');
    if (sid && /^cs_[A-Za-z0-9_]+$/.test(sid)) {
      await firstValueFrom(this.api.post('/api/balance', { op: 'confirm', sessionId: sid })).catch(() => undefined);
      const me = await this.load(-1, true);
      if (me.user && !me.missing.length) await this.finish();
      return;
    }
    await this.load();
  }

  /** Who they are, then the step: the one asked for (?step=), else the first left to do. -1: the first left to do. */
  private async load(preferred = 0, again = false): Promise<Me> {
    const me = await this.session.load(again);
    this.me.set(me);
    const asked = preferred || Number(this.route.snapshot.queryParamMap.get('step')) || 0;
    if (!me.user) this.step.set(1);
    else if (asked > 1 && asked <= 4) this.step.set(asked);
    else this.step.set(me.missing.length ? me.missing[0] : 99);
    if (this.step() === 2 && me.profile?.intent) this.intent.set(me.profile.intent);
    if (this.step() === 4 && !this.balanceLoaded()) void this.loadBalance();
    return me;
  }

  private async loadBalance() {
    const b = await firstValueFrom(this.api.get<{ settings?: BalanceSettings }>('/api/balance')).catch(() => null);
    this.balanceSettings.set(b?.settings ?? null);
    this.balanceLoaded.set(true);
  }

  async finish() {
    await this.router.navigateByUrl(joinDone(this.next(), this.me()?.profile?.intent));
  }

  private async advance() {
    const me = await this.load(-1, true);
    if (!me.missing.length) await this.finish();
  }

  private async send<T>(path: string, body: unknown = {}): Promise<T> {
    return firstValueFrom(this.api.post<T>(path, body));
  }

  // step 1: the account
  async submitAccount(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const form = joinForm({ email: f.get('email'), password: f.get('password'), creator: f.get('creator'), terms: f.get('terms') === 'on' });
    const problems = joinProblems(form);
    this.errors.set(problems);
    if (Object.keys(problems).length) return;
    this.busy.set(true);
    try {
      const d = await this.send<{ confirm?: boolean }>('/api/auth/join', form);
      if (d.confirm) {
        this.pendingEmail.set(form.email);
        this.notice.set('');
        this.step.set(1);
      } else {
        await this.session.signedInNow();
        await this.load(2, true);
      }
    } catch (x) {
      this.errors.set(fieldErrors(x) ?? { email: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  // step 1, then: the code we emailed
  async submitEmailCode(e: Event) {
    e.preventDefault();
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('emailcode'));
    if (code.length !== 6) { this.errors.set({ emailcode: AUTH_WORDS.sixDigits }); return; }
    this.busy.set(true);
    try {
      await this.send('/api/auth/join/verify', { email: this.pendingEmail(), code });
      this.errors.set({});
      this.pendingEmail.set('');
      await this.session.signedInNow();
      await this.load(2, true);
    } catch (x) {
      this.errors.set({ emailcode: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  async resendEmail() {
    try {
      const d = await this.send<{ message?: string }>('/api/auth/join/resend', { email: this.pendingEmail() });
      this.notice.set(d.message || AUTH_WORDS.newCode);
    } catch (x) {
      this.notice.set(errorText(x));
    }
  }

  // step 2: their details
  typedName(e: Event) {
    const el = e.target as HTMLInputElement;
    if (el.name === 'first_name' || el.name === 'last_name') this.names.update((n) => ({ ...n, [el.name]: el.value }));
  }

  async submitDetails(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const body: Record<string, unknown> = Object.fromEntries(f.entries());
    // a business's details go with them, which makes the membership a business one for good (migration 87)
    if (this.asBusiness()) Object.assign(body, { membership: 'business', gst: f.get('gst') === 'on' });
    else delete body['gst'];
    this.busy.set(true);
    try {
      await this.send('/api/profile', { ...body, intent: this.intent() });
      this.errors.set({});
      this.names.set({});
      const me = await this.load(-1, true);
      if (me.missing.includes(3)) void this.sendCode(true);
      else if (!me.missing.length) await this.finish();
    } catch (x) {
      this.errors.set(fieldErrors(x) ?? { first_name: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  // step 3: their mobile
  async sendCode(silent = false) {
    try {
      await this.send('/api/verify/send');
      this.sent.set(true);
      if (!silent) this.notice.set(AUTH_WORDS.newCode);
    } catch (x) {
      this.errors.set({ code: errorText(x) });
    }
  }

  async submitCode(e: Event) {
    e.preventDefault();
    const code = String(new FormData(e.target as HTMLFormElement).get('code') || '');
    this.busy.set(true);
    try {
      await this.send('/api/verify/check', { code });
      this.errors.set({});
      this.notice.set('');
      await this.advance();
    } catch (x) {
      this.errors.set({ code: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }

  // step 4: authenticated by a top-up (a card in test mode is recorded at once; a transfer waits for the money)
  topupDone(paid: boolean) {
    if (paid) void this.advance();
  }
}
