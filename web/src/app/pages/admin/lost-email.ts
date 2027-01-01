import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LOST_EMAIL } from '@/lib/staffRoles';
import { staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Staff } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';

/** An account on its way to another email address, or a member's second steps on their way off (signin.lift_of(), migration 181). */
export interface AccountLift { kind: 'email' | 'steps'; email: string | null; asked: string; at: string; staff: boolean; how: string | null }

/**
 * For somebody who's rung to say they've lost the email address on their account (migrations 181 and 182): what we can do and can't, how to
 * check it's them, and starting it ('account-email': it takes two of us and three days). One that's under way, with stopping it.
 */
@Component({
  selector: 'tb-lost-email',
  imports: [StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="lost-email">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      @if (lift(); as l) {
        <div class="notice" data-testid="lost-email-lift">{{ l.kind === 'email' ? w.lift(l.email || '', when(l.at)) : w.steps(when(l.at)) }}</div>
        @if (staff.can('account-email-stop')) {
          <span class="pill-row"><tb-staff-action action="account-email-stop" [payload]="{ userId: userId() }" [label]="w.stop" tone="bad" [confirmText]="w.stopAsk" testid="lost-email-stop" (done)="changed.emit($event)" /></span>
        }
      } @else if (!deleted()) {
        <p class="hint" style="margin:0">{{ w.lede }}</p>
        @if (!open()) {
          <span class="pill-row"><button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="open.set(true)" data-testid="lost-email-open">{{ w.open }}</button></span>
        } @else {
          <form style="display:flex;flex-direction:column;gap:10px;max-width:520px" (submit)="start($event)" novalidate>
            <label class="field"><span>{{ w.email }}</span><input class="input" type="email" autocomplete="off" [value]="email()" (input)="email.set($any($event.target).value)" data-testid="lost-email-to" /></label>
            <label class="field"><span>{{ w.how }}</span><textarea class="input" rows="3" maxlength="300" style="height:auto;padding:12px 14px" [value]="how()" (input)="how.set($any($event.target).value)" aria-describedby="lost-email-hint" data-testid="lost-email-how"></textarea></label>
            <p class="hint" id="lost-email-hint" style="margin:0">{{ w.howHint }}</p>
            <span><button type="submit" class="btn btn-dark" [disabled]="busy()" data-testid="lost-email-go">{{ w.go }}</button></span>
            @if (err()) { <div class="notice" role="alert" data-testid="lost-email-said">{{ err() }}</div> }
          </form>
        }
      }
    </div>
  `,
})
export class LostEmail {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  readonly w = LOST_EMAIL;
  readonly userId = input.required<string>();
  readonly lift = input<AccountLift | null>(null);
  readonly deleted = input(false);
  /** something's changed: what the API said */
  readonly changed = output<unknown>();
  readonly open = signal(false);
  readonly email = signal('');
  readonly how = signal('');
  readonly busy = signal(false);
  readonly err = signal('');

  when(iso: string): string { return staffWhen(iso, ''); }

  async start(e: Event): Promise<void> {
    e.preventDefault();
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<unknown>('/api/admin/account-email', { userId: this.userId(), email: this.email().trim(), how: this.how().trim() }));
      this.open.set(false);
      this.changed.emit(d);
    } catch (x) {
      // (usually who's been asked to say yes: what they typed stays, to be sent again just as it is)
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
