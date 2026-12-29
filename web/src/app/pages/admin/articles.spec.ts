import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, throwError, type Observable } from 'rxjs';
import { ARTICLE_ERRORS } from '@/lib/articles';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminArticlesPage } from './articles';
import type { StaffArticle } from './article-editor';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const one = (id: number, more: Partial<StaffArticle> = {}): StaffArticle => ({
  id, slug: `piece-${id}`, section: 'buying', topic: 'ready', title: `Piece ${id}`, standfirst: 'What to look at first, and what to ask.', source: '## Start here\n\nLook at the tyres.', body: [{ t: 'h2', text: 'Start here', id: 'start-here' }],
  words: 480, author: 'The Tyrebiter team', author_role: null, picture: null, make: null, model: null, year: null, money: 'none', money_by: null, flagged: false, driven: false, status: 'draft', published_at: null, changed_at: null,
  checked_on: '2026-12-30', down_why: null, original: null, feed: null, publisher: null, made_at: '2026-12-29T00:00:00Z', edited_at: null, edited_by: null, due: false, ...more,
});
const feed = { id: 4, name: 'Sample Motoring', site: 'https://motoring.example', address: 'https://motoring.example/feed', section: 'auto', auto: false, running: true, agreement: 'Email from Jo Marsh, 20 December 2026: all reviews.', read_at: '2026-12-30T00:00:00Z', problem: null, ended_at: null, ended_why: null, live: 3, waiting: 2 };
const list = { counts: { draft: 20, live: 2, down: 0, due: 1 }, items: [one(1), one(2, { status: 'live', section: 'reviews', topic: null, publisher: 'Sample Motoring', published_at: '2026-12-29T00:00:00Z' })], feeds: [feed], starters: 20 };

async function open(query: Record<string, string>, get: (path: string, p?: Record<string, string>) => Observable<unknown>, post: (path: string, b: Record<string, unknown>) => Observable<unknown> = () => of({ ok: true, note: 'Saved.' })) {
  const sent: { path: string; body: Record<string, unknown> }[] = [], asked: unknown[] = [];
  const params = new BehaviorSubject(convertToParamMap(query));
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: params } },
      { provide: Api, useValue: { get: (path: string, p?: Record<string, string>) => { asked.push([path, p ?? {}]); return get(path, p); }, post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return post(path, body); } } }],
  });
  TestBed.inject(Router).navigate = ((_: unknown[], e?: { queryParams?: Record<string, string | null> }) => {
    params.next(convertToParamMap(Object.fromEntries(Object.entries(e?.queryParams ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))));
    return Promise.resolve(true);
  }) as Router['navigate'];
  TestBed.inject(Staff).roles.set(['marketing']);
  const f = TestBed.createComponent(AdminArticlesPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, value: string, event = 'input') => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event(event)); };
  return { el, q, sent, asked, settle, type };
}

