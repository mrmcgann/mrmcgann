import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LOOK_AGAIN, RECENT_LIMITS } from '@/lib/recentWords';
import { Api, type ListLot } from '../core/api';
import { Session } from '../core/session';
import { LotCard } from './lot-card';

/**
 * The home page's "Look again" (migration 122), as the reference site's home page has it: the latest listings a member has looked
 * at that are still for sale, with the rest a tap away in Recently viewed. The home page is the same for everyone (and
 * kept at the edge), so it's asked for in the browser, only when someone's logged in, and shows nothing until it has
 * something to show.
 */
@Component({
  selector: 'tb-look-again',
  imports: [RouterLink, LotCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (lots().length) {
      <section class="wrap mh-row" aria-labelledby="mh-again-h" data-testid="home-look-again">
        <div class="mh-rowhead"><h2 class="d3" id="mh-again-h">{{ w.title }}</h2><a class="more" routerLink="/account/recently-viewed">{{ w.all }} ›</a></div>
        <div class="grid">@for (l of lots(); track l.id) { <tb-lot-card [lot]="l" /> }</div>
      </section>
    }
  `,
})
export class LookAgain {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly w = LOOK_AGAIN;
  readonly lots = signal<ListLot[]>([]);

  constructor() {
    afterNextRender(() => void this.load());
  }

  private async load(): Promise<void> {
    if (!this.session.hasCookie()) return;
    try {
      const r = await firstValueFrom(this.api.extra<{ remember: boolean; items: ListLot[] }>('/api/recently-viewed', { open: '1', limit: String(RECENT_LIMITS.home) }));
      this.lots.set(r.remember ? r.items.slice(0, RECENT_LIMITS.home) : []);
    } catch {
      // logged out after all, or it couldn't be reached: the home page is the same without it
    }
  }
}
