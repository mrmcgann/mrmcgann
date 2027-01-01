import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS, codeDigits, fillAuth, otherChannel } from '@/lib/authWords';
import { passkeyCancelled } from '@/lib/passkeys';
import { Api } from '../core/api';
import { Passkeys } from '../core/passkeys';
import { errorCode, errorText } from '../core/errors';
import { CODE_STYLE, Field } from './field';
import { LostSteps } from './lost-steps';

/** A login's second step, as the API asks for it (`{ check: { ticket, methods, to, channel, channels, trouble } }`). */
export interface Check {
  ticket: string;
  methods: string[];
  /** where a code went ("r•••@gmail.com", "•••• ••• 678"), when one has */
  to?: string;
  /** which way a code to their mobile went ("whatsapp" or "sms"), when one has */
  channel?: string;
  /** the ways a code to their mobile can go, their own first (both while WhatsApp is on, else "sms") */
  channels?: string[];
  /** why no code went, when the company that sends them isn't answering */
  trouble?: string;
}

/** The other ways under "Use another way", each a button that starts it. */
const WAYS: Record<string, string> = {
  passkey: AUTH_LABELS.checkPasskey, totp: AUTH_LABELS.checkApp, sms: AUTH_LABELS.checkSmsSend, recovery: AUTH_LABELS.checkRecovery,
};

/** What's said of a code that's gone, when it's to carry on with something and not to log in. */
const CARRY_ON = { checkEmail: 'freshEmail', checkSms: 'freshSms', checkWhatsApp: 'freshWhatsApp' } as const;

/**
 * Our own sign-in's second step (the reference site's way): after the password (or a forgotten password's code), the member's
 * passkey, their authenticator app's code, a code to their mobile (by WhatsApp or text message, the way they chose, with
 * the other way a tap away, as the reference site's "Send an SMS instead"), a code we email, or one of their recovery codes. The
 * first way the API offers that this browser can do is asked for (a passkey only where the browser has them); "Use
 * another way" lists the rest, and picking one starts it (a passkey's prompt, a code sent). Right, and `done` says so
 * (the API has set the cookies); a step that's run out sends them back to start again (`restart`, with the words to show).
 */
