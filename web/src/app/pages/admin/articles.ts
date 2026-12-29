import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, map } from 'rxjs';
import { ARTICLE_SECTIONS, fillArticle, sectionOf, topicName } from '@/lib/articles';
import { ARTICLES_ADMIN, staffDay } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import { ArticleEditor, type StaffArticle } from './article-editor';
import { ArticleFeeds, type ArticleFeed } from './article-feeds';

/** GET /api/admin/articles (admin_articles()). */
interface Articles { counts: { draft: number; live: number; down: number; due: number }; items: StaffArticle[]; feeds: ArticleFeed[]; starters: number }

/**
 * Reviews & advice, our own team's side (/admin/articles, migration 168): everything there is, by whether it's up, a draft,
 * down or due a check; one of them to work on (?a=<id>), something new (?a=new), the guides that come with Tyrebiter as
 * drafts to read, and the publishers whose pieces we have permission to show.
 */
@Component({
  selector: 'tb-admin-articles',
  imports: [RouterLink, StaffAction, StaffState, ArticleEditor, ArticleFeeds],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .aa-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    td a{font-weight:700;color:var(--ink)}
  `,
  template: `
    @if (one(); as id) {
      <a class="blue" routerLink="/admin/articles" [queryParams]="back()" style="font-weight:700;align-self:flex-start" data-testid="articles-back">‹ {{ w.back }}</a>
      <h1 class="d3">{{ id === 'new' ? w.newTitle : working()?.title || w.title }}</h1>
      @if (id === 'new' || working()) { <tb-article-editor [article]="id === 'new' ? null : working()" (changed)="changed($event)" /> }
      @else { <tb-staff-state [loading]="!article.failed()" [failed]="article.failed()" (again)="article.load()" /> }
    } @else {
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
      <span class="aa-bar">
        <a class="btn btn-dark" routerLink="/admin/articles" [queryParams]="{ a: 'new' }" data-testid="articles-new">{{ w.write }}</a>
        @if (page.data(); as d) { @if (d.starters) { <tb-staff-action action="article-starters" [label]="fill(w.starters, { n: d.starters })" [confirmText]="w.startersNote" tone="soft" testid="articles-starters" (done)="said.set(note($event)); page.load()" /> } }
      </span>
      @if (said(); as s) { <div class="notice ok" role="status" data-testid="articles-said">{{ s }}</div> }
      <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
      @if (page.data(); as d) {
        <div class="chips" role="group" [attr.aria-label]="w.title">
          @for (t of w.tabs; track t[0]) { <button type="button" [attr.aria-pressed]="status() === t[0]" (click)="ask({ status: t[0] || null })" [attr.data-testid]="'articles-tab-' + (t[0] || 'all')">{{ t[1] }}@if (count(d, t[0]); as n) { ({{ n }}) }</button> }
        </div>
        <form class="aa-bar" (submit)="find($event)">
          <select class="input" style="max-width:240px" [attr.aria-label]="w.section" (change)="ask({ section: $any($event.target).value || null })" data-testid="articles-section"><option value="">{{ w.allSections }}</option>@for (s of sections; track s.key) { <option [value]="s.key" [selected]="s.key === section()">{{ s.title }}</option> }</select>
          <input class="input" type="search" name="q" maxlength="80" style="max-width:320px" [value]="q()" [placeholder]="w.find" [attr.aria-label]="w.find" data-testid="articles-q" />
        </form>
        @if (d.items.length) {
          <div class="admin-card" style="overflow-x:auto"><table class="table"><tbody>
            @for (x of d.items; track x.id) {
              <tr [attr.data-testid]="'articles-row-' + x.id">
                <td><a routerLink="/admin/articles" [queryParams]="{ a: x.id }">{{ x.title }}</a>@if (x.publisher) { <br /><span class="muted">{{ fill(w.from, { publisher: x.publisher }) }}</span> }</td>
                <td>{{ named(x) }}</td>
                <td><span class="status-pill" [style.background]="x.status === 'live' ? 'var(--mint)' : x.status === 'down' ? 'var(--coral)' : 'var(--sun)'">{{ w.status[x.status] }}</span>@if (x.due) { <span class="status-pill" style="background:var(--sun);margin-left:6px">{{ w.due }}</span> }</td>
                <td class="muted">{{ day(x.published_at ?? x.made_at) }}</td>
              </tr>
            }
          </tbody></table></div>
        } @else { <p class="muted" style="margin:0" data-testid="articles-none">{{ w.none }}</p> }
        <tb-article-feeds [feeds]="d.feeds" (changed)="page.load()" />
      }
    }
  `,
})
export class AdminArticlesPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((p) => ({ a: p.get('a'), status: p.get('status') ?? '', section: p.get('section') ?? '', q: p.get('q') ?? '' }))), { requireSync: true });
  readonly w = ARTICLES_ADMIN;
  readonly sections = ARTICLE_SECTIONS;
  readonly fill = fillArticle;
  readonly day = staffDay;
  readonly status = computed(() => this.query().status);
  readonly section = computed(() => this.query().section);
  readonly q = computed(() => this.query().q);
  /** what's asked for: something new, one by its number, or the list */
  readonly one = computed(() => { const a = this.query().a; return a === 'new' ? 'new' as const : a && /^\d{1,15}$/.test(a) ? Number(a) : null; });
  readonly said = signal<string | null>(null);
  readonly page = staffData(() => firstValueFrom(this.api.get<Articles>('/api/admin/articles', Object.fromEntries(Object.entries({ status: this.status(), section: this.section(), q: this.q() }).filter(([, v]) => v)))));
  readonly article = staffData(() => firstValueFrom(this.api.get<StaffArticle>(`/api/admin/articles/${this.one()}`)));
  /** the one being worked on, once it's come */
  readonly working = computed(() => { const x = this.article.data(); return x && x.id === this.one() ? x : null; });
  readonly back = computed(() => ({ status: this.status() || null, section: this.section() || null, q: this.q() || null }));

  constructor() {
    privatePage(`${ARTICLES_ADMIN.title} · Admin`);
    inject(ActivatedRoute).queryParamMap.pipe(map(() => this.one())).subscribe(() => this.load());
  }
  private load(): void {
    const id = this.one();
    if (id === null) void this.page.load();
    else if (id !== 'new' && this.article.data()?.id !== id) void this.article.load();
  }
  count(d: Articles, k: string): number { return k ? d.counts[k as keyof Articles['counts']] : 0; }
  named(x: StaffArticle): string { return [sectionOf(x.section)?.title, topicName(x.section, x.topic)].filter(Boolean).join(', '); }
  note(answer: unknown): string { return (answer as { note?: string }).note ?? ''; }
  ask(q: Record<string, string | null>): void { void this.router.navigate(['/admin/articles'], { queryParams: { ...this.back(), ...q } }); }
  find(e: Event): void {
    e.preventDefault();
    this.ask({ q: String(new FormData(e.target as HTMLFormElement).get('q') ?? '').trim() || null });
  }
  /** saved, put up or taken down: a new one gets its own address; a deleted one goes back to the list */
  changed(x: StaffArticle | null): void {
    if (!x) { this.article.data.set(null); void this.router.navigate(['/admin/articles'], { replaceUrl: true }); return; }
    this.article.data.set(x);
    if (this.one() === 'new') void this.router.navigate(['/admin/articles'], { queryParams: { a: x.id }, replaceUrl: true });
  }
}