describe('Reviews & advice, our own team’s side (migration 168)', () => {
  it('lists everything by what it’s up to, with each publisher and their permission', async () => {
    const { el, q, asked, settle } = await open({}, () => of(list));
    expect(asked).toEqual([['/api/admin/articles', {}]]);
    expect([...el.querySelectorAll('.chips button')].map((b) => b.textContent!.trim())).toEqual(['Everything', 'Drafts (20)', 'Up (2)', 'Taken down', 'Due a check (1)']);
    expect(q('articles-row-1')!.textContent).toContain('Buying advice, Getting ready to buy');
    expect(q('articles-row-2')!.textContent).toContain('From Sample Motoring');
    expect(q('feed-4')!.textContent).toContain('3 up, 2 waiting for you');
    expect(q('feed-4')!.textContent).toContain('Email from Jo Marsh');
    q('articles-tab-draft')!.click();
    await settle();
    expect(asked.at(-1)).toEqual(['/api/admin/articles', { status: 'draft' }]);
  });

  it('writes one: how it will look as it’s typed, and what the API says is missing', async () => {
    let refuse = true;
    const { q, sent, settle, type, el } = await open({ a: 'new' }, () => of(one(9)), (path) => (path.endsWith('preview') ? of({ preview: { body: [{ t: 'p', runs: [{ text: 'Look at the tyres.' }] }], words: 4, problems: [] } })
      : refuse ? throwError(() => new HttpErrorResponse({ status: 400, error: { error: ARTICLE_ERRORS.section } })) : of({ article: one(9), note: 'Saved.' })));
    type('article-form-title', 'What to check');
    type('article-form-source', 'Look at the tyres.');
    await wait(560);
    await settle();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/article-preview', body: { source: 'Look at the tyres.' } });
    expect(q('article-body')!.textContent!.trim()).toBe('Look at the tyres.');
    expect(q('article-words')!.textContent).toBe('4 words, 1 min read');
    // a guide is gathered under something and says when it was checked; a review is about a car, by someone who drove it
    expect(q('article-form-topic')).toBeNull();
    type('article-form-section', 'reviews', 'change');
    await settle();
    expect(q('article-form-driven')).not.toBeNull();
    expect(q('article-form-make')).not.toBeNull();
    type('article-form-section', 'buying', 'change');
    await settle();
    expect(q('article-form-driven')).toBeNull();
    expect(q('article-form-make')).toBeNull();
    type('article-form-topic', 'ready', 'change');
    q('article-save')!.click();
    await settle();
    expect(q('article-said')!.textContent).toBe(ARTICLE_ERRORS.section);
    refuse = false;
    q('article-save')!.click();
    await settle();
    expect((sent.at(-1)!.body['article'] as Record<string, unknown>)).toMatchObject({ title: 'What to check', section: 'buying', topic: 'ready', source: 'Look at the tyres.', money: null, year: null, picture: null });
    // it has an address of its own now, and can be put up
    expect(el.querySelector('h1')!.textContent).toBe('Piece 9');
    expect(q('article-publish')).not.toBeNull();
    expect(q('article-delete')).not.toBeNull();
  });

  it('nothing is put up or taken down with changes that aren’t saved, and taking one down says why', async () => {
    const live = one(3, { status: 'live', published_at: '2026-12-29T00:00:00Z', due: true });
    const { q, sent, settle, type } = await open({ a: '3' }, () => of(live), () => of({ article: { ...live, status: 'down', down_why: 'Out of date' }, note: "It's down. Nobody can read it now." }));
    expect(q('article-due')).not.toBeNull();
    expect(q('article-checked')).not.toBeNull();
    expect(q('article-delete')).toBeNull();
    type('article-form-title', 'Another title');
    await settle();
    expect(q('article-unsaved')).not.toBeNull();
    expect(q('article-down')).toBeNull();
    type('article-form-title', 'Piece 3');
    await settle();
    q('article-down')!.click();
    await settle();
    const box = q('article-down-open')!;
    const why = box.querySelector('input')!;
    why.value = 'Out of date';
    why.dispatchEvent(new Event('input'));
    (box.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/article-do', body: { id: 3, do: 'down', why: 'Out of date' } });
    expect(q('article-status')!.textContent).toBe('Taken down');
    expect(q('article-down-why')!.textContent).toBe('Taken down: Out of date');
  });

  it('a publisher’s words are theirs: only where it goes, what it’s about and who paid can change', async () => {
    const theirs = one(5, { section: 'reviews', topic: null, feed: 4, publisher: 'Sample Motoring', original: 'https://motoring.example/hilux', money: null, flagged: true });
    const { q, sent, settle, type } = await open({ a: '5' }, () => of(theirs), () => of({ article: { ...theirs, money: 'paid', money_by: 'Sample Tyres' }, note: 'Saved.' }));
    expect(q('article-theirs')!.textContent).toContain('Sample Motoring wrote this.');
    expect(q('article-theirs')!.querySelector('a')!.getAttribute('href')).toBe('https://motoring.example/hilux');
    expect(['article-form-title', 'article-form-source', 'article-form-author', 'article-delete'].map(q)).toEqual([null, null, null, null]);
    expect(q('article-flagged')).not.toBeNull();
    (q('article-form-money-paid') as HTMLInputElement).click();
    await settle();
    type('article-form-money-by', 'Sample Tyres');
    q('article-save')!.click();
    await settle();
    expect(sent[0].body['article']).toMatchObject({ id: 5, money: 'paid', money_by: 'Sample Tyres' });
    expect(q('article-flagged')).toBeNull();
  });

  it('a publisher is added with their written permission, and ending it says what goes', async () => {
    const { q, sent, settle, type } = await open({}, () => of(list), (path) => of(path.endsWith('end') ? { down: 5, note: "It's off, and their 5 articles are gone." } : { feed, note: 'Saved.' }));
    q('feed-add')!.click();
    await settle();
    type('feed-name', 'Sample Wheels');
    type('feed-site', 'https://wheels.example');
    type('feed-address', 'https://wheels.example/rss');
    type('feed-agreement', 'Email from Kai Reid, 28 December 2026: reviews and news.');
    (q('feed-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/article-feed-save', body: { feed: { name: 'Sample Wheels', site: 'https://wheels.example', address: 'https://wheels.example/rss', section: 'auto', auto: false, running: true, agreement: 'Email from Kai Reid, 28 December 2026: reviews and news.' } } });
    q('feed-end-4')!.click();
    await settle();
    expect(q('feed-end-4-open')!.textContent).toContain('Everything of theirs is deleted from here');
    const why = q('feed-end-4-open')!.querySelector('input')!;
    why.value = 'They sold the site';
    why.dispatchEvent(new Event('input'));
    (q('feed-end-4-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/article-feed-end', body: { id: 4, why: 'They sold the site' } });
    expect(q('feed-said')!.textContent).toBe("It's off, and their 5 articles are gone.");
  });
});
