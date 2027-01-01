import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ALARMS_PAGE, DOORS, DOOR_ORDER, type AlarmsData, type DoorKey, type DoorRow } from '@/lib/alarmWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminAlarmsPage } from './alarms';

const wait = () => new Promise((r) => setTimeout(r, 0));
const door = (key: DoorKey, o: Partial<DoorRow> = {}): DoorRow => ({ key, shut: null, last: null, can: true, ...o });
const page = (o: Partial<AlarmsData> = {}): AlarmsData => ({
  open: [], closed: [], log: [], owner: false, guesses: { wrong: 0, asked: 0, turned: 0 }, locks: 0,
  // (the database gives them in its own order)
  doors: [door('changes', { can: false }), door('everyone'), door('software'), door('cashouts'), door('team')], ...o,
});
const alarm = (o = {}) => ({ id: 7, key: 'decoy.secret', level: 'now' as const, title: 'Somebody has read our secrets', detail: "They tried the one that isn't one.", times: 1, at: '2027-01-02T01:00:00Z', last_at: '2027-01-02T01:00:00Z', ...o });

async function open(d: AlarmsData, answer: unknown = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let reads = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => { reads++; return of(d); }, post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of(answer); } } }],
  });
  TestBed.inject(Staff).roles.set(['safety'] as never);
  const f = TestBed.createComponent(AdminAlarmsPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const text = (id: string) => (q(id)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  /** Pressed, said why, and pressed again. */
  const press = async (id: string, why: string) => {
    q(id)!.click();
    f.detectChanges();
    const box = q(`${id}-open`)!;
    const input = box.querySelector('input')!;
    input.value = why;
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    const asked = (box.textContent ?? '').replace(/\s+/g, ' ');
    box.querySelector<HTMLButtonElement>('button.btn')!.click();
    await settle();
    return asked;
  };
  return { sent, el, q, text, press, settle, reads: () => reads };
}

describe('Alarms (migration 184)', () => {
  it("says there's nothing when there isn't, and always what to do first", async () => {
    const { text, q, el } = await open(page());
    expect(text('alarms-none')).toContain(ALARMS_PAGE.none);
    for (const line of ALARMS_PAGE.first) expect(text('alarms-first')).toContain(line);
    expect(el.querySelectorAll('[data-testid="alarms-first"] ol li')).toHaveLength(5);
    expect(text('alarms-guesses')).toBe("Nobody we don't know has tried a password in the last day.");
    expect(q('alarms-locks')).toBeNull();
    expect(text('alarms-closed')).toContain(ALARMS_PAGE.closedNone);
    expect(text('alarms-log')).toContain(ALARMS_PAGE.logNone);
  });

  it('keeps each alarm until somebody says what it was', async () => {
    const after = page({ closed: [{ id: 7, level: 'now', title: 'Somebody has read our secrets', times: 3, at: '2027-01-02T01:00:00Z', closed_at: '2027-01-02T02:00:00Z', closed_by: 'Sami Door', note: 'It was Olive, trying it out.' }] });
    const r = await open(page({ open: [alarm({ times: 3, last_at: '2027-01-02T01:20:00Z' }), alarm({ id: 8, level: 'look', title: 'Far more money than usual', detail: null })] }), { page: after, note: 'Written down.' });
    expect(r.text('alarm-7')).toContain(`${ALARMS_PAGE.level['now']} · 3 times since `);
    expect(r.q('alarm-7')!.classList.contains('now')).toBe(true);
    expect(r.q('alarm-8')!.classList.contains('now')).toBe(false);
    await r.press('alarm-close-7', 'It was Olive, trying it out.');
    expect(r.sent).toEqual([{ path: '/api/admin/alarm-close', body: { alarmId: 7, note: 'It was Olive, trying it out.' } }]);
    // the page that came back is the one that's shown
    expect(r.q('alarm-7')).toBeNull();
    expect(r.text('alarms-notice')).toBe('Written down.');
    expect(r.text('alarms-closed')).toContain('It was Olive, trying it out.');
    expect(r.reads()).toBe(1);
  });

  it('shuts a door with why, asking once, and only the doors that are theirs', async () => {
    const r = await open(page(), { page: page({ doors: [door('cashouts', { shut: { at: '2027-01-02T01:00:00Z', why: 'Somebody rang.', by: 'Sami Door' } })] }), note: "It's shut." });
    expect([...r.el.querySelectorAll('[data-testid="alarms-doors"] li')].map((x) => x.getAttribute('data-testid'))).toEqual(DOOR_ORDER.map((k) => `door-${k}`));
    expect(r.q('door-shut-changes')).toBeNull();
    expect(r.text('door-changes')).toContain(ALARMS_PAGE.cantShut);
    expect(r.text('door-now-cashouts')).toBe(DOORS.cashouts.openNow);
    // (everybody's log-in is something that's done, not something that stays shut)
    expect(r.q('door-now-everyone')).toBeNull();
    expect(await r.press('door-shut-cashouts', 'Somebody rang.')).toContain(DOORS.cashouts.ask);
    expect(r.sent).toEqual([{ path: '/api/admin/door', body: { door: 'cashouts', open: false, why: 'Somebody rang.' } }]);
    expect(r.text('door-now-cashouts')).toBe(DOORS.cashouts.shutNow);
    expect(r.text('door-why-cashouts')).toMatch(/^Sami Door, .+: Somebody rang\.$/);
    expect(r.q('door-open-cashouts')).toBeNull();
    expect(r.text('door-cashouts')).toContain(ALARMS_PAGE.ownerOpens);
  });

  it('lets an owner open one again, and says when everybody was last logged out', async () => {
    const r = await open(page({ owner: true, doors: [door('everyone', { last: '2027-01-02T01:00:00Z' }), door('software', { shut: { at: '2027-01-02T01:00:00Z', why: 'A company was broken into.', by: null } })],
      log: [{ door: 'software', opened: false, by: 'Sami Door', why: 'A company was broken into.', at: '2027-01-02T01:00:00Z' }] }));
    expect(r.text('door-everyone')).toContain('Last done ');
    await r.press('door-open-software', 'They are clean again.');
    expect(r.sent).toEqual([{ path: '/api/admin/door', body: { door: 'software', open: true, why: 'They are clean again.' } }]);
    expect(r.text('alarms-log')).toContain("Other companies' software: shut");
  });

  it('points at members who say somebody was in their account', async () => {
    const r = await open(page({ locks: 2, guesses: { wrong: 1234, asked: 2000, turned: 56000 } }));
    expect(r.text('alarms-guesses')).toContain('1,234 wrong passwords');
    expect(r.text('alarms-guesses')).toContain('56,000 more were turned away before they were tried.');
    expect(r.text('alarms-locks')).toContain('2 members have told us');
    expect(r.q('alarms-locks')!.querySelector('a')!.getAttribute('href')).toBe('/admin/queue?kind=locked');
  });
});
