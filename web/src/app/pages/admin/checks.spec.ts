import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import type { ChecksData, SampleWaiting } from '@/lib/checkWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminChecksPage } from './checks';

const wait = () => new Promise((r) => setTimeout(r, 0));
const one = (id: number, o: Partial<SampleWaiting> = {}): SampleWaiting => ({
  id, kind: 'listing', item: String(100 + id), lot: 100 + id, title: `2016 Alto ${id}`, picked_at: '2026-12-28T21:05:00Z', checked_at: '2026-12-28T03:00:00Z', text: 'Title: 2016 Alto\nDescription:\nOne owner.',
  photos: [{ id: 'a', path: 'x/a.jpg' }, { id: 'b', path: 'x/b.jpg' }], photos_all: 3, seller: { id: 'm1', member: 'shedboss' }, ...o,
});
const data = (o: Partial<ChecksData> = {}): ChecksData => ({
  settings: { on: true, photos: 12, sample: 10 }, mark: null, waiting: [one(1), one(2), one(3), one(4), one(5)], checked: { listing: 1240, question: 310 },
  flags: { n: 38, right: 30, fine: 4, gone: 3, waiting: 1 }, samples: [{ kind: 'listing', n: 60, missed: 1 }, { kind: 'question', n: 0, missed: 0 }],
  rules: [{ reason: 'contact', flagged: 20, right: 18, fine: 1, missed: 1 }], models: [{ model: 'claude-check', checked: 1550, flagged: 38, sampled: 60, missed: 1 }],
  missed: [{ id: 9, kind: 'listing', lot: 77, title: '2012 Prime mover', reasons: ['contact', 'photos'], note: 'A mobile spelt out in words.', at: '2026-12-01T00:00:00Z', by: 'Sam Safe', up: true }],
  down: [{ lot: 88, title: 'A boat', at: '2026-12-02T00:00:00Z', why: 'Its seller asked.' }], down_n: 1, ...o,
});

async function open(d: ChecksData, { roles = ['safety'], s = null as string | null, post = undefined as undefined | ((path: string, body: Record<string, unknown>) => unknown) } = {}) {
  const sent: [string, Record<string, unknown>][] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap(s ? { s } : {})) } },
      { provide: Api, useValue: { get: () => of(d), post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return post ? post(path, body) : of({ ok: true }); } } }],
  });
  TestBed.inject(Staff).roles.set(roles as never);
  const f = TestBed.createComponent(AdminChecksPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, inside: HTMLElement = el) => inside.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (id: string) => (q(id)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { sent, settle, el, q, text };
}

