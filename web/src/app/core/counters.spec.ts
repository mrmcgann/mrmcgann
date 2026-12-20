import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { Counters, ReportingErrorHandler } from './counters';

@Component({ template: '' })
class Blank {}

/** What went out as beacons: where to, and the JSON sent. */
let beacons: { url: string; blob: Blob }[] = [];
const sent = async () => Promise.all(beacons.map(async (b) => ({ url: b.url, body: JSON.parse(await b.blob.text()) as Record<string, unknown> })));
const tick = () => new Promise((r) => setTimeout(r, 0));

function setUp() {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: '**', component: Blank }]), ReportingErrorHandler],
  });
  return { counters: TestBed.inject(Counters), router: TestBed.inject(Router) };
}

beforeEach(() => {
  beacons = [];
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: (url: string, blob: Blob) => { beacons.push({ url, blob }); return true; } });
  Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: null });
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Counters', () => {
  it('counts each page by its path, once, and never a staff page or a private link', async () => {
    const { counters, router } = setUp();
    const here = window.location.pathname;
    counters.start();
    await router.navigateByUrl('/auctions?cat=cars');
    await router.navigateByUrl('/auctions?cat=boats');
    await router.navigateByUrl('/admin/money');
    await router.navigateByUrl('/u/abc123');
    await router.navigateByUrl('/lot/5');
    await tick();
    const views = (await sent()).map((s) => [s.url, s.body['k'], s.body['p'], s.body['m']]);
    expect(views).toEqual([['/api/t', 'view', here, 0], ['/api/t', 'view', '/auctions', 0], ['/api/t', 'view', '/lot/5', 0]]);
    const first = (await sent())[0].body;
    expect(first['u']).toEqual({ s: null, m: null, c: null });
  });

  it('a search is the filters in words with how many matched, once they settle', async () => {
    vi.useFakeTimers();
    const { counters } = setUp();
    counters.search('Toyota cars', 12);
    counters.search('Toyota Corolla cars', 3);
    vi.advanceTimersByTime(1500);
    vi.useRealTimers();
    const s = await sent();
    expect(s.length).toBe(1);
    expect(s[0].body).toMatchObject({ k: 'search', q: 'Toyota Corolla cars', n: 3 });
  });

  it('counts nothing for a browser asking not to be tracked', async () => {
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '1' });
    vi.useFakeTimers();
    const { counters, router } = setUp();
    counters.start();
    counters.search('Boats', 4);
    counters.identify('u1');
    vi.advanceTimersByTime(2000);
    vi.useRealTimers();
    await router.navigateByUrl('/stores');
    expect(beacons.length).toBe(0);
  });

  it('tells where a new member first came from, once in this browser', async () => {
    const { counters } = setUp();
    counters.identify('u1');
    counters.identify('u1');
    const s = await sent();
    expect(s.length).toBe(1);
    expect(s[0].body).toMatchObject({ k: 'identify', l: window.location.pathname });
  });
});

describe('ReportingErrorHandler', () => {
  it('reports each different error once (at most 5), never noise, and still logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setUp();
    const h = TestBed.inject(ReportingErrorHandler);
    h.handleError(new TypeError('x is undefined'));
    h.handleError(new TypeError('x is undefined'));
    h.handleError(new Error('ResizeObserver loop completed with undelivered notifications.'));
    for (let i = 0; i < 8; i++) h.handleError(new Error(`Error ${i}`));
    const s = await sent();
    expect(s.every((x) => x.url === '/api/errors')).toBe(true);
    expect(s.length).toBe(5);
    expect(s[0].body).toMatchObject({ m: 'x is undefined', n: 'TypeError', k: 'error' });
    expect(logged).toHaveBeenCalled();
  });
});
