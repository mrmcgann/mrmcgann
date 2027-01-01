import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ONCALL_PAGE, type Incident } from '@/lib/onCallWords';
import { WATCH_CARD } from '@/lib/watchWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminOnCallPage } from './on-call';

const wait = () => new Promise((r) => setTimeout(r, 0));

const incident = (more: Partial<Incident> = {}): Incident => ({
  id: 12, status: 'open', title: 'The auction clock has stopped', opened_at: '2026-12-22T15:00:00Z', level: 1, repeats: 0, paged_at: '2026-12-22T15:00:00Z',
  reopened: 0, resolved_at: null, next: { at: '2026-12-22T15:10:00Z', level: 2, name: 'Ben Backup' }, ack: null,
  checks: [{ key: 'clock.running', title: 'The auction clock has stopped', at: '2026-12-22T15:00:00Z', failing: true, fix: 'Press Run the clock now.' },
    { key: 'website.up', title: "The site isn't loading", at: '2026-12-22T15:02:00Z', failing: false, fix: null }],
  events: [{ at: '2026-12-22T15:00:00Z', kind: 'opened', level: null, name: null, me: null, text: false, email: false, note: 'The auction clock has stopped' },
    { at: '2026-12-22T15:00:00Z', kind: 'page', level: 1, name: 'Pia Oncall', me: true, text: true, email: true, note: null }],
  ...more,
});

const page = (more: Record<string, unknown> = {}) => ({
  now: '2026-12-22T15:05:00Z', alerts: true, texts: true,
  on: { primary: { id: 'p', name: 'Pia Oncall', until: '2026-12-29T08:00:00Z', me: true, texts: true }, backup: { id: 'b', name: 'Ben Backup', until: '2026-12-29T08:00:00Z', me: false, texts: false } },
  shifts: [
    { id: 1, role: 'primary', from: '2026-12-22T08:00:00Z', to: '2026-12-29T08:00:00Z', now: true, over: false, staff: { id: 'p', name: 'Pia Oncall', me: true }, by: 'Pia Oncall' },
    { id: 2, role: 'backup', from: '2026-12-30T08:00:00Z', to: '2027-01-06T08:00:00Z', now: false, over: false, staff: { id: 'b', name: 'Ben Backup', me: false }, by: 'Pia Oncall' },
  ],
  staff: [{ id: 'p', name: 'Pia Oncall', me: true, texts: true, email: true }, { id: 'c', name: 'Cy Nomobile', me: false, texts: false, email: true }],
  open: incident(),
  recent: [{ id: 12, title: 'The auction clock has stopped', status: 'open', checks: 2, opened_at: '2026-12-22T15:00:00Z', ack_at: null, ack: null, resolved_at: null },
    { id: 9, title: "The site isn't loading", status: 'resolved', checks: 1, opened_at: '2026-12-20T01:00:00Z', ack_at: '2026-12-20T01:04:00Z', ack: 'Ben Backup', resolved_at: '2026-12-20T01:40:00Z' }],
  ...more,
});

async function open(data: Record<string, unknown>, query: Record<string, string> = {}, one: Incident | null = null, roles = ['owner']) {
  const asked: string[] = [];
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap(query)) } },
      { provide: Api, useValue: {
        get: (path: string) => { asked.push(path); return of(path === '/api/admin/on-call' ? data : one); },
        post: (path: string, body: Record<string, unknown>) => { posted.push({ path, body }); return of({ note: 'Done: the paging has stopped, and the others have been told you\'re on it.' }); },
      } },
    ],
  });
  TestBed.inject(Staff).roles.set(roles as never);
  const f = TestBed.createComponent(AdminOnCallPage);
  f.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  return { el, q, asked, posted, f, settle };
}

