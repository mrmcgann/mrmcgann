import { HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { AUTH_WORDS, codeDigits } from '@/lib/authWords';
import { TWO_STEP_PAGE } from '@/lib/staffWords';
import { safePath } from '@/lib/safePath';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { CODE_STYLE } from '../../shared/field';
import { AuthSide } from '../../shared/auth-side';

type Mode = { k: 'loading' } | { k: 'enrol'; factorId: string; qr: string; secret: string } | { k: 'verify'; factorId: string | null } | { k: 'error'; text: string };

/**
 * Two-step sign-in with an authenticator app (/security/two-step): admins pass it every time they sign in, before
 * anything in Admin works, and the database checks it too, so a stolen password alone isn't enough. Set up once (the
 * QR code and key from POST /api/auth/two-step op "start"), then the app's code each time (op "verify"); the API keeps
 * the stronger sign-in in the same cookies, and it's back to where they were going.
 */
@Component({
  selector: 'tb-two-step',
  imports: [AuthSide, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap"><div class="join">
      <tb-auth-side [heading]="w.side" [perkList]="w.perks" [noteText]="w.note" />
      <div class="formwrap">
        <form (submit)="submit($event)" novalidate style="display:flex;flex-direction:column;gap:16px" data-testid="two-step">
          <h1 style="font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1">{{ w.heading }}</h1>
          @switch (mode().k) {
            @case ('loading') { <span class="muted">{{ w.loading }}</span> }
            @case ('error') { <div class="notice bad" role="alert" data-testid="two-step-error">{{ errorWords() }}</div> }
            @case ('verify') {
              <span class="muted" style="font-size:16px">{{ w.verify }}</span>
              <ng-container *ngTemplateOutlet="codeBox" />
            }
            @case ('enrol') {
              <span class="muted" style="font-size:16px">{{ w.enrol }}</span>
              <ol class="ts-steps">
                <li><b>{{ w.steps[0][0] }}</b><span>{{ w.steps[0][1] }}</span></li>
                <li><b>{{ w.steps[1][0] }}</b><span>{{ w.steps[1][1] }}</span>
                  <img [src]="qr()" [alt]="w.qrAlt" width="184" height="184" class="ts-qr" data-testid="totp-qr" />
                  <span class="ts-key">{{ w.cantScan }} <code data-testid="totp-secret">{{ grouped() }}</code>
                    <button type="button" class="copybtn" (click)="copy()">{{ copied() ? w.copied : w.copy }}</button></span>
                </li>
                <li><b>{{ w.steps[2][0] }}</b><span>{{ w.steps[2][1] }}</span></li>
              </ol>
              <ng-container *ngTemplateOutlet="codeBox" />
            }
          }
          <ng-template #codeBox>
            <label class="field"><span>{{ w.code }}</span>
              <input [class]="err() ? 'input err' : 'input'" id="totp" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"
                     [value]="code()" (input)="typed($event)" [attr.aria-invalid]="!!err()" data-testid="totp-code" [style]="codeStyle" />
              @if (err()) { <span class="errmsg" role="alert">{{ err() }}</span> }
            </label>
            <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" data-testid="totp-go">{{ busy() ? w.checkingCode : w.go }}</button>
          </ng-template>
        </form>
      </div>
    </div></div>
  `,
})
export class TwoStepPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = TWO_STEP_PAGE;
  readonly codeStyle = CODE_STYLE;
  /** where they were going (a path on this site only), else Admin */
  readonly next = computed(() => safePath(this.query()?.get('next'), '/admin'));
  readonly mode = signal<Mode>({ k: 'loading' });
  readonly code = signal('');
  readonly err = signal('');
  readonly busy = signal(false);
  readonly copied = signal(false);
  readonly qr = computed(() => { const m = this.mode(); return m.k === 'enrol' ? m.qr : ''; });
  readonly grouped = computed(() => { const m = this.mode(); return m.k === 'enrol' ? m.secret.replace(/(.{4})/g, '$1 ').trim() : ''; });
  readonly errorWords = computed(() => { const m = this.mode(); return m.k === 'error' ? m.text : ''; });

  constructor() {
    privatePage(TWO_STEP_PAGE.title);
    afterNextRender(() => void this.start());
  }

  private async start(): Promise<void> {
    if (!(await this.session.member(this.router.url))) return;
    try {
      const state = await firstValueFrom(this.api.get<{ level: string; ready: boolean }>('/api/auth/two-step'));
      if (state.level === 'aal2') { await this.router.navigateByUrl(this.next(), { replaceUrl: true }); return; }
      if (state.ready) { this.mode.set({ k: 'verify', factorId: null }); return; }
      // not set up yet: the QR code and key for their authenticator app (a half-finished set-up is cleared first)
      const set = await firstValueFrom(this.api.post<{ ready?: boolean; factorId?: string; qr?: string; secret?: string }>('/api/auth/two-step', { op: 'start' }));
      if (set.ready || !set.factorId || !set.qr || !set.secret) this.mode.set({ k: 'verify', factorId: null });
      else this.mode.set({ k: 'enrol', factorId: set.factorId, qr: set.qr, secret: set.secret });
    } catch (e) {
      this.mode.set({ k: 'error', text: errorText(e, e instanceof HttpErrorResponse && e.status === 401 ? AUTH_WORDS.totpSignInAgain : AUTH_WORDS.totpSetupFailed) });
    }
  }

  typed(e: Event): void {
    const el = e.target as HTMLInputElement;
    const digits = el.value.replace(/\D/g, '').slice(0, 6);
    el.value = digits;
    this.code.set(digits);
  }

  copy(): void {
    const m = this.mode();
    if (m.k !== 'enrol') return;
    navigator.clipboard?.writeText(m.secret).then(() => this.copied.set(true)).catch(() => undefined);
  }

  async submit(e: Event): Promise<void> {
    e.preventDefault();
    const m = this.mode();
    if (m.k !== 'enrol' && m.k !== 'verify') return;
    const clean = codeDigits(this.code());
    if (clean.length !== 6) { this.err.set(AUTH_WORDS.totpEnter); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/auth/two-step', { op: 'verify', code: clean, ...(m.factorId ? { factorId: m.factorId } : {}) }));
      await this.session.signedInNow();
      await this.router.navigateByUrl(this.next(), { replaceUrl: true });
    } catch (x) {
      this.err.set(errorText(x, AUTH_WORDS.totpWrong));
      this.code.set('');
      this.busy.set(false);
    }
  }
}
