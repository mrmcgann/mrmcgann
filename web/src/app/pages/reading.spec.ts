import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { ARTICLE_PAGE, READING_PAGE, type Article, type ArticleCard } from '@/lib/articles';
import { Api } from '../core/api';
import { Site } from '../core/site';
import { ArticlePage } from './article';
import { ReadingListPage, ReadingPage } from './reading';

const card = (id: number, more: Partial<ArticleCard> = {}): ArticleCard => ({
  id, slug: `piece-${id}`, section: 'reviews', title: `Piece ${id}`, standfirst: `What piece ${id} is about.`, author: 'Jo Marsh', words: 900, published_at: `2026-12-${String(10 + id).padStart(2, '0')}T01:00:00Z`, ...more,
});
type Ask = (path: string, p?: Record<string, string>) => Observable<unknown>;
async function open<T>(page: new () => T, params: Record<string, string>, query: Record<string, string>, get: Ask, config: Record<string, unknown> = {}) {
  const asked: unknown[] = [], went: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Site, useValue: { config: { publicOrigin: 'https://tyrebiter.com.au', ...config } } },
      { provide: Api, useValue: { get: (path: string, p?: Record<string, string>) => { asked.push([path, p ?? {}]); return get(path, p); } } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)), queryParamMap: of(convertToParamMap(query)) } }],
  });
  const router = TestBed.inject(Router);
  router.navigate = ((c: unknown[], e?: unknown) => { went.push([c, e]); return Promise.resolve(true); }) as typeof router.navigate;
  router.navigateByUrl = ((u: unknown) => { went.push(u); return Promise.resolve(true); }) as typeof router.navigateByUrl;
  const f = TestBed.createComponent(page);
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, el, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, asked, went, title: TestBed.inject(Title).getTitle(), robots: () => document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null };
}
const links = (el: Element) => [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));

