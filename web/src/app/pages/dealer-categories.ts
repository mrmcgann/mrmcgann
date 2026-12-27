import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { DEALER_TYPES, DEALER_TYPE_ORDER, DIRECTORY_STATE_NAMES, DIRECTORY_WORDS, type DirectoryIndex, directoryHref, isDealerType, isDirectoryState,
  makeIn, placeIn, typeIn } from '@/lib/dealerDirectory';
import { makeOfSlug } from '@/lib/dealerMakes';
import { breadcrumbJsonLd } from '@/lib/seo';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

interface Link { label: string; href: string }
interface Group { name: string; links: Link[] }

/**
 * All dealer categories (/dealers/all-categories): the reference site's "All Vehicle Dealer Categories" in Tyrebiter's words.
 * Every state, every suburb (under its state), every make (migration 111: its dealers our team has checked, in Australia
 * and in each state) and every kind of dealer in the directory, each with how many dealers, from the API's index of it
 * (GET /api/dealers/index). Kept out of search engines while there's nobody in it.
 */
@Component({
  selector: 'tb-dealer-categories-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap dc">
      <div class="dc-top">
        <nav class="eyebrow" style="color:var(--urgent)" aria-label="Where you are"><a routerLink="/dealers">{{ w.title }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span><span aria-current="page">{{ w.categories }}</span></nav>
        <h1 class="d2">{{ w.categories }}.</h1>
        <p class="lede" style="margin:0">{{ w.categoriesLede }}</p>
        <nav class="pill-row" aria-label="The directory">
          <a class="pill pill-soft" routerLink="/dealers">{{ w.allDealers }}</a>
          <a class="pill pill-dark" routerLink="/dealers/all-categories" aria-current="page">{{ w.dealerTypes }}</a>
        </nav>
      </div>
      @if (index(); as i) {
        @if (!i.total) {
          <div class="empty" data-testid="dc-empty"><b>{{ w.empty }}</b><a class="btn btn-blue" routerLink="/account/store">{{ w.openStore }}</a></div>
        } @else {
          <div class="dc-sec" role="region" aria-labelledby="dc-states" data-testid="dc-states">
            <h2 id="dc-states">{{ w.byState }}</h2>
            <div class="pill-row">@for (l of states(); track l.href) { <a class="pill pill-soft" [routerLink]="l.href">{{ l.label }}</a> }</div>
          </div>
          <div class="dc-sec" role="region" aria-labelledby="dc-towns" data-testid="dc-towns">
            <h2 id="dc-towns">{{ w.bySuburb }}</h2>
            @for (g of towns(); track g.name) {
              <h3>{{ g.name }}</h3>
              <div class="pill-row">@for (l of g.links; track l.href) { <a class="pill pill-soft" [routerLink]="l.href">{{ l.label }}</a> }</div>
            }
          </div>
          @if (makes().length) {
            <div class="dc-sec" role="region" aria-labelledby="dc-makes" data-testid="dc-makes">
              <h2 id="dc-makes">{{ w.byMake }}</h2>
              <div class="pill-row">@for (l of makes(); track l.href) { <a class="pill pill-soft" [routerLink]="l.href">{{ l.label }}</a> }</div>
              @for (g of stateMakes(); track g.name) {
                <h3>{{ g.name }}</h3>
                <div class="pill-row">@for (l of g.links; track l.href) { <a class="pill pill-soft" [routerLink]="l.href">{{ l.label }}</a> }</div>
              }
            </div>
          }
          <div class="dc-sec" role="region" aria-labelledby="dc-types" data-testid="dc-types">
            <h2 id="dc-types">{{ w.dealerTypes }}</h2>
            <div class="pill-row">@for (l of types(); track l.href) { <a class="pill pill-soft" [routerLink]="l.href">{{ l.label }}</a> }</div>
            @for (g of stateTypes(); track g.name) {
              <h3>{{ g.name }}</h3>
              <div class="pill-row">@for (l of g.links; track l.href) { <a class="pill pill-soft" [routerLink]="l.href">{{ l.label }}</a> }</div>
            }
          </div>
        }
      } @else {
        <div class="empty"><b>{{ w.failed }}</b></div>
      }
    </div>
  `,
  styles: `
    .dc{padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:32px}
    .dc-top{display:flex;flex-direction:column;gap:12px;max-width:820px}
    .dc-sec{display:flex;flex-direction:column;gap:12px}
    .dc-sec h2{margin:0;font-size:26px}
    .dc-sec h3{margin:8px 0 0;font-size:17px}
  `,
})
export class DealerCategoriesPage {
  readonly w = DIRECTORY_WORDS;
  private readonly site = inject(Site);
  private readonly setMeta = pageMeta();
  readonly index = toSignal<DirectoryIndex | null>(inject(Api).get<DirectoryIndex>('/api/dealers/index').pipe(
    map((i) => { this.describe(i); return i; }),
    catchError(() => { this.describe(null); return of(null); }),
  ), { initialValue: null });

  private readonly count = (label: string, n: number) => DIRECTORY_WORDS.count(label, n);
  readonly states = computed((): Link[] => (this.index()?.states || []).filter((s) => isDirectoryState(s.state))
    .map((s) => ({ label: this.count(DIRECTORY_STATE_NAMES[s.state], s.dealers), href: directoryHref({ state: s.state }) })));
  readonly towns = computed((): Group[] => this.byState((this.index()?.towns || []).filter((t) => !isDealerType(t.slug)),
    (t) => ({ label: this.count(t.name, t.dealers), href: directoryHref({ state: t.state, town: t.slug }) })));
  readonly types = computed((): Link[] => [...(this.index()?.types || [])].filter((t) => isDealerType(t.type)).sort((a, b) => DEALER_TYPE_ORDER.indexOf(a.type) - DEALER_TYPE_ORDER.indexOf(b.type))
    .map((t) => ({ label: this.count(typeIn(t.type), t.dealers), href: directoryHref({ type: t.type }) })));
  readonly stateTypes = computed((): Group[] => this.byState([...(this.index()?.state_types || [])].filter((t) => isDealerType(t.type))
    .sort((a, b) => DEALER_TYPE_ORDER.indexOf(a.type) - DEALER_TYPE_ORDER.indexOf(b.type)),
    (t) => ({ label: this.count(`${DEALER_TYPES[t.type]} in ${placeIn(t.state)}`, t.dealers), href: directoryHref({ state: t.state, type: t.type }) })));

  /** Each make with a checked dealer (migration 111), in Australia and in each state, A to Z. */
  readonly makes = computed((): Link[] => (this.index()?.makes || []).filter((m) => makeOfSlug(m.slug))
    .map((m) => ({ label: this.count(makeIn(m.slug), m.dealers), href: directoryHref({ make: m.slug }) })));
  readonly stateMakes = computed((): Group[] => this.byState((this.index()?.make_states || []).filter((m) => makeOfSlug(m.slug)),
    (m) => ({ label: this.count(makeIn(m.slug, m.state), m.dealers), href: directoryHref({ make: m.slug, state: m.state }) })));

  /** Each state's own, in the states' order (A to Z by name). */
  private byState<T extends { state: string }>(rows: T[], link: (row: T) => Link): Group[] {
    const out: Group[] = [];
    for (const code of Object.keys(DIRECTORY_STATE_NAMES)) {
      const links = rows.filter((r) => r.state === code).map(link);
      if (links.length) out.push({ name: DIRECTORY_STATE_NAMES[code], links });
    }
    return out;
  }

  private describe(i: DirectoryIndex | null): void {
    const origin = this.site.config.publicOrigin;
    this.setMeta({
      title: DIRECTORY_WORDS.categories, description: DIRECTORY_WORDS.categoriesDescription, path: '/dealers/all-categories', noindex: !i?.total,
      data: [breadcrumbJsonLd([['Home', '/'], [DIRECTORY_WORDS.title, '/dealers'], [DIRECTORY_WORDS.categories, '/dealers/all-categories']], origin)],
    });
  }
}
