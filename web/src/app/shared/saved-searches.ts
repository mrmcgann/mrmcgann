import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SAVED_SEARCHES, newCount, savedFirst, savedParams, type SavedSearch } from '@/lib/savedSearches';
import { Api } from '../core/api';
import { Session } from '../core/session';

/**
 * The home page's "Your saved searches" (migration 153; register section 102): a member's saved searches with how many
 * listings are new on each since they last opened it, as the reference site's app counts them, those with something new first. One
 * opens newest first with the new ones marked. The home page is the same for everyone (and kept at the edge), so it's
 * asked for in the browser, only when someone's logged in, and shows nothing until they've saved one.
 */
@Component({
  selector: 'tb-saved-searches',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (items().length) {
      <section class="wrap mh-row" aria-labelledby="mh-saved-h" data-testid="home-saved">
        <div class="mh-rowhead"><h2 class="d3" id="mh-saved-h">{{ w.title }}</h2><a class="more" routerLink="/watchlist" fragment="searches">{{ w.all }} ›</a></div>
        <p class="muted" style="margin:-10px 0 18px;font-size:14px">{{ w.lede }}</p>
        <ul class="sslist">
          @for (s of items(); track s.id) {
            <li><a routerLink="/auctions" [queryParams]="params(s)" [attr.data-testid]="'home-saved-' + s.id">
              <span class="ssname">{{ s.label }}</span>
              @if (count(s.new_count); as n) { <b class="new-tag">{{ n }}</b> } @else if (s.new_count === 0) { <span class="muted ssnone">{{ w.nothing }}</span> }
            </a></li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    .sslist{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:10px 14px}
    .sslist a{display:flex;align-items:center;justify-content:space-between;gap:14px;height:100%;box-sizing:border-box;min-height:64px;padding:12px 18px;border-radius:20px;background:var(--panel);color:var(--ink);transition:background .15s ease}
    .sslist a:hover{background:#ECECF0}
    .ssname{min-width:0;font-size:16px;font-weight:700;letter-spacing:-0.01em;line-height:1.3;overflow-wrap:anywhere}
    .ssnone{flex-shrink:0;font-size:14px}
    /* on a phone they're a row to swipe, so they never push the listings a screen down */
    @media (max-width:760px){
      .sslist{display:flex;overflow-x:auto;scroll-snap-type:x proximity;margin-inline:calc(-1 * var(--gut, 16px));padding-inline:var(--gut, 16px);scrollbar-width:none}
      .sslist li{flex:0 0 min(78%,300px);scroll-snap-align:center}
    }
  `,
})
export class SavedSearchesRow {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly w = SAVED_SEARCHES;
  readonly count = newCount;
  readonly params = savedParams;
  readonly items = signal<SavedSearch[]>([]);

  constructor() {
    afterNextRender(() => void this.load());
  }

  private async load(): Promise<void> {
    if (!this.session.hasCookie()) return;
    try {
      this.items.set(savedFirst((await firstValueFrom(this.api.extra<{ items: SavedSearch[] }>('/api/saved-searches'))).items));
    } catch {
      // logged out after all, or it couldn't be reached: the home page is the same without it
    }
  }
}
