import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ADVERTISING_PAGE, brisbaneToday } from '@/lib/adCampaigns';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { AdvertisingPage } from './advertising';

const wait = () => new Promise((r) => setTimeout(r, 0));
const today = brisbaneToday();
const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
// Whether a campaign is on track depends on the time of day (campaignState()), so the clock is pinned at midday in Brisbane.
beforeAll(() => { vi.setSystemTime(new Date(`${today}T02:00:00Z`)); });
afterAll(() => { vi.useRealTimers(); });
const campaign = (more: Record<string, unknown> = {}) => ({
  id: 12, ref: 'AD-00012', advertiser: 'Coast Utes', spot: 'search', buy: 'views', starts_on: day(-2), ends_on: day(7), views: 10000, rate: 20,
  categories: ['cars'], states: ['QLD'], price_min: null, price_max: null, status: 'booked', cancelled_at: null, cancelled_why: null, reported_at: null,
  created_at: '2026-12-20T00:00:00Z', price: 200, banners: 1, running: 1, shown: 2400, clicks: 9, today: 310, ...more,
});
const report = {
  ...campaign(),
  days: [{ day: day(-2), views: 1000, clicks: 4 }, { day: day(-1), views: 1090, clicks: 5 }, { day: today, views: 310, clicks: 0 }],
  by_size: [{ key: '728x90', views: 1800, clicks: 7 }, { key: '300x250', views: 600, clicks: 2 }],
  by_category: [{ key: 'cars', views: 2400, clicks: 9 }],
  by_state: [{ key: 'QLD', views: 2000, clicks: 8 }, { key: '', views: 400, clicks: 1 }],
  creatives: [{ id: 40, alt: 'Utes in stock', images: { '728x90': 'banners/a.png', '300x250': 'banners/b.png' }, active: true, starts_at: `${day(-2)}T00:00:00+10:00`,
    ends_at: null, link: 'https://coastutes.example/utes', views: 2400, clicks: 9 }],
};

async function open(url: string, answer: (path: string) => unknown) {
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { me: signal({ profile: { advertiser: true } }), member: async () => true } },
      { provide: Api, useValue: { get: (path: string) => { asked.push(path); const a = answer(path); return a instanceof HttpErrorResponse ? throwError(() => a) : of(a); } } }],
  });
  await TestBed.inject(Router).navigateByUrl(url);
  const f = TestBed.createComponent(AdvertisingPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked, settle };
}

