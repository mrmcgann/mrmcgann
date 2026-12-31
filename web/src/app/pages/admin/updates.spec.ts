import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, map, of } from 'rxjs';
import type { UpdateDoc, UpdatePage, UpdatesPage } from '@/lib/updateWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminUpdatesPage } from './updates';

const wait = () => new Promise((r) => setTimeout(r, 0));
const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const update = (o: Partial<UpdateDoc> = {}): UpdateDoc => ({
  id: 7, release: B, what: 'version', changes: ['A quicker search', 'Photos load sooner'], asked_by: 'GitHub', asked_at: '2027-02-03T01:00:00Z', urgent: false, status: 'done',
  took_over: 'aaaaaaa', step: 'done', share: 100, started_at: '2027-02-03T01:01:00Z', ended_at: '2027-02-03T02:19:00Z', why: null, seen_at: '2027-02-03T02:19:00Z', undo: null, ...o,
});
const page = (o: Partial<UpdatesPage> = {}): UpdatesPage => ({
  live: { release: B, since: '2027-02-03T02:19:00Z' }, last: update(), going: null, waiting: null, hold: null, recent: [update(), update({ id: 6, release: C, status: 'undone', why: 'The API: 9 of its 900 answers failed.' })],
  ready: true, version: 'bbbbbbb', ...o,
});
const going = (o: Partial<UpdateDoc> = {}) => ({
  ...update({ id: 8, release: C, status: 'going', step: 'servers', share: 25, ended_at: null, took_over: 'bbbbbbb', seen_at: new Date().toISOString(), ...o }),
  events: [
    { at: '2027-02-04T01:00:00Z', kind: 'asked' as const, service: null, words: 'Handed over.' },
    { at: '2027-02-04T01:05:00Z', kind: 'share' as const, service: null, words: '25 in a hundred people are on the new version of the API and live prices.' },
  ],
});

