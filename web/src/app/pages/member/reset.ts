import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AUTH_WORDS, PASSWORD_MIN } from '@/lib/authWords';
import { SIDE_HEADINGS } from '@/lib/memberWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { AuthSide } from '../../shared/auth-side';
import { Field } from '../../shared/field';

/** A new password, after the reset link in the email (/auth/callback signed them in and sent them here). */
@Component({
  selector: 'tb-reset',
  imports: [RouterLink, AuthSide, Field],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap"><div class="join">
      <tb-auth-side [heading]="heading" />
      <div class="formwrap">
        <form method="post" (submit)="save($event)" novalidate data-testid="reset-form">
          <h1 style="font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1">Choose a new password.</h1>
          <tb-field name="password" label="New password" type="password" autocomplete="new-password" testid="reset-password" />
          @if (err()) {
            <div class="notice bad" role="alert">{{ err() }}@if (expired()) { <a class="blue" routerLink="/forgot" style="font-weight:700"> Request a new one ›</a> }</div>
          } @else { <span class="hint" style="margin-top:-8px">At least {{ passwordMin }} characters.</span> }
          <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save password' }}</button>
        </form>
      </div>
    </div></div>
  `,
})
export class ResetPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly heading = SIDE_HEADINGS.reset;
  readonly passwordMin = PASSWORD_MIN;
  readonly err = signal('');
  readonly expired = signal(false);
  readonly busy = signal(false);

  constructor() { privatePage('Choose a new password'); }

  async save(e: Event) {
    e.preventDefault();
    const password = String(new FormData(e.target as HTMLFormElement).get('password') || '');
    if (password.length < PASSWORD_MIN) { this.err.set(AUTH_WORDS.shortPassword); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/auth/password', { password }));
      await this.router.navigateByUrl('/account');
    } catch (x) {
      // not signed in (the link ran out, or it was opened somewhere else): a new one from the forgotten-password page
      const out = x instanceof HttpErrorResponse && x.status === 401;
      this.expired.set(out);
      this.err.set(out ? AUTH_WORDS.resetExpired : errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
