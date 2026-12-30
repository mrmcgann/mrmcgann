import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { brisbaneToday, campaignDays } from '@/lib/adCampaigns';
import { ADS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminAdsPage } from './ads';
import { fakeApi } from '../../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const today = brisbaneToday();
const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
// Whether a campaign is on track depends on the time of day (campaignState()), so the clock is pinned at midday in Brisbane.
beforeAll(() => { vi.setSystemTime(new Date(`${today}T02:00:00Z`)); });
afterAll(() => { vi.useRealTimers(); });

const campaign = (more: Record<string, unknown> = {}) => ({
  id: 12, ref: 'AD-00012', name: 'Boats summer', advertiser: 'Bayside Boats', contact: 'ads@bayside.example', spot: 'lot', buy: 'views', starts_on: day(-2), ends_on: day(7),
  views: 10000, rate: 25, categories: ['boats'], states: ['QLD'], price_min: null, price_max: null, status: 'booked', note: null, cancelled_why: null, price: 250,
  banners: 1, running: 1, shown: 2400, clicks: 9, today: 310, ...more,
});
const view = { ...campaign(), creatives: [{ id: 40, name: 'Boats 1', alt: 'Boats on sale', active: true, checked: true, views: 2400, clicks: 9 }],
  days: [{ day: day(-2), views: 1000, clicks: 4 }, { day: day(-1), views: 1090, clicks: 5 }, { day: today, views: 310, clicks: 0 }], taken: null,
  // migration 119: the report's breakdowns, whose account its email is, and its pace
  by_size: [{ key: '728x90', views: 1800, clicks: 7 }, { key: '300x250', views: 600, clicks: 2 }], by_category: [{ key: 'boats', views: 2400, clicks: 9 }],
  by_state: [{ key: 'QLD', views: 2000, clicks: 8 }, { key: '', views: 400, clicks: 1 }], account: { id: 'u1', name: 'Bea Bayside', member: 'bayside' },
  reported_at: null, behind_since: `${day(-1)}T01:00:00Z`, behind_noted_at: null, behind_note: null, behind_by: null, short_noted_at: null, short_note: null, short_by: null };
const data = {
  settings: { spots: { home: true, search: true, rail: true, lot: true, watch: true }, placeholder: {}, contact: '' }, totals: {},
  banners: [{ id: 40, kind: 'paid', alt: 'Boats on sale', spots: ['lot'], images: {}, external: true, starts_at: `${day(-2)}T00:00:00+10:00`, ends_at: `${day(8)}T00:00:00+10:00`,
    active: true, created_at: '2026-12-20T00:00:00Z', campaign_id: 12, ad_banner_private: { name: 'Boats 1', advertiser: 'Bayside Boats', link: 'https://bayside.example/', deal: null, note: null, checks: [], checked_at: '2026-12-20T00:00:00Z' } }],
  campaigns: [campaign()],
};

// an ad's reports (migration 121): two waiting, one dealt with before
const reports = {
  banner: { id: 33, kind: 'paid', alt: 'Tow it home for Christmas: Trailers and tow bars fitted while you wait in Brisbane.', spots: ['native'],
    images: { '702x367': 'banners/tow.png', '200x200': 'banners/tow-logo.png' }, native: { headline: 'Tow it home for Christmas', body: 'Trailers and tow bars fitted while you wait in Brisbane.', cta: 'See the range', name: 'Tow Masters' },
    active: true, runs: true, starts_at: `${day(-2)}T00:00:00+10:00`, ends_at: null, campaign_id: 14, ref: 'AD-00014', name: 'Tow Masters native', advertiser: 'Tow Masters', link: 'https://towmasters.example/range' },
  open: [
    { id: 7, reason: 'misleading', note: 'Says free fitting, then charges', spot: 'native', via: 'ios', created_at: `${day(-1)}T03:00:00Z`, status: 'open', dealt_at: null, dealt_note: null, dealt_by: null,
      member: { id: 'u7', name: 'Amy Ash', member: 'amyash' } },
    { id: 8, reason: 'age', note: null, spot: 'native', via: 'web', created_at: `${today}T01:00:00Z`, status: 'open', dealt_at: null, dealt_note: null, dealt_by: null, member: null },
  ],
  dealt: [{ id: 3, reason: 'other', note: 'Odd', spot: 'native', via: 'android', created_at: `${day(-2)}T03:00:00Z`, status: 'fine', dealt_at: `${day(-2)}T05:00:00Z`,
    dealt_note: 'Checked the offer page', dealt_by: 'Ada Admin', member: null }],
};