describe('Reviews & advice (migration 168)', () => {
  it('shows each section with its newest, and how many there are in all', async () => {
    const { el, q, asked, title, robots } = await open(ReadingPage, {}, {}, () => of({ sections: [
      { section: 'reviews', count: 9, items: [card(1), card(2, { publisher: 'Sample Motoring' })] },
      { section: 'buying', count: 1, items: [card(3, { section: 'buying', topic: 'ready', author: 'The Tyrebiter team' })] }] }));
    expect(asked).toEqual([['/api/articles', {}]]);
    expect(title).toBe('Reviews & advice · Tyrebiter');
    expect(robots()).toBeNull();
    expect([...el.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Car reviews', 'Buying advice']);
    expect(q('reading-all-reviews')!.textContent).toContain('See all 9');
    expect(q('reading-all-reviews')!.getAttribute('href')).toBe('/reviews-advice/reviews');
    // everything in the section is on the page already
    expect(q('reading-all-buying')).toBeNull();
    expect(q('article-1')!.querySelector('h3 a')!.getAttribute('href')).toBe('/reviews-advice/reviews/piece-1');
    // a review says who wrote it, and whose it is; a guide how long it takes
    expect(q('article-1')!.textContent).toContain('Jo Marsh');
    expect(q('article-2')!.textContent).toContain('Jo Marsh, Sample Motoring');
    expect(q('article-3')!.textContent).toContain('Buying guide, 4 min read');
    // without a picture, one of our own drawings
    expect(q('article-1')!.querySelector('svg')).not.toBeNull();
  });

  it('says so while there is nothing to read, and keeps out of search engines', async () => {
    const { q, robots } = await open(ReadingPage, {}, {}, () => of({ sections: [] }));
    expect(q('reading-empty')!.textContent).toBe(READING_PAGE.empty);
    expect(robots()).toBe('noindex');
  });

  it('one somebody paid for says so on its card, first', async () => {
    const { q } = await open(ReadingPage, {}, {}, () => of({ sections: [{ section: 'features', count: 1, items: [card(4, { section: 'features', paid_by: 'Sample Tyres' })] }] }));
    expect(q('article-paid')!.textContent).toBe('Paid for by Sample Tyres');
    expect(q('article-4')!.textContent).not.toContain('Jo Marsh');
  });

  const reviews = { total: 30, page: 1, pages: 2, items: [card(1, { make: 'Toyota', model: 'HiLux', make_slug: 'toyota', model_slug: 'hilux' })], topics: [],
    makes: [{ make: 'Ford', slug: 'ford', n: 3, models: [{ model: 'Ranger', slug: 'ranger', n: 3 }] }, { make: 'Toyota', slug: 'toyota', n: 5, models: [{ model: 'HiLux', slug: 'hilux', n: 2 }] }] };

  it('narrows reviews by make and model, a page at a time', async () => {
    const { el, q, asked, went, f } = await open(ReadingListPage, { section: 'reviews' }, { make: 'toyota' }, () => of(reviews));
    expect(asked).toEqual([['/api/articles/list', { section: 'reviews', make: 'toyota' }]]);
    expect(q('reading-title')!.textContent).toBe('Car reviews.');
    expect([...(q('reading-make') as HTMLSelectElement).options].map((o) => [o.value, o.text, o.selected])).toEqual([['', 'All makes', false], ['ford', 'Ford (3)', false], ['toyota', 'Toyota (5)', true]]);
    expect([...(q('reading-model') as HTMLSelectElement).options].map((o) => o.text)).toEqual(['All models', 'HiLux (2)']);
    // another make's models as it's chosen
    const make = q('reading-make') as HTMLSelectElement;
    make.value = 'ford';
    make.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect([...(q('reading-model') as HTMLSelectElement).options].map((o) => o.text)).toEqual(['All models', 'Ranger (3)']);
    (q('reading-model') as HTMLSelectElement).value = 'ranger';
    (q('reading-filter') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    expect(went).toEqual([[['/reviews-advice/reviews'], { queryParams: { make: 'ford', model: 'ranger' } }]]);
    expect(q('reading-count')!.textContent).toBe('30 articles');
    expect(q('reading-pages')!.textContent).toContain('Page 1 of 2');
    expect(links(q('reading-pages')!)).toEqual(['/reviews-advice/reviews?make=toyota&page=2']);
    expect(el.querySelector('form')!.getAttribute('action')).toBe('/reviews-advice/search');
  });

  it('gathers advice under what people are up to, in order', async () => {
    const { el, q } = await open(ReadingListPage, { section: 'buying' }, {}, () => of({ total: 3, page: 1, pages: 1, makes: [], topics: [{ topic: 'ready', n: 2 }, { topic: 'after', n: 1 }],
      items: [card(1, { section: 'buying', topic: 'after' }), card(2, { section: 'buying', topic: 'ready' }), card(3, { section: 'buying', topic: 'ready' })] }));
    expect([...el.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Getting ready to buy', "After you've bought"]);
    expect([...q('reading-topic-ready')!.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Piece 2', 'Piece 3']);
    expect(q('reading-filter')).toBeNull();
  });

  it('searches everything, and says when nothing matches', async () => {
    const { q, asked, robots } = await open(ReadingListPage, {}, { q: 'towing' }, () => of({ total: 0, page: 1, pages: 1, items: [], makes: [], topics: [] }));
    expect(asked).toEqual([['/api/articles/list', { q: 'towing' }]]);
    expect(q('reading-title')!.textContent).toBe('Results for “towing”.');
    expect((q('reading-q') as HTMLInputElement).value).toBe('towing');
    expect(q('reading-none')!.textContent).toContain(READING_PAGE.none);
    expect(robots()).toBe('noindex');
  });

  it('a section or page there isn’t is not found', async () => {
    const { el, asked, robots } = await open(ReadingListPage, { section: 'recipes' }, {}, () => of(reviews));
    expect(asked).toEqual([]);
    expect(el.querySelector('tb-not-found-body')).not.toBeNull();
    expect(robots()).toBe('noindex');
    TestBed.resetTestingModule();
    const past = await open(ReadingListPage, { section: 'reviews' }, { page: '9' }, () => throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(past.el.querySelector('tb-not-found-body')).not.toBeNull();
  });
});

describe('a piece in Reviews & advice', () => {
  const guide: Article = {
    ...card(3, { section: 'buying', topic: 'ready', title: 'What to check before you buy', author: 'The Tyrebiter team', words: 1100, checked_on: '2026-12-30' }),
    body: [
      { t: 'h2', text: 'Start with the paperwork', id: 'start-with-the-paperwork' },
      { t: 'p', runs: [{ text: 'Read ' }, { text: 'how our checks work', href: '/help#h-checks' }, { text: ' and ' }, { text: 'the PPSR', href: 'https://www.ppsr.gov.au/', bold: true }] },
      { t: 'note', runs: [{ text: 'Good to know.' }] }, { t: 'ul', items: [[{ text: 'One' }], [{ text: 'Two', italic: true }]] },
      { t: 'table', head: ['State', 'Days'], rows: [['Queensland', '14']] }, { t: 'img', url: 'https://photos.example/articles/a.jpg', alt: 'A tyre', credit: 'Jo Marsh' },
      { t: 'video', id: 'dQw4w9WgXcQ', title: '' },
    ],
    related: [card(5, { section: 'buying', topic: 'deal' })],
  };

  it('ours: who wrote it, when its facts were checked, what it says block by block, and what to read next', async () => {
    const { el, q, f, title, robots } = await open(ArticlePage, { section: 'buying', slug: 'piece-3' }, {}, () => of(guide));
    expect(title).toBe('What to check before you buy · Tyrebiter');
    expect(robots()).toBeNull();
    expect(q('article-by')!.textContent).toContain('By The Tyrebiter team');
    expect(q('article-by')!.textContent).toContain('Facts checked 30 December 2026');
    const body = q('article-body')!;
    expect(body.querySelector('h2')!.id).toBe('start-with-the-paperwork');
    const [ours, theirs] = [...body.querySelectorAll('p a')];
    expect([ours.getAttribute('href'), ours.getAttribute('target')]).toEqual(['/help#h-checks', null]);
    expect([theirs.getAttribute('href'), theirs.getAttribute('target'), theirs.getAttribute('rel'), !!theirs.querySelector('b')]).toEqual(['https://www.ppsr.gov.au/', '_blank', 'noopener noreferrer', true]);
    expect([...body.querySelectorAll('li')].map((l) => l.textContent!.trim())).toEqual(['One', 'Two']);
    expect([...body.querySelectorAll('th,td')].map((c) => c.textContent)).toEqual(['State', 'Days', 'Queensland', '14']);
    expect(body.querySelector('img')!.getAttribute('alt')).toBe('A tyre');
    expect(body.querySelector('figcaption')!.textContent).toBe('Picture: Jo Marsh');
    // nothing from YouTube until Play is pressed
    expect(body.querySelector('iframe')).toBeNull();
    (q('article-play-6') as HTMLButtonElement).click();
    f.detectChanges();
    expect(body.querySelector('iframe')!.getAttribute('src')).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(q('article-general')!.textContent).toBe(ARTICLE_PAGE.general);
    expect(q('article-related')!.querySelector('h3')!.textContent).toBe('Piece 5');
    expect(el.querySelector('[data-testid="article-publisher"]')).toBeNull();
    const data = JSON.parse(document.querySelector('script[data-tb-ld]')!.textContent!)[0];
    expect([data['@type'], data.author['@type'], data.publisher.name]).toEqual(['Article', 'Organization', 'Tyrebiter']);
  });

  it("a publisher's: whose it is, a link to theirs, and left to them in search engines", async () => {
    const { q, robots } = await open(ArticlePage, { section: 'reviews', slug: 'piece-1' }, {}, () => of({ ...card(1, { publisher: 'Sample Motoring', make: 'Toyota', model: 'HiLux', make_slug: 'toyota', model_slug: 'hilux' }),
      body: [{ t: 'p', runs: [{ text: 'It tows.' }] }], original: 'https://motoring.example/hilux', site: 'https://motoring.example', related: [], showroom: '/new-cars/toyota/hilux' }));
    expect(q('article-publisher')!.textContent).toContain('First published by Sample Motoring.');
    expect(q('article-publisher')!.querySelector('a')!.getAttribute('href')).toBe('https://motoring.example/hilux');
    expect(robots()).toBe('noindex');
    // the car it's about: what's for sale here, and its page in the showroom
    expect([...q('article-car')!.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Toyota HiLux for sale ›', '/auctions?cat=cars&make=Toyota&model=HiLux'], ['Toyota HiLux in the showroom ›', '/new-cars/toyota/hilux']]);
    expect(q('article-general')).toBeNull();
  });

  it('one that was paid for, or lent, says so before anything it says, and its links are marked as an ad’s', async () => {
    const paid = await open(ArticlePage, { section: 'features', slug: 'piece-4' }, {}, () => of({ ...card(4, { section: 'features', paid_by: 'Sample Tyres' }), body: [{ t: 'p', runs: [{ text: 'Buy', href: 'https://tyres.example/' }] }], related: [] }));
    expect(paid.q('article-paid-by')!.textContent).toBe('This is an ad. Sample Tyres paid us to publish it.');
    expect(paid.q('article-paid-by')!.compareDocumentPosition(paid.q('article-body')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(paid.q('article-body')!.querySelector('a')!.getAttribute('rel')).toBe('noopener noreferrer sponsored');
    TestBed.resetTestingModule();
    const lent = await open(ArticlePage, { section: 'reviews', slug: 'piece-6' }, {}, () => of({ ...card(6), lent_by: 'Sample Motors', body: [{ t: 'p', runs: [{ text: 'We drove it.' }] }], related: [] }));
    expect(lent.q('article-lent-by')!.textContent).toBe('Sample Motors lent us what this is about. They had no say in what we wrote.');
  });

  it('one that has moved section goes to its own address, and one that’s gone says so', async () => {
    const moved = await open(ArticlePage, { section: 'news', slug: 'piece-1' }, {}, () => of({ ...card(1), body: [], related: [] }));
    expect(moved.went).toEqual(['/reviews-advice/reviews/piece-1']);
    TestBed.resetTestingModule();
    const gone = await open(ArticlePage, { section: 'news', slug: 'gone' }, {}, () => throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(gone.q('article-gone')!.textContent).toContain(ARTICLE_PAGE.gone);
    expect(gone.robots()).toBe('noindex');
  });
});
