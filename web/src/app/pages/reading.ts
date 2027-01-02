import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject, linkedSignal, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, map, of, switchMap } from 'rxjs';
import {
  READING, READING_PAGE, articleCount, fillArticle, isAdvice, sectionHref, sectionOf, topicName, type ArticleCard as Card, type ArticleListing, type ArticleSection, type ArticleSectionKey,
} from '@/lib/articles';
import { breadcrumbJsonLd } from '@/lib/seo';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { ArticleCard } from '../shared/article-card';
import { NotFoundBody } from './not-found';

/** The search box at the top of every Reviews & advice page: a plain form, so it works before the page's script has loaded. */
@Component({
  selector: 'tb-reading-search',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:block}
    form{display:flex;gap:10px;max-width:520px}
    input{flex:1;min-width:0}
  `,
  template: `
    <form action="/reviews-advice/search" method="get" role="search" (submit)="go($event)">
      <input class="input" type="search" name="q" maxlength="80" [value]="q()" [placeholder]="w.search" [attr.aria-label]="w.search" autocomplete="off" data-testid="reading-q" />
      <button type="submit" class="btn btn-dark" data-testid="reading-go">{{ w.searchGo }}</button>
    </form>
  `,
})
export class ReadingSearch {
  readonly w = READING_PAGE;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly q = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('q') ?? '')), { initialValue: '' });
  go(e: Event) {
    e.preventDefault();
    const q = String(new FormData(e.target as HTMLFormElement).get('q') ?? '').trim();
    void this.router.navigate([READING, 'search'], { queryParams: q ? { q } : {} });
  }
}

interface Front { sections: { section: ArticleSectionKey; count: number; items: Card[] }[] }

/** Reviews & advice's front page (migration 168): each section there's something in, its newest four, and the rest a tap away. */
@Component({
  selector: 'tb-reading-page',
  imports: [RouterLink, ArticleCard, ReadingSearch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .rd{padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:clamp(44px,6vw,72px)}
    .rd-top{display:flex;flex-direction:column;gap:16px}
    .rd-sec{padding:0;display:flex;flex-direction:column;gap:20px}
    .rd-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 20px}
    .rd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:34px 24px}
  `,
  template: `
    <div class="wrap rd">
      <div class="rd-top">
        <h1 class="d2">{{ w.title }}.</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
        <tb-reading-search />
      </div>
      @for (s of sections(); track s.section) {
        <section class="rd-sec" [attr.aria-labelledby]="'rd-' + s.section" [attr.data-testid]="'reading-' + s.section">
          <div class="rd-head">
            <h2 class="d3" style="font-size:clamp(28px,3.4vw,40px)" [id]="'rd-' + s.section"><a [routerLink]="href(s.section)" style="color:inherit;text-decoration:none">{{ named(s.section).title }}</a></h2>
            @if (s.count > s.items.length) { <a class="more" [routerLink]="href(s.section)" [attr.data-testid]="'reading-all-' + s.section">{{ all(s.count) }} ›</a> }
          </div>
          <div class="rd-grid">@for (a of s.items; track a.id) { <tb-article-card [card]="a" /> }</div>
        </section>
      } @empty { @if (front()) { <p class="lede" style="margin:0" data-testid="reading-empty">{{ w.empty }}</p> } @else if (failed()) { <div class="notice bad" role="alert">{{ sorry }}</div> } }
    </div>
  `,
})
export class ReadingPage {
  readonly w = READING_PAGE;
  readonly sorry = SORRY;
  readonly href = sectionHref;
  private readonly setMeta = pageMeta();
  readonly failed = signal(false);
  readonly front = toSignal<Front | null>(inject(Api).get<Front>('/api/articles').pipe(
    map((d) => { this.describe(!d.sections?.length); return d; }),
    catchError(() => { this.failed.set(true); this.describe(true); return of(null); })), { initialValue: null });
  readonly sections = computed(() => this.front()?.sections ?? []);
  named(k: string): ArticleSection { return sectionOf(k)!; }
  all(n: number): string { return fillArticle(READING_PAGE.all, { n: n.toLocaleString('en-AU') }); }
  private describe(empty: boolean) { this.setMeta({ title: READING_PAGE.title, description: READING_PAGE.description, path: READING, noindex: empty }); }
}
const SORRY = "We couldn't load this just now. Refresh to try again.";

interface Asked { section: string | null; topic: string | null; make: string; model: string; q: string; page: number }
interface Shown { asked: Asked; list: ArticleListing | null; missing: boolean }

/**
 * A section of Reviews & advice, or what a search found across all of it (/reviews-advice/search): reviews, news and features
 * in one list, newest first, narrowed by the make and model they're about; advice gathered under what people are up to. A
 * plain form and plain links throughout, so it works before the page's script has loaded.
 */
