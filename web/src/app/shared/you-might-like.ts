import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SUGGEST_LIMITS, SUGGESTIONS } from '@/lib/suggestWords';
import { Api, type ListLot } from '../core/api';
import { Session } from '../core/session';
import { LotCard } from './lot-card';

/**
 * The home page's "Listings you might like" (migration 134), as the reference site's home page has "Recommended for You": live
 * listings like the ones a member looked at, watched and bid on, and their saved searches asked for, worked out by the API
 * for them alone. The home page is the same for everyone (and kept at the edge), so it's asked for in the browser, only
 * when someone's logged in, and shows nothing until it has something to show. "About these" goes to its switch.
 */
@Component({
  selector: 'tb-you-might-like',
  imports: [RouterLink, LotCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (lots().length) {
      <section class="wrap mh-row" aria-labelledby="mh-like-h" data-testid="home-you-might-like">
        <div class="mh-rowhead"><h2 class="d3" id="mh-like-h">{{ w.title }}</h2><a class="more" routerLink="/account/recently-viewed" fragment="suggest">{{ w.about }} ›</a></div>
        <p class="muted" style="margin:-10px 0 18px;font-size:14px">{{ w.lede }}</p>
        <div class="grid">@for (l of lots(); track l.id) { <tb-lot-card [lot]="l" /> }</div>
      </section>
    }
  `,
})
export class YouMightLike {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly w = SUGGESTIONS;
  readonly lots = signal<ListLot[]>([]);

  constructor() {
    afterNextRender(() => void this.load());
  }

  private async load(): Promise<void> {
    if (!this.session.hasCookie()) return;
    try {
      const r = await firstValueFrom(this.api.extra<{ on: boolean; items: ListLot[] }>('/api/suggestions', { limit: String(SUGGEST_LIMITS.home) }));
      this.lots.set(r.on ? r.items.slice(0, SUGGEST_LIMITS.home) : []);
    } catch {
      // logged out after all, or it couldn't be reached: the home page is the same without it
    }
  }
}
