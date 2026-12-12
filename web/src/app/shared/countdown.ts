import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { countdown } from '@/lib/format';

/** Time left until a listing closes: drawn once on the server, then ticking in the browser. */
@Component({
  selector: 'tb-countdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `{{ text() }}`,
})
export class Countdown {
  readonly endsAt = input<string | null | undefined>(null);
  private readonly now = signal(Date.now());
  readonly text = computed(() => {
    const end = this.endsAt() ? new Date(this.endsAt()!).getTime() : 0;
    const left = end - this.now();
    return left > 0 ? countdown(left) : 'Closed';
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const t = setInterval(() => this.now.set(Date.now()), 1000);
      destroyRef.onDestroy(() => clearInterval(t));
    });
  }
}