async function open(url = '/', answers: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: fakeApi({
        get: (path: string) => of(path.includes('/campaigns/') ? (more['view'] ?? view) : path.includes('/complaints/') ? (more['reports'] ?? reports) : { ...data, ...more }),
        post: (path: string, body: Record<string, unknown>) => { posted.push({ path, body }); return of(answers[path] ?? { ok: true }); },
      }) },
    ],
  });
  await TestBed.inject(Router).navigateByUrl(url);
  const f = TestBed.createComponent(AdminAdsPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const set = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };
  return { el, q, posted, settle, set };
}

describe('Ads: campaigns (migration 118)', () => {
  it('lists each campaign: who, how it was bought and aimed, how it is going and its price', async () => {
    const r = await open();
    const row = r.q('campaign-12')!;
    expect(row.textContent).toContain('AD-00012: Bayside Boats');
    expect(row.textContent).toContain('By the thousand views, Listing pages');
    expect(row.textContent).toContain('Boats & marine · Queensland');
    expect(row.textContent).toContain('2,400 of 10,000 views (24%) · 9 clicks (0.38%)');
    expect(row.textContent).toContain('$250.00 + GST ($25.00 a thousand views)');
    expect(r.q('campaign-status-12')!.textContent).toBe('On track');
    // a banner in it names its booking
    expect(r.q('banner-40')!.textContent).toContain('Bayside Boats · AD-00012');
  });

  it('books one: checked on the page in the database\'s own words first, then sent', async () => {
    const r = await open('/?c=new', { '/api/admin/ad-campaign-save': { ok: true, id: 15 } });
    expect(r.q('campaign-form')).not.toBeNull();
    r.set('campaign-advertiser', 'Coast Caravans');
    r.set('campaign-name', 'x');
    r.q('campaign-save')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    expect(r.q('campaign-said')!.textContent).toBe('Give the campaign a name (only staff see it).');
    r.set('campaign-name', 'Caravans, summer');
    r.set('campaign-ends', day(9));
    r.set('campaign-views', '20000');
    r.set('campaign-rate', '18.5');
    (r.q('campaign-cat-caravans') as HTMLInputElement).click();
    await r.settle();
    expect(r.q('campaign-total')!.textContent).toBe('$370.00 + GST $37.00 = $407.00');
    r.q('campaign-save')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/ad-campaign-save', body: {
      campaignId: null, name: 'Caravans, summer', advertiser: 'Coast Caravans', contact: '', spot: 'search', buy: 'views', starts: today, ends: day(9),
      views: 20000, rate: 18.5, categories: ['caravans'], states: [], priceMin: null, priceMax: null, note: '', store: null, postcodes: [], remarket: false } }]);
    expect(r.q('ads-notice')!.textContent).toBe(ADS_PAGE.campaignForm.booked);
    expect(campaignDays(today, day(9))).toBe(10);
  });

  it("books Dealer Ads for a business with its store on show, from its row on Admin → Stores: its postcodes, remarketing and least (migration 149)", async () => {
    const stores = [{ id: 68, name: 'Boost Motors', slug: 'boost-motors' }, { id: 70, name: 'Coast Caravans', slug: 'coast' }];
    const r = await open('/?c=new&store=68', { '/api/admin/ad-campaign-save': { ok: true, id: 16 } }, { stores });
    const pick = r.q('campaign-store') as HTMLSelectElement;
    expect(pick.value).toBe('68');
    expect(r.q('campaign-store-hint')!.textContent).toContain('$1,230 before GST and $410 a month');
    expect((r.q('campaign-advertiser') as HTMLInputElement).placeholder).toBe(ADS_PAGE.campaignForm.advertiserFromStore);
    // only the home page and search results, by the thousand views
    expect([...(r.q('campaign-spot') as HTMLSelectElement).options].filter((o) => !o.disabled).map((o) => o.value)).toEqual(['home', 'search', 'native', 'large']);
    expect((r.q('campaign-buy-day') as HTMLButtonElement).disabled).toBe(true);
    r.set('campaign-name', 'Boost summer');
    r.set('campaign-ends', day(29));
    r.set('campaign-views', '90000');
    r.set('campaign-rate', '13');
    (r.q('campaign-postcodes') as HTMLTextAreaElement).value = '4350, 4352';
    r.q('campaign-postcodes')!.dispatchEvent(new Event('input'));
    (r.q('campaign-remarket') as HTMLInputElement).click();
    await r.settle();
    expect(r.q('campaign-least')!.textContent).toBe('At least $1,230.00 before GST for these dates.');
    r.q('campaign-save')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    expect(r.q('campaign-said')!.textContent).toBe('Dealer Ads cost at least $1,230 before GST, and at least $410 a month before GST.');
    r.set('campaign-views', '100000');
    r.q('campaign-save')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/ad-campaign-save', body: {
      campaignId: null, name: 'Boost summer', advertiser: '', contact: '', spot: 'search', buy: 'views', starts: today, ends: day(29),
      views: 100000, rate: 13, categories: [], states: [], priceMin: null, priceMax: null, note: '', store: 68, postcodes: ['4350', '4352'], remarket: true } }]);
    // none: an ordinary campaign again, with no audience
    TestBed.resetTestingModule();
    const r2 = await open('/?c=new', {}, { stores });
    expect((r2.q('campaign-store') as HTMLSelectElement).value).toBe('');
    expect(r2.q('campaign-audience')).toBeNull();
  });

  it("Dealer Ads' campaign page: its business and who it's for, and when its store is off show", async () => {
    const r = await open('/?c=12', {}, { view: { ...view, store_id: 68, store: { id: 68, name: 'Boost Motors', slug: 'boost-motors', live: false }, postcodes: ['4350', '4352'], remarket: true } });
    expect(r.q('campaign-store')!.textContent).toBe('Boost Motors');
    expect(r.q('campaign-audience')!.textContent).toBe("People in or searching near 4350 and 4352, and members who looked at the business's listings, or listings like them, in the last 30 days");
    expect(r.q('campaign-store-off')!.textContent).toBe(ADS_PAGE.campaign.storeOff);
  });

  it('a campaign by the day on the home page is never aimed', async () => {
    const r = await open('/?c=new');
    r.q('campaign-buy-day')!.click();
    await r.settle();
    expect(r.q('campaign-aim')).toBeNull();
    r.q('campaign-buy-views')!.click();
    await r.settle();
    (r.q('campaign-spot') as HTMLSelectElement).value = 'home';
    r.q('campaign-spot')!.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.q('campaign-aim-off')!.textContent).toBe(ADS_PAGE.campaignForm.aimOff);
  });

  it('opens one: how it is going, each day, its banners, and pausing asked on the page first', async () => {
    const r = await open('/?c=12', { '/api/admin/ad-campaign': { ok: true, status: 'paused' } });
    expect(r.q('campaign-heading')!.textContent).toBe('AD-00012: Bayside Boats');
    expect(r.q('campaign-state')!.textContent).toBe('On track');
    expect(r.q('campaign-delivery')!.textContent).toBe('2,400 of 10,000 views (24%) · 9 clicks (0.38%)');
    expect(r.q('campaign-aimed')!.textContent).toBe('Boats & marine · Queensland');
    expect(r.q('campaign-days')!.querySelectorAll('tbody tr').length).toBe(3);
    expect(r.q('campaign-banner-40')!.textContent).toContain('On · 2,400 views · 9 clicks');
    expect(r.q('campaign-report')!.getAttribute('href')).toBe('/api/admin-export/ad-campaign?id=12');
    r.q('campaign-pause')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    r.q('campaign-pause-open')!.querySelector('button')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/ad-campaign', body: { campaignId: 12, do: 'pause' } }]);
  });

  it('shows whose account it is, its report by size and page, and a campaign behind asked about on the page (migration 119)', async () => {
    const r = await open('/?c=12', { '/api/admin/ad-campaign': { ok: true, noted: 'behind' } });
    expect(r.q('campaign-account')!.textContent).toBe(ADS_PAGE.campaign.account('Bea Bayside'));
    expect(r.q('campaign-behind')!.textContent).toContain('Behind since');
    expect(r.q('campaign-sizes')!.textContent).toContain('Leaderboard 728 × 90');
    expect(r.q('campaign-cats')!.textContent).toContain('Boats & marine');
    expect(r.q('campaign-states')!.textContent).toContain('Queensland');
    expect(r.q('campaign-states')!.textContent).toContain('Not about one state');
    r.q('campaign-noted')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    const noted = r.q('campaign-noted-open')!;
    const input = noted.querySelector('input') as HTMLInputElement;
    expect(input.placeholder).toBe(ADS_PAGE.campaign.notedWhy);
    input.value = 'Extended it a week, by phone';
    input.dispatchEvent(new Event('input'));
    noted.querySelector('button')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/ad-campaign', body: { campaignId: 12, do: 'noted', why: 'Extended it a week, by phone' } }]);
  });

  it('a native ad is bought by the thousand views: the other ways are off (migration 120)', async () => {
    const r = await open('/?c=new');
    r.q('campaign-buy-day')!.click();
    await r.settle();
    (r.q('campaign-spot') as HTMLSelectElement).value = 'native';
    r.q('campaign-spot')!.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.q('campaign-native-buy')!.textContent).toBe(ADS_PAGE.campaignForm.nativeBuy);
    expect((r.q('campaign-buy-views') as HTMLButtonElement).className).toBe('on');
    expect((r.q('campaign-buy-day') as HTMLButtonElement).disabled).toBe(true);
    expect((r.q('campaign-buy-week') as HTMLButtonElement).disabled).toBe(true);
    // it can be aimed at the search's category, state and price range
    expect(r.q('campaign-cat-boats')).not.toBeNull();
  });

  it('a native ad in its campaign: its words counted as they are typed, its own check, and how it looks among the listings (migration 120)', async () => {
    const native = campaign({ id: 13, ref: 'AD-00013', spot: 'native', banners: 0, running: 0, shown: 0, clicks: 0, today: 0 });
    const r = await open('/?bc=13', { '/api/admin/ad-save': { ok: true, id: 42 }, '/api/admin/ad-image': { ok: true, path: 'banners/0b0e8f0e-1111-4222-8333-944455556670.jpg' } }, { campaigns: [campaign(), native] });
    expect(r.q('banner-native')).not.toBeNull();
    expect(r.q('banner-alt')).toBeNull();
    // the name it shows comes from the advertiser
    expect((r.q('banner-native-name') as HTMLInputElement).value).toBe('Bayside Boats');
    r.set('banner-name', 'Boats native');
    r.set('banner-link', 'https://bayside.example/boats');
    r.set('banner-native-headline', 'Summer sale on trailer boats');
    r.set('banner-native-body', 'Ready to tow away from our Brisbane yard.');
    r.set('banner-native-cta', 'Get a quote');
    await r.settle();
    expect(r.q('banner-native')!.textContent).toContain('28 of 30');
    expect(r.q('banner-native-preview')!.textContent).toContain('Summer sale on trailer boats');
    expect(r.q('banner-native-preview')!.textContent).toContain('Advertisement');
    expect(r.q('banner-check-native')).not.toBeNull();
    for (const size of ['702x367', '200x200']) {
      const input = r.q(`banner-image-${size}`) as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], configurable: true });
      input.dispatchEvent(new Event('change'));
      await r.settle();
    }
    for (const k of ['plain', 'true', 'allowed', 'rights', 'link', 'licensed']) (r.q(`banner-check-${k}`) as HTMLInputElement).click();
    r.q('banner-save')!.click();
    await r.settle();
    // its own check too, before it runs
    expect(r.q('banner-said')!.textContent).toBe('Make every check before it runs (or save it switched off).');
    (r.q('banner-check-native') as HTMLInputElement).click();
    r.q('banner-save')!.click();
    await r.settle();
    const saved = r.posted.find((p) => p.path === '/api/admin/ad-save')!;
    expect(saved.body['spots']).toEqual(['native']);
    expect(saved.body['campaignId']).toBe(13);
    expect(saved.body['native']).toEqual({ headline: 'Summer sale on trailer boats', body: 'Ready to tow away from our Brisbane yard.', cta: 'Get a quote', name: 'Bayside Boats' });
    expect(saved.body['checks']).toEqual(['plain', 'true', 'allowed', 'rights', 'link', 'licensed', 'native']);
  });

  it('a paid banner goes in its campaign: the spot and advertiser come with it', async () => {
    const r = await open('/?bc=12', { '/api/admin/ad-save': { ok: true, id: 41 } });
    expect((r.q('banner-campaign') as HTMLSelectElement).value).toBe('12');
    expect(r.q('banner-campaign-line')!.textContent).toContain('By the thousand views, Listing pages');
    expect(r.q('banner-spot-lot')).toBeNull();
    expect((r.q('banner-advertiser') as HTMLInputElement).value).toBe('Bayside Boats');
  });
});

