import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { countdown, timeLeft } from '@/lib/format';

/** Time left until a listing closes: drawn once on the server, then ticking in the browser ("6d 03h 00m", or with
 *  `words` the listing's own "6 days, 3 hours, 0 minutes"). */
@Component({
  selector: 'tb-countdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `{{ text() }}`,
})
export class Countdown {
  readonly endsAt = input<string | null | undefined>(null);
  readonly words = input(false);
  private readonly now = signal(Date.now());
  readonly text = computed(() => {
    const end = this.endsAt() ? new Date(this.endsAt()!).getTime() : 0;
    const left = end - this.now();
    return left > 0 ? (this.words() ? timeLeft(left) : countdown(left)) : 'Closed';
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const t = setInterval(() => this.now.set(Date.now()), 1000);
      destroyRef.onDestroy(() => clearInterval(t));
    });
  }
}
