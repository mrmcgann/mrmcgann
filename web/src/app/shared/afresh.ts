import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';

/** How long before it's worth asking again which versions are fine. */
export const ASK_EVERY = 5 * 60_000;

/**
 * A page that's been left open while Tyrebiter was updated. One from the version before works as it always did (its files are kept, and the
 * API still says everything it goes by); but one that's older than that, or from a version that was put back, is best started again. So
 * now and then, as somebody moves about or comes back to the tab, it asks which versions a page can be left open on (/api/version), and when
 * its own isn't one of them, the next link pressed is opened in full, as if they'd come from somewhere else. They only see the page they
 * asked for. Nothing's ever reloaded under anyone. (Loaded once the page is idle: app.ts.)
 */
@Component({ selector: 'tb-afresh', changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class Afresh {
  private asked = 0;
  private old = false;

  constructor() {
    const router = inject(Router);
    const gone = inject(DestroyRef);
    const moves = router.events.pipe(takeUntilDestroyed(gone));
    afterNextRender(() => {
      const mine = document.documentElement.dataset['release'];
      if (!mine || mine === 'local') return;
      this.asked = Date.now();
      const ask = () => { if (!document.hidden) void this.ask(mine); };
      moves.subscribe((e) => { if (e instanceof NavigationEnd) ask(); });
      document.addEventListener('visibilitychange', ask);
      document.addEventListener('click', this.pressed, true);
      gone.onDestroy(() => {
        document.removeEventListener('visibilitychange', ask);
        document.removeEventListener('click', this.pressed, true);
      });
    });
  }

  private async ask(mine: string) {
    if (this.old || Date.now() - this.asked < ASK_EVERY) return;
    this.asked = Date.now();
    try {
      const r = await fetch('/api/version', { headers: { Accept: 'application/json' } });
      const fine = r.ok ? ((await r.json()) as { fine?: unknown }).fine : null;
      this.old = Array.isArray(fine) && fine.length > 0 && !fine.includes(mine);
    } catch {
      // (it asks again next time)
    }
  }

  /** Before the page's own code hears of it, so the browser follows the link itself. */
  private readonly pressed = (e: MouseEvent) => {
    if (!this.old || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.origin !== location.origin) return;
    // (a place on this same page isn't somewhere else)
    if (a.pathname === location.pathname && a.search === location.search) return;
    e.stopPropagation();
  };
}
