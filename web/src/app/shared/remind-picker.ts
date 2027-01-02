import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { REMIND_CHOICES, REMIND_WORDS, isRemindHours, remindOption, type RemindHours } from '@/lib/reminders';
import { Api } from '../core/api';

/**
 * A watched listing's reminder (migration 54): 1, 12 or 24 hours before it closes, or none, and "Always use this" to keep
 * the choice for the next listing they watch, as the reference site does.
 */
@Component({
  selector: 'tb-remind-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <span class="remind-pick">
      <label>
        <span class="sr-only">Reminder</span>
        <select class="input" (change)="pick($any($event.target).value)" aria-label="Reminder before it closes" [attr.data-testid]="'remind-' + lotId()">
          @for (c of choices; track c[1]) { <option [value]="c[0] ?? ''" [selected]="c[0] === hours()">{{ option(c[0], c[1]) }}</option> }
        </select>
      </label>
      @if (state() === 'changed') { <button type="button" class="linkbtn" (click)="always()" [attr.data-testid]="'remind-always-' + lotId()">{{ words.always }}</button> }
      @if (state() === 'always') { <span class="hint" style="margin:0">{{ words.alwaysSaved }}</span> }
      @if (state() === 'error') { <span class="hint" style="margin:0;color:var(--berry-ink)">{{ words.failed }}</span> }
    </span>
  `,
})
export class RemindPicker {
  private readonly api = inject(Api);
  readonly lotId = input.required<number>();
  readonly initial = input<number | null>(null);
  /** the reminder that was saved (null: none), so the page showing it keeps it */
  readonly changed = output<RemindHours | null>();
  readonly choices = REMIND_CHOICES;
  readonly hours = linkedSignal<RemindHours | null>(() => { const h = this.initial(); return isRemindHours(h) ? h : null; });
  readonly state = signal<'' | 'changed' | 'always' | 'error'>('');

  readonly option = remindOption;
  readonly words = REMIND_WORDS;

  private async send(body: Record<string, unknown>) {
    try { await firstValueFrom(this.api.post('/api/watch', { lotId: this.lotId(), ...body })); return true; } catch { return false; }
  }

  async pick(v: string) {
    const next = v ? (Number(v) as RemindHours) : null;
    this.hours.set(next);
    const ok = await this.send({ remindHours: next });
    this.state.set(ok ? 'changed' : 'error');
    if (ok) this.changed.emit(next);
  }

  async always() {
    this.state.set((await this.send({ remindHours: this.hours(), always: true })) ? 'always' : 'error');
  }
}
