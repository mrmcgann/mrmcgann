import { type DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Steady } from './steady';

/**
 * The time by our clock (core/steady.ts), a second at a time, for everything on a page that counts down: they all change together, as
 * each second starts, so an auction that closes at nine says so at nine. Only while something's using it.
 */
@Injectable({ providedIn: 'root' })
export class Tick {
  private readonly steady = inject(Steady);
  private readonly at = signal(Date.now());
  readonly now = this.at.asReadonly();
  private users = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  use(gone: DestroyRef): void {
    if (++this.users === 1) this.go();
    gone.onDestroy(() => { if (--this.users === 0) clearTimeout(this.timer); });
  }

  private go(): void {
    const t = this.steady.now();
    this.at.set(t);
    // (a moment after the second has started, never a moment before)
    this.timer = setTimeout(() => this.go(), 1005 - (t % 1000));
  }
}
