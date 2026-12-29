import { ChangeDetectionStrategy, Component, RESPONSE_INIT, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import {
  ARTICLE_PAGE, READING, READING_PAGE, articleByline, articleDates, articleHref, fillArticle, isAdvice, readMinutes, sectionHref, sectionOf, type Article,
} from '@/lib/articles';
import { searchHref } from '@/lib/search';
import { articleJsonLd, breadcrumbJsonLd } from '@/lib/seo';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { ArticleBody } from '../shared/article-body';
import { ArticleCard } from '../shared/article-card';
import { Photo } from '../shared/photo';
import { routeOf } from '../shared/links';

/**
 * One piece in Reviews & advice (migration 168): who wrote it and when, whose it is when a publisher gave it to us (with a
 * link to theirs), and, before anything it says, whether somebody paid for it or lent us what it's about. Then the piece, what's for sale here of
 * the car it's about, and three to read next.
 */
@Component({
  selector: 'tb-article-page',
  imports: [RouterLink, ArticleBody, ArticleCard, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .art{padding-block:clamp(36px,5vw,64px);display:flex;flex-direction:column;gap:clamp(30px,4vw,48px)}
    .art-in{display:flex;flex-direction:column;gap:22px;width:min(760px,100%);margin-inline:auto}
    .art h1{margin:0;font-size:clamp(34px,5vw,58px);line-height:1.04;font-weight:800;letter-spacing:-0.045em;text-wrap:balance}
    .art-by{display:flex;flex-direction:column;gap:2px;font-size:15px;line-height:1.5}
    .art-pic{margin:0;display:flex;flex-direction:column;gap:8px}
    .art-pic img{display:block;width:100%;height:auto;max-height:70vh;object-fit:cover;border-radius:28px;background:var(--panel)}
    .art-pic figcaption{font-size:14px;color:var(--muted)}
    .art-more{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:34px 24px}
  `,
  template: `
    @if (article(); as a) {
      <div class="wrap art">
        <article class="art-in" [attr.aria-labelledby]="'art-h'">
          <nav aria-label="Breadcrumb" class="crumbs left"><span><a routerLink="/">Home</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span><a [routerLink]="root">{{ page.title }}</a><span aria-hidden="true">&nbsp;›&nbsp;</span></span><span><a [routerLink]="secHref()">{{ sec()?.title }}</a></span></nav>
          <h1 id="art-h" data-testid="article-title">{{ a.title }}</h1>
          @if (a.standfirst) { <p class="lede" style="margin:0">{{ a.standfirst }}</p> }
          <div class="art-by" data-testid="article-by">
            @if (byline(); as b) { <b>{{ b }}</b> }
            <span class="muted">{{ under() }}</span>
          </div>
          @if (a.paid_by) { <div class="notice" data-testid="article-paid-by">{{ fill(w.paid, { by: a.paid_by }) }}</div> }
          @if (a.lent_by) { <div class="notice" data-testid="article-lent-by">{{ fill(w.lent, { by: a.lent_by }) }}</div> }
          @if (a.publisher) {
            <div class="noticebar" data-testid="article-publisher"><span>{{ fill(w.published, { publisher: a.publisher }) }} @if (a.original || a.site) { <a class="blue" [href]="a.original || a.site" target="_blank" rel="noopener noreferrer" style="font-weight:700">{{ w.readThere }} ›</a> }</span></div>
          }
          @if (a.picture; as p) {
            <figure class="art-pic">
              <img [tbPhoto]="p.url" photoSizes="(min-width: 800px) 760px, 94vw" [alt]="p.alt" [attr.width]="p.w ?? null" [attr.height]="p.h ?? null" fetchpriority="high" decoding="async" data-testid="article-picture" />
              @if (caption(); as c) { <figcaption>{{ c }}</figcaption> }
            </figure>
          }
          <tb-article-body [body]="a.body" [paid]="!!a.paid_by" />
          @if (advice()) { <p class="hint" style="margin:0" data-testid="article-general">{{ w.general }}</p> }
          @if (car(); as c) {
            <div class="pill-row" data-testid="article-car">
              <a class="pill pill-soft" [routerLink]="c.sale.path" [queryParams]="c.sale.query">{{ fill(w.forSale, { name: c.name }) }} ›</a>
              @if (c.showroom) { <a class="pill pill-soft" [routerLink]="c.showroom" data-testid="article-showroom">{{ fill(w.showroom, { name: c.name }) }} ›</a> }
            </div>
          }
        </article>
        @if (a.related.length) {
          <section style="display:flex;flex-direction:column;gap:20px" aria-labelledby="art-next" data-testid="article-related">
            <h2 class="d3" id="art-next" style="font-size:clamp(28px,3.4vw,40px)">{{ w.more }}</h2>
            <div class="art-more">@for (x of a.related; track x.id) { <tb-article-card [card]="x" /> }</div>
          </section>
        }
      </div>
    } @else if (missing()) {
      <div class="wrap art"><div class="art-in" data-testid="article-gone">
        <h1>{{ gone }}</h1>
        <p class="lede" style="margin:0"><a class="blue" [routerLink]="root" style="font-weight:700">{{ page.title }} ›</a></p>
      </div></div>
    } @else if (failed()) {
      <div class="wrap art"><div class="art-in"><div class="notice bad" role="alert">We couldn't load this just now. Refresh to try again.</div></div></div>
    }
  `,
})
export class ArticlePage {
  readonly w = ARTICLE_PAGE;
  readonly page = READING_PAGE;
  readonly root = READING;
  readonly gone = ARTICLE_PAGE.gone;
  readonly fill = fillArticle;
  private readonly api = inject(Api);
  private readonly site = inject(Site).config;
  private readonly router = inject(Router);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly setMeta = pageMeta();

  private readonly got = toSignal<{ a: Article | null; missing: boolean } | null>(inject(ActivatedRoute).paramMap.pipe(
    map((p) => ({ section: p.get('section') ?? '', slug: p.get('slug') ?? '' })),
    switchMap(({ section, slug }) => (sectionOf(section) && /^[a-z0-9-]{1,100}$/.test(slug) ? this.api.get<Article | null>(`/api/articles/${slug}`) : of<Article | null>(null)).pipe(
      map((a) => {
        if (!a) return this.nothing();
        // moved to another section since the link was made: the same piece, at its own address
        if (a.section !== section) void this.router.navigateByUrl(articleHref(a), { replaceUrl: true });
        this.describe(a);
        return { a, missing: false };
      }),
      catchError((e: { status?: number }) => of(e?.status === 404 ? this.nothing() : (this.setMeta({ title: READING_PAGE.title, noindex: true }), { a: null, missing: false }))),
    )),
  ), { initialValue: null });

  readonly article = computed(() => this.got()?.a ?? null);
  readonly missing = computed(() => !!this.got()?.missing);
  readonly failed = computed(() => !!this.got() && !this.article() && !this.missing());
  readonly sec = computed(() => sectionOf(this.article()?.section));
  readonly secHref = computed(() => sectionHref(this.article()?.section ?? ''));
  readonly advice = computed(() => isAdvice(this.article()?.section ?? ''));
  readonly byline = computed(() => { const a = this.article(); return a ? articleByline(a) : ''; });
  /** when it went up, when it changed or was checked, and how long it takes to read */
  readonly under = computed(() => { const a = this.article(); return a ? [...articleDates(a), fillArticle(READING_PAGE.minutes, { n: readMinutes(a.words) })].join(' · ') : ''; });
  readonly caption = computed(() => { const p = this.article()?.picture; return p ? [p.caption, p.credit && fillArticle(ARTICLE_PAGE.picture, { credit: p.credit })].filter(Boolean).join(' ') : ''; });
  /** the car it's about: what's for sale here, and its page in the showroom while it's ours */
  readonly car = computed(() => {
    const a = this.article();
    if (!a?.make) return null;
    const name = [a.make, a.model].filter(Boolean).join(' ');
    return {
      name, sale: routeOf(searchHref({ cat: 'cars', make: a.make, ...(a.model ? { model: a.model } : {}) })),
      showroom: a.showroom ?? null,
    };
  });

  private nothing() {
    if (this.response) this.response.status = 404;
    this.setMeta({ title: 'Page not found', noindex: true });
    return { a: null, missing: true };
  }
  /** Search engines are given our own pieces; a publisher's is theirs to be found by, so ours of it is left out. */
  private describe(a: Article) {
    const s = sectionOf(a.section)!, path = articleHref(a), origin = this.site.publicOrigin;
    this.setMeta({
      title: a.title, description: a.standfirst ?? null, path, noindex: !!a.publisher,
      data: [articleJsonLd(a, `${origin}${path}`, origin), breadcrumbJsonLd([['Home', '/'], [READING_PAGE.title, READING], [s.title, sectionHref(s.key)], [a.title, path]], origin)],
    });
  }
}
