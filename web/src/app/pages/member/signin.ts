import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS, cleanEmail, codeDigits } from '@/lib/authWords';
import { passkeyCancelled } from '@/lib/passkeys';
import { JOIN_WORDS, SIDE_HEADINGS } from '@/lib/memberWords';
import { safePath } from '@/lib/safePath';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { Passkeys } from '../../core/passkeys';
import { around, errorCode, errorText } from '../../core/errors';
import { CODE_STYLE, Field } from '../../shared/field';
import { AuthSide } from '../../shared/auth-side';
import { type Check, SecondStep } from '../../shared/second-step';
import { HEADER_WORDS } from '@/lib/marketplace';

/**
 * Logging in (POST /api/auth/signin): the API sets the cookies, then it's on to where they were going. With our own
 * sign-in a second step can come first (a passkey, an authenticator app, a text code, a code we email to a new device:
 * `SecondStep`), and a passkey can log them in on its own.
 */
@Component({
  selector: 'tb-signin',
  imports: [RouterLink, AuthSide, Field, SecondStep],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap"><div class="join">
      <tb-auth-side [heading]="heading" />
      <div class="formwrap">
        @if (check()) {
          <tb-second-step [check]="check()!" (done)="loggedIn()" (restart)="startAgain($event)" />
        } @else if (confirming()) {
          <!-- an account that hasn't confirmed its email yet: the code we sent, here, then on with joining -->
          <form (submit)="confirm($event)" novalidate data-testid="signin-confirm">
            <h1 style="font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1">{{ words.emailTitle }}</h1>
            <span class="muted" style="font-size:16px">{{ emailSub[0] }}<b style="color:var(--ink)">{{ confirming() }}</b>{{ emailSub[1] }}</span>
            <tb-field name="code" label="Email code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [error]="err()" [inputStyle]="codeStyle" />
            @if (notice()) { <span class="hint">{{ notice() }}</span> }
            <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? 'Checking…' : 'Verify email' }}</button>
            <button type="button" class="linkbtn" style="align-self:center" (click)="resend()">Send a new code</button>
            <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="confirming.set(''); err.set('')">{{ header.backToLogIn }}</button>
          </form>
        } @else {
        <form method="post" (submit)="submit($event)" novalidate data-testid="signin-form">
          <h1 style="font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1">{{ header.logIn }}.</h1>
          <span class="muted" style="font-size:16px">New to Tyrebiter? <a class="blue" routerLink="/join" [queryParams]="{ next: next() }" style="font-weight:700">{{ header.signUp }} ›</a></span>
          <label class="field"><span>Email</span><input class="input" name="email" type="email" autocomplete="email" data-testid="signin-email" /></label>
          <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="current-password" data-testid="signin-password" /></label>
          <a class="linkbtn" routerLink="/forgot" style="align-self:flex-start;margin-top:-6px">Forgot password?</a>
          @if (err()) { <div class="notice bad" role="alert" data-testid="signin-error">{{ err() }}</div> }
          <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" data-testid="signin-go">{{ busy() ? header.loggingIn : header.logIn }}</button>
          @if (passkeyReady()) {
            <button type="button" class="btn btn-white" style="height:52px;font-size:16px" [disabled]="busy()" (click)="passkey()" data-testid="signin-passkey">{{ labels.passkeyLogin }}</button>
          }
        </form>
        }
      </div>
    </div></div>
  `,
})
export class SignInPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly passkeys = inject(Passkeys);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly heading = SIDE_HEADINGS.signin;
  readonly labels = AUTH_LABELS;
  /** where they were going (a path on this site only), else their watchlist */
  readonly next = computed(() => safePath(this.query()?.get('next'), '/watchlist'));
  readonly words = JOIN_WORDS;
  readonly header = HEADER_WORDS;
  readonly emailSub = around(JOIN_WORDS.emailSub, 'email');
  readonly codeStyle = CODE_STYLE;
  readonly err = signal('');
  readonly notice = signal('');
  readonly busy = signal(false);
  /** the email of an account still to be confirmed */
  readonly confirming = signal('');
  /** the second step the API asked for, once the password was right */
  readonly check = signal<Check | null>(null);
  /** our own sign-in is on and this browser has passkeys: logging in with one alone is offered */
  readonly passkeyReady = signal(false);

  constructor() {
    inject(Title).setTitle(`${HEADER_WORDS.logIn} · Tyrebiter`);
    if (this.passkeys.works) void this.session.load().then((me) => this.passkeyReady.set(me.config?.signin === 'own'), () => undefined);
  }

  /** Logged in (the password alone, a second step, or a passkey): on to where they were going. */
  async loggedIn() {
    await this.session.signedInNow();
    await this.router.navigateByUrl(this.next());
  }

  /** The second step ran out: back to the password, saying why. */
  startAgain(words: string) {
    this.check.set(null);
    this.busy.set(false);
    this.err.set(words);
  }

  /** A passkey alone: the browser or phone asks which one, it signs our challenge, and they're logged in. */
  async passkey() {
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ ticket: string; options: Record<string, unknown> }>('/api/auth/passkey/options', {}));
      const credential = await this.passkeys.sign(d.options);
      await firstValueFrom(this.api.post('/api/auth/passkey', { ticket: d.ticket, credential }));
      await this.loggedIn();
    } catch (x) {
      if (!passkeyCancelled(x)) this.err.set(x instanceof HttpErrorResponse ? errorText(x) : AUTH_WORDS.passkeyFailed);
      this.busy.set(false);
    }
  }

  async submit(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const email = cleanEmail(f.get('email'));
    const password = String(f.get('password') || '');
    if (!email || !password) { this.err.set(AUTH_WORDS.enterBoth); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ check?: Check }>('/api/auth/signin', { email, password }));
      if (d?.check) { this.check.set(d.check); this.busy.set(false); return; }
      await this.loggedIn();
    } catch (x) {
      if (errorCode(x) === 'confirm_email') { this.confirming.set(email); this.notice.set(''); }
      this.err.set(errorCode(x) === 'confirm_email' ? '' : errorText(x));
      this.busy.set(false);
    }
  }

  async confirm(e: Event) {
    e.preventDefault();
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (code.length !== 6) { this.err.set(AUTH_WORDS.sixDigits); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/auth/join/verify', { email: this.confirming(), code }));
      await this.session.signedInNow();
      // the rest of joining (their details, their mobile), then where they were going
      await this.router.navigate(['/join'], { queryParams: { next: this.next() } });
    } catch (x) {
      this.err.set(errorText(x));
      this.busy.set(false);
    }
  }

  async resend() {
    try {
      const d = await firstValueFrom(this.api.post<{ message?: string }>('/api/auth/join/resend', { email: this.confirming() }));
      this.notice.set(d.message || AUTH_WORDS.newCode);
    } catch (x) {
      this.notice.set(errorText(x));
    }
  }
}