describe('Ads: the large banner in search results and its video (migration 146)', () => {
  const videoPath = 'videos/0b0e8f0e-1111-4222-8333-944455556671.mp4';
  const large = campaign({ id: 15, ref: 'AD-00015', spot: 'large', banners: 0, running: 0, shown: 0, clicks: 0, today: 0 });
  const said = { ok: true, path: videoPath, seconds: 20, width: 1280, height: 720, kbps: 2400, audio: true, bytes: 6_000_000 };
  /** A file chosen; for a video, what the browser's own <video> reads from it first (jsdom plays nothing). */
  const pick = async (r: Awaited<ReturnType<typeof open>>, id: string, file: File, meta: { seconds: number; width: number; height: number } | null = null) => {
    const input = r.q(id) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    const make = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, o?: ElementCreationOptions) => {
      const el = make(tag, o);
      if (tag !== 'video' || !meta) return el;
      const v = el as HTMLVideoElement;
      Object.defineProperty(v, 'duration', { value: meta.seconds });
      Object.defineProperty(v, 'videoWidth', { value: meta.width });
      Object.defineProperty(v, 'videoHeight', { value: meta.height });
      Object.defineProperty(v, 'src', { configurable: true, get: () => '', set: () => queueMicrotask(() => v.onloadedmetadata?.(new Event('loadedmetadata'))) });
      v.load = () => undefined;
      return v;
    }) as typeof document.createElement);
    try { input.dispatchEvent(new Event('change')); } finally { spy.mockRestore(); }
    await r.settle();
  };

  it('is bought by the thousand views, like a native ad', async () => {
    const r = await open('/?c=new');
    (r.q('campaign-spot') as HTMLSelectElement).value = 'large';
    r.q('campaign-spot')!.dispatchEvent(new Event('change'));
    await r.settle();
    expect(r.q('campaign-large-buy')!.textContent).toBe(ADS_PAGE.campaignForm.largeBuy);
    expect((r.q('campaign-buy-views') as HTMLButtonElement).className).toBe('on');
    expect((r.q('campaign-buy-day') as HTMLButtonElement).disabled).toBe(true);
    // aimed at the search's category, state and price range
    expect(r.q('campaign-cat-boats')).not.toBeNull();
  });

  it('a banner in its campaign takes a video: the API reads it, it shows what it found, the video\'s own checks come with it, and it\'s saved with the banner', async () => {
    const r = await open('/?bc=15', { '/api/admin/ad-save': { ok: true, id: 43 }, '/api/admin/ad-image': { ok: true, path: 'banners/0b0e8f0e-1111-4222-8333-944455556672.jpg' }, '/api/admin/ad-video': said },
      { campaigns: [campaign(), large] });
    expect(r.q('banner-video')).not.toBeNull();
    expect(r.q('banner-video-preview')).toBeNull();
    expect(r.q('banner-check-sound_off')).toBeNull();
    // not an MP4: said in the browser, nothing sent
    await pick(r, 'banner-video-file', new File(['x'], 'ad.mov', { type: 'video/quicktime' }));
    expect(r.q('banner-said')!.textContent).toBe('Send the video as an MP4: H.264 for the picture, with AAC sound or none.');
    expect(r.posted.filter((p) => p.path === '/api/admin/ad-video')).toEqual([]);
    // read in the browser first: longer than 30 seconds, or the wrong shape, it's said here and never sent
    await pick(r, 'banner-video-file', new File(['0123456789'], 'ad.mp4', { type: 'video/mp4' }), { seconds: 45, width: 1280, height: 720 });
    expect(r.q('banner-said')!.textContent).toBe('Keep the video to 30 seconds or less.');
    await pick(r, 'banner-video-file', new File(['0123456789'], 'ad.mp4', { type: 'video/mp4' }), { seconds: 20, width: 1080, height: 1920 });
    expect(r.q('banner-said')!.textContent).toBe('The video must be 16:9, from 640 × 360 up to 1920 × 1080.');
    expect(r.posted.filter((p) => p.path === '/api/admin/ad-video')).toEqual([]);
    await pick(r, 'banner-video-file', new File(['0123456789'], 'ad.mp4', { type: 'video/mp4' }), { seconds: 20, width: 1280, height: 720 });
    expect(r.q('banner-said')).toBeNull();
    const sent = r.posted.filter((p) => p.path === '/api/admin/ad-video');
    expect(sent.length).toBe(1);
    expect((sent[0].body as unknown as FormData).get('file')).toBeInstanceOf(File);
    expect(r.q('banner-video-facts')!.textContent).toBe(ADS_PAGE.form.videoFacts(20, 1280, 720, 2400, true));
    expect(r.q('banner-video-preview')!.getAttribute('src')).toContain(videoPath);
    expect(r.q('banner-video-preview')!.hasAttribute('muted') || (r.q('banner-video-preview') as HTMLVideoElement).muted).toBe(true);
    await pick(r, 'banner-image-640x360', new File(['x'], 'a.jpg', { type: 'image/jpeg' }));
    r.set('banner-name', 'Boats video');
    r.set('banner-link', 'https://bayside.example/boats');
    r.set('banner-alt', 'Summer sale on trailer boats at Bayside Boats');
    await r.settle();
    for (const k of ['plain', 'true', 'allowed', 'rights', 'link', 'licensed']) (r.q(`banner-check-${k}`) as HTMLInputElement).click();
    r.q('banner-save')!.click();
    await r.settle();
    // the video's own checks too, before it runs
    expect(r.q('banner-said')!.textContent).toBe('Make every check before it runs (or save it switched off).');
    for (const k of ['sound_off', 'flashing', 'loudness']) (r.q(`banner-check-${k}`) as HTMLInputElement).click();
    r.q('banner-save')!.click();
    await r.settle();
    const saved = r.posted.find((p) => p.path === '/api/admin/ad-save')!;
    expect(saved.body['spots']).toEqual(['large']);
    expect(saved.body['campaignId']).toBe(15);
    expect(saved.body['video']).toBe(videoPath);
    expect(saved.body['videoFacts']).toBeUndefined();
    expect(saved.body['checks']).toEqual(['plain', 'true', 'allowed', 'rights', 'link', 'licensed', 'sound_off', 'flashing', 'loudness']);
  });

  it('a video taken off: the banner runs on its own, saved without it', async () => {
    const withVideo = { ...data.banners[0], id: 44, spots: ['large'], campaign_id: 15, images: { '640x360': 'banners/0b0e8f0e-1111-4222-8333-944455556673.jpg' }, video: videoPath,
      video_facts: { seconds: 20, width: 1280, height: 720, kbps: 2400, audio: false },
      ad_banner_private: { ...data.banners[0].ad_banner_private, name: 'Boats video', checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed', 'sound_off', 'flashing', 'loudness'] } };
    const r = await open('/?b=44', { '/api/admin/ad-save': { ok: true, id: 44 } }, { campaigns: [campaign(), large], banners: [withVideo] });
    // the list says it has a video
    expect(r.q('banner-video-44')!.textContent).toBe(ADS_PAGE.withVideo(20));
    expect(r.q('banner-video-facts')!.textContent).toBe(ADS_PAGE.form.videoFacts(20, 1280, 720, 2400, false));
    r.q('banner-video-remove')!.click();
    await r.settle();
    expect(r.q('banner-video-preview')).toBeNull();
    expect(r.q('banner-check-sound_off')).toBeNull();
    r.q('banner-save')!.click();
    await r.settle();
    const saved = r.posted.find((p) => p.path === '/api/admin/ad-save')!;
    expect(saved.body['video']).toBe('');
    expect(saved.body['checks']).toEqual(['plain', 'true', 'allowed', 'rights', 'link', 'licensed', 'sound_off', 'flashing', 'loudness']);
  });

  it('a campaign\'s report: its video\'s plays, how far through people watched, and each banner\'s plays', async () => {
    const largeView = { ...view, ...large, video: { plays: 1200, q25: 900, q50: 700, q75: 500, done: 400, watched: 9600 },
      creatives: [{ id: 44, name: 'Boats video', alt: 'Summer sale', active: true, checked: true, views: 5000, clicks: 30, video: { path: videoPath, seconds: 20 }, plays: 1200, done: 400 }],
      days: [{ day: day(-1), views: 2500, clicks: 15, plays: 700, done: 230 }, { day: today, views: 2500, clicks: 15, plays: 500, done: 170 }] };
    const r = await open('/?c=15', {}, { view: largeView });
    expect(r.q('campaign-video-plays')!.textContent).toBe('1,200');
    expect(r.q('campaign-video-rate')!.textContent).toBe('33.33%');
    expect(r.q('campaign-video-average')!.textContent).toBe('8.0');
    expect(r.q('campaign-video-marks')!.textContent).toContain('A quarter of the way');
    expect(r.q('campaign-banner-video-44')!.textContent).toContain(ADS_PAGE.campaign.videoLine(20, 1200, 400));
    const days = r.q('campaign-days')!.textContent!;
    expect(days).toContain('Plays');
    expect(days).toContain('700');
    expect(days).toContain('230');
    // a campaign without a video has none of it
    TestBed.resetTestingModule();
    const other = await open('/?c=12');
    expect(other.q('campaign-video')).toBeNull();
    expect(other.q('campaign-days')!.textContent).not.toContain('Plays');
  });

  it('an ad\'s reports: a video is what staff watch', async () => {
    const r = await open('/?r=46', {}, { reports: { ...reports, banner: { ...reports.banner, id: 46, spots: ['large'], native: null, alt: 'Summer sale on trailer boats',
      images: { '640x360': 'banners/46.jpg' }, video: videoPath } } });
    const v = r.q('ad-reports-video') as HTMLVideoElement;
    expect(v.getAttribute('src')).toContain(videoPath);
    expect(v.getAttribute('poster')).toContain('banners/46.jpg');
    expect(v.getAttribute('aria-label')).toBe(ADS_PAGE.reports.watch);
    expect(r.q('ad-reports-picture')).toBeNull();
  });
});

