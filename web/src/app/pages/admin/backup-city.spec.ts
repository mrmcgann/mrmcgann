import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { BackupRun, CityMove, CityPage } from '@/lib/cityWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminBackupCityPage } from './backup-city';

const wait = () => new Promise((r) => setTimeout(r, 0));
const move = (o: Partial<CityMove> = {}): CityMove => ({
  id: 3, kind: 'over', from_city: 'sydney', to_city: 'melbourne', turn: 2, by: 'Tess Tester', why: 'A rehearsal of it', status: 'done', asked_at: '2027-02-04T01:00:00Z', began_at: '2027-02-04T01:01:00Z',
  held_at: '2027-02-04T01:02:00Z', open_at: '2027-02-04T01:02:05.500Z', ended_at: '2027-02-04T01:03:00Z', lost_from: null, lost_to: null, words: "Everyone's in Melbourne, with nothing lost.", ...o,
});
const run = (o: Partial<BackupRun> = {}): BackupRun => ({
  id: 9, kind: 'copied', started_at: '2027-02-04T16:00:00Z', ended_at: '2027-02-04T16:06:00Z', ok: true, name: 'city-1', taken_at: '2027-02-04T16:06:00Z', tables: null, row_count: null, bytes: 65_011_712, seconds: 360,
  words: 'A backup\'s kept in Melbourne.', ...o,
});
const page = (o: Partial<CityPage> = {}): CityPage => ({
  city: { city: 'sydney', turn: 1, since: '2027-01-01T00:00:00Z' }, not_now: null, check: { at: '2027-02-04T00:30:00Z', city: 'sydney', other: 'melbourne', problems: [], behind: 240, copy: 'READY' }, going: null, moves: [], backups: [run()],
  last: { copied: run() }, set: { two: true, standby: true, copies: true, sealed: false, restores: true, ready: true, cities: ['sydney', 'melbourne'] }, ...o,
});

