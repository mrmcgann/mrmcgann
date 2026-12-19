import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS, LOGIN_SECURITY, codeDigits, fillAuth, stepLine, stepName } from '@/lib/authWords';
import { passkeyCancelled } from '@/lib/passkeys';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { Passkeys } from '../../core/passkeys';
import { errorCode, errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { CODE_STYLE, Field } from '../../shared/field';

/** A second step the member has added (GET /api/auth/security). */
export interface Factor {
  id: string;
  kind: 'passkey' | 'totp' | 'sms';
  name: string;
  verified: boolean;
  created: string;
  used: string | null;
  /** a text code's mobile, as a hint ("•••• ••• 678") */
  phone: string | null;
}

/** How the member logs in: their second steps, recovery codes left, and whether they can change them now. */
export interface SecurityPage {
  factors: Factor[];
  recoveryLeft: number;
  admin: boolean;
  /** the emailed code was entered in the last 15 minutes */
  manage: boolean;
  email: string;
}

type Adding = { kind: 'totp'; factorId: string; qr: string; secret: string } | { kind: 'sms'; to: string } | null;

/**
 * Log-in and security (/account/security), Trade Me's way: the second steps a member has (a passkey, an authenticator
 * app, text codes) and their recovery codes. Changing them needs a code we email first (15 minutes to make changes);
 * the first step added comes with ten recovery codes, shown once; every change is emailed to them. Our own sign-in
 * only (the API answers 404 while Supabase signs members in, and the page goes back to My Tyrebiter).
 */
@Component({
  selector: 'tb-login-security',
  imports: [Field],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:820px;padding:clamp(40px,6vw,72px) 16px;display:flex;flex-direction:column;gap:18px">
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
            </span>
            @if (p.manage) { <button type="button" class="linkbtn" [disabled]="busy()" (click)="remove(f)" [attr.data-testid]="'security-remove-' + f.kind">{{ w.remove }}</button> }
          </div>
        }

        @if (codes(); as c) {
          <div class="soft" style="gap:10px;background:#FFFFFF;border:2px solid var(--ink)" data-testid="security-codes">
            <b>{{ w.recoveryShow }}</b>
            <span class="muted">{{ w.recoveryKeep }}</span>
            <code style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px 18px;font-size:16px;letter-spacing:.04em">
              @for (code of c; track code) { <span>{{ code }}</span> }
            </code>
            <span style="display:flex;gap:10px;flex-wrap:wrap">
              <button type="button" class="btn btn-white" style="height:44px" (click)="copy(c)">{{ copied() ? w.copied : w.copy }}</button>
              <button type="button" class="btn btn-dark" style="height:44px" (click)="codes.set(null)">{{ w.recoveryDone }}</button>
            </span>
          </div>
        } @else if (steps().length) {
          <div class="soft" style="gap:6px" data-testid="security-recovery">
            <b>{{ w.recoveryHeading }}</b>
            <span class="muted">{{ recoveryLeft(p.recoveryLeft) }}</span>
            @if (p.manage) { <button type="button" class="linkbtn" style="align-self:flex-start" [disabled]="busy()" (click)="newCodes()">{{ w.recoveryNew }}</button> }
          </div>
        }

        @if (!p.manage) {
          <form class="soft" style="gap:10px" (submit)="confirm($event)" novalidate data-testid="security-gate">
            <span>{{ gateSent() || w.gate }}</span>
            @if (gateSent()) {
              <tb-field name="code" [label]="labels.code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [inputStyle]="codeStyle" testid="security-gate-code" />
              <button class="btn btn-blue" style="height:52px;align-self:flex-start" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
              <button type="button" class="linkbtn" style="align-self:flex-start" (click)="emailCode()">{{ labels.sendCode }}</button>
            } @else {
              <button type="button" class="btn btn-dark" style="height:48px;align-self:flex-start" [disabled]="busy()" (click)="emailCode()" data-testid="security-gate-send">{{ w.gateButton }}</button>
            }
          </form>
        } @else if (!codes()) {
          <h2 style="font-size:20px;font-weight:800;margin-top:8px">{{ w.addHeading }}</h2>
          @if (adding(); as a) {
            <form class="soft" style="gap:10px" (submit)="verify($event)" novalidate data-testid="security-adding">
              @if (a.kind === 'totp') {
                <span>{{ w.totpScan }}</span>
                <img [src]="a.qr" alt="" width="200" height="200" style="background:#FFFFFF;border-radius:12px" />
                <span class="muted" style="font-size:14px">{{ w.totpKey }}: <b style="letter-spacing:.06em;word-break:break-all">{{ a.secret }}</b></span>
              } @else {
                <span>{{ smsSent(a.to) }}</span>
              }
              <tb-field name="code" [label]="labels.code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [inputStyle]="codeStyle" testid="security-adding-code" />
              <span style="display:flex;gap:10px;flex-wrap:wrap">
                <button class="btn btn-blue" style="height:48px" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
                <button type="button" class="btn btn-white" style="height:48px" (click)="adding.set(null)">{{ back }}</button>
              </span>
            </form>
          } @else {
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
              @if (passkeysWork()) {
                <div class="soft" style="gap:8px">
                  <b>{{ w.addPasskey }}</b><span class="muted" style="font-size:14px">{{ w.passkeyNote }}</span>
                  <button type="button" class="btn btn-dark" style="height:44px;align-self:flex-start" [disabled]="busy()" (click)="addPasskey()" data-testid="security-add-passkey">{{ w.addPasskey }}</button>
                </div>
              }
              @if (!has('totp')) {
                <div class="soft" style="gap:8px">
                  <b>{{ w.addTotp }}</b><span class="muted" style="font-size:14px">{{ w.totpNote }}</span>
                  <button type="button" class="btn btn-dark" style="height:44px;align-self:flex-start" [disabled]="busy()" (click)="addApp()" data-testid="security-add-totp">{{ w.addTotp }}</button>
                </div>
              }
              @if (!has('sms')) {
                <div class="soft" style="gap:8px">
                  <b>{{ w.addSms }}</b><span class="muted" style="font-size:14px">{{ w.smsNote }}</span>
                  <button type="button" class="btn btn-dark" style="height:44px;align-self:flex-start" [disabled]="busy()" (click)="addTexts()" data-testid="security-add-sms">{{ w.addSms }}</button>
                </div>
              }
            </div>
          }
        }
        @if (err()) { <div class="notice bad" role="alert" data-testid="security-error">{{ err() }}</div> }
      } @else { <p class="muted" data-testid="security-loading">Loading…</p> }
    </div>
  `,
})
export class LoginSecurityPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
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
  /** the words saying the code went, once it has */
  readonly gateSent = signal('');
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

  stepName(f: Factor): string {
    return stepName(f.kind, f.name, f.phone);
  }

  stepLine(f: Factor): string {
    return stepLine(f.created, f.used);
  }

  recoveryLeft(n: number): string {
    return fillAuth(LOGIN_SECURITY.recoveryLeft, { n: String(n) });
  }

  smsSent(to: string): string {
    return fillAuth(LOGIN_SECURITY.smsSent, { to });
  }

  /** One change: what it said, or the API's refusal in its words (a window that's run out asks for the code again). */
  private async run<T>(work: () => Promise<T>): Promise<T | null> {
    this.busy.set(true);
    this.err.set('');
    try {
      return await work();
    } catch (x) {
      this.err.set(errorText(x));
      if (errorCode(x) === 'manage_first') { this.adding.set(null); this.gateSent.set(''); await this.load(); }
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  emailCode() {
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ message?: string }>('/api/auth/security', { op: 'code' }));
      this.gateSent.set(d.message || AUTH_WORDS.newCode);
    });
  }

  confirm(e: Event) {
    e.preventDefault();
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (code.length !== 6) { this.err.set(AUTH_WORDS.sixDigits); return; }
    return this.run(async () => {
      await firstValueFrom(this.api.post('/api/auth/security', { op: 'confirm', code }));
      await this.load();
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

  addTexts() {
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ to: string }>('/api/auth/security', { op: 'sms-start' }));
      this.adding.set({ kind: 'sms', to: d.to });
    });
  }

  verify(e: Event) {
    e.preventDefault();
    const a = this.adding();
    if (!a) return;
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (code.length !== 6) { this.err.set(a.kind === 'totp' ? AUTH_WORDS.totpEnter : AUTH_WORDS.sixDigits); return; }
    return this.run(async () => {
      const body = a.kind === 'totp' ? { op: 'totp-verify', factorId: a.factorId, code } : { op: 'sms-verify', code };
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
      if (errorCode(x) === 'manage_first') await this.load();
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
