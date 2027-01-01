import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS, LOGIN_SECURITY, changeLine, changeTitle, codeDigits, fillAuth, otherChannel, sessionLine, sessionName, stepLine, stepName } from '@/lib/authWords';
import { passkeyCancelled } from '@/lib/passkeys';
import { STATE_PLACES } from '@/lib/stores';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { Passkeys } from '../../core/passkeys';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';
import { CODE_STYLE, Field } from '../../shared/field';

/** A second step the member has added (GET /api/auth/security). */
export interface Factor {
  id: string;
  kind: 'passkey' | 'totp' | 'sms';
  name: string;
  verified: boolean;
  created: string;
  used: string | null;
  /** a code's mobile, as a hint ("•••• ••• 678") */
  phone: string | null;
  /** which way a code to their mobile goes: "whatsapp" or "sms" */
  channel?: string | null;
  /** whether that's still the checked mobile on their account */
  current?: boolean;
}

/** Somewhere they're logged in. */
export interface Where { id: string; device: string; place: string | null; began: string; seen: string; here: boolean; tied: boolean }
/** Something that's been changed about how they log in, or where their money goes. */
export interface Changed { kind: string; what: string; device: string; place: string | null; at: string }

/** How the member logs in: their second steps, recovery codes left, where they're logged in now and what's been changed lately. */
export interface SecurityPage {
  factors: Factor[];
  recoveryLeft: number;
  admin: boolean;
  email: string;
  sessions?: Where[];
  changes?: Changed[];
  /** the step asked for first when they log in (their choice, else the strongest they have) */
  first?: string | null;
  /** codes can go by WhatsApp here (else only by text message) */
  whatsApp?: boolean;
}

type Adding = { kind: 'totp'; factorId: string; qr: string; secret: string } | { kind: 'sms'; to: string; channel: string } | null;

/**
 * Log-in and security (/account/security), the reference site's way: the second steps a member has (a passkey, an authenticator
 * app, codes to their mobile by WhatsApp or text message) and their recovery codes, which one is asked for first (the reference
 * site's default method), and moving their codes to the other way or a new mobile. Then everywhere they're logged in, each of them
 * theirs to log out, and what's been changed lately. Changing anything needs them to show it's them first, which is asked for over
 * the page when it's needed (core/first.ts); the first step added comes with ten recovery codes, shown once; every change is emailed
 * to them with a link to say it wasn't them (/not-me). Our own sign-in only (the API answers 404 while Supabase signs members in,
 * and the page goes back to My Tyrebiter).
 */
