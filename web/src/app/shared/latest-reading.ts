import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { READING, READING_PAGE, type ArticleCard as Card } from '@/lib/articles';
import { Api } from '../core/api';
import { ArticleCard } from './article-card';

/** The home page's row from Reviews & advice (migration 168): the four newest, whatever section they're in. Nothing until there are some. */
@Component({
  selector: 'tb-latest-reading',
  imports: [RouterLink, ArticleCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `.lr{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:34px 24px}`,
  template: `
    @if (items().length) {
      <section class="wrap mh-row" data-testid="home-reading">
        <div class="mh-rowhead"><h2 class="d3">{{ w.title }}</h2><a class="more" [routerLink]="root">{{ w.everything }} ›</a></div>
        <div class="lr">@for (a of items(); track a.id) { <tb-article-card [card]="a" /> }</div>
      </section>
    }
  `,
})
export class LatestReading {
  readonly w = READING_PAGE;
  readonly root = READING;
  private readonly front = toSignal(inject(Api).get<{ sections: { items: Card[] }[] }>('/api/articles').pipe(catchError(() => of({ sections: [] }))), { initialValue: { sections: [] } });
  readonly items = computed(() => latest(this.front().sections));
}

/** The newest four of every section's newest. */
export const latest = (sections: { items: Card[] }[], n = 4): Card[] =>
  sections.flatMap((s) => s.items).sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at) || b.id - a.id).slice(0, n);
