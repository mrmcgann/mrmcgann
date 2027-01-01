import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CAUSE_WORDS, type Cause } from '@/lib/earlyWords';
import { Api } from '../core/api';
import { LikelyCause } from './likely-cause';

const wait = () => new Promise((r) => setTimeout(r, 0));
// (what's in each box on its own, a space between)
const words = (n: Node | null): string => {
  const all: string[] = [];
  if (n) for (let w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), t = w.nextNode(); t; t = w.nextNode()) all.push(t.textContent ?? '');
  return all.join(' ').replace(/\s+/g, ' ').trim();
};
const cause = (more: Partial<Cause> = {}): Cause => ({
  id: 3, incident: 12, round: 1, look: 1, status: 'done', began_from: '2027-01-06T04:02:00Z', began_to: '2027-01-06T04:02:00Z',
  timeline: [{ at: '2027-01-06T04:00:00Z', kind: 'update', words: "Update version 1a2b3c4: Everyone's on it." }, { at: '2027-01-06T04:02:00Z', kind: 'began', words: 'It began.' }],
  suspects: [{ kind: 'update', words: 'An update went up: version 1a2b3c4', why: 'Everyone was put on it at 2:00 pm, 2 minutes before it began.', score: 0.9, at: '2027-01-06T04:00:00Z' }],
  model: 'claude-opus-5-6', cost: 0.62, sure: 'likely', cause: 'Version 1a2b3c4 asks the database for a column that is not there.',
  because: [{ said: 'The fault began as it reached everyone', saw: 'column "max_plain" does not exist', from: 'new_in_the_logs' }], first: ['Put the version before back (Updates).'], words: 'The fault started within two minutes of the update.',
  took_ms: 95_000, ended_at: '2027-01-06T04:09:00Z', verdict: null, ...more,
});

async function open(c: Cause | null) {
  const sent: { path: string; body: Record<string, unknown> }[] = [], done: unknown[] = [];
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ note: 'Thanks.' }); } } }] });
  const f = TestBed.createComponent(LikelyCause);
  f.componentRef.setInput('cause', c);
  f.componentInstance.done.subscribe((x) => done.push(x));
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (id: string) => words(q(id));
  return { el, q, text, sent, done, settle };
}

describe('Why a problem might have happened (migration 180)', () => {
  it('says what it probably was, what that goes by, and what to try first', async () => {
    const { text, q } = await open(cause({ about: 'Bids and purchases are failing' }));
    expect(text('cause-sure')).toBe('This probably did it');
    expect(text('cause-about')).toBe('This is about: Bids and purchases are failing.');
    expect(text('cause-said')).toBe('Version 1a2b3c4 asks the database for a column that is not there.');
    expect(text('cause-because')).toBe('The fault began as it reached everyone “column "max_plain" does not exist” (the servers\' logs)');
    expect(text('cause-first')).toBe('Put the version before back (Updates).');
    expect(text('cause-began')).toBe('It began at about 2:02 pm.');
    expect(text('cause-timeline')).toContain("2:00 pm Update version 1a2b3c4: Everyone's on it. 2:02 pm It began.");
    expect((q('cause-timeline') as HTMLDetailsElement).open).toBe(false);
    expect(text('cause-suspects')).toContain('An update went up: version 1a2b3c4. Everyone was put on it at 2:00 pm, 2 minutes before it began.');
    expect(text('likely-cause')).toContain(CAUSE_WORDS.byClaude);
    expect(text('likely-cause')).toContain('It took 2 minutes and cost about US$0.62.');
  });

  it("while it's being looked into, what changed just before is already there to read", async () => {
    const waiting = await open(cause({ status: 'waiting', timeline: [], suspects: [], sure: null, cause: null, because: [], first: [], words: null, began_from: null, began_to: null }));
    expect(waiting.text('cause-looking')).toBe(CAUSE_WORDS.waiting);
    expect(waiting.q('cause-timeline')).toBeNull();
    TestBed.resetTestingModule();
    const looking = await open(cause({ status: 'looking', sure: null, cause: null, because: [], first: [], words: null, began_from: '2027-01-06T03:40:00Z' }));
    expect(looking.text('cause-looking')).toBe(CAUSE_WORDS.looking);
    expect((looking.q('cause-timeline') as HTMLDetailsElement).open).toBe(true);
    expect(looking.text('cause-began')).toBe('It began some time between 1:40 pm and 2:02 pm: nobody had tried in between.');
    expect(looking.q('cause-ask')).toBeNull();
    expect(looking.q('cause-again')).toBeNull();
  });

  it('asks whoever fixed it whether that was it, and says what they said', async () => {
    const { q, sent, done, settle } = await open(cause());
    // (yes is one press; no asks what it really was)
    q('cause-right-open')!.querySelector('button')!.click();
    await settle();
    expect(sent).toEqual([{ path: '/api/admin/cause-verdict', body: { causeId: 3, verdict: 'right' } }]);
    expect(done).toEqual([{ note: 'Thanks.' }]);
    q('cause-wrong')!.click();
    await settle();
    expect(q('cause-wrong-open')!.querySelector('input')!.getAttribute('placeholder')).toBe(CAUSE_WORDS.verdictNote);
    q('cause-again-open')!.querySelector('button')!.click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/admin/cause-again', body: { incidentId: 12 } });
    TestBed.resetTestingModule();
    const told = await open(cause({ verdict: { said: 'wrong', note: 'It was the database', by: 'Tess Tech', at: '2027-01-06T05:00:00Z' } }));
    expect(told.text('cause-verdict')).toContain('Was that it? Tess Tech said: no. It was the database');
    expect(told.q('cause-ask')).toBeNull();
  });

  it("says when it can't tell, when only our own rules looked, and nothing at all when there's nothing to say", async () => {
    const { text, q } = await open(cause({ sure: 'cant_tell', cause: null, because: [], first: [], words: 'Nothing we keep a record of changed just before it.', model: 'rules', suspects: [], cost: null }));
    expect(text('cause-sure')).toBe("We can't tell what did it");
    expect(text('cause-words')).toBe('Nothing we keep a record of changed just before it.');
    expect(text('cause-suspects')).toContain(CAUSE_WORDS.noSuspects);
    expect(text('likely-cause')).toContain(CAUSE_WORDS.byRules);
    expect(q('cause-ask')).toBeNull();
    TestBed.resetTestingModule();
    expect((await open(null)).q('likely-cause')).toBeNull();
  });
});
