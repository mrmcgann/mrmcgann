import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_ID, REQUEST_CONTEXT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EXTRA, ON_SERVER, steady, type Drawing } from './steady';
import { onServer } from './steady.server';

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); vi.restoreAllMocks(); });

function drawing(bot = false) {
  const page: Drawing = { unanswered: false, behind: 0, bot };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [provideHttpClient(withInterceptors([steady])), provideHttpClientTesting(), { provide: PLATFORM_ID, useValue: 'server' },
      { provide: REQUEST_CONTEXT, useValue: page }, { provide: ON_SERVER, useValue: onServer }],
  });
  const http = TestBed.inject(HttpClient), ctl = TestBed.inject(HttpTestingController);
  const get = (url: string, extra = false) => { const got: { value?: unknown; status?: number } = {};
    http.get(url, { context: new HttpContext().set(EXTRA, extra) }).subscribe({ next: (v) => { got.value = v; }, error: (e: { status: number }) => { got.status = e.status; } }); return got; };
  const answered = async () => { get('/api/x'); for (const r of ctl.match('/api/x')) r.flush({}); await after(0); };
  return { page, ctl, get, answered };
}
const after = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

describe('drawing a page on the server', () => {
  it('asks once more when there is no answer, then never sends it as if it were empty', async () => {
    const { page, ctl, get, answered } = drawing();
    await answered();
    const got = get('/api/lots/1');
    ctl.expectOne('/api/lots/1').error(new ProgressEvent('error'));
    await after(0.3);
    ctl.expectOne('/api/lots/1').error(new ProgressEvent('error'));
    await after(0);
    expect(got.status).toBe(0);
    expect(page.unanswered).toBe(true);
  });

  it("says when it's for a search engine, which isn't counted among what people do", () => {
    for (const bot of [true, false]) {
      const { ctl, get } = drawing(bot);
      get('/api/lots/1');
      expect(ctl.expectOne('/api/lots/1').request.headers.get('X-For')).toBe(bot ? 'bot' : null);
    }
  });

  it("isn't about something we said isn't there, or that it can do without", async () => {
    const { page, ctl, get, answered } = drawing();
    await answered();
    const gone = get('/api/lots/2'), ads = get('/api/ads', true);
    ctl.expectOne('/api/lots/2').flush({ error: 'Not found' }, { status: 404, statusText: 'No' });
    ctl.expectOne('/api/ads').error(new ProgressEvent('error'));
    await after(5);
    expect(gone.status).toBe(404);
    expect(ads.status).toBe(0);
    expect(page.unanswered).toBe(false);
    ctl.verify();
  });

  it('gives up on what is slow to come: a page is never waited for long', async () => {
    const { page, ctl, get, answered } = drawing();
    await answered();
    const got = get('/api/lots/3'), ads = get('/api/ads', true);
    expect(ctl.match('/api/lots/3').length + ctl.match('/api/ads').length).toBe(2);
    await after(1.6);
    expect(ads.status).toBe(0);
    expect(got.status).toBeUndefined();
    await after(4);
    expect(got.status).toBe(0);
    expect(page.unanswered).toBe(true);
  });

  it("stops asking while nothing's answering, but for one now and then", async () => {
    const { ctl, get, answered } = drawing();
    await answered();
    for (let i = 0; i < 4; i++) { get(`/api/lots/${10 + i}`); for (const r of ctl.match(`/api/lots/${10 + i}`)) r.error(new ProgressEvent('error')); }
    await after(0.4);
    for (let i = 0; i < 4; i++) for (const r of ctl.match(`/api/lots/${10 + i}`)) r.error(new ProgressEvent('error'));
    const straightAway = get('/api/lots/20');
    ctl.expectNone('/api/lots/20');
    expect(straightAway.status).toBe(0);
    await after(2.1);
    get('/api/lots/21');
    ctl.expectOne('/api/lots/21').flush({ id: 21 });
    // it answered: everyone's asked for again
    get('/api/lots/22');
    ctl.expectOne('/api/lots/22').flush({ id: 22 });
  });

  it('says how old what the page is about is, and not what is only beside it', async () => {
    const { page, ctl, get, answered } = drawing();
    await answered();
    get('/api/ads', true); get('/api/lots/4');
    ctl.expectOne('/api/ads').flush({}, { headers: { 'X-Old-Copy': '5000' } });
    ctl.expectOne('/api/lots/4').flush({}, { headers: { 'X-Old-Copy': '600', Age: '12' } });
    await after(0);
    expect(page.behind).toBe(612);
    expect(page.unanswered).toBe(false);
  });
});
