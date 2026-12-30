import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { SITE_STATUS_PAGE, type StatusPost } from '@/lib/statusWords';
import { Api } from '../../core/api';
import { AdminSiteStatusPage } from './site-status';

const wait = () => new Promise((r) => setTimeout(r, 0));

const post = (more: Partial<StatusPost> = {}): StatusPost => ({
  id: 4, kind: 'incident', title: "Bidding isn't working", impact: 'major', status: 'investigating', parts: ['buying', 'website'],
  starts_at: '2026-12-22T04:00:00Z', ends_at: null, resolved_at: null, created_at: '2026-12-22T04:00:00Z', updated_at: '2026-12-22T04:00:00Z',
  updates: [{ status: 'investigating', body: "Some members can't bid. We're looking into it.", at: '2026-12-22T04:00:00Z', by: 'Ada Status' }], by: 'Ada Status', incident: 12, ...more,
});

async function open(data: Record<string, unknown>, answers: Record<string, unknown> = {}) {
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: {
        get: () => of(data),
        post: (path: string, body: Record<string, unknown>) => { posted.push({ path, body }); return of(answers[`${path}:${body['dry'] ?? ''}`] ?? answers[path] ?? { note: 'Posted: it\'s on the status page now.' }); },
      } },
    ],
  });
  const f = TestBed.createComponent(AdminSiteStatusPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const set = (id: string, value: string, event = 'input') => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event(event)); };
  return { el, q, posted, f, settle, set };
}

const data = (more: Record<string, unknown> = {}) => ({
  now: '2026-12-22T05:00:00Z', open: [post()], recent: [post({ id: 2, title: 'Emails were late', status: 'resolved', impact: 'minor', resolved_at: '2026-12-20T03:00:00Z' })],
  extensions: [{ id: 1, from: '2026-12-22T01:00:00Z', to: '2026-12-22T03:30:00Z', hours: 5, reason: 'outage', why: 'The site was down.', post: 4, listings: 38, by: 'Ada Status', at: '2026-12-22T04:10:00Z' }],
  incident: { id: 12, title: 'The auction clock has stopped', status: 'open' }, ...more,
});