async function open(d: UpdatesPage | UpdatePage, u: string | null = null, answer: unknown = {}) {
  const asked: string[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const q$ = new BehaviorSubject<Record<string, string>>(u ? { u } : {});
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: q$.pipe(map((q) => convertToParamMap(q))) } },
      { provide: Api, useValue: { get: (path: string) => { asked.push(path); return of(d); }, post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ ok: true, ...(answer as object) }); } } }],
  });
  TestBed.inject(Staff).roles.set(['tech'] as never);
  const f = TestBed.createComponent(AdminUpdatesPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (id: string) => (q(id)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { asked, sent, el, q, text, settle };
}

describe('Updates (migration 178)', () => {
  it('says what everyone\'s on and what went up before, with each one\'s own page', async () => {
    const { asked, el, text, q } = await open(page());
    expect(asked).toEqual(['/api/admin/updates']);
    expect(text('update-live')).toMatch(/^Everyone's on ?Version bbbbbbb since /);
    expect(text('update-live')).toContain('The one before it was aaaaaaa.');
    expect(q('update-going')).toBeNull();
    expect(q('updates-off')).toBeNull();
    expect(text('update-row-7')).toContain('2 changes');
    expect(text('update-row-6')).toContain('Put back');
    expect(text('update-row-6')).toContain('The API: 9 of its 900 answers failed.');
    expect(el.querySelector('[data-testid="update-row-6"] a')!.getAttribute('href')).toContain('u=6');
  });

  it('follows one that\'s going up: how many people are on it, where it\'s up to, what\'s just happened', async () => {
    const p = await open(page({ going: going() }));
    expect(p.text('update-share')).toBe('25 in a hundred people are on it.');
    expect(p.q('update-going')!.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('25');
    expect([...p.q('update-going')!.querySelectorAll('.up-path li')].map((l) => `${l.textContent}${l.getAttribute('aria-current') ? '*' : ''}`)).toEqual(['Database', 'Servers*', 'Website', 'Watching']);
    // the newest first
    expect([...p.q('update-log')!.querySelectorAll('li')][0]!.textContent).toContain('25 in a hundred people are on the new version');
    expect(p.q('update-quiet')).toBeNull();
    expect(p.text('update-live')).toMatch(/^Everyone else is on/);
    // (the one before it can't be put back while another's going up)
    expect(p.el.querySelectorAll('[data-testid="update-undo"]').length).toBeLessThanOrEqual(1);
  });

  it('says when nothing\'s been heard from it, and that one\'s being put back', async () => {
    const quiet = await open(page({ going: going({ seen_at: new Date(Date.now() - 200_000).toISOString() }) }));
    expect(quiet.text('update-quiet')).toContain("Nothing's been heard from it since");
    TestBed.resetTestingModule();
    const back = await open(page({ going: going({ step: 'undoing', share: 0, undo: { at: '2027-02-04T01:06:00Z', why: 'The photos are missing', by: 'Tess' } }) }));
    expect(back.text('update-share')).toBe("Everyone's being put back on the version before.");
    expect(back.text('update-undoing')).toContain('Tess asked for it to be put back on');
    expect(back.text('update-undoing')).toContain('The photos are missing');
    expect(back.q('update-going')!.classList.contains('back')).toBe(true);
  });

  it('one that\'s waiting says until when, and can be sent now; they can be held, saying what for', async () => {
    const waiting = { ...update({ id: 9, release: C, status: 'waiting', started_at: null, ended_at: null }), when: { ok: false, why: 'hours' as const, at: '2027-02-08T23:00:00Z' } };
    const p = await open(page({ waiting }), null, { note: 'It goes up in the next minute.', page: page() });
    expect(p.text('update-when')).toContain('updates start between 9 am and 3 pm Brisbane time on a working day');
    (p.q('update-now') as HTMLButtonElement).click();
    await p.settle();
    const box = p.q('update-now-open')!, why = box.querySelector('input')!;
    expect(why.getAttribute('aria-label')).toBe("Why can't it wait?");
    why.value = "It's the fix for the photos";
    why.dispatchEvent(new Event('input'));
    box.querySelector('button')!.click();
    await p.settle();
    expect(p.sent).toEqual([{ path: '/api/admin/update-now', body: { updateId: 9, why: "It's the fix for the photos" } }]);
    expect(p.text('updates-notice')).toBe('It goes up in the next minute.');
    expect(p.q('update-waiting')).toBeNull();
  });

  it('on hold, it says who by and why; and that updates aren\'t set up here', async () => {
    const p = await open(page({ hold: { at: '2027-02-04T01:06:00Z', by: 'Tess', why: 'The Easter sale' }, live: null, last: null, recent: [], ready: false }));
    expect(p.text('updates-hold')).toMatch(/^Updates are on hold/);
    expect(p.text('updates-held')).toMatch(/^Tess put updates on hold on .*: The Easter sale$/);
    expect(p.q('updates-off')).not.toBeNull();
    expect(p.q('updates-none-yet')).not.toBeNull();
    expect(p.el.textContent).toContain('None yet.');
  });

  it('one opened by itself: what\'s in it, what happened, and what each version answered', async () => {
    const d: UpdatePage = {
      ...update({ status: 'undone', why: 'The API: 9 of its 900 answers failed.' }),
      events: going().events, minutes: [
        { at: '2027-02-04T01:05:00Z', service: 'api', new: false, asked: 5100, failed: 0 }, { at: '2027-02-04T01:05:00Z', service: 'api', new: true, asked: 1900, failed: 9 },
        { at: '2027-02-04T01:05:00Z', service: 'web', new: false, asked: 40, failed: 0 },
      ],
    };
    const p = await open(d, '7');
    expect(p.asked).toEqual(['/api/admin/updates/7']);
    expect(p.text('update-one')).toContain('in 78 minutes');
    expect(p.text('update-one')).toContain('A quicker search');
    const rows = [...p.q('update-minutes')!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].slice(1).map((c) => c.textContent!.trim()).join('|'));
    expect(rows).toEqual(['The API|1,900, 9 failed|5,100', 'The website||40']);
  });
});