@Component({
  selector: 'tb-login-security',
  imports: [AccountNav, Field],
  styles: `
    .ways{display:flex;flex-direction:column;gap:12px}
    .way{flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px 24px}
    .way>span:first-child{display:flex;flex-direction:column;gap:6px;flex:1 1 300px;min-width:0}
    .way .muted{font-size:14px}
    .way .btn{height:44px}
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap"><div class="acctgrid">
    <tb-account-nav current="security" [profile]="session.me()?.profile ?? null" />
    <div style="display:flex;flex-direction:column;gap:18px;min-width:0;padding-bottom:clamp(40px,6vw,72px)">
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="muted">{{ w.lede }}</p>
      @if (page(); as p) {
        <h2 style="font-size:20px;font-weight:800;margin-top:8px">{{ w.stepsHeading }}</h2>
        @if (!steps().length) { <div class="empty"><span class="muted">{{ w.none }}</span></div> }
        @for (f of steps(); track f.id) {
          <div class="soft" style="gap:6px;flex-direction:row;justify-content:space-between;align-items:center;flex-wrap:wrap" data-testid="security-step">
            <span style="display:flex;flex-direction:column;gap:2px">
              <b>{{ stepName(f) }}</b>
              <span class="muted" style="font-size:13px">{{ stepLine(f) }}</span>
              @if (kinds() > 1 && f.kind === p.first) { <span style="font-size:13px;font-weight:700" [attr.data-testid]="'security-first-' + f.kind">{{ w.first }}</span> }
              @if (f.kind === 'sms' && f.current === false) { <span class="notice" style="font-size:13px;padding:8px 12px" data-testid="security-not-current">{{ w.notCurrent }}</span> }
            </span>
            <span style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">
              @if (kinds() > 1 && f.kind !== p.first) { <button type="button" class="linkbtn" [disabled]="busy()" (click)="makeFirst(f)" [attr.data-testid]="'security-make-first-' + f.kind">{{ w.makeFirst }}</button> }
              @if (f.kind === 'sms') {
                @if (f.current === false) {
                  <button type="button" class="linkbtn" [disabled]="busy()" (click)="addTexts(f.channel || 'sms')" data-testid="security-new-mobile">{{ w.useNewMobile }}</button>
                } @else if (p.whatsApp) {
                  <button type="button" class="linkbtn" [disabled]="busy()" (click)="addTexts(f.channel === 'whatsapp' ? 'sms' : 'whatsapp')" data-testid="security-switch">{{ f.channel === 'whatsapp' ? w.toSms : w.toWhatsApp }}</button>
                }
              }
              <button type="button" class="linkbtn" [disabled]="busy()" (click)="remove(f)" [attr.data-testid]="'security-remove-' + f.kind">{{ w.remove }}</button>
            </span>
          </div>
        }

        @if (codes(); as c) {
          <div class="soft white" style="gap:10px;border:2px solid var(--ink)" data-testid="security-codes">
            <b>{{ w.recoveryShow }}</b>
            <span class="muted">{{ w.recoveryKeep }}</span>
            <code style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px 18px;font-size:16px;letter-spacing:.04em">
              @for (code of c; track code) { <span>{{ code }}</span> }
            </code>
            <span style="display:flex;gap:10px;flex-wrap:wrap">
              <button type="button" class="btn btn-soft" style="height:44px" (click)="copy(c)">{{ copied() ? w.copied : w.copy }}</button>
              <button type="button" class="btn btn-dark" style="height:44px" (click)="codes.set(null)">{{ w.recoveryDone }}</button>
            </span>
          </div>
        } @else if (steps().length) {
          <div class="soft" style="gap:6px" data-testid="security-recovery">
            <b>{{ w.recoveryHeading }}</b>
            <span class="muted">{{ recoveryLeft(p.recoveryLeft) }}</span>
            <button type="button" class="linkbtn" style="align-self:flex-start" [disabled]="busy()" (click)="newCodes()" data-testid="security-new-codes">{{ w.recoveryNew }}</button>
          </div>
        }

        @if (!codes()) {
          <h2 style="font-size:20px;font-weight:800;margin-top:8px">{{ w.addHeading }}</h2>
          @if (adding(); as a) {
            <form class="soft" style="gap:10px" (submit)="verify($event)" novalidate data-testid="security-adding">
              @if (a.kind === 'totp') {
                <span>{{ w.totpScan }}</span>
                <img [src]="a.qr" alt="" width="200" height="200" style="background:#FFFFFF;border-radius:12px" />
                <span class="muted" style="font-size:14px">{{ w.totpKey }}: <b style="letter-spacing:.06em;word-break:break-all">{{ a.secret }}</b></span>
              } @else {
                <span data-testid="security-sent">{{ smsSent(a.to, a.channel) }}</span>
              }
              <tb-field name="code" [label]="labels.code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [inputStyle]="codeStyle" testid="security-adding-code" />
              <span style="display:flex;gap:10px;flex-wrap:wrap">
                <button class="btn btn-blue" style="height:48px" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
                <button type="button" class="btn btn-soft" style="height:48px" (click)="adding.set(null)">{{ back }}</button>
              </span>
              @if (a.kind === 'sms' && p.whatsApp) {
                <button type="button" class="linkbtn" style="align-self:flex-start" [disabled]="busy()" (click)="addTexts(otherWay(a.channel))" data-testid="security-adding-switch">{{ a.channel === 'whatsapp' ? labels.sendSmsInstead : labels.sendWhatsAppInstead }}</button>
              }
            </form>
          } @else {
            <div class="ways">
              @if (passkeysWork()) {
                <div class="soft way">
                  <span><b>{{ w.addPasskey }}</b><span class="muted">{{ w.passkeyNote }}</span></span>
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="addPasskey()" data-testid="security-add-passkey">{{ w.addPasskey }}</button>
                </div>
              }
              @if (!has('totp')) {
                <div class="soft way">
                  <span><b>{{ w.addTotp }}</b><span class="muted">{{ w.totpNote }}</span></span>
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="addApp()" data-testid="security-add-totp">{{ w.addTotp }}</button>
                </div>
              }
              @if (!has('sms')) {
                @if (p.whatsApp) {
                  <div class="soft way">
                    <span><b>{{ w.addSms }}</b><span class="muted">{{ w.phoneNote }}</span>
                      <span class="muted" data-testid="security-whatsapp-optin">{{ w.whatsAppOptIn }}</span></span>
                    <span style="display:flex;gap:10px;flex-wrap:wrap">
                      <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="addTexts('whatsapp')" data-testid="security-add-whatsapp">{{ w.addWhatsApp }}</button>
                      <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="addTexts('sms')" data-testid="security-add-sms">{{ w.addText }}</button>
                    </span>
                  </div>
                } @else {
                  <div class="soft way">
                    <span><b>{{ w.addSms }}</b><span class="muted">{{ w.smsNote }}</span></span>
                    <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="addTexts('sms')" data-testid="security-add-sms">{{ w.addSms }}</button>
                  </div>
                }
              }
            </div>
          }
        }
        @if (err()) { <div class="notice bad" role="alert" data-testid="security-error">{{ err() }}</div> }

        @if (p.sessions?.length) {
          <h2 style="font-size:20px;font-weight:800;margin-top:14px">{{ w.whereHeading }}</h2>
          <p class="muted">{{ w.whereLede }}</p>
          @for (s of p.sessions; track s.id) {
            <div class="soft" style="gap:6px 14px;flex-direction:row;justify-content:space-between;align-items:center;flex-wrap:wrap" data-testid="security-where">
              <span style="display:flex;flex-direction:column;gap:2px">
                <b>{{ sessionName(s.device) }}</b>
                <span class="muted" style="font-size:13px">{{ sessionLine(s) }}</span>
              </span>
              @if (s.here) { <span style="font-size:13px;font-weight:700" data-testid="security-here">{{ w.here }}</span> }
              @else { <button type="button" class="linkbtn" [disabled]="busy()" (click)="logOut(s)" data-testid="security-log-out">{{ w.logOut }}</button> }
            </div>
          }
          @if (p.sessions!.length > 1) {
            <button type="button" class="btn btn-soft" style="height:44px;align-self:flex-start" [disabled]="busy()" (click)="logOut(null)" data-testid="security-log-out-rest">{{ w.logOutRest }}</button>
          }
          @if (said()) { <span class="hint" role="status" data-testid="security-said">{{ said() }}</span> }
        }
        @if (p.changes?.length) {
          <h2 style="font-size:20px;font-weight:800;margin-top:14px">{{ w.changesHeading }}</h2>
          <p class="muted">{{ w.changesLede }}</p>
          <ul style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:12px">
            @for (c of p.changes; track $index) {
              <li style="display:flex;flex-direction:column;gap:2px" data-testid="security-change">
                <b>{{ changeTitle(c) }}</b>
                <span class="muted" style="font-size:13px">{{ changeLine(c) }}</span>
              </li>
            }
          </ul>
        }
      } @else { <p class="muted" data-testid="security-loading">Loading…</p> }
    </div></div></div>
  `,
})
export class LoginSecurityPage {
  private readonly api = inject(Api);
  readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly passkeys = inject(Passkeys);
  readonly w = LOGIN_SECURITY;
  readonly labels = AUTH_LABELS;
  readonly codeStyle = CODE_STYLE;
  readonly back = AUTH_LABELS.back;
  readonly page = signal<SecurityPage | null>(null);
  readonly steps = signal<Factor[]>([]);
  readonly busy = signal(false);
  readonly err = signal('');
  /** what the last one said: logged out there, or everywhere else */
  readonly said = signal('');
  readonly adding = signal<Adding>(null);
  /** new recovery codes, shown once */
  readonly codes = signal<string[] | null>(null);
  readonly copied = signal(false);
  /** this browser can make a passkey (known once the page is in the browser) */
  readonly passkeysWork = signal(false);

