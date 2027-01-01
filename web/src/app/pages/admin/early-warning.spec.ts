import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { EARLY_PAGE, SWITCHES, SWITCH_KEYS, type EarlyCheck, type EarlyPage } from '@/lib/earlyWords';
import { Api } from '../../core/api';
import { AdminEarlyWarningPage } from './early-warning';

const wait = () => new Promise((r) => setTimeout(r, 0));
// (what's in each box on its own, a space between)
const words = (n: Node | null): string => {
  const all: string[] = [];
  if (n) for (let w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), t = w.nextNode(); t; t = w.nextNode()) all.push(t.textContent ?? '');
  return all.join(' ').replace(/\s+/g, ' ').trim();
};
const check = (key: string, status: EarlyCheck['status'], title: string, detail: string | null = null, fix: string | null = null): EarlyCheck => ({ key, area: 'What members do', status, title, detail, fix, since: '2027-01-06T04:07:00Z' });

const page = (more: Partial<EarlyPage> = {}): EarlyPage => ({
  at: '2027-01-06T04:10:00Z', since: '2026-12-01T00:00:00Z', weeks: 4,
  names: [{ key: 'bid', name: 'Bidding and buying', how: 'done' }, { key: 'code', name: 'Codes to log in and join', how: 'follows' }, { key: 'contact', name: 'Writing to us', how: 'more' }],
  checks: [check('journeys.bid', 'ok', 'Bidding and buying'), check('journeys.code', 'ok', 'Codes to log in and join'), check('journeys.contact', 'ok', 'Writing to us'), check('rounds.site', 'ok', 'Our own rounds')],
  journeys: {
    bid: { hour: [420, 380, 38, 2, 4], days: [['2027-01-04', 9000, 8100, 900, 0], ['2027-01-05', 10_000, 8800, 1000, 200]], month: [300_000, 270_000, 29_700, 300] },
    code: { hour: [40, 36, 0, 0], days: null, month: null }, contact: { hour: [3, 3, 0, 0], days: null, month: null },
  },
  rounds: { last: [{ at: '2027-01-06T04:05:00Z', ok: true, ms: 1840, steps: [{ key: 'home', ok: true, ms: 200 }] }], day: { n: 288, bad: 0 }, bad: [] },
  coming: { at: '2027-01-05T23:16:00Z', items: [{ key: 'certificate', status: 'ok', title: "The site's certificate", detail: 'Good until 2 March 2027.', fix: null }, { key: 'texts', status: 'warn', title: 'Credit for texts runs out in about 6 days', detail: 'US$21.40 left with Twilio.', fix: 'Top it up in Twilio.' }] },
  dates: [], switches: Object.fromEntries(SWITCH_KEYS.map((k) => [k, { on: true, said: null }])), causes: [], score: { asked: 0, right: 0, partly: 0, wrong: 0, cost: 0 },
  set: { on: true, claude: true, logs: true, code: true, most: 8 }, ...more,
});

async function open(d: EarlyPage, answer: unknown = {}) {
  const asked: string[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: (path: string) => { asked.push(path); return of(d); }, post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ ok: true, ...(answer as object) }); } } }],
  });
  const f = TestBed.createComponent(AdminEarlyWarningPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (id: string) => words(q(id));
  const type = async (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); await settle(); };
  // (a button that asks for a reason first: pressed, filled in, pressed again)
  const press = async (id: string, why?: string) => {
    if (q(id)?.tagName === 'BUTTON') { q(id)!.click(); await settle(); }
    const box = q(`${id}-open`)!;
    if (why !== undefined) { const i = box.querySelector('input')!; i.value = why; i.dispatchEvent(new Event('input')); await settle(); }
    box.querySelector('button')!.click();
    await settle();
  };
  return { asked, sent, el, q, text, type, press, settle };
}

