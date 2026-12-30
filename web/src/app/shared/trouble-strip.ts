import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { TROUBLE, fromLine, statusPageFor } from '@/lib/steady';
import { whenOn } from '@/lib/when';
import { Session } from '../core/session';
import { Site } from '../core/site';
import { Steady } from '../core/steady';

/**
 * Said across the top of every page while Tyrebiter isn't answering (core/steady.ts): that we're still trying, or that they're
 * offline, how old what they can see is, and where to see what's happening. Over the page, not in it, so nothing moves under
 * a finger; and there from the start (empty), so a screen reader says it when it comes.
 */
@Component({
  selector: 'tb-trouble-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="ts" role="status">
      @if (line() || old()) {
        <div class="wrap">
          <div class="ts-in" data-testid="trouble">
            <p>@if (line(); as l) { <b data-testid="trouble-line">{{ l }}</b>&nbsp;}@if (old(); as o) { <span data-testid="trouble-old">{{ o }}</span> }</p>
            <button type="button" class="pill" (click)="again()" data-testid="trouble-again">{{ reload() ? w.reload : w.again }}</button>
            @if (statusPage && steady.state() === 'reaching') { <a [href]="statusPage" target="_blank" rel="noopener" data-testid="trouble-status">{{ w.status }}</a> }
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .ts{position:sticky;top:calc(env(safe-area-inset-top,0px) + 61px);z-index:39;height:0}
    .ts-in{margin-top:8px;background:var(--ink);color:#FFFFFF;border-radius:20px;padding:8px 8px 8px 20px;display:flex;align-items:center;flex-wrap:wrap;gap:10px 18px;font-size:14.5px;line-height:1.45;box-shadow:0 12px 34px rgba(0,0,0,.24)}
    p{flex:1 1 300px;padding:4px 0}
    b{font-weight:600}
    .pill{background:#FFFFFF;color:var(--ink)}
    a{font-size:14px;font-weight:600;text-decoration:underline;text-underline-offset:3px;padding:8px 4px}
  `,
})
export class TroubleStrip {
  readonly w = TROUBLE;
  readonly steady = inject(Steady);
  private readonly session = inject(Session);
  readonly statusPage = statusPageFor(inject(Site).config.publicOrigin);
  /** (moves on while something's said, so "from 9:41 pm" turns up when it's due) */
  private readonly now = signal(0);

  readonly line = computed(() => {
    const state = this.steady.state();
    return this.session.stillIn() ? TROUBLE.stillIn : this.steady.offline() ? TROUBLE.offline : state ? TROUBLE[state] : null;
  });
  readonly old = computed(() => fromLine(this.steady.from(), this.now(), (at) => whenOn(new Date(at).toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone, this.now())));
  /** we're answering, so what's on the page is as new as opening it again makes it */
  readonly reload = computed(() => !this.session.stillIn() && !this.steady.offline() && (this.steady.state() === null || this.steady.state() === 'broken'));

  constructor() {
    effect((done) => {
      if (!this.steady.browser || (this.steady.from() === null && !this.steady.state() && !this.steady.offline())) return;
      this.now.set(this.steady.now());
      const each = setInterval(() => this.now.set(this.steady.now()), 15_000);
      done(() => clearInterval(each));
    });
  }

  again(): void {
    if (this.session.stillIn()) void this.session.signOut();
    else if (this.reload()) location.reload();
    else this.steady.tryNow();
  }
}
