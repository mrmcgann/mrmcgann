import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ALERT_KINDS, MARKET_ALERT_NOTE, MARKET_ALERT_ROWS, alertOn, type AlertPrefs } from '@/lib/alerts';
import { REMIND_CHOICES, REMIND_HINT, isRemindHours } from '@/lib/reminders';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/**
 * What we send a member, kind by kind (profiles.notify), and the reminder for what they watch (migration 54). The
 * marketplace sends email and push, never a text (migration 55): push is chosen in the app, so the website has email.
 */
@Component({
  selector: 'tb-notify-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div id="notifications" data-testid="notify-settings">
      <h2 class="d3" style="font-size:36px;margin-bottom:8px">Notifications.</h2>
      @for (r of rows; track r[0]) {
        <div class="check" style="justify-content:space-between;flex-wrap:wrap">
          <b>{{ r[1] }}</b>
          <button class="switch" role="switch" [attr.aria-checked]="!!on()[r[0]]" (click)="flip(r[0])" [attr.aria-label]="'Email for ' + r[1]"><span class="track"><span class="knob"></span></span>Email</button>
        </div>
      }
      <label class="check" style="justify-content:space-between;flex-wrap:wrap;gap:10px">
        <span style="display:flex;flex-direction:column;gap:2px;min-width:0"><b>Reminder for things you watch</b><span class="muted" style="font-size:14px">{{ remindHint }}</span></span>
        <select class="input" style="width:auto;height:44px;font-size:15px;font-weight:700" (change)="pickRemind($any($event.target).value)" data-testid="remind-default">
          @for (c of choices; track c[1]) { <option [value]="c[0] ?? ''" [selected]="c[0] === remind()">{{ c[1] }}</option> }
        </select>
      </label>
      @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      <p class="hint" style="margin-top:12px">{{ saved() ? 'Saved. ' : '' }}{{ note }}</p>
    </div>
  `,
})
export class NotifySettings implements OnInit {
  private readonly api = inject(Api);
  readonly notify = input<AlertPrefs | null>(null);
  readonly remindDefault = input<number | null | undefined>(null);
  /** the "manage alerts" link's token (/u/[token]): saved for that member, without signing in */
  readonly token = input<string | null>(null);
  readonly rows = MARKET_ALERT_ROWS;
  readonly choices = REMIND_CHOICES;
  readonly remindHint = REMIND_HINT;
  readonly note = MARKET_ALERT_NOTE;
  readonly on = signal<Record<string, boolean>>({});
  readonly remind = signal<number | null>(null);
  readonly saved = signal(false);
  readonly err = signal('');

  ngOnInit() {
    // every kind as the member gets it now (a kind they haven't set does what the database does: src/lib/alerts.ts)
    this.on.set(Object.fromEntries(ALERT_KINDS.map((k) => [k, alertOn(this.notify(), k, 'email', true)])));
    const r = this.remindDefault();
    this.remind.set(isRemindHours(r) ? r : r === null ? null : 1);
  }

  private async save(body: Record<string, unknown>) {
    this.err.set('');
    try {
      const t = this.token();
      await firstValueFrom(this.api.post(t ? `/api/notify-settings?t=${encodeURIComponent(t)}` : '/api/notify-settings', body));
      this.saved.set(true);
    } catch (e) {
      this.err.set(errorText(e));
    }
  }

  flip(kind: string) {
    const next = { ...this.on(), [kind]: !this.on()[kind] };
    this.on.set(next);
    void this.save({ notify: Object.fromEntries(Object.entries(next).map(([k, email]) => [k, { sms: false, email }])) });
  }

  pickRemind(v: string) {
    const h = v ? Number(v) : null;
    this.remind.set(h);
    void this.save({ remindDefault: h });
  }
}