describe('Early warning (migration 180)', () => {
  it('says what members do is going as it should, each thing by its last hour and its last 30 days', async () => {
    const { asked, q, text, el } = await open(page());
    expect(asked).toEqual(['/api/admin/early-warning']);
    expect(text('early-state')).toBe('Everything members do here is going as it should.');
    expect(text('did-bid')).toContain('420 in the last hour, 2 failed, 38 turned away');
    expect(text('did-bid')).toContain('99.90% answered in 30 days');
    expect(text('did-code')).toContain('40 started in the last hour, 36 finished');
    expect(text('did-contact')).toContain('3 in the last hour');
    expect(q('early-counting')).toBeNull();
    const days = q('did-bid')!.querySelectorAll('.ew-days .ew-day');
    expect(days).toHaveLength(30);
    expect([...days].slice(-3).map((d) => [...d.classList].find((c) => c !== 'ew-day'))).toEqual(['good', 'bad', 'none']);
    // said in words too, for whoever can't see the squares
    expect(q('did-bid')!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('The last 30 days, a square each. 5 January: 10,000 asked for, 98.0% answered');
    expect(el.querySelectorAll('.ew-pill.act')).toHaveLength(0);
  });

  it("shows what isn't working first, with what to do, and that it's too soon to know what's gone quiet", async () => {
    const { text } = await open(page({
      weeks: 1, since: '2026-12-30T00:00:00Z',
      checks: [check('journeys.bid', 'fail', 'Bids and purchases are failing: 31 of 40 in the last 10 minutes', 'All of them in the iPhone app.', 'Early warning says what changed just before it began.'), check('journeys.code', 'warn', "Codes aren't getting through by text"), check('rounds.site', 'fail', "Our own robot can't log in", 'It tried twice: no answer in 12 seconds (at 2:01 pm and 2:02 pm).')],
    }));
    expect(text('early-state')).toBe("2 things members do aren't going as they should.");
    expect(text('did-bid')).toContain('Not working');
    expect(text('did-bid')).toContain('Bids and purchases are failing: 31 of 40 in the last 10 minutes All of them in the iPhone app. Early warning says');
    expect(text('did-code')).toContain('Worth a look');
    expect(text('early-counting')).toContain("Knowing what's gone quiet takes two weeks of counting");
    expect(text('early-rounds')).toContain("Our own robot can't log in. It tried twice: no answer in 12 seconds (at 2:01 pm and 2:02 pm).");
  });

  it('says how our own rounds are going, and what they ran into', async () => {
    const good = await open(page());
    expect(good.text('early-rounds')).toContain('288 in the last day, every one of them right.');
    expect(good.text('early-rounds')).toContain('Everything worked, in 1.8 seconds');
    TestBed.resetTestingModule();
    const bad = { at: '2027-01-06T03:00:00Z', ok: false, ms: 9000, steps: [{ key: 'home', ok: true, ms: 200 }, { key: 'search', ok: false, ms: 300, why: 'it found nothing, and 900 are for sale' }] };
    const some = await open(page({ rounds: { last: [bad], day: { n: 288, bad: 2 }, bad: [bad] } }));
    expect(some.text('early-rounds')).toContain("288 in the last day, 2 that didn't go right.");
    expect(some.text('early-rounds')).toContain('Search: it found nothing, and 900 are for sale');
    TestBed.resetTestingModule();
    const off = await open(page({ rounds: { last: [], day: { n: 0, bad: 0 }, bad: [] }, set: { on: false, claude: false, logs: false, code: false, most: 8 } }));
    expect(off.text('rounds-none')).toBe(EARLY_PAGE.roundsOff);
    expect(off.text('early-score')).toBe(EARLY_PAGE.noClaude);
  });

  it("lists what's running out, and keeps the dates only a person knows", async () => {
    const date = { id: 4, what: 'The domain name', due_on: '2027-01-20', every: 'year' as const, note: 'With VentraIP', days: 14, done_at: null, done_by: null };
    const first = await open(page());
    expect(first.text('coming-texts')).toBe('Credit for texts runs out in about 6 days Worth a look US$21.40 left with Twilio. Top it up in Twilio.');
    expect(first.text('coming-certificate')).toBe("The site's certificate Fine Good until 2 March 2027.");
    expect(first.text('early-coming')).toContain('Apple Developer membership');
    // nothing's said about what's missing until they've started, and nothing's sent until it's right
    expect(first.q('date-problem')).toBeNull();
    await first.type('date-what', 'Insurance');
    expect(first.text('date-problem')).toBe("Choose the day it's due.");
    expect(first.q('date-save')).toBeNull();
    await first.type('date-due', '2027-06-30');
    await first.press('date-save');
    expect(first.sent).toEqual([{ path: '/api/admin/kept-date', body: { do: 'save', dateId: null, what: 'Insurance', dueOn: '2027-06-30', every: 'year', note: '' } }]);

    TestBed.resetTestingModule();
    const { text, press, q, sent, settle } = await open(page({ dates: [date] }), { note: "Done: it's due again next year.", page: page({ dates: [{ ...date, due_on: '2028-01-20', days: 379, done_at: '2027-01-06T04:11:00Z', done_by: 'Tess Tech' }] }) });
    expect(text('date-4')).toContain('The domain name 20 January 2027, in 14 days, every year With VentraIP');
    // changing one starts from what it says
    (q('date-change-4') as HTMLButtonElement).click();
    await settle();
    expect((q('date-what') as HTMLInputElement).value).toBe('The domain name');
    expect((q('date-due') as HTMLInputElement).value).toBe('2027-01-20');
    await press('date-done-4');
    expect(sent).toEqual([{ path: '/api/admin/kept-date', body: { do: 'done', dateId: 4 } }]);
    expect(text('early-notice')).toBe("Done: it's due again next year.");
    expect(text('date-4')).toContain('20 January 2028, in 379 days, every year');
    expect(text('date-4')).toContain('Last seen to by Tess Tech');
  });

  it("turns a part off, saying why, and says it's off until it's on again", async () => {
    const off = page({ switches: { ...page().switches, live: { on: false, said: { on: false, why: 'Prices are coming late', at: '2027-01-06T04:12:00Z', by: 'Tess Tech' } } } });
    const { text, press, sent, el } = await open(page(), { note: "It's off.", page: off });
    expect(el.querySelectorAll('[data-testid^="switch-btn-"]')).toHaveLength(SWITCH_KEYS.length);
    expect(text('switch-live')).toContain(`Live prices On ${SWITCHES.live.without} Turn it off when: ${SWITCHES.live.when}`);
    await press('switch-btn-live', 'Prices are coming late');
    expect(sent).toEqual([{ path: '/api/admin/switch', body: { part: 'live', on: false, why: 'Prices are coming late' } }]);
    expect(text('switch-live')).toContain('Live prices Off Turned off by Tess Tech, ');
    expect(text('switch-live')).toContain(': Prices are coming late');
    await press('switch-btn-live', "They're on time again");
    expect(sent[1].body).toEqual({ part: 'live', on: true, why: "They're on time again" });
  });

  it('says why things went wrong, and how often that was right', async () => {
    const { text, q } = await open(page({
      causes: [
        { id: 3, incident: 12, title: 'Bids and purchases are failing', at: '2027-01-06T04:07:00Z', status: 'done', sure: 'likely', cause: 'Version 1a2b3c4 asks the database for a column that is not there.', verdict: 'right', took_ms: 95_000 },
        { id: 2, incident: 11, title: 'The auction clock has stopped', at: '2027-01-02T04:07:00Z', status: 'done', sure: 'cant_tell', cause: 'Nothing that changed fits.', verdict: null, took_ms: 60_000 },
        { id: 1, incident: 10, title: "The site isn't loading", at: '2027-01-01T04:07:00Z', status: 'looking', sure: null, cause: null, verdict: null, took_ms: null },
      ],
      score: { asked: 3, right: 1, partly: 0, wrong: 1, cost: 2.1 },
    }));
    expect(text('early-score')).toBe("Claude's looked into 3 problems in the last 90 days, for about US$2.10. It was right once, wrong once. Claude looks into 8 problems a day at most.");
    expect(text('cause-12')).toContain('This probably did it : Version 1a2b3c4 asks the database for a column that is not there. Was that it? Yes, that was it');
    expect(text('cause-11')).toContain("We can't tell what did it");
    expect(text('cause-11')).not.toContain('Nothing that changed fits');
    expect(q('cause-12')!.querySelector('a')!.getAttribute('href')).toBe('/admin/on-call?i=12');
  });
});