  constructor() {
    privatePage(LOGIN_SECURITY.title);
    afterNextRender(() => {
      this.passkeysWork.set(this.passkeys.works);
      void this.start();
    });
  }

  private async start() {
    if (!(await this.session.member('/account/security'))) return;
    await this.load();
  }

  private async load() {
    try {
      const p = await firstValueFrom(this.api.get<SecurityPage>('/api/auth/security'));
      this.page.set(p);
      this.steps.set(p.factors.filter((f) => f.verified));
    } catch (x) {
      // our own sign-in isn't on yet: nothing to change here
      if (x instanceof HttpErrorResponse && x.status === 404) await this.router.navigateByUrl('/account', { replaceUrl: true });
      else this.err.set(errorText(x));
    }
  }

  has(kind: Factor['kind']): boolean {
    return this.steps().some((f) => f.kind === kind);
  }

  /** how many kinds of second step they have: with more than one, they choose which is asked for first */
  kinds(): number {
    return new Set(this.steps().map((f) => f.kind)).size;
  }

  stepName(f: Factor): string {
    return stepName(f.kind, f.name, f.phone, f.channel);
  }

  /** the other way a code to their mobile can go */
  otherWay(channel: string): string {
    return otherChannel(['whatsapp', 'sms'], channel) ?? 'sms';
  }

