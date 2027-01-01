import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AUTH_WORDS, PASSWORD_MIN, cleanEmail, codeDigits, emailOk } from '@/lib/authWords';
import { SIDE_HEADINGS } from '@/lib/memberWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { AuthSide } from '../../shared/auth-side';
import { CODE_STYLE, Field } from '../../shared/field';
import { type Check, SecondStep } from '../../shared/second-step';
import { HEADER_WORDS } from '@/lib/marketplace';

const H1 = 'font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1';

/**
 * A forgotten password: the email, then the code we email (the email has a link too, which ends at /reset), then a new
 * password. The API says the same whether or not the email has an account. With our own sign-in, a member who has a
 * second step is asked for it too (`SecondStep`): the emailed code alone never gets past one.
 */
@Component({
  selector: 'tb-forgot',
  imports: [RouterLink, AuthSide, Field, SecondStep],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap"><div class="join">
      <tb-auth-side [heading]="heading" />
      <div class="formwrap">
        @switch (stage()) {
          @case ('check') {
            <tb-second-step [check]="check()!" (done)="checked()" (restart)="startAgain($event)" />
          }
          @case ('email') {
            <form method="post" (submit)="sendEmail($event)" novalidate data-testid="forgot-email">
              <h1 [style]="h1">Reset your password.</h1>
              <span class="muted" style="font-size:16px">Enter your email and we'll send you a code to reset it.</span>
              <tb-field name="email" label="Email" type="email" autocomplete="email" [value]="email()" [error]="err()" testid="forgot-email-input" />
              <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? 'Sending…' : 'Send a code' }}</button>
              <a class="linkbtn" routerLink="/signin" style="align-self:center">{{ backToLogIn }}</a>
            </form>
          }
          @case ('code') {
            <form (submit)="checkCode($event)" novalidate data-testid="forgot-code">
              <h1 [style]="h1">Check your email.</h1>
              <span class="muted" style="font-size:16px">{{ message() }}</span>
              <tb-field name="code" label="Code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="digits()" [placeholder]="dots()" [error]="err()" [inputStyle]="codeStyle" testid="forgot-code-input" />
              <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? 'Checking…' : 'Continue' }}</button>
              <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="stage.set('email'); err.set('')">Use a different email</button>
            </form>
          }
          @default {
            <form method="post" (submit)="savePassword($event)" novalidate data-testid="forgot-password">
              <h1 [style]="h1">Choose a new password.</h1>
              <tb-field name="password" label="New password" type="password" autocomplete="new-password" [error]="err()" testid="forgot-new-password" />
              @if (!err()) { <span class="hint" style="margin-top:-8px">At least {{ passwordMin }} characters.</span> }
              <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save password' }}</button>
            </form>
          }
        }
      </div>
    </div></div>
  `,
})
export class ForgotPage {
  readonly backToLogIn = HEADER_WORDS.backToLogIn;
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly heading = SIDE_HEADINGS.forgot;
  readonly codeStyle = CODE_STYLE;
  readonly passwordMin = PASSWORD_MIN;
  readonly h1 = H1;
  readonly stage = signal<'email' | 'code' | 'check' | 'password'>('email');
  /** the member's second step, when the API asks for it after the code */
  readonly check = signal<Check | null>(null);
  readonly email = signal('');
  readonly message = signal('');
  /** how many digits the code we've sent has: the API says */
  readonly digits = signal(6);
  readonly dots = computed(() => '•'.repeat(this.digits()));
  readonly err = signal('');
  readonly busy = signal(false);

  constructor() { privatePage('Reset your password'); }

  private async run(work: () => Promise<void>) {
    this.busy.set(true);
    this.err.set('');
    try { await work(); } catch (x) { this.err.set(errorText(x)); } finally { this.busy.set(false); }
  }

  sendEmail(e: Event) {
    e.preventDefault();
    const email = cleanEmail(new FormData(e.target as HTMLFormElement).get('email'));
    if (!emailOk(email)) { this.err.set(AUTH_WORDS.badEmail); return; }
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ message?: string; digits?: number }>('/api/auth/forgot', { email }));
      this.email.set(email);
      this.digits.set(d.digits ?? 6);
      this.message.set(d.message || AUTH_WORDS.resetSent.replace('{email}', email));
      this.stage.set('code');
    });
  }

  checkCode(e: Event) {
    e.preventDefault();
    const code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (code.length !== this.digits()) { this.err.set(AUTH_WORDS.allDigits.replace('{n}', String(this.digits()))); return; }
    return this.run(async () => {
      const d = await firstValueFrom(this.api.post<{ check?: Check }>('/api/auth/forgot/verify', { email: this.email(), code }));
      if (d?.check) { this.check.set(d.check); this.stage.set('check'); return; }
      await this.session.signedInNow();
      this.stage.set('password');
    });
  }

  /** The second step passed: logged in, so the new password comes next. */
  async checked() {
    await this.session.signedInNow();
    this.stage.set('password');
  }

  /** It ran out: start again with the email, saying why. */
  startAgain(words: string) {
    this.check.set(null);
    this.stage.set('email');
    this.err.set(words);
  }

  savePassword(e: Event) {
    e.preventDefault();
    const password = String(new FormData(e.target as HTMLFormElement).get('password') || '');
    if (password.length < PASSWORD_MIN) { this.err.set(AUTH_WORDS.shortPassword); return; }
    return this.run(async () => {
      await firstValueFrom(this.api.post('/api/auth/password', { password }));
      await this.router.navigateByUrl('/account');
    });
  }
}
