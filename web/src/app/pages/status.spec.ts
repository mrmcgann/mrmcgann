import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { PAGE_STATES, STATUS_PAGE, type StatusPage } from '@/lib/statusWords';
import { fakeApi } from '../../testing/fake-api';
import { Api } from '../core/api';
import { Site } from '../core/site';
import { StatusPageView } from './status';

const wait = () => new Promise((r) => setTimeout(r, 0));

async function open(answer: StatusPage | Error) {
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Site, useValue: { config: { publicOrigin: 'https://tyrebiter.example' } } },
      { provide: Api, useValue: fakeApi({ get: (path: string) => { asked.push(path); return answer instanceof Error ? throwError(() => answer) : of(answer); } }) },
    ],
  });
  const f = TestBed.createComponent(StatusPageView);
  f.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked };
}

const page: StatusPage = {
  at: '2026-12-22T05:00:00Z', state: 'minor',
  parts: [{ key: 'website', state: 'ok' }, { key: 'apps', state: 'maintenance' }, { key: 'buying', state: 'minor' }],
  current: [
    { id: 4, kind: 'incident', title: 'Bidding is slow', impact: 'minor', status: 'identified', parts: ['buying'], starts_at: '2026-12-22T04:00:00Z', ends_at: null, resolved_at: null,
      created_at: '2026-12-22T04:00:00Z', updated_at: '2026-12-22T04:30:00Z',
      updates: [{ status: 'identified', body: "We've found the cause.", at: '2026-12-22T04:30:00Z' }, { status: 'investigating', body: 'Bids are taking a while to show.', at: '2026-12-22T04:00:00Z' }] },
    { id: 5, kind: 'maintenance', title: 'Planned database maintenance', impact: null, status: 'in_progress', parts: ['apps'], starts_at: '2026-12-22T04:45:00Z', ends_at: '2026-12-22T05:45:00Z',
      resolved_at: null, created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-22T04:45:00Z', updates: [{ status: 'in_progress', body: "It's under way.", at: '2026-12-22T04:45:00Z' }] },
  ],
  past: [],
};

describe('the status page (migration 101)', () => {
  it("says how Tyrebiter is, each part, what's happening and what's planned", async () => {
    const r = await open(page);
    expect(r.asked).toEqual(['/api/status']);
    expect(r.q('status-state')!.textContent).toBe(PAGE_STATES.minor);
    expect(r.q('status-part-buying')!.textContent).toContain('Some problems');
    expect(r.q('status-part-apps')!.textContent).toContain('Maintenance');
    expect(r.q('status-part-login')!.textContent).toContain('Working');
    const now = r.q('status-now')!;
    expect(now.textContent).toContain('Bidding is slow');
    expect(now.textContent).toContain('Found the cause · Affects: bidding and buying');
    expect(now.textContent!.indexOf("We've found the cause.")).toBeLessThan(now.textContent!.indexOf('Bids are taking a while to show.'));
    expect(now.textContent).toContain('Tuesday 22 December, 2:30 pm (Brisbane time)');
    const planned = r.q('status-planned')!;
    expect(planned.textContent).toContain('Under way · Affects: apps');
    expect(planned.textContent).toContain('Tuesday 22 December, 2:45 pm to Tuesday 22 December, 3:45 pm (Brisbane time)');
    expect(r.q('status-past')!.textContent).toContain(STATUS_PAGE.noPast);
    expect(r.q('status-closes')!.textContent).toBe(STATUS_PAGE.closes);
  });

  it('says where it is also kept, apart from the site, once that is set up', async () => {
    let r = await open({ ...page, elsewhere: 'https://status.tyrebiter.example' });
    const line = r.q('status-elsewhere')!;
    expect(line.textContent!.replace(/\s+/g, ' ').trim()).toBe(`${STATUS_PAGE.elsewhere.before} status.tyrebiter.example, ${STATUS_PAGE.elsewhere.after}`);
    expect(line.querySelector('a')!.getAttribute('href')).toBe('https://status.tyrebiter.example');
    TestBed.resetTestingModule();
    r = await open({ ...page, elsewhere: 'javascript:alert(1)' });
    expect(r.q('status-elsewhere')).toBeNull();
    TestBed.resetTestingModule();
    r = await open(page);
    expect(r.q('status-elsewhere')).toBeNull();
  });

  it("says we're on it when it can't be loaded", async () => {
    const r = await open(new Error('down'));
    expect(r.q('status-failed')!.textContent).toBe(STATUS_PAGE.failed);
    expect(r.q('status-state')).toBeNull();
  });
});
