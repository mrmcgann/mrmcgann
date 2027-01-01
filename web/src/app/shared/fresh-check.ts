import { ChangeDetectionStrategy, Component, Injector, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS } from '@/lib/authWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Passkeys } from '../core/passkeys';
import { Modal } from './modal';
import { SecondStep, type Check } from './second-step';

/**
 * Showing it's them again, before something that matters is changed (how they log in, where their money goes, who can act for them):
 * their own second step, or a code to their email when they haven't one (POST /api/auth/fresh). Right, and whatever they pressed is
 * sent again by itself (core/first.ts); closed, and it isn't done. For the staff pages (`staff`) it's their passkey and nothing else, asked
 * for straight away.
 */
@Component({
  selector: 'tb-fresh-check',
  imports: [Modal, SecondStep],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents', 'data-testid': 'fresh-check' },
  template: `
    <tb-modal [title]="labels.checkTitle + '.'" described="fresh-lede" (closed)="over.emit(false)">
      <p id="fresh-lede" class="muted">{{ staff() ? words.staffLede : words.freshLede }}</p>
      @if (check(); as c) { <tb-second-step [check]="c" [bare]="true" (done)="over.emit(true)" (restart)="start($event)" /> }
      @if (err()) {
        <div class="notice bad" role="alert" data-testid="fresh-error">{{ err() }}</div>
        @if (!check()) { <button type="button" class="btn btn-dark" style="height:48px" (click)="start()" data-testid="fresh-again">{{ staff() ? labels.again : labels.sendCode }}</button> }
      }
      <button type="button" class="linkbtn" style="align-self:center;color:var(--muted)" (click)="over.emit(false)" data-testid="fresh-cancel">{{ labels.cancel }}</button>
    </tb-modal>
  `,
})
export class FreshCheck {
  private readonly api = inject(Api);
  private readonly passkeys = inject(Passkeys);
  private readonly injector = inject(Injector);
  private readonly step = viewChild(SecondStep);
  readonly labels = AUTH_LABELS;
  readonly words = AUTH_WORDS;
  readonly staff = input(false);
  /** passed (true), or closed without it */
  readonly over = output<boolean>();
  readonly check = signal<Check | null>(null);
  readonly err = signal('');

  constructor() {
    afterNextRender(() => void this.start());
  }

  /** Asked for: the ways they have, and a code sent when that's the first of them. `why`: what was said about the last one. */
  async start(why = ''): Promise<void> {
    this.check.set(null);
    this.err.set(why);
    if (why) return;
    try {
      const d = await firstValueFrom(this.api.post<{ fresh?: boolean; check?: Check }>('/api/auth/fresh', this.staff() ? { staff: true } : {}));
      if (d.check && this.staff() && !this.passkeys.works) this.err.set(AUTH_WORDS.staffNoPasskeys);
      else if (d.check) {
        this.check.set(d.check);
        if (this.staff()) afterNextRender(() => void this.step()?.usePasskey(), { injector: this.injector });
      }
      else if (d.fresh) this.over.emit(true);
      else this.err.set(AUTH_WORDS.freshExpired);
    } catch (x) {
      this.err.set(errorText(x));
    }
  }
}