  stepLine(f: Factor): string {
    return stepLine(f.created, f.used);
  }

  recoveryLeft(n: number): string {
    return fillAuth(LOGIN_SECURITY.recoveryLeft, { n: String(n) });
  }

  smsSent(to: string, channel: string): string {
    return fillAuth(channel === 'whatsapp' ? LOGIN_SECURITY.whatsAppSent : LOGIN_SECURITY.smsSent, { to });
  }

  readonly sessionName = (device: string) => sessionName(device);
  readonly sessionLine = (x: Where) => sessionLine(x, STATE_PLACES, this.zone);
  readonly changeTitle = (c: Changed) => changeTitle(c.kind, c.what);
  readonly changeLine = (c: Changed) => changeLine(c, STATE_PLACES, this.zone);
  private readonly zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  /** One change: what it said, or the API's refusal in its words. */
  private async run<T>(work: () => Promise<T>): Promise<T | null> {
    this.busy.set(true);
    this.err.set('');
    this.said.set('');
    try {
      return await work();
    } catch (x) {
      this.err.set(errorText(x));
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  /** Logged out there (that one can do nothing more from this moment), or everywhere but here. */
  logOut(x: Where | null) {
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ message?: string }>('/api/auth/security', x ? { op: 'end', id: x.id } : { op: 'end-rest' }));
      await this.load();
      this.said.set(d.message ?? '');
    });
  }

  /** A change made: the first second step's recovery codes shown, and the page read again. */
  private async added(d: { recoveryCodes?: string[] } | null) {
    this.adding.set(null);
    if (d?.recoveryCodes?.length) this.codes.set(d.recoveryCodes);
    await this.load();
  }

  addApp() {
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ factorId: string; qr: string; secret: string }>('/api/auth/security', { op: 'totp-start' }));
      this.adding.set({ kind: 'totp', factorId: d.factorId, qr: d.qr, secret: d.secret });
    });
  }

  /** Codes to their checked mobile, the way chosen (again: the other way, or their new mobile): the first one sent. */
  addTexts(channel: string) {
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ to: string; channel?: string }>('/api/auth/security', { op: 'sms-start', channel }));
      this.adding.set({ kind: 'sms', to: d.to, channel: d.channel ?? channel });
    });
  }

  /** The step asked for first when they log in (the reference site's "Set as default authentication method"). */
  makeFirst(f: Factor) {
    return this.run(async () => {
      await firstValueFrom(this.api.post('/api/auth/security', { op: 'first', kind: f.kind }));
      await this.load();
    });
  }

  verify(e: Event) {
    e.preventDefault();
    const a = this.adding();
    if (!a) return;
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (code.length !== 6) { this.err.set(a.kind === 'totp' ? AUTH_WORDS.totpEnter : AUTH_WORDS.sixDigits); return; }
    return this.run(async () => {
      const body = a.kind === 'totp' ? { op: 'totp-verify', factorId: a.factorId, code } : { op: 'sms-verify', code, channel: a.channel };
      await this.added(await firstValueFrom(this.api.post<{ recoveryCodes?: string[] }>('/api/auth/security', body)));
    });
  }

  /** A new passkey: the browser or phone makes it (the member unlocks it), and the API keeps its public half. */
  async addPasskey() {
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ ticket: string; options: Record<string, unknown> }>('/api/auth/security', { op: 'passkey-start' }));
      const credential = await this.passkeys.create(d.options);
      await this.added(await firstValueFrom(this.api.post<{ recoveryCodes?: string[] }>('/api/auth/security', { op: 'passkey-finish', ticket: d.ticket, credential })));
    } catch (x) {
      if (!passkeyCancelled(x)) this.err.set(x instanceof HttpErrorResponse ? errorText(x) : AUTH_WORDS.passkeyFailed);
    } finally {
      this.busy.set(false);
    }
  }

  remove(f: Factor) {
    return this.run(async () => {
      await firstValueFrom(this.api.post('/api/auth/security', { op: 'remove', factorId: f.id }));
      await this.load();
    });
  }

  newCodes() {
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ recoveryCodes: string[] }>('/api/auth/security', { op: 'recovery-new' }));
      this.codes.set(d.recoveryCodes);
      await this.load();
    });
  }

  async copy(codes: string[]) {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      this.copied.set(true);
    } catch {
      // the browser said no: the codes are still on the page to copy by hand
    }
  }
}
