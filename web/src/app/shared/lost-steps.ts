import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS, codeDigits, fillAuth } from '@/lib/authWords';
import { Api } from '../core/api';
import { errorCode, errorText } from '../core/errors';
import { CODE_STYLE, Field } from './field';
import type { Check } from './second-step';

/**
 * Every second step lost, at a log-in's second step (POST /api/auth/check/lost; migration 181): what happens and how long it takes, a code to
 * their email, and then their second steps come off a few days later, unless one of them's used meanwhile. Nobody on our team can do it for them.
 */
@Component({
  selector: 'tb-lost-steps',
  imports: [Field],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <form (submit)="next($event)" novalidate data-testid="lost-steps">
      <h1 style="font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1">{{ labels.checkTitle }}.</h1>
      @if (done()) {
        <div class="notice good" role="status" data-testid="lost-done">{{ done() }}</div>
      } @else {
        <span class="muted" style="font-size:16px">{{ check() ? sent() : words.lostLede }}</span>
        @if (check()) { <tb-field name="code" [label]="labels.code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [inputStyle]="codeStyle" testid="lost-code" /> }
        <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" data-testid="lost-next">{{ busy() ? labels.checking : check() ? labels.continue : labels.lostSend }}</button>
      }
      @if (err()) { <div class="notice bad" role="alert" data-testid="lost-error">{{ err() }}</div> }
      <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="back.emit()" data-testid="lost-back">{{ labels.back }}</button>
    </form>
  `,
})
export class LostSteps {
  private readonly api = inject(Api);
  /** the log-in's own second step, which is still there to go back to */
  readonly ticket = input.required<string>();
  readonly back = output<void>();
  /** that second step has run out: back to the start, with these words */
  readonly restart = output<string>();
  readonly labels = AUTH_LABELS;
  readonly words = AUTH_WORDS;
  readonly codeStyle = CODE_STYLE;
  readonly busy = signal(false);
  readonly err = signal('');
  readonly check = signal<Check | null>(null);
  readonly done = signal('');

  sent(): string {
    return fillAuth(AUTH_WORDS.lostCode, { to: this.check()?.to ?? '' });
  }

  async next(e: Event): Promise<void> {
    e.preventDefault();
    const c = this.check(), code = codeDigits(new FormData(e.target as HTMLFormElement).get('code'));
    if (c && code.length !== 6) { this.err.set(AUTH_WORDS.sixDigits); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ check?: Check; message?: string }>('/api/auth/check/lost', c ? { ticket: c.ticket, code } : { ticket: this.ticket() }));
      if (d.message) this.done.set(d.message);
      else if (d.check) this.check.set(d.check);
    } catch (x) {
      if (errorCode(x) === 'check_expired') this.restart.emit(errorText(x));
      else this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
