import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input } from '@angular/core';
import { countdown, timeLeft } from '@/lib/format';
import { Tick } from '../core/tick';

/** Time left until a listing closes, by our clock (core/tick.ts): drawn once on the server, then ticking in the browser
 *  ("6d 03h 00m", or with `words` the listing's own "6 days, 3 hours, 0 minutes"). */
@Component({
  selector: 'tb-countdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (said(); as s) {<span aria-hidden="true">{{ text() }}</span><span class="sr-only">{{ s }}</span>} @else {{{ text() }}}`,
})
export class Countdown {
  readonly endsAt = input<string | null | undefined>(null);
  readonly words = input(false);
  /** what it's the time until, for a screen reader, where only the look of it says so ("Closes in") */
  readonly lead = input('');
  private readonly tick = inject(Tick);
  private readonly left = computed(() => (this.endsAt() ? new Date(this.endsAt()!).getTime() : 0) - this.tick.now());
  readonly text = computed(() => this.left() > 0 ? (this.words() ? timeLeft(this.left()) : countdown(this.left())) : 'Closed');
  /** the same in whole words, where what's shown is "6d 03h 00m", which is read out as letters */
  readonly said = computed(() => this.left() > 0 && (!this.words() || this.lead()) ? `${this.lead()} ${timeLeft(this.left())}`.trim() : '');

  constructor() {
    const gone = inject(DestroyRef);
    afterNextRender(() => this.tick.use(gone));
  }
}