describe('Advertising (migration 119)', () => {
  it('lists the campaigns booked with the email they log in with: how each is going', async () => {
    const r = await open('/', () => [campaign()]);
    expect(r.asked).toEqual(['/api/account/advertising']);
    const card = r.q('adv-campaign-12')!;
    expect(card.textContent).toContain('AD-00012: Coast Utes');
    expect(card.textContent).toContain('On track');
    expect(card.textContent).toContain('By the thousand views, Between search results');
    expect(card.textContent).toContain('2,400 of 10,000 views (24%) · 9 clicks (0.38%)');
    expect(card.getAttribute('href')).toBe('/?c=12');
  });

  it('with none, says how a campaign gets here', async () => {
    const r = await open('/', () => []);
    expect(r.q('adv-none')!.textContent).toContain(ADVERTISING_PAGE.none);
    expect(r.q('adv-none')!.textContent).toContain(ADVERTISING_PAGE.noneHow);
  });

  it('opens one: what was booked, the numbers, each day, each banner, by size and page, and the report to download', async () => {
    const r = await open('/?c=12', (path) => (path === '/api/account/advertising' ? [campaign()] : report));
    expect(r.asked).toContain('/api/account/advertising/12');
    expect(r.q('adv-heading')!.textContent).toBe('AD-00012: Coast Utes');
    expect(r.q('adv-state')!.textContent).toBe('On track');
    expect(r.q('adv-where')!.textContent).toBe('Between search results');
    expect(r.q('adv-aim')!.textContent).toBe('Cars · Queensland');
    expect(r.q('adv-price')!.textContent).toBe('$200.00 + GST ($20.00 a thousand views)');
    expect(r.q('adv-shown')!.textContent).toBe('2,400');
    expect(r.q('adv-rate')!.textContent).toBe('0.38%');
    expect(r.q('adv-days')!.querySelectorAll('tbody tr').length).toBe(3);
    const b = r.q('adv-banner-40')!;
    expect(b.textContent).toContain('Banner 40: Utes in stock');
    expect(b.textContent).toContain('Goes to coastutes.example');
    expect(b.querySelector('img')!.getAttribute('alt')).toBe('Utes in stock');
    expect(r.q('adv-sizes')!.textContent).toContain('Leaderboard 728 × 90');
    expect(r.q('adv-cats')!.textContent).toContain('Cars');
    expect(r.q('adv-states')!.textContent).toContain('Not about one state');
    expect(r.q('adv-report')!.getAttribute('href')).toBe('/api/account/advertising/12/report');
    expect(r.el.textContent).toContain(ADVERTISING_PAGE.how[2]);
    expect(r.q('adv-note')).toBeNull();
  });

  it('a large banner\'s video (migration 146): its plays, how many were watched to the end, the seconds watched and how far through people got', async () => {
    const large = { ...report, ...campaign({ spot: 'large' }), video: { plays: 800, q25: 640, q50: 500, q75: 380, done: 300, watched: 7200 },
      days: [{ day: day(-1), views: 1200, clicks: 5, plays: 450, done: 170 }, { day: today, views: 1200, clicks: 4, plays: 350, done: 130 }],
      by_size: [{ key: '640x360', views: 2400, clicks: 9 }],
      creatives: [{ ...report.creatives[0], images: { '640x360': 'banners/c.jpg' }, video: { path: 'videos/0b0e8f0e-1111-4222-8333-944455556671.mp4', seconds: 15 }, plays: 800, done: 300 }] };
    let r = await open('/?c=12', (path) => (path === '/api/account/advertising' ? [] : large));
    expect(r.q('adv-where')!.textContent).toBe('Large banner or video in search results');
    expect(r.q('adv-video-plays')!.textContent).toBe('800');
    expect(r.q('adv-video-rate')!.textContent).toBe('37.5%');
    expect(r.q('adv-video-average')!.textContent).toBe('9.0');
    expect(r.q('adv-video-marks')!.textContent).toContain('Three quarters of the way');
    expect(r.q('adv-banner-video-40')!.textContent).toBe(`${ADVERTISING_PAGE.video.length(15)} · ${ADVERTISING_PAGE.video.banner(800, 300)}`);
    // its picture is the banner people see before it plays
    expect(r.q('adv-banner-40')!.querySelector('img')!.getAttribute('src')).toContain('banners/c.jpg');
    const days = r.q('adv-days')!.textContent!;
    expect(days).toContain('Watched to the end');
    expect(days).toContain('450');
    expect(r.q('adv-sizes')!.textContent).toContain('In-search banner 640 × 360');
    expect(r.el.textContent).toContain(ADVERTISING_PAGE.how[4]);
    // before it's played: said so
    TestBed.resetTestingModule();
    r = await open('/?c=12', (path) => (path === '/api/account/advertising' ? [] : { ...large, video: { plays: 0, q25: 0, q50: 0, q75: 0, done: 0, watched: 0 } }));
    expect(r.q('adv-video')).toBeNull();
    expect(r.q('adv-video-none')!.textContent).toBe(ADVERTISING_PAGE.video.none);
  });

  it('says what we will do when it is behind, and when one is not theirs says so', async () => {
    let r = await open('/?c=12', (path) => (path === '/api/account/advertising' ? [] : { ...report, shown: 100 }));
    expect(r.q('adv-note')!.textContent).toBe(ADVERTISING_PAGE.notes.behind);
    TestBed.resetTestingModule();
    r = await open('/?c=99', (path) => (path === '/api/account/advertising' ? [] : new HttpErrorResponse({ status: 404 })));
    expect(r.q('adv-gone')!.textContent).toBe(ADVERTISING_PAGE.notFound);
  });
  it("Dealer Ads: who it's for, never who saw it (migration 149)", async () => {
    const boost = { ...report, dealer_ads: { postcodes: ['4350', '4352'], remarket: true } };
    const r = await open('/?c=12', (path) => (path === '/api/account/advertising' ? [campaign()] : boost));
    expect(r.q('adv-audience')!.textContent).toBe('Dealer Ads: People in or searching near 4350 and 4352, and members who looked at your listings, or listings like them, in the last 30 days');
    expect(r.q('adv-dealer-ads-note')!.textContent).toBe(ADVERTISING_PAGE.dealerAdsNote);
    TestBed.resetTestingModule();
    const plain = await open('/?c=12', (path) => (path === '/api/account/advertising' ? [campaign()] : { ...report, dealer_ads: null }));
    expect(plain.q('adv-audience')).toBeNull();
  });
});
