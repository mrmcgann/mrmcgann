import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input } from '@angular/core';
import { countdown, timeLeft } from '@/lib/format';
import { Tick } from '../core/tick';

/** Time left until a listing closes, by our clock (core/tick.ts): drawn once on the server, then ticking in the browser
 *  ("6d 03h 00m", or with `words` the listing's own "6 days, 3 hours, 0 minutes"). */
@Component({
  selector: 'tb-countdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `{{ text() }}`,
})
export class Countdown {
  readonly endsAt = input<string | null | undefined>(null);
  readonly words = input(false);
  private readonly tick = inject(Tick);
  readonly text = computed(() => {
    const end = this.endsAt() ? new Date(this.endsAt()!).getTime() : 0;
    const left = end - this.tick.now();
    return left > 0 ? (this.words() ? timeLeft(left) : countdown(left)) : 'Closed';
  });

  constructor() {
    const gone = inject(DestroyRef);
    afterNextRender(() => this.tick.use(gone));
  }
}
