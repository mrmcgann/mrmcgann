import { ChangeDetectionStrategy, Component, PLATFORM_ID, computed, effect, inject, signal } from '@angular/core';
import { isPlatformBrowser, ViewportScroller } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { HELP_PAGE, HELP_TILES, helpSearch } from '@/lib/pageWords';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

interface Served { sections: [id: string, title: string, qs: [q: string, a: string][]][] }
type Item = { section: string; id: string; q: string; a: string };

/**
 * The help centre (the first website's /help): every answer, by section, and a search that finds answers as you type.
 * The questions and answers are the API's (Help, filled with the live fees: GET /api/legal/help); the page's own words
 * are both websites' (HELP_PAGE).
 */
@Component({
  selector: 'tb-help-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="center hero" style="padding-bottom:0">
        <span class="eyebrow" style="color:var(--blue)">{{ w.eyebrow }}</span>
        <h1 class="d2">{{ w.heading }}</h1>
        <p class="lede">{{ w.lede }}</p>
        <div class="help-search">
          <input class="input" type="search" [placeholder]="w.search" [value]="query()" (input)="query.set($any($event.target).value)" [attr.aria-label]="w.searchLabel" data-testid="help-search" />
          @let f = found();
          @if (f.words.length) {
            <div class="faq" data-testid="help-results" style="width:100%">
              @if (!f.hits.length) { <p class="muted" style="text-align:center">{{ w.none }}</p> }
              @for (h of f.hits; track h.id + h.q) { <details [open]="f.hits.length <= 3"><summary>{{ h.q }}</summary><p>{{ h.a }}</p></details> }
            </div>
          }
        </div>
      </div>
      @if (failed()) { <div class="notice bad" style="margin:32px auto 0;max-width:880px" role="alert">The answers didn't load. Refresh to try again.</div> }
      <nav class="four" aria-label="What Help covers" style="margin-top:40px" data-testid="help-tiles">
        @for (s of sections(); track s[0]; let i = $index) {
          <a class="tile" routerLink="/help" [fragment]="s[0]" style="padding:24px" [style.background]="'var(--' + tiles[i % tiles.length] + ')'"><b class="tile-h">{{ s[1] }}</b><span style="font-weight:600">{{ w.answers(s[2].length) }}</span></a>
        }
      </nav>
      @for (s of sections(); track s[0]) {
        <section [id]="s[0]" class="help-sec">
          <h2 class="d3">{{ s[1] }}.</h2>
          <div class="faq">@for (x of s[2]; track x[0]) { <details><summary>{{ x[0] }}</summary><p>{{ x[1] }}</p></details> }</div>
        </section>
      }
      <section>
        <div class="panel help-still">
          <div style="display:flex;flex-direction:column;gap:8px"><h2 class="d3">{{ w.stillTitle }}</h2><p class="muted" style="font-size:18px">{{ still }}</p></div>
          <a class="btn btn-dark" routerLink="/terms">{{ w.terms }}</a>
        </div>
      </section>
    </div>
  `,
  styles: `
    .help-search{width:min(780px,100%);display:flex;flex-direction:column;gap:14px}
    .help-search .input{height:60px;font-size:18px;border-radius:30px;padding:0 24px}
    .help-sec{display:flex;flex-direction:column;align-items:center;scroll-margin-top:96px}
    .help-sec h2{margin-bottom:16px;width:min(880px,100%)}
    .help-still{display:flex;justify-content:space-between;gap:32px;flex-wrap:wrap;align-items:center}
  `,
})
export class HelpPage {
  readonly w = HELP_PAGE;
  readonly tiles = HELP_TILES;
  readonly query = signal('');
  private readonly site = inject(Site);
  readonly still = HELP_PAGE.still(this.site.config.phone, this.site.config.email);
  private readonly served = toSignal(inject(Api).get<Served>('/api/legal/help').pipe(catchError(() => of(null))), { initialValue: undefined });
  readonly failed = computed(() => this.served() === null);
  readonly sections = computed(() => this.served()?.sections || []);
  private readonly items = computed<Item[]>(() => this.sections().flatMap(([id, section, qs]) => qs.map(([q, a]) => ({ section, id, q, a }))));
  readonly found = computed(() => helpSearch(this.items(), this.query()));

  constructor() {
    pageMeta()({ title: HELP_PAGE.title, description: HELP_PAGE.description, path: '/help' });
    // a link to one section (/help#h-selling) from another page: once the answers are here, go to it
    const fragment = inject(ActivatedRoute).snapshot.fragment;
    const scroller = inject(ViewportScroller);
    if (isPlatformBrowser(inject(PLATFORM_ID)) && fragment) {
      let done = false;
      effect(() => {
        if (done || !this.sections().length) return;
        done = true;
        setTimeout(() => scroller.scrollToAnchor(fragment));
      });
    }
  }
}