@Component({
  selector: 'tb-reading-list-page',
  imports: [RouterLink, ArticleCard, ReadingSearch, NotFoundBody],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .rd{padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:clamp(30px,4vw,48px)}
    .rd-top{display:flex;flex-direction:column;gap:16px}
    .rd-list{display:flex;flex-direction:column;gap:34px;max-width:980px}
    .rd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));gap:34px 24px}
    .rd-filter{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
    .rd-filter .field{min-width:min(100%,200px);flex:0 1 240px}
    @media (max-width:640px){.rd-filter{display:grid;grid-template-columns:1fr 1fr}.rd-filter .field{min-width:0}.rd-filter .btn{grid-column:1 / -1}}
    .rd-sec{padding:0;display:flex;flex-direction:column;gap:18px}
    .rd-pages{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:center}
  `,
  template: `
    @if (page(); as p) {
      @if (p.missing) { <tb-not-found-body /> }
      @else {
        <div class="wrap rd">
          <div class="rd-top">
            <nav aria-label="Breadcrumb" class="crumbs left"><span><a routerLink="/">Home</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span><a [routerLink]="root">{{ w.title }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span>{{ heading() }}</span></nav>
            <h1 class="d2" data-testid="reading-title">{{ heading() }}.</h1>
            @if (sec(); as s) { <p class="lede" style="margin:0">{{ s.lede }}</p> }
            <tb-reading-search />
          </div>
          @if (p.list; as l) {
            @if (l.makes.length && !advice()) {
              <form class="rd-filter" method="get" [action]="path()" (submit)="narrow($event)" data-testid="reading-filter">
                <label class="field"><span>{{ w.make }}</span>
                  <select class="input" name="make" (change)="make.set($any($event.target).value)" data-testid="reading-make">
                    <option value="" [selected]="!make()">{{ w.allMakes }}</option>
                    @for (m of l.makes; track m.slug) { <option [value]="m.slug" [selected]="m.slug === make()">{{ m.make }} ({{ m.n }})</option> }
                  </select>
                </label>
                <label class="field"><span>{{ w.model }}</span>
                  <select class="input" name="model" [disabled]="!models().length" data-testid="reading-model">
                    <option value="">{{ w.allModels }}</option>
                    @for (m of models(); track m.slug) { <option [value]="m.slug" [selected]="m.slug === p.asked.model">{{ m.model }} ({{ m.n }})</option> }
                  </select>
                </label>
                <button type="submit" class="btn btn-dark" data-testid="reading-apply">{{ w.apply }}</button>
                @if (p.asked.make) { <a class="more" [routerLink]="path()" data-testid="reading-clear">{{ w.clear }}</a> }
              </form>
            }
            @if (p.asked.q || p.asked.make) { <p class="muted" role="status" style="margin:0" data-testid="reading-count">{{ count(l.total) }}</p> }
            @if (!l.items.length) {
              <div data-testid="reading-none"><p class="lede" style="margin:0">{{ p.asked.q || p.asked.make ? w.none : w.empty }}</p>@if (p.asked.q || p.asked.make) { <p class="muted" style="margin:8px 0 0">{{ w.noneLine }}</p> }</div>
            } @else if (advice()) {
              @for (g of groups(); track g.topic) {
                <section class="rd-sec" [id]="g.topic || 'more'" [attr.data-testid]="'reading-topic-' + (g.topic || 'more')">
                  @if (g.name) { <h2 class="d3" style="font-size:clamp(26px,3vw,34px)">{{ g.name }}</h2> } @else { <h2 class="sr-only">Results</h2> }
                  <div class="rd-grid">@for (a of g.items; track a.id) { <tb-article-card [card]="a" /> }</div>
                </section>
              }
            } @else {
              <h2 class="sr-only">Results</h2>
              <div class="rd-list">@for (a of l.items; track a.id) { <tb-article-card [card]="a" [row]="true" /> }</div>
            }
            @if (l.pages > 1) {
              <nav class="rd-pages" aria-label="Pages" data-testid="reading-pages">
                @if (l.page > 1) { <a class="btn btn-soft" rel="prev" [routerLink]="path()" [queryParams]="pageQuery(l.page - 1)">{{ w.previous }}</a> }
                <span class="muted">{{ pageOf(l) }}</span>
                @if (l.page < l.pages) { <a class="btn btn-soft" rel="next" [routerLink]="path()" [queryParams]="pageQuery(l.page + 1)">{{ w.next }}</a> }
              </nav>
            }
          } @else { <div class="notice bad" role="alert">{{ sorry }}</div> }
        </div>
      }
    }
  `,
})
export class ReadingListPage {
  readonly w = READING_PAGE;
  readonly root = READING;
  readonly sorry = SORRY;
  readonly count = articleCount;
  private readonly api = inject(Api);
  private readonly site = inject(Site);
  private readonly router = inject(Router);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();
  private readonly route = inject(ActivatedRoute);

  readonly page = toSignal<Shown | null>(combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(
    map(([p, q]): Asked => ({
      section: p.get('section'), topic: null, make: (q.get('make') ?? '').trim(), model: q.get('make') ? (q.get('model') ?? '').trim() : '', q: (q.get('q') ?? '').trim().slice(0, 80), page: Number(q.get('page') ?? 1),
    })),
    switchMap((asked) => {
      // an address there's nothing at: a section there isn't, or a page that isn't a number
      if ((asked.section && !sectionOf(asked.section)) || !Number.isInteger(asked.page) || asked.page < 1) return of(this.gone(asked));
      const query = Object.fromEntries(Object.entries({ section: asked.section, make: asked.make, model: asked.model, q: asked.q, page: asked.page > 1 ? String(asked.page) : '' }).filter(([, v]) => v)) as Record<string, string>;
      return this.api.get<ArticleListing>('/api/articles/list', query).pipe(
        map((list): Shown => { this.describe(asked, list); return { asked, list, missing: false }; }),
        catchError((e: { status?: number }) => of(e?.status === 404 ? this.gone(asked) : (this.describe(asked, null), { asked, list: null, missing: false }))),
      );
    }),
  ), { initialValue: null });

  readonly sec = computed(() => sectionOf(this.page()?.asked.section));
  readonly advice = computed(() => isAdvice(this.page()?.asked.section ?? ''));
  readonly heading = computed(() => this.sec()?.title ?? (this.page()?.asked.q ? fillArticle(READING_PAGE.searchFor, { q: this.page()!.asked.q }) : READING_PAGE.search));
  readonly path = computed(() => (this.sec() ? sectionHref(this.sec()!.key) : `${READING}/search`));
  /** the make being chosen (its models with it), from the address until they choose another */
  readonly make = linkedSignal(() => this.page()?.asked.make ?? '');
  readonly models = computed(() => this.page()?.list?.makes.find((m) => m.slug === this.make())?.models ?? []);
  /** advice, under what people are up to: the section's own order, then anything that isn't under one */
  readonly groups = computed(() => {
    const l = this.page()?.list, s = this.page()?.asked.section ?? '';
    if (!l) return [];
    const topics: (string | null)[] = [...l.topics.map((t) => t.topic), null];
    return topics.map((topic) => ({ topic, name: topicName(s, topic), items: l.items.filter((a) => (a.topic ?? null) === topic) })).filter((g) => g.items.length);
  });

  pageOf(l: ArticleListing): string { return fillArticle(READING_PAGE.pageOf, { page: l.page, pages: l.pages }); }
  pageQuery(n: number): Record<string, string> {
    const a = this.page()!.asked;
    return Object.fromEntries(Object.entries({ q: a.q, make: a.make, model: a.model, page: n > 1 ? String(n) : '' }).filter(([, v]) => v)) as Record<string, string>;
  }
  narrow(e: Event) {
    e.preventDefault();
    const d = new FormData(e.target as HTMLFormElement);
    const make = String(d.get('make') ?? ''), model = String(d.get('model') ?? '');
    void this.router.navigate([this.path()], { queryParams: { ...(this.page()?.asked.q ? { q: this.page()!.asked.q } : {}), ...(make ? { make } : {}), ...(make && model ? { model } : {}) } });
  }

  private gone(asked: Asked): Shown {
    if (this.response) this.response.status = 404;
    this.setMeta({ title: 'Page not found', noindex: true });
    return { asked, list: null, missing: true };
  }
  /** Search engines get each section and its pages; never a search, or a section narrowed by make (its own page is the same pieces). */
  private describe(a: Asked, l: ArticleListing | null) {
    const s = sectionOf(a.section);
    if (!s) { this.setMeta({ title: a.q ? fillArticle(READING_PAGE.searchFor, { q: a.q }) : READING_PAGE.search, description: READING_PAGE.description, noindex: true }); return; }
    this.setMeta({
      title: a.page > 1 ? `${s.title}, page ${a.page}` : s.title, description: fillArticle(READING_PAGE.sectionDescription, { title: s.title, lede: s.lede }),
      path: a.page > 1 ? `${sectionHref(s.key)}?page=${a.page}` : sectionHref(s.key), noindex: !!a.make || !l?.items.length,
      data: [breadcrumbJsonLd([['Home', '/'], [READING_PAGE.title, READING], [s.title, sectionHref(s.key)]], this.site.config.publicOrigin)],
    });
  }
}