describe('Ads: an ad\'s reports, from the queue (migration 121)', () => {
  it('shows the ad, each report waiting and the last ones dealt with, and closes them with what was checked', async () => {
    const r = await open('/?r=33', { '/api/admin/ad-complaint': { ok: true, outcome: 'fine', note: 'Done: the reports are closed, and the ad keeps running.' } });
    expect(r.q('ad-reports-heading')!.textContent).toBe('Reports about Tow Masters native');
    expect(r.q('ad-reports-says')!.textContent).toBe('Tow it home for Christmas Trailers and tow bars fitted while you wait in Brisbane. (See the range)');
    expect(r.q('ad-reports-now')!.textContent).toBe(ADS_PAGE.reports.running);
    expect(r.q('ad-reports-waiting')!.textContent).toBe('2 reports waiting.');
    expect(r.q('ad-report-7')!.textContent).toContain('It\'s misleading or looks like a scam');
    expect(r.q('ad-report-7')!.textContent).toContain('Amy Ash');
    expect(r.q('ad-report-7')!.textContent).toContain('iPhone app');
    expect(r.q('ad-report-8')!.textContent).toContain(ADS_PAGE.reports.anyone);
    expect(r.q('ad-report-8')!.textContent).toContain('It isn\'t suitable for young people');
    expect(r.q('ad-reports-dealt')!.textContent).toContain('Looked fine (Ada Admin');
    // asked on the page, with what was checked
    r.q('ad-reports-fine')!.click();
    await r.settle();
    expect(r.posted).toEqual([]);
    const fine = r.q('ad-reports-fine-open')!;
    const input = fine.querySelector('input') as HTMLInputElement;
    expect(input.placeholder).toBe(ADS_PAGE.reports.fineWhy);
    input.value = 'Fitting is free with a tow bar, as it says';
    input.dispatchEvent(new Event('input'));
    fine.querySelector('button')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/ad-complaint', body: { bannerId: 33, do: 'fine', note: 'Fitting is free with a tow bar, as it says' } }]);
    expect(r.q('ads-notice')!.textContent).toBe('Done: the reports are closed, and the ad keeps running.');
  });

  it('takes it down, saying why', async () => {
    const r = await open('/?r=33');
    r.q('ad-reports-stop')!.click();
    await r.settle();
    const stop = r.q('ad-reports-stop-open')!;
    const input = stop.querySelector('input') as HTMLInputElement;
    expect(input.placeholder).toBe(ADS_PAGE.reports.stopWhy);
    input.value = 'The offer page charges for fitting';
    input.dispatchEvent(new Event('input'));
    stop.querySelector('button')!.click();
    await r.settle();
    expect(r.posted).toEqual([{ path: '/api/admin/ad-complaint', body: { bannerId: 33, do: 'stop', note: 'The offer page charges for fitting' } }]);
  });
});