@Component({
  selector: 'tb-second-step',
  imports: [Field, LostSteps],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (lost()) {
      @defer (on immediate) { <tb-lost-steps [ticket]="check().ticket" (back)="lost.set(false)" (restart)="restart.emit($event)" /> }
    } @else {
    <form (submit)="submit($event)" novalidate data-testid="second-step">
      @if (!bare()) { <h1 style="font-size:clamp(34px,4vw,46px);font-weight:800;letter-spacing:-0.05em;line-height:1">{{ labels.checkTitle }}.</h1> }
      @switch (method()) {
        @case ('passkey') {
          <span class="muted" style="font-size:16px">{{ bare() ? words.freshPasskeyAsk : words.checkPasskeyAsk }}</span>
          <button type="button" class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" (click)="usePasskey()" data-testid="second-step-passkey">{{ busy() ? labels.checking : labels.checkPasskey }}</button>
        }
        @case ('sms') {
          @if (to()) {
            <span class="muted" style="font-size:16px" data-testid="second-step-sent">{{ said(by() === 'whatsapp' ? 'checkWhatsApp' : 'checkSms') }}</span>
            <tb-field name="code" [label]="labels.code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [inputStyle]="codeStyle" testid="second-step-code" />
            <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
          } @else {
            <span class="muted" style="font-size:16px">{{ mine() === 'whatsapp' ? words.checkWhatsAppAsk : words.checkSmsAsk }}</span>
            <button type="button" class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()" (click)="sendCode()" data-testid="second-step-text">{{ mine() === 'whatsapp' ? labels.checkWhatsAppSend : labels.checkSmsSend }}</button>
          }
        }
        @case ('recovery') {
          <span class="muted" style="font-size:16px">{{ words.recoveryEnter }}</span>
          <tb-field name="code" [label]="labels.recoveryCode" autocomplete="off" placeholder="xxxxx-xxxxx" testid="second-step-code" />
          <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
        }
        @default {
          <span class="muted" style="font-size:16px">{{ method() === 'email' ? said('checkEmail') : words.checkTotp }}</span>
          <tb-field name="code" [label]="labels.code" inputmode="numeric" autocomplete="one-time-code" [maxlength]="6" placeholder="••••••" [inputStyle]="codeStyle" testid="second-step-code" />
          <button class="btn btn-blue" style="height:60px;font-size:18px" [disabled]="busy()">{{ busy() ? labels.checking : labels.continue }}</button>
        }
      }
      @if (err()) { <div class="notice bad" role="alert" data-testid="second-step-error">{{ err() }}</div> }
      @else if (trouble()) { <div class="notice bad" role="alert" data-testid="second-step-trouble">{{ trouble() }}</div> }
      @if (notice()) { <span class="hint">{{ notice() }}</span> }
      @if (method() === 'email' || (method() === 'sms' && to())) {
        <button type="button" class="linkbtn" style="align-self:center" (click)="sendCode()">{{ labels.sendCode }}</button>
      }
      @if (method() === 'sms' && other(); as o) {
        <button type="button" class="linkbtn" style="align-self:center" [disabled]="busy()" (click)="sendCode(o)" data-testid="second-step-switch">{{ o === 'whatsapp' ? labels.sendWhatsAppInstead : labels.sendSmsInstead }}</button>
      }
      @if (others().length) {
        @if (choosing() || trouble()) {
          <div class="ways" style="display:flex;flex-direction:column;gap:8px">
            @for (m of others(); track m) {
              <button type="button" class="btn btn-soft" style="height:48px" (click)="pick(m)" [attr.data-testid]="'second-step-way-' + m">{{ way(m) }}</button>
            }
          </div>
        } @else {
          <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="choosing.set(true)" data-testid="second-step-other">{{ labels.checkOther }}</button>
        }
      }
      @if (losable() && (choosing() || trouble() || !others().length)) {
        <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="lost.set(true)" data-testid="second-step-lost">{{ labels.lost }}</button>
      }
    </form>
    }
  `,
})
export class SecondStep {
  private readonly api = inject(Api);
  private readonly passkeys = inject(Passkeys);
  readonly check = input.required<Check>();
  /** in a dialog that says what it's for: no heading of its own, and its words are about carrying on, not logging in */
  readonly bare = input(false);
  /** right: logged in (`reset`: a forgotten password's, so a new password comes next) */
  readonly done = output<{ reset: boolean }>();
  /** the step ran out or was tried too often: back to the start, with these words */
  readonly restart = output<string>();
  readonly labels = AUTH_LABELS;
  readonly words = AUTH_WORDS;
  readonly codeStyle = CODE_STYLE;
  readonly busy = signal(false);
  readonly err = signal('');
  readonly notice = signal('');
  readonly choosing = signal(false);
  /** none of them can be used any more (LostSteps) */
  readonly lost = signal(false);
  /** the way chosen (null: the first the API offered) */
  private readonly chosen = signal<string | null>(null);
  /** where the code went, once one has (the API's `to`, then a new one's) */
  private readonly sentTo = signal<string | null>(null);
  /** which way a code to their mobile went, once one has (the API's `channel`, then a new one's) */
  private readonly sentBy = signal<string | null>(null);

  /** the ways this browser can do (a passkey only where it has them) */
  private readonly usable = computed(() => this.check().methods.filter((m) => m !== 'passkey' || this.passkeys.works));
  readonly method = computed(() => this.chosen() ?? this.usable()[0] ?? 'email');
  readonly others = computed(() => this.usable().filter((m) => m !== this.method()));
  /** logging in with second steps of their own, which can be lost (a code to their email can't be) */
  readonly losable = computed(() => !this.bare() && !this.check().methods.includes('email'));
  /** where the code went: a new one's, else the API's when it sent one for this way at login */
  readonly to = computed(() => this.sentTo() ?? (this.method() === this.check().methods[0] ? this.check().to ?? null : null));
  /** which way a code to their mobile went: a new one's, else the API's when it sent one at login */
  readonly by = computed(() => this.sentBy() ?? (this.method() === this.check().methods[0] ? this.check().channel ?? null : null));
  /** no code went as they logged in, and why: said until one has gone or they've picked another way, which is there to pick */
  readonly trouble = computed(() => (this.chosen() === null && !this.to() ? this.check().trouble ?? '' : ''));
  /** the way the member chose for their codes */
  readonly mine = computed(() => this.check().channels?.[0] ?? 'sms');
  /** the other way a code to their mobile can go, when both are on offer */
  readonly other = computed(() => otherChannel(this.check().channels ?? [], this.by()));

  said(key: 'checkEmail' | 'checkSms' | 'checkWhatsApp'): string {
    return fillAuth(AUTH_WORDS[this.bare() ? CARRY_ON[key] : key], { to: this.to() ?? '' });
  }

  /** "Use another way"'s button: a code to their mobile is offered the way they chose. */
  way(m: string): string {
    return m === 'sms' && this.mine() === 'whatsapp' ? AUTH_LABELS.checkWhatsAppSend : WAYS[m];
  }

  pick(m: string): Promise<void> | void {
    this.chosen.set(m);
    this.sentTo.set(null);
    this.sentBy.set(null);
    this.choosing.set(false);
    this.err.set('');
    this.notice.set('');
    if (m === 'passkey') return this.usePasskey();
    if (m === 'sms') return this.sendCode();
  }

  private fail(x: unknown): void {
    if (errorCode(x) === 'check_expired') { this.restart.emit(errorText(x)); return; }
    this.err.set(errorText(x));
  }

  /**
   * The emailed code again, or a code to their mobile (where and which way it went come back): the way given (the other
   * way), else the way the last one went, else theirs.
   */
  async sendCode(channel?: string): Promise<void> {
    const again = this.method() === 'email' || (this.to() != null && !channel);
    const by = this.method() === 'sms' ? channel ?? this.by() : null;
    this.busy.set(true);
    this.err.set('');
    this.notice.set('');
    try {
      const body: Record<string, unknown> = { ticket: this.check().ticket, method: this.method() };
      if (by) body['channel'] = by;
      const d = await firstValueFrom(this.api.post<{ to?: string; channel?: string }>('/api/auth/check/send', body));
      if (d.to) this.sentTo.set(d.to);
      if (d.channel || by) this.sentBy.set(d.channel ?? by);
      if (again) this.notice.set(AUTH_WORDS.newCode);
    } catch (x) {
      this.fail(x);
    } finally {
      this.busy.set(false);
    }
  }

  async submit(e: Event): Promise<void> {
    e.preventDefault();
    const method = this.method();
    if (method === 'passkey') return this.usePasskey();
    const typed = new FormData(e.target as HTMLFormElement).get('code');
    const code = method === 'recovery' ? String(typed ?? '').trim() : codeDigits(typed);
    if (method !== 'recovery' && code.length !== 6) { this.err.set(method === 'totp' ? AUTH_WORDS.totpEnter : AUTH_WORDS.sixDigits); return; }
    if (method === 'recovery' && code.replace(/[^a-z0-9]/gi, '').length !== 10) { this.err.set(AUTH_WORDS.recoveryEnter); return; }
    return this.finish({ method, code });
  }

  /** The member's passkey signs the API's challenge for this login. */
  async usePasskey(): Promise<void> {
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ options: Record<string, unknown> }>('/api/auth/check/send', { ticket: this.check().ticket, method: 'passkey' }));
      const credential = await this.passkeys.sign(d.options);
      this.busy.set(false);
      await this.finish({ method: 'passkey', credential });
    } catch (x) {
      this.busy.set(false);
      if (passkeyCancelled(x)) return;
      if (x instanceof HttpErrorResponse) this.fail(x);
      else this.err.set(AUTH_WORDS.passkeyFailed);
    }
  }

  private async finish(body: Record<string, unknown>): Promise<void> {
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ reset?: boolean }>('/api/auth/check', { ticket: this.check().ticket, ...body }));
      this.done.emit({ reset: d.reset === true });
    } catch (x) {
      this.fail(x);
      this.busy.set(false);
    }
  }
}