describe('Automatic checks: a person looks at some of what Claude passed (migration 170)', () => {
  it('shows three at a time, as Claude read them, the queue\'s first', async () => {
    const { el, q, text } = await open(data(), { s: '4' });
    expect([...el.querySelectorAll('[data-testid^="sample-"].admin-card')].map((x) => x.getAttribute('data-testid'))).toEqual(['sample-4', 'sample-1', 'sample-2']);
    expect(q('sample-4')!.classList).toContain('on');
    expect(q('sample-text', q('sample-4')!)!.textContent).toBe('Title: 2016 Alto\nDescription:\nOne owner.');
    expect(q('sample-saw', q('sample-4')!)!.textContent).toBe('Claude saw 2 of its 3 photos.');
    expect(q('sample-photos', q('sample-4')!)!.querySelectorAll('img').length).toBe(2);
    expect(text('checks-more')).toBe('2 more after these.');
  });

  it('says it was right, or which rule it broke and what was wrong', async () => {
    const { sent, settle, q, text } = await open(data());
    q('sample-right', q('sample-1')!)!.click(); await settle();
    expect(sent[0]).toEqual(['/api/admin/screen-sample', { sampleId: 1, right: true, reasons: [], note: null }]);
    expect(text('checks-said')).toBe('Saved: Claude was right about that one.');
    q('sample-miss', q('sample-2')!)!.click(); await settle();
    const box = q('sample-missed')!;
    (q('sample-rule-photos', box) as HTMLInputElement).click(); (q('sample-rule-contact', box) as HTMLInputElement).click(); (q('sample-rule-photos', box) as HTMLInputElement).click();
    const note = q('sample-note', box) as HTMLTextAreaElement; note.value = 'A mobile on the windscreen.'; note.dispatchEvent(new Event('input')); await settle();
    q('sample-save')!.click(); await settle();
    expect(sent[1]).toEqual(['/api/admin/screen-sample', { sampleId: 2, right: false, reasons: ['contact'], note: 'A mobile on the windscreen.' }]);
    expect(q('checks-go')!.getAttribute('href')).toBe('/admin/listings/102');
  });

  it('a refusal is said in the API\'s words, and what was written stays', async () => {
    const { settle, q, text } = await open(data(), { post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Say which rule it broke.' } })) });
    q('sample-miss', q('sample-1')!)!.click(); await settle();
    q('sample-save')!.click(); await settle();
    expect(text('checks-said')).toBe('Say which rule it broke.');
    expect(q('sample-missed')).not.toBeNull();
  });

  it('a question has no photos, and is dealt with on its own page', async () => {
    const { q } = await open(data({ waiting: [one(6, { kind: 'question', item: 'q-1', seller: null, photos: [], photos_all: 0, text: 'Question: Is it still for sale?' })] }));
    expect(q('sample-saw')).toBeNull();
    expect([...q('sample-6')!.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/admin/questions?id=q-1']);
    q('sample-miss')!.click();
  });

  it('says how good it is, with how sure we can be', async () => {
    const { q, text } = await open(data());
    expect(text('checks-passes-listing')).toBe("We've looked at 60 listings it passed, and it missed something in 1. So it's likely missing something in between 0.3% and 8.9% of the listings it passes.");
    expect(text('checks-passes-question')).toBe("Nobody's looked at a question it passed yet.");
    expect(text('checks-flags')).toContain('It checked 1,240 listings and 310 questions. It flagged 38 of them (2.5%).');
    expect(text('checks-flags-line')).toBe("30 of the 34 we've dealt with were right (88%), and 4 looked fine.");
    expect(text('checks-misses')).toContain('Contact details, Photos, found by Sam Safe');
    expect(text('checks-down')).toContain('Its seller asked.');
    expect(q('checks-rules')!.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('trust and safety choose how many; only an owner turns the checks off, and is asked first', async () => {
    const safe = await open(data());
    expect(safe.q('checks-switch')).toBeNull();
    const week = safe.q('checks-week') as HTMLInputElement; week.value = '25'; week.dispatchEvent(new Event('input')); await safe.settle();
    safe.q('checks-week-save')!.click(); await safe.settle();
    expect(safe.sent[0]).toEqual(['/api/admin/screen-settings', { sample: 25 }]);
    expect(safe.text('checks-said')).toBe('Saved: 25 a week from tomorrow morning.');
    TestBed.resetTestingModule();
    const owner = await open(data(), { roles: ['owner'] });
    owner.q('checks-switch')!.click(); await owner.settle();
    expect(owner.sent.length).toBe(0);
    expect(owner.text('checks-settings')).toContain('Turn the checks off?');
    owner.q('checks-switch')!.click(); await owner.settle();
    expect(owner.sent[0]).toEqual(['/api/admin/screen-settings', { on: false }]);
  });

  it('says when there\'s nothing to look at, and why', async () => {
    expect((await open(data({ waiting: [] }))).text('checks-none')).toBe('Nothing to look at just now. The next ones are picked in the morning.');
    TestBed.resetTestingModule();
    expect((await open(data({ waiting: [], settings: { on: false, photos: 12, sample: 10 } }))).text('checks-none')).toContain('The automatic checks are off');
  });
});