describe('On call (migration 101)', () => {
  it('has the button that fixes it beside what is failing, for whoever may press it', async () => {
    const held = { key: 'db.held', title: 'Something left open in the database is holding others up (6 waiting)', at: '2026-12-22T15:00:00Z', failing: true, fix: 'Press Let the others past.', action: 'let-go' };
    const data = page({ open: incident({ title: held.title, checks: [held, { ...held, key: 'clock.running', failing: false, action: 'run-clock' }, { ...held, key: 'website.up', action: null }] }) });
    const r = await open(data);
    expect(r.el.querySelectorAll('[data-testid^="oncall-fix-"]').length).toBe(1);
    const b = r.q('oncall-fix-db.held')!;
    expect(b.textContent).toBe('Let the others past');
    b.click(); await r.settle();
    expect(r.posted).toEqual([]);
    expect(r.q('oncall-check-db.held')!.textContent).toContain('What that had begun is undone');
    b.click(); await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/health', body: { action: 'quick-fix', fix: 'let-go' } }]);
    TestBed.resetTestingModule();
    expect((await open(data, {}, null, ['support'])).q('oncall-fix-db.held')).toBeNull();
  });

  it("shows what's failing, who's been told, when it goes further, and \"I'm on it\"", async () => {
    const r = await open(page());
    expect(r.asked).toContain('/api/admin/on-call');
    expect(r.q('oncall-title')!.textContent).toBe('The auction clock has stopped');
    expect(r.q('oncall-check-clock.running')!.textContent).toContain('Still failing.');
    expect(r.q('oncall-check-clock.running')!.textContent).toContain('Press Run the clock now.');
    expect(r.q('oncall-check-website.up')!.textContent).toContain(ONCALL_PAGE.better);
    expect(r.q('oncall-next')!.textContent).toBe("If nobody says they're on it by Wed 23 Dec, 1:10 am, it goes to Ben Backup, the backup.");
    expect(r.q('oncall-history')!.textContent).toContain('Texted and emailed Pia Oncall (on call)');
    const ack = r.q('oncall-ack-open')!.querySelector('button')!;
    expect(ack.textContent).toBe("I'm on it");
    ack.click();
    await r.settle();
    expect(r.posted[0]).toEqual({ path: '/api/admin/incident-ack', body: { incidentId: 12 } });
    expect(r.q('oncall-notice')!.textContent).toContain('the paging has stopped');
  });

  it('says since when, and how it is looking, for whoever has just done something about it (migration 180)', async () => {
    const bids = { key: 'journeys.bid', title: 'Bids and purchases are failing: 8 of 95 in the last 10 minutes', at: '2026-12-22T15:00:00Z', failing: true, since: '2026-12-22T15:00:00Z', detail: 'The last was at 1:04 am, and 15 have worked since.', fix: 'Early warning says what changed just before it began.' };
    const small = { key: 'money.ledger', title: "The money ledger doesn't add up", at: '2026-12-20T15:00:00Z', failing: true, since: '2026-12-20T15:00:00Z', detail: null, fix: null };
    const gone = { ...bids, key: 'journeys.search', title: 'Searches are failing', failing: false, since: null, detail: null };
    const { q } = await open(page({ open: incident({ title: bids.title, opened_at: small.at, began: bids.at, checks: [bids, small, gone] }) }));
    expect(q('oncall-started')!.textContent).toBe('Started Wed 23 Dec, 1:00 am. Something else was failing already.');
    const said = (key: string) => [...q(`oncall-check-${key}`)!.querySelectorAll('.muted')].map((x) => x.textContent!.trim());
    expect(said('journeys.bid')).toEqual(['Failing since Wed 23 Dec, 1:00 am. The last was at 1:04 am, and 15 have worked since.', 'Early warning says what changed just before it began.']);
    expect(said('money.ledger')).toEqual(['Failing since Mon 21 Dec, 1:00 am.']);
    expect(said('journeys.search')).toEqual([ONCALL_PAGE.better]);
  });

  it('says why it might have happened as soon as that is worked out, and asks again until it is (migration 180)', async () => {
    const cause = {
      id: 3, incident: 12, round: 1, look: 1, status: 'done', began_from: '2026-12-22T14:58:00Z', began_to: '2026-12-22T14:58:00Z', timeline: [{ at: '2026-12-22T14:58:00Z', kind: 'began', words: 'It began.' }], suspects: [],
      model: 'rules', cost: null, sure: 'possible', cause: 'Olive Owner changed the auction settings.', because: [], first: ['Put the setting back.'], words: null, took_ms: 300, ended_at: '2026-12-22T15:00:20Z', verdict: null,
    };
    const { q, posted, settle, asked } = await open(page({ open: { ...incident(), cause } }));
    expect(q('cause-sure')!.textContent).toBe('This might have done it');
    expect(q('cause-said')!.textContent).toBe('Olive Owner changed the auction settings.');
    q('cause-right-open')!.querySelector('button')!.click();
    await settle();
    expect(posted).toEqual([{ path: '/api/admin/cause-verdict', body: { causeId: 3, verdict: 'right' } }]);
    // the page is asked for again once it's been said
    expect(asked.filter((a) => a === '/api/admin/on-call')).toHaveLength(2);
    TestBed.resetTestingModule();
    const without = await open(page());
    expect(without.q('likely-cause')).toBeNull();
  });

  it("says who's on call now and the backup, the rota with ending and deleting, and adds a shift in Brisbane time", async () => {
    const r = await open(page());
    expect(r.q('oncall-primary')!.textContent).toContain('On call: Pia Oncall (you)');
    expect(r.q('oncall-backup')!.textContent).toContain(ONCALL_PAGE.noTexts);
    expect(r.q('oncall-end-1')!.textContent).toBe(ONCALL_PAGE.end);
    expect(r.q('oncall-delete-2')!.textContent).toBe(ONCALL_PAGE.remove);
    r.q('oncall-end-1')!.click();
    await r.settle();
    expect(r.q('oncall-end-1-open')!.textContent).toContain(ONCALL_PAGE.endConfirm);
    // Cy can't be chosen: no checked mobile
    const cy = r.q('oncall-who')!.querySelector('option[value="c"]') as HTMLOptionElement;
    expect(cy.disabled).toBe(true);
    const who = r.q('oncall-who') as HTMLSelectElement;
    who.value = 'p'; who.dispatchEvent(new Event('change'));
    const from = r.q('oncall-from') as HTMLInputElement;
    from.value = '2027-01-06T09:00'; from.dispatchEvent(new Event('input'));
    const to = r.q('oncall-to') as HTMLInputElement;
    to.value = '2027-01-13T09:00'; to.dispatchEvent(new Event('input'));
    await r.settle();
    r.q('oncall-add-it-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted.at(-1)).toEqual({ path: '/api/admin/oncall-shift',
      body: { do: 'add', staffId: 'p', role: 'primary', from: '2027-01-06T09:00:00+10:00', to: '2027-01-13T09:00:00+10:00' } });
    expect(r.q('oncall-recent-9')!.textContent).toContain('Ben Backup, after 4 minutes');
    expect(r.q('oncall-recent-9')!.textContent).toContain('After 40 minutes');
  });

  it("says nothing's broken, nobody's on call, and when alerts are off", async () => {
    const r = await open(page({ open: null, on: {}, alerts: false, recent: [] }));
    expect(r.q('oncall-nothing')!.textContent).toBe(ONCALL_PAGE.nothing);
    expect(r.q('oncall-nobody')!.textContent).toBe(ONCALL_PAGE.nobody);
    expect(r.q('oncall-alerts-off')!.textContent).toBe(ONCALL_PAGE.alertsOff);
    expect(r.q('oncall-ack-open')).toBeNull();
    expect(r.q('oncall-waiting')).toBeNull();
  });

  it("says what's failing that nobody's told of until the morning", async () => {
    const r = await open(page({ open: null, waiting: ['2 lines from Stripe need a person', 'No sealed backup for three days'] }));
    expect(r.q('oncall-nothing')!.textContent).toBe(ONCALL_PAGE.nothing);
    expect(r.q('oncall-waiting')!.textContent).toBe('Waiting for the morning: 2 lines from Stripe need a person; No sealed backup for three days. Open Site health');
  });

  it('opens one problem from the last 30 days, with who was on it', async () => {
    const done = incident({ id: 9, status: 'resolved', title: "The site isn't loading", resolved_at: '2026-12-20T01:40:00Z', opened_at: '2026-12-20T01:00:00Z', next: null,
      ack: { name: 'Ben Backup', me: false, at: '2026-12-20T01:04:00Z' } });
    const r = await open(page(), { i: '9' }, done);
    expect(r.asked).toContain('/api/admin/on-call/9');
    expect(r.q('oncall-back')).not.toBeNull();
    expect(r.q('oncall-title')!.textContent).toBe("The site isn't loading");
    expect(r.q('oncall-ack-line')!.textContent).toBe("Ben Backup said they're on it at Sun 20 Dec, 11:04 am.");
    expect(r.q('oncall-ack-open')).toBeNull();
  });

  it("says whether GitHub watches the site from outside, whom it can text, and the last time it saw the site down", async () => {
    let r = await open(page());
    expect(r.q('oncall-watcher')!.textContent).toContain(WATCH_CARD.lead);
    expect(r.q('oncall-watcher-off')!.textContent).toBe(WATCH_CARD.notSet);
    TestBed.resetTestingModule();
    r = await open(page({ watcher: { set: true, at: null, value: null } }));
    expect(r.q('oncall-watcher-off')!.textContent).toBe(WATCH_CARD.waiting);
    TestBed.resetTestingModule();
    r = await open(page({ watcher: { set: true, at: '2026-12-22T15:01:00Z', value: { saw: { api: 'ok', web: 'down' }, failing: ['web'], key: true, people: 3,
      round: null, run_url: 'https://github.com/mrmcgann/mrmcgann/actions/runs/9',
      last: { since: '2026-12-20T17:00:00Z', to: '2026-12-20T17:35:00Z', what: 'unreachable', texted: ['Pia Oncall', 'Ben Backup'], ack: 'rory-m', issue_url: 'https://github.com/mrmcgann/mrmcgann/issues/12' } } } }));
    expect(r.q('oncall-watcher-off')).toBeNull();
    expect(r.q('oncall-watcher-checked')!.textContent!.trim()).toBe(`${WATCH_CARD.checked('GitHub', '4 minutes')} ${WATCH_CARD.sawWeb}`);
    expect(r.q('oncall-watcher-texts')!.textContent).toBe(WATCH_CARD.people(3));
    const last = r.q('oncall-watcher-last')!;
    expect(last.textContent!.replace(/\s+/g, ' ').trim()).toBe(`${WATCH_CARD.lastTitle}: Mon 21 Dec, 3:00 am to Mon 21 Dec, 3:35 am (35 minutes). It texted Pia Oncall and Ben Backup. rory-m said they were on it. ${WATCH_CARD.record}`);
    expect(last.querySelector('a')!.getAttribute('href')).toBe('https://github.com/mrmcgann/mrmcgann/issues/12');
    expect(last.querySelector('a')!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(r.q('oncall-watcher-run')!.getAttribute('href')).toBe('https://github.com/mrmcgann/mrmcgann/actions/runs/9');
    TestBed.resetTestingModule();
    r = await open(page({ watcher: { set: true, at: '2026-12-22T15:04:00Z', value: { saw: { api: 'clock', web: 'ok' }, failing: [], key: false, people: 2,
      round: { since: '2026-12-22T14:50:00Z', what: 'clock', level: 1, texted: ['Pia Oncall'], ack: null, issue_url: null }, last: null, run_url: null } } }));
    expect(r.q('oncall-watcher-checked')!.textContent!.trim()).toBe(`${WATCH_CARD.checked('GitHub', 'a minute')} ${WATCH_CARD.sawOk}`);
    expect(r.q('oncall-watcher-texts')!.textContent).toBe(WATCH_CARD.cantKey);
    expect(r.q('oncall-watcher-paging')!.textContent).toBe("It's texting the team now: Tyrebiter's checks have stopped running, since Wed 23 Dec, 12:50 am.");
    expect(r.q('oncall-watcher-last')).toBeNull();
    expect(r.q('oncall-watcher-run')).toBeNull();
    expect(r.q('oncall-watcher-replies')).toBeNull();
  });

  it('says when each of the two last looked, and which one is still to be set up (migration 180)', async () => {
    const mark = { saw: { api: 'ok', web: 'ok' }, failing: [], key: true, people: 3, round: null, last: null, run_url: null };
    let r = await open(page({ watcher: { set: true, at: '2026-12-22T15:04:00Z', value: { ...mark, seen: { github: { at: '2026-12-22T15:01:00Z', key: true }, cloudflare: { at: '2026-12-22T15:04:00Z', key: true } } } } }));
    expect(r.q('oncall-watcher-checked')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(`${WATCH_CARD.checked('Cloudflare', 'a minute')} ${WATCH_CARD.checked('GitHub', '4 minutes')} ${WATCH_CARD.sawOk}`);
    expect(r.q('oncall-watcher-one')).toBeNull();
    TestBed.resetTestingModule();
    r = await open(page({ watcher: { set: true, at: '2026-12-22T15:04:00Z', value: { ...mark, seen: { github: { at: '2026-12-22T15:04:00Z', key: true } } } } }));
    expect(r.q('oncall-watcher-one')!.textContent).toBe(WATCH_CARD.hubOnly);
    TestBed.resetTestingModule();
    r = await open(page({ watcher: { set: true, at: '2026-12-22T15:04:00Z', value: { ...mark, seen: { cloudflare: { at: '2026-12-22T15:04:00Z', key: true } } } } }));
    expect(r.q('oncall-watcher-one')!.textContent).toBe(WATCH_CARD.minuteOnly);
  });

  it('says whoever was texted can reply to say they\'re on it, and who did (migration 103)', async () => {
    const replied = incident({ status: 'acknowledged', next: null, ack: { name: 'Ben Backup', me: false, at: '2026-12-22T15:04:00Z', how: 'text' },
      events: [...incident().events, { at: '2026-12-22T15:04:00Z', kind: 'ack', level: null, name: 'Ben Backup', me: false, text: false, email: false, note: 'text' }] });
    const watcher = (more: Record<string, unknown> = {}) => ({ set: true, at: '2026-12-22T15:01:00Z', value: { saw: { api: 'ok', web: 'ok' }, failing: [], key: true, people: 3,
      round: null, run_url: null, last: { since: '2026-12-20T17:00:00Z', to: '2026-12-20T17:35:00Z', what: 'unreachable', texted: ['Pia Oncall'], ack: null, ack_by: 'Pia Oncall', ack_how: 'text', issue_url: null },
      ...more } });
    let r = await open(page({ open: replied, replies: { set: true, last: '2026-12-22T15:04:00Z', refused: null }, watcher: watcher() }));
    expect(r.q('oncall-ack-line')!.textContent).toBe("Ben Backup replied to the text at Wed 23 Dec, 1:04 am to say they're on it.");
    expect(r.el.textContent).toContain("Ben Backup replied to the text to say they're on it");
    expect(r.q('oncall-replies')!.textContent).toBe(ONCALL_PAGE.repliesSet);
    expect(r.q('oncall-watcher-replies')!.textContent).toBe(WATCH_CARD.readsReplies);
    expect(r.q('oncall-watcher-last')!.textContent).toContain(WATCH_CARD.ackByText('Pia Oncall'));
    TestBed.resetTestingModule();
    r = await open(page({ replies: { set: true, last: null, refused: null }, watcher: watcher({ replies: false }) }));
    expect(r.q('oncall-watcher-replies')!.textContent).toBe(WATCH_CARD.cantReadReplies);
    TestBed.resetTestingModule();
    r = await open(page({ replies: { set: false, last: null, refused: null }, watcher: watcher() }));
    expect(r.q('oncall-replies')!.textContent).toBe(ONCALL_PAGE.repliesNotSet);
    expect(r.q('oncall-watcher-replies')!.textContent).toBe(WATCH_CARD.noReplies);
  });
});