describe('Site status (migration 101)', () => {
  it('shows the page kept apart from the site, and a notice from GitHub to take down', async () => {
    const apart = { ready: true, url: 'https://status.tyrebiter.example', updated: '2026-12-22T04:58:00Z',
      notice: { title: 'Tyrebiter is down', body: "The site can't be reached. We're on it.", at: '2026-12-22T04:30:00Z' } };
    const r = await open(data({ apart }), { '/api/admin/status-notice': { note: 'Taken down: within a minute, members see what\'s posted here again.' } });
    const n = r.q('site-apart-notice')!;
    expect(n.textContent).toContain(SITE_STATUS_PAGE.noticeTitle);
    expect(n.textContent).toContain('Tyrebiter is down');
    expect(n.textContent).toContain("The site can't be reached. We're on it.");
    expect(n.textContent).toContain(SITE_STATUS_PAGE.noticePosted('Tuesday 22 December, 2:30 pm'));
    expect(r.el.textContent!.indexOf(SITE_STATUS_PAGE.noticeTitle)).toBeLessThan(r.el.textContent!.indexOf(SITE_STATUS_PAGE.openTitle));
    const a = r.q('site-status-apart')!;
    expect(a.textContent).toContain(SITE_STATUS_PAGE.apartLine);
    expect(r.q('site-apart-url')!.getAttribute('href')).toBe('https://status.tyrebiter.example');
    expect(r.q('site-apart-url')!.textContent).toBe('status.tyrebiter.example');
    expect(r.q('site-apart-updated')!.textContent).toBe(SITE_STATUS_PAGE.apartUpdated('Tuesday 22 December, 2:58 pm'));
    // taking it down is asked on the page first
    r.q('site-apart-remove')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    expect(r.q('site-apart-remove-open')!.textContent).toContain(SITE_STATUS_PAGE.noticeConfirm);
    r.q('site-apart-remove-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/status-notice', body: { do: 'remove' } }]);
    expect(r.q('site-status-notice')!.textContent).toContain('Taken down');
  });

  it("says auctions get more time by themselves, the times they have, and who isn't answering us (build 24)", async () => {
    const outages = { on: true, least: 2, after: 30, recent: [{ id: 3, from: '2026-12-22T01:00:00Z', to: '2026-12-22T01:12:00Z', minutes: 12, hours: 1, listings: 40, done: true }],
      away: [{ company: 'stripe', name: 'Stripe', stops: 'card payments', from: '2026-12-22T04:20:00Z' }] };
    const r = await open(data({ outages }), { '/api/admin/outages': { note: 'Off.' } });
    const card = r.q('site-status-outages')!;
    expect(card.textContent).toContain(SITE_STATUS_PAGE.outagesLede(2, 30));
    expect(r.q('outages-on')!.textContent).toBe(SITE_STATUS_PAGE.outagesOn);
    expect(r.q('outages-recent')!.textContent).toContain(SITE_STATUS_PAGE.outageRecord(12, 'Tuesday 22 December, 11:00 am', 40, 1));
    expect(r.q('outages-recent')!.textContent).not.toContain(SITE_STATUS_PAGE.outageMoving);
    expect(r.q('outages-away')!.textContent).toContain(SITE_STATUS_PAGE.awayLine('Stripe', 'Tuesday 22 December, 2:20 pm', 'card payments'));
    // turning it off is asked on the page first
    r.q('outages-off')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    expect(r.q('outages-off-open')!.textContent).toContain(SITE_STATUS_PAGE.outagesConfirm);
    r.q('outages-off-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/outages', body: { on: false } }]);

    TestBed.resetTestingModule();
    const off = await open(data({ outages: { ...outages, on: false, recent: [], away: [] } }));
    expect(off.q('outages-on')!.textContent).toBe(SITE_STATUS_PAGE.outagesOff);
    expect(off.q('outages-turn-on-open')!.textContent).toContain(SITE_STATUS_PAGE.outagesTurnOn);
    expect(off.q('site-status-outages')!.textContent).toContain(SITE_STATUS_PAGE.outagesNone);
    expect(off.q('outages-away-none')!.textContent).toBe(SITE_STATUS_PAGE.awayNone);
  });

  it("says when it isn't set up, hasn't been updated, or couldn't be read", async () => {
    let r = await open(data({ apart: { ready: false, url: null, updated: null, notice: null } }));
    expect(r.q('site-apart-off')!.textContent).toBe(SITE_STATUS_PAGE.apartOff);
    expect(r.q('site-apart-notice')).toBeNull();
    TestBed.resetTestingModule();
    r = await open(data({ apart: { ready: true, url: 'https://status.tyrebiter.example', updated: null, notice: null } }));
    expect(r.q('site-apart-updated')!.textContent).toBe(SITE_STATUS_PAGE.apartNever);
    TestBed.resetTestingModule();
    r = await open(data({ apart: { ready: true, url: 'https://status.tyrebiter.example', updated: null, notice: null, unread: true } }));
    expect(r.q('site-apart-unread')!.textContent).toBe(SITE_STATUS_PAGE.noticeUnread);
    expect(r.q('site-apart-updated')).toBeNull();
  });

  it("shows what's posted, with its updates, and adds an update", async () => {
    const r = await open(data());
    const p = r.q('site-post-4')!;
    expect(p.textContent).toContain("Bidding isn't working");
    expect(p.textContent).toContain('A problem · Looking into it · Not working · Bidding and buying, Website');
    expect(p.textContent).toContain("Some members can't bid. We're looking into it. (Ada Status, Tuesday 22 December, 2:00 pm)");
    r.set('site-post-status-4', 'resolved', 'change');
    r.set('site-post-body-4', 'Fixed: bidding works again.');
    await r.settle();
    r.q('site-post-update-4-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted[0]).toEqual({ path: '/api/admin/status-post', body: { do: 'update', postId: 4, status: 'resolved', impact: 'major', body: 'Fixed: bidding works again.' } });
    expect(r.q('site-past-2')!.textContent).toContain('Closed: fixed.');
  });

  it('posts a problem about the open one, or planned maintenance with its times in Brisbane time', async () => {
    const r = await open(data({ open: [] }));
    expect(r.q('site-status-none')!.textContent).toBe(SITE_STATUS_PAGE.noneOpen);
    r.set('site-post-title', 'Bidding is slow');
    r.set('site-post-body', 'Bids are taking a while to show.');
    (r.q('site-post-part-buying') as HTMLInputElement).click();
    r.set('site-post-impact', 'minor', 'change');
    await r.settle();
    expect(r.q('site-post-incident')!.parentElement!.textContent).toContain('#12: The auction clock has stopped');
    r.q('site-post-it-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted[0].body).toEqual({ do: 'post', kind: 'incident', title: 'Bidding is slow', parts: ['website', 'buying'], status: 'investigating', body: 'Bids are taking a while to show.',
      impact: 'minor', incident: 12 });
    r.set('site-post-kind', 'maintenance', 'change');
    await r.settle();
    r.set('site-post-starts', '2027-01-06T01:00');
    r.set('site-post-ends', '2027-01-06T02:00');
    await r.settle();
    r.q('site-post-it-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted[1].body).toMatchObject({ do: 'post', kind: 'maintenance', status: 'scheduled', starts: '2027-01-06T01:00:00+10:00', ends: '2027-01-06T02:00:00+10:00' });
    expect(r.posted[1].body['impact']).toBeUndefined();
  });

  it('checks the auctions due to close in a window first, then moves them later, and lists the moves', async () => {
    const checked = { extend: { dry: true, listings: 2, first: [{ id: 10432, title: 'Mazda 3 bonnet', was: '2026-12-22T04:00:00Z', new: '2026-12-22T09:00:00Z' }] } };
    const r = await open(data(), { '/api/admin/extend-closing:true': checked, '/api/admin/extend-closing:false': { extend: { listings: 2 }, note: 'Done: 2 auctions close later, and their bidders, watchers and sellers have been told.' } });
    expect(r.q('extend-moves')!.textContent).toContain('38 auctions due between Tuesday 22 December, 11:00 am and Tuesday 22 December, 1:30 pm, 5 hours later: The site was down.');
    r.set('extend-from', '2026-12-22T11:00');
    r.set('extend-to', '2026-12-22T13:30');
    r.set('extend-hours', '5', 'change');
    r.set('extend-post', '4', 'change');
    r.set('extend-why', 'The site was down from 11.');
    await r.settle();
    r.q('extend-check-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted[0]).toEqual({ path: '/api/admin/extend-closing', body: { from: '2026-12-22T11:00:00+10:00', to: '2026-12-22T13:30:00+10:00', hours: 5, reason: 'outage',
      why: 'The site was down from 11.', postId: 4, dry: true } });
    expect(r.q('extend-checked')!.textContent).toContain('2 auctions are due to close then:');
    expect(r.q('extend-checked')!.textContent).toContain('Mazda 3 bonnet: Tuesday 22 December, 2:00 pm → Tuesday 22 December, 7:00 pm');
    r.q('extend-move')!.click();
    await r.settle();
    expect(r.q('extend-move-open')!.textContent).toContain(SITE_STATUS_PAGE.confirm);
    r.q('extend-move-open')!.querySelectorAll('button')[0].click();
    await r.settle();
    expect(r.posted[1].body['dry']).toBe(false);
    expect(r.q('site-status-notice')!.textContent).toContain('2 auctions close later');
    expect(r.q('extend-checked')).toBeNull();
  });
});