async function open(d: CityPage, roles: string[] = ['owner'], answer: unknown = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(d), post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ ok: true, ...(answer as object) }); } } }],
  });
  TestBed.inject(Staff).roles.set(roles as never);
  const f = TestBed.createComponent(AdminBackupCityPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (id: string) => (q(id)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { sent, el, q, text, settle };
}

describe('Backup city (migration 179)', () => {
  it('says which city everyone\'s in, and that the other one\'s ready', async () => {
    const { text, q } = await open(page());
    expect(text('city-here')).toMatch(/^Everyone's in Sydney ?It's always been here\.$/);
    expect(text('city-other')).toContain("Melbourne's ready to take over");
    expect(text('city-behind')).toBe('Its copy of the database is less than a second behind.');
    expect(q('city-going')).toBeNull();
    expect(text('city-hurry')).toContain('Actions → Backup city → Run workflow → over, with "anyway" ticked');
    expect(text('city-gone')).toContain('Actions → Backup city → Run workflow → lost');
  });

  it('lets an owner move everyone, saying why', async () => {
    const p = await open(page(), ['owner'], { note: "Everyone's being moved: this page says how it's going.", page: page({ not_now: { why: 'going' }, going: move({ status: 'asked', began_at: null, held_at: null, open_at: null, ended_at: null, words: null }) }) });
    p.q('city-move-btn')!.click();
    await p.settle();
    const box = p.q('city-move-btn-open')!;
    const why = box.querySelector('input')!;
    why.value = 'A rehearsal of it';
    why.dispatchEvent(new Event('input'));
    box.querySelector('button')!.click();
    await p.settle();
    expect(p.sent).toEqual([{ path: '/api/admin/city-move', body: { to: 'melbourne', why: 'A rehearsal of it' } }]);
    expect(p.text('city-going')).toContain('Moving everyone from Sydney to Melbourne');
    expect(p.text('city-step')).toBe('Waiting for the job that does it: a minute or so.');
    expect(p.q('city-move')).toBeNull();
    // (let go of with one press: nothing's begun)
    expect(p.text('city-cancel-open')).toBe("Don't move everyone");
  });

  it('is only an owner\'s to press, and says when it can\'t be done just now', async () => {
    const tech = await open(page(), ['tech']);
    expect(tech.q('city-move-btn')).toBeNull();
    expect(tech.text('city-owners')).toBe('Only an owner can move everyone.');
    TestBed.resetTestingModule();
    const soon = await open(page({ not_now: { why: 'closing', n: 1 } }));
    expect(soon.q('city-move-btn')).toBeNull();
    expect(soon.text('city-not-now')).toBe('An auction with bids on it closes in the next half hour. Wait until it has.');
  });

  it('follows one that\'s going', async () => {
    const held = await open(page({ going: move({ status: 'going', open_at: null, ended_at: null }) }));
    expect(held.text('city-step')).toContain('Nothing can be sent just now');
    expect(held.q('city-cancel-open')).toBeNull();
    TestBed.resetTestingModule();
    const lost = await open(page({ going: move({ kind: 'lost', status: 'going', held_at: null, ended_at: null }) }));
    expect(lost.text('city-going')).toContain('Sydney has gone: switching to Melbourne');
    expect(lost.text('city-step')).toBe("Melbourne's taking everything. The rest is tidying up.");
  });

  it('says what\'s wrong with the other one, and that one with only a backup is for when this one\'s gone', async () => {
    const p = await open(page({ check: { at: '2027-02-04T00:30:00Z', city: 'sydney', other: 'melbourne', problems: ["The API in Melbourne wasn't ready"], backup: '2027-02-03T16:06:00Z' } }));
    expect(p.text('city-other')).toContain("Melbourne isn't ready to take over");
    expect(p.text('city-problems')).toBe("The API in Melbourne wasn't ready");
    expect(p.text('city-from-backup')).toContain('only a backup from');
    expect(p.q('city-move-btn')).toBeNull();
    expect(p.text('city-move-backup')).toContain("It's for when this city has gone.");
    expect(p.q('city-hurry')).toBeNull();
    TestBed.resetTestingModule();
    const never = await open(page({ check: null }));
    expect(never.text('city-other')).toContain("Nobody's looked at Melbourne yet");
    expect(never.q('city-move')).toBeNull();
  });

  it('keeps what each move cost', async () => {
    const p = await open(page({ moves: [move(), move({ id: 2, kind: 'lost', lost_from: '2027-01-08T03:00:00Z', lost_to: '2027-01-08T03:04:00Z', held_at: null, words: "Everyone's in Melbourne." }), move({ id: 1, status: 'stopped', words: 'It was let go of before it began.' })] }));
    expect(p.text('city-move-3')).toContain('Moved to Melbourne');
    expect(p.text('city-move-3')).toContain('Nothing could be sent for 5.5 seconds.');
    expect(p.text('city-move-2')).toContain('Whatever was done between Fri 8 Jan, 1:00 pm and Fri 8 Jan, 1:04 pm was lost.');
    expect(p.text('city-move-1')).toContain('Not moved to Melbourne');
  });

  it('says how every kind of backup is: the last good one, one that went wrong, and one that isn\'t set up', async () => {
    const bad = run({ id: 12, kind: 'restored', ok: false, words: '"city-1" was put back in 4 minutes, and it isn\'t right: it has 3 bids, and there are 900 now.' });
    const p = await open(page({ backups: [bad, run()] }));
    expect(p.text('backup-copied')).toMatch(/The last good one: Fri 5 Feb, 2:06 am, 62\.0 MB, took 6 minutes$/);
    expect(p.text('backup-restored')).toContain('None yet.');
    expect(p.text('backup-restored')).toContain('it has 3 bids, and there are 900 now');
    expect(p.text('backup-sealed')).toContain('Not set up.');
    expect(p.text('backup-opened')).toContain('Not set up.');
    expect(p.q('backup-runs')!.querySelectorAll('li').length).toBe(2);
  });

  it('with only the one city there are still the backups', async () => {
    const p = await open(page({ city: null, check: null, not_now: { why: 'one' }, set: { two: false, standby: false, copies: false, sealed: false, restores: true, ready: true, cities: ['sydney'] } }));
    expect(p.text('city-one')).toContain("There's no backup city yet");
    expect(p.q('city-here')).toBeNull();
    expect(p.q('city-move')).toBeNull();
    expect(p.q('backups')).not.toBeNull();
  });
});
