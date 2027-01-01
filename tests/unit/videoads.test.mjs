// Video ads in search results (migration 146; register section 95): the reference site's "Video in-search" and its 640x360
// "in-search" banner in the first ad place among the listings, and its 160x600 skyscraper beside them. The limits, checks
// and refusals the website, the API and the database share; what a player counts and how; when the large place takes
// the first ad place; the database's copies of the functions it changes, word for word but for the video; the website
// wired as the rules say; and the legal copy.
// node --experimental-strip-types tests/unit/videoads.test.mjs
import fs from 'fs';
import {
  AD_DEFAULTS, AD_ERRORS, AD_SIZES, AD_SPOTS, AD_SPOT_KEYS, AD_VIDEO_CHECKS, AD_VIDEO_CHECK_KEYS, AD_VIDEO_ERRORS, AD_VIDEO_EVENTS, AD_VIDEO_PATH,
  ADVERTISE_PAGE, LARGE_SIZE, VIDEO_AD, VIDEO_LIMITS, adError, adFor, adVideoBody, bannerProblem, boxFor, checksFor, inSearchLarge, sizesFor, videoFileProblem,
  videoLength, videoMarks, videoShapeOk, withUtm,
} from '../../src/lib/ads.ts';
import { ADVERTISING_PAGE, AD_SPOT_WHERE, CAMPAIGN_ERRORS, VIEWS_ONLY_SPOTS, AIM_SPOTS, campaignProblem, sizeName, videoReport } from '../../src/lib/adCampaigns.ts';
import { bannerInput, bannerSave } from '../../src/lib/adminActions.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { ADS_PAGE } from '../../src/lib/staffWords.ts';
import { STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_WEBSITE_TERMS } from '../../src/content/marketplace.ts';
// (the older database steps name the site our rules follow, and they're never edited: here it's put together, so the name stays out)
const NAME = ['Trade', 'Me'].join(' ');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m146file = files.find((f) => f.includes('000146_video_ads'));
const m146 = read(MIG + m146file);
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
/** a function as the last migration before 146 left it, and the file it's in */
const before = (name) => { let t = null, at = null; for (const f of files) { if (f >= m146file) break; const x = fnText(read(MIG + f), name); if (x) { t = x; at = f; } } return { text: t, file: at }; };
const arr = (s) => [...s.matchAll(/'([^']+)'/g)].map((x) => x[1]);

// ---- the seventh spot, the sizes and the skyscraper
ok('spots: seven, the large one last, and the database lists the same', AD_SPOT_KEYS.join() === 'home,search,rail,lot,watch,native,large'
  && arr(fnText(m146, 'ad_spots')).join() === AD_SPOT_KEYS.join());
ok("sizes: the reference site's 640x360 in-search banner and its 160x600 skyscraper", AD_SIZES['640x360'].w === 640 && AD_SIZES['640x360'].h === 360 && AD_SIZES['160x600'].w === 160
  && AD_SIZES['640x360'].name === 'In-search banner' && AD_SIZES['160x600'].name === 'Skyscraper');
const spotSizes = fnText(m146, 'ad_spot_sizes');
ok('sizes: each spot needs the sizes the database asks for', AD_SPOT_KEYS.every((k) => {
  const m = new RegExp(`when '${k}' then array\\[([^\\]]*)\\]`).exec(spotSizes);
  return m && arr(m[1]).sort().join() === [...sizesFor([k])].sort().join();
}), spotSizes);
ok('sizes: the rail is a skyscraper where it fits, a half page from 300 wide', [...sizesFor(['rail'])].sort().join() === '160x600,300x600'
  && boxFor('rail', 160) === '160x600' && boxFor('rail', 299) === '160x600' && boxFor('rail', 300) === '300x600');
ok('sizes: the large spot is 640 x 360 alone', sizesFor(['large']).join() === LARGE_SIZE && LARGE_SIZE === '640x360');
ok('sizes: names in reports', fnText(m146, 'ad_size_name').includes("when '640x360' then 'In-search banner 640 × 360'") && sizeName('640x360') === 'In-search banner 640 × 360'
  && fnText(m146, 'ad_size_name').includes("when '160x600' then 'Skyscraper 160 × 600'") && sizeName('160x600') === 'Skyscraper 160 × 600');
ok('the large spot: by the thousand views, aimed like search, never the "Ad space" card', VIEWS_ONLY_SPOTS.join() === 'native,large'
  && arr(fnText(m146, 'ad_views_spots')).join() === 'native,large' && AIM_SPOTS.includes('large') && arr(fnText(m146, 'ad_aim_spots')).includes('large')
  && AD_DEFAULTS.spots.large === true && AD_DEFAULTS.placeholder.large === false
  && adFor('large', { ...AD_DEFAULTS, placeholder: { ...AD_DEFAULTS.placeholder, large: true } }, [], Date.now()) === null);
ok('the large spot: where it is, in words, the same in the database', AD_SPOT_WHERE.large === 'in search results, as a large banner or video'
  && fnText(m146, 'ad_spot_where').includes("when 'large' then 'in search results, as a large banner or video'"));
ok("the large spot: a campaign's refusal is the database's", CAMPAIGN_ERRORS.large === 'a large banner or video in search results is bought by the thousand views'
  && fnText(m146, 'admin_ad_campaign_save').includes(`'ad_campaign:${CAMPAIGN_ERRORS.large}'`)
  && campaignProblem({ id: null, name: 'Video', advertiser: 'Bayside Boats', contact: '', spot: 'large', buy: 'day', starts_on: '2027-02-01', ends_on: '2027-02-07',
    views: null, rate: 100, categories: [], states: [], price_min: null, price_max: null, note: '' }, '2027-01-20') === 'A large banner or video in search results is bought by the thousand views.');
ok('the large spot: staff words', ADS_PAGE.campaignForm.largeBuy.includes('thousand views') && AD_SPOTS.large.label === 'Large banner or video in search results');

// ---- a video's limits, read in the browser, by the API (Mp4.cs) and kept by the database
const table = m146.slice(m146.indexOf('create table if not exists public.ad_videos'), m146.indexOf('\n);', m146.indexOf('create table if not exists public.ad_videos')));
ok("limits: the reference site's, up to 30 seconds", VIDEO_LIMITS.secondsMax === 30 && VIDEO_LIMITS.secondsMin === 1 && table.includes('seconds >= 1 and seconds < 30.5'));
ok('limits: 16:9 from 640 x 360 to 1920 x 1080', VIDEO_LIMITS.minWidth === 640 && VIDEO_LIMITS.minHeight === 360 && VIDEO_LIMITS.maxWidth === 1920 && VIDEO_LIMITS.maxHeight === 1080
  && /width int not null check \(width between 640 and 1920\)/.test(table) && /height int not null check \(height between 360 and 1080\)/.test(table)
  && videoShapeOk(640, 360) && videoShapeOk(854, 480) && videoShapeOk(1920, 1080) && !videoShapeOk(1080, 1920) && !videoShapeOk(640, 480), table);
ok('limits: 4,000 kbps and 16 MB on the site, under the database\'s 64 MB (the reference site\'s most)', VIDEO_LIMITS.kbps === 4000 && VIDEO_LIMITS.bytes === 16 * 1024 * 1024
  && /kbps int not null check \(kbps between 1 and 4000\)/.test(table) && /bytes bigint not null check \(bytes > 0 and bytes <= 67108864\)/.test(table), table);
ok('limits: where a video is kept, as the database checks it', AD_VIDEO_PATH.test('videos/0b0e8f0e-1111-4222-8333-944455556671.mp4') && !AD_VIDEO_PATH.test('banners/0b0e8f0e-1111-4222-8333-944455556671.jpg')
  && !AD_VIDEO_PATH.test('videos/../x.mp4') && table.includes("path ~ '^videos/[0-9a-f-]{36}\\.mp4$'"), table.slice(0, 300));
const L = VIDEO_LIMITS, file = (more) => ({ bytes: 3_000_000, type: 'video/mp4', seconds: 20, width: 1280, height: 720, ...more });
ok('the browser: nothing chosen, too big, not an MP4', videoFileProblem(file({ bytes: 0 })) === AD_VIDEO_ERRORS.choose && videoFileProblem(file({ bytes: L.bytes + 1 })) === AD_VIDEO_ERRORS.tooBig
  && videoFileProblem(file({ type: 'video/quicktime' })) === AD_VIDEO_ERRORS.notMp4 && videoFileProblem(file({ type: '' })) === null);
ok('the browser: its length, rounded as the API rounds it', videoFileProblem(file({ seconds: 30.4 })) === null && videoFileProblem(file({ seconds: 30.5 })) === AD_VIDEO_ERRORS.long
  && videoFileProblem(file({ seconds: 0.5 })) === AD_VIDEO_ERRORS.short);
ok('the browser: its bit rate from its size and length', videoFileProblem(file({ bytes: 15_000_000, seconds: 30 })) === null && videoFileProblem(file({ bytes: 16_000_000, seconds: 20 })) === AD_VIDEO_ERRORS.bitrate);
ok("the browser: the wrong shape, upright too (it shows a phone's upright video upright; the API can tell a turned one)",
  videoFileProblem(file({ width: 1080, height: 1920 })) === AD_VIDEO_ERRORS.shape && videoFileProblem(file({ width: 1280, height: 960 })) === AD_VIDEO_ERRORS.shape
  && videoFileProblem(file({ width: 3840, height: 2160 })) === AD_VIDEO_ERRORS.shape && videoFileProblem(file({ width: 426, height: 240 })) === AD_VIDEO_ERRORS.shape);
ok("the browser: what it can't read is left to the API", videoFileProblem(file({ seconds: null, width: null, height: null })) === null);
ok('lengths as they are written', videoLength(30) === '0:30' && videoLength(7.4) === '0:07' && videoLength(0) === '0:00');

// ---- its checks before it runs
ok("checks: a video's own, as the database's", AD_VIDEO_CHECK_KEYS.join() === 'sound_off,flashing,loudness' && arr(fnText(m146, 'ad_video_check_keys')).join() === AD_VIDEO_CHECK_KEYS.join()
  && AD_VIDEO_CHECKS.every(([, words]) => words.length > 20));
ok('checks: a banner with a video needs its own as well as every banner\'s', checksFor(['large'], true).join() === 'plain,true,allowed,rights,link,licensed,sound_off,flashing,loudness'
  && checksFor(['large']).join() === 'plain,true,allowed,rights,link,licensed');
const img = 'banners/0b0e8f0e-1111-4222-8333-944455556672.jpg', vid = 'videos/0b0e8f0e-1111-4222-8333-944455556671.mp4';
const banner = (more = {}) => ({ kind: 'paid', name: 'Boats video', advertiser: 'Bayside Boats', link: 'https://bayside.example/', alt: 'Summer sale on trailer boats', spots: ['large'],
  images: { '640x360': img }, starts: '', ends: '', active: true, checks: checksFor(['large'], true), native: null, video: vid, ...more });
const said = (code) => AD_ERRORS.find(([k]) => k === code)[1];
ok('banners: a video with its checks is ready to run', bannerProblem(banner()) === null);
ok('banners: a video in the large spot alone', bannerProblem(banner({ spots: ['large', 'search'], images: { '640x360': img, '728x90': img, '300x250': img } })) === said('ad_video_alone')
  && bannerProblem(banner({ spots: ['lot'], images: { '728x90': img, '300x250': img } })) === said('ad_video_alone'));
ok('banners: one we keep, never another address', bannerProblem(banner({ video: 'videos/x.mp4' })) === said('ad_video') && bannerProblem(banner({ video: 'https://x.example/a.mp4' })) === said('ad_video'));
ok("banners: its own checks before it runs, or saved switched off", bannerProblem(banner({ checks: checksFor(['large']) })) === said('ad_checks')
  && bannerProblem(banner({ checks: checksFor(['large']), active: false })) === null);
ok('banners: its 640 x 360 picture, which shows before it plays and in its place', bannerProblem(banner({ images: {} })) === 'Add the 640 × 360 image.');
ok('banners: refusals read the same, the longer code first', adError('ad_video_alone') === said('ad_video_alone') && adError('ad_video') === said('ad_video')
  && AD_ERRORS.findIndex(([k]) => k === 'ad_video_alone') < AD_ERRORS.findIndex(([k]) => k === 'ad_video'));
const save = fnText(m146, 'admin_ad_save');
ok('banners: the database refuses the same', save.includes("raise exception 'ad_video_alone'") && save.includes("raise exception 'ad_video'")
  && save.includes("'ad_campaign:a paid large banner or video goes in a campaign bought by the thousand views'")
  && save.includes('case when v_video is not null then ad_video_check_keys()'));
ok('banners: every platform words them the same', errorWords('ad_video').text === said('ad_video') && errorWords('ad_video_alone').text === said('ad_video_alone'),
  JSON.stringify([errorWords('ad_video'), errorWords('ad_video_alone')]));
const raw = { kind: 'paid', name: 'Boats video', advertiser: 'Bayside Boats', link: 'https://bayside.example/', alt: 'Summer sale', spots: ['large'], images: { '640x360': img },
  starts: '', ends: '', active: true, checks: checksFor(['large'], true), video: `  ${vid}  ` };
const input = bannerInput(raw);
ok('banners: the server reads its path, tidied, and saves it as given', input.video === vid && bannerSave(raw, input).video === vid
  && bannerInput({ ...raw, video: undefined }).video === null && bannerInput({ ...raw, video: '' }).video === '' && bannerInput({ ...raw, video: 7 }).video === null);
ok('banners: the database keeps a video, takes it off when told, and leaves it when not', /p_video text/.test(save)
  && save.includes("v_video := case when p_video is null then v_was_video else nullif(btrim(p_video), '') end;"), save.slice(0, 200));

// ---- what a player counts
ok('counting: its events, as the database takes them', AD_VIDEO_EVENTS.join() === 'play,q25,q50,q75,done,watched'
  && fnText(m146, 'ad_count').includes("p_what not in ('view', 'click', 'play', 'q25', 'q50', 'q75', 'done', 'watched')"));
ok('counting: a quarter, half and three quarters by how far through it is', videoMarks(4.9, 20).join() === '' && videoMarks(5, 20).join() === 'q25'
  && videoMarks(10, 20).join() === 'q25,q50' && videoMarks(19.9, 20).join() === 'q25,q50,q75' && videoMarks(5, 0).join() === '' && videoMarks(5, NaN).join() === '');
ok('counting: what the page was about, never who', JSON.parse(adVideoBody(9, 'play', { cat: 'boats', state: 'qld', min: 30000 }))
  .toString() === '[object Object]' && adVideoBody(9, 'play', { cat: 'boats', state: 'qld', min: 30000 }) === '{"id":9,"s":"large","z":"640x360","c":"boats","st":"QLD","e":"play"}'
  && adVideoBody(9, 'watched', null, 12.345) === '{"id":9,"s":"large","z":"640x360","e":"watched","sec":12.3}' && adVideoBody(9, 'watched', null, -2) === '{"id":9,"s":"large","z":"640x360","e":"watched","sec":0}');
const count = fnText(m146, 'ad_count');
ok('counting: only a video in the large spot, its seconds never more than its length', count.includes("p_spot = 'large' and 'large' = any(b.spots)")
  && count.includes('v_sec := least(greatest(coalesce(round(p_seconds), 0), 0), ceil(v_len))::bigint;'), count.slice(0, 400));
const tele = read('api/src/Tyrebiter.Api/Endpoints/TelemetryEndpoints.cs');
ok("counting: the API's, capped by network, and the seconds watched up to an hour", tele.includes('VideoEvents') && tele.includes('VideoPlays') && /3600/.test(tele));
ok('counting: a campaign\'s video report', videoReport({ plays: 1200, q25: 900, q50: 700, q75: 500, done: 400, watched: 9600 }).rate === '33.33%'
  && videoReport({ plays: 1200, q25: 900, q50: 700, q75: 500, done: 400, watched: 9600 }).average === '8.0' && videoReport({ plays: 0, q25: 0, q50: 0, q75: 0, done: 0, watched: 0 }) === null
  && videoReport(null) === null);
ok('counting: the email says it', fnText(m146, 'ad_campaign_report_text').includes("' Video plays: '") && fnText(m146, 'ad_seconds_text') !== null);
ok('counting: clicks to the advertiser tagged with the large place', withUtm('https://bayside.example/boats', 'large') === 'https://bayside.example/boats?utm_source=tyrebiter&utm_medium=display&utm_campaign=large');

// ---- when the large place takes the first ad place in search results
const now = Date.parse('2027-02-03T03:00:00Z');
const S = { ...AD_DEFAULTS, spots: { ...AD_DEFAULTS.spots }, placeholder: { ...AD_DEFAULTS.placeholder } };
const B = (id, kind, spots, more = {}) => ({ id, kind, alt: 'x', spots, images: { '640x360': 'a', '728x90': 'b', '300x250': 'c' }, external: false, starts_at: '2027-01-01T00:00:00Z', ends_at: null, ...more });
const boatsVideo = B(9, 'paid', ['large'], { buy: 'views', weight: 300, aim: { cats: ['boats'], states: ['QLD'], min: null, max: null }, video: { url: 'v', seconds: 20, width: 1280, height: 720, audio: true } });
const oursLarge = B(8, 'ours', ['large']);
const oursBetween = B(4, 'ours', ['search']);
const paidBetween = B(12, 'paid', ['search'], { buy: 'views', weight: 100, aim: null });
const bankDay = B(11, 'paid', ['search'], { buy: 'day' });
const boats = { cat: 'boats', state: 'QLD' };
ok('first place: a campaign aimed at the page takes it', inSearchLarge(S, [boatsVideo, oursBetween], now, boats) && !inSearchLarge(S, [boatsVideo, oursBetween], now, { cat: 'cars', state: 'QLD' }));
ok("first place: never while the spot between results is one advertiser's by the day or week", !inSearchLarge(S, [boatsVideo, bankDay], now, boats));
ok('first place: one of ours only where no paid banner would show between the results', inSearchLarge(S, [oursLarge, oursBetween], now, boats)
  && !inSearchLarge(S, [oursLarge, paidBetween], now, boats) && inSearchLarge(S, [oursLarge, boatsVideo, paidBetween], now, boats));
ok('first place: switched off, or nothing to show, the banner between results keeps it', !inSearchLarge({ ...S, spots: { ...S.spots, large: false } }, [boatsVideo], now, boats)
  && !inSearchLarge(S, [oursBetween], now, boats));

// ---- the functions migration 146 copies are the ones they replace, but for the video
const copies = [
  ['ad_served', '20261231000120_native_ads.sql', [
    ["    left join ad_videos v on v.path = b.video\n", ''],
    ["\n      || case when v.path is null then '{}'::jsonb else jsonb_build_object('video', jsonb_build_object('path', v.path, 'seconds', v.seconds,\n           'width', v.width, 'height', v.height, 'audio', v.audio)) end", ''],
  ]],
  ['admin_ad_campaign_save', '20261231000120_native_ads.sql', [
    [`  -- a native ad, a large banner or a video, as ${NAME} sells its own`, `  -- a native ad, as ${NAME} sells its own`],
    ["  if v_spot = 'large' and v_buy <> 'views' then raise exception 'ad_campaign:a large banner or video in search results is bought by the thousand views'; end if;\n", ''],
  ]],
  ['admin_ad_complaints', '20261231000121_ads_in_apps.sql', [["'link', p.link, 'video', b.video)", "'link', p.link)"]]],
  ['ad_campaign_banners', '20261231000119_ad_reports.sql', [[
    "      'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0))\n      || case when b.video is null then '{}'::jsonb else jsonb_build_object(\n           'video', (select jsonb_build_object('path', v.path, 'seconds', v.seconds) from ad_videos v where v.path = b.video),\n           'plays', coalesce((select sum(s.plays) from ad_stats s where s.banner_id = b.id), 0),\n           'done', coalesce((select sum(s.done) from ad_stats s where s.banner_id = b.id), 0)) end order by b.id)",
    "      'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0)) order by b.id)"]]],
  ['admin_ad_campaign_view', '20261231000119_ad_reports.sql', [
    ["        'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0))\n        || case when b.video is null then '{}'::jsonb else jsonb_build_object(\n             'video', (select jsonb_build_object('path', v.path, 'seconds', v.seconds) from ad_videos v where v.path = b.video),\n             'plays', coalesce((select sum(s.plays) from ad_stats s where s.banner_id = b.id), 0),\n             'done', coalesce((select sum(s.done) from ad_stats s where s.banner_id = b.id), 0)) end order by b.id)",
      "        'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0)) order by b.id)"],
    ["'by_state', r->'by_state', 'video', r->'video',", "'by_state', r->'by_state',"],
  ]],
  ['ad_campaign_sheet', '20261231000119_ad_reports.sql', [
    ["'Click-through rate')\n      || case when c.spot = 'large' then jsonb_build_array('Video plays', 'Watched a quarter', 'Watched half', 'Watched three quarters',\n           'Watched to the end', 'Seconds watched') else '[]'::jsonb end,", "'Click-through rate'),"],
    ["\n        || case when c.spot = 'large' then jsonb_build_array(s.plays, s.q25, s.q50, s.q75, s.done, s.watched) else '[]'::jsonb end", ''],
  ]],
  ['ad_campaign_report_text', '20261231000119_ad_reports.sql', [
    ["coalesce(sum(s.clicks), 0)::bigint k, coalesce(sum(s.plays), 0)::bigint p,\n                    coalesce(sum(s.done), 0)::bigint d, coalesce(sum(s.watched), 0)::bigint w", 'coalesce(sum(s.clicks), 0)::bigint k'],
    ["\n      || case when t.p > 0 then ' Video plays: ' || ad_count_text(t.p) || '. Watched to the end: ' || ad_count_text(t.d)\n           || coalesce(' (' || ad_rate_text(t.p, t.d) || ')', '') || '. Seconds watched on average: ' || ad_seconds_text(t.w, t.p) || '.' else '' end", ''],
  ]],
  ['ad_campaign_report', '20261231000119_ad_reports.sql', [
    ['x.views, x.clicks, x.plays, x.q25, x.q50, x.q75, x.done, x.watched\n               from ad_stats x', 'x.views, x.clicks from ad_stats x'],
    ["'clicks', coalesce(t.clicks, 0))\n        || case when c.spot = 'large' then jsonb_build_object('plays', coalesce(t.plays, 0), 'done', coalesce(t.done, 0)) else '{}'::jsonb end order by d.day)", "'clicks', coalesce(t.clicks, 0)) order by d.day)"],
    ['sum(clicks) clicks, sum(plays) plays, sum(done) done from s group by day)', 'sum(clicks) clicks from s group by day)'],
    ["from s group by state) g), '[]'::jsonb),\n    'video', case when c.spot = 'large' then (select jsonb_build_object('plays', coalesce(sum(plays), 0), 'q25', coalesce(sum(q25), 0),\n        'q50', coalesce(sum(q50), 0), 'q75', coalesce(sum(q75), 0), 'done', coalesce(sum(done), 0), 'watched', coalesce(sum(watched), 0)) from s) end)",
      "from s group by state) g), '[]'::jsonb))"],
  ]],
];
for (const [name, from, swaps] of copies) {
  const was = before(name);
  let now = fnText(m146, name);
  for (const [a, b] of swaps) { ok(`copies: ${name}'s video part is in migration 146`, now.includes(a), a.slice(0, 80)); now = now.replace(a, b); }
  ok(`copies: ${name} is migration ${from}'s, but for the video`, was.file === from && now === was.text, was.file);
}
ok('copies: the old ad_count and admin_ad_save are dropped, so nothing calls them', m146.includes('drop function if exists public.ad_count(bigint, text, text, text, text, text);')
  && m146.includes('drop function if exists public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint, jsonb);'));

// ---- the website: placed and played as the rules say
const large = read('web/src/app/shared/large-ad.ts');
const feed = read('web/src/app/shared/feed-ad.ts');
ok('website: the first ad place is the large one, where inSearchLarge() says', /<tb-large-ad \[ctx\]="ctx\(\)" \/>/.test(feed) && /<tb-large-ad screen="wide" \[ctx\]="ctx\(\)" \/>/.test(feed)
  && large.includes('inSearchLarge(d.settings, d.banners, now, ctx, this.ads.mine())'));
const tag = /<video #player[^>]*>/.exec(large)?.[0] ?? '';
ok('website: it plays muted and inline, loads only when near, never loops', /^<video #player class="vid" muted playsinline preload="none"/.test(tag) && !/\bloop\b/.test(tag)
  && tag.includes('[attr.src]="near() ? v : null"') && large.includes("rootMargin: '300px 0px'"), tag);
ok('website: half on screen, it plays; a person\'s pause holds; less motion or saving data waits for play', large.includes('e.intersectionRatio >= 0.5')
  && large.includes("'(prefers-reduced-motion: reduce)'") && large.includes('saveData') && large.includes('this.held.set(true)'));
ok('website: a phone, or anything under 640 wide, keeps the banner between results', /@container adfirst \(max-width:639\.98px\)\{\.ad-first > \.ad-large\{display:none\}\}/.test(large)
  && /@container adfirst \(min-width:640px\)\{\.ad-first-else\{display:none\}\}/.test(large));
ok('website: nothing counted for a browser asking not to be tracked', large.includes("nav.doNotTrack === '1'") && large.includes('globalPrivacyControl'));
ok('website: its buttons, in words', VIDEO_AD.play === 'Play video' && VIDEO_AD.pause === 'Pause video' && VIDEO_AD.again === 'Watch again' && VIDEO_AD.soundOn === 'Turn the sound on');
const search = read('web/src/app/pages/search.ts'), css = read('web/src/styles.css');
ok('website: the rail beside results from 1,200 px, a skyscraper, then a half page from 1,440', search.includes('<tb-ad-slot spot="rail" screen="desk"')
  && /@media \(min-width:1200px\)\{\s*\.srch-results\.with-rail\{grid-template-columns:minmax\(0,1fr\) 160px\}/.test(css)
  && /@media \(min-width:1440px\)\{\s*\.srch-results\.with-rail\{grid-template-columns:minmax\(0,1fr\) 300px\}/.test(css));
ok("website: staff upload a video with its own action, finance can't", STAFF_ACTIONS['ad-video']?.join() === 'sales');
ok('advertise page: the large place and its video, and what a video needs', ADVERTISE_PAGE.lede?.length > 0 && JSON.stringify(ADVERTISE_PAGE).includes('640 × 360')
  && JSON.stringify(ADVERTISE_PAGE).includes('30 seconds') && JSON.stringify(ADVERTISE_PAGE).includes('Seven spots.'));
ok("the advertiser's report: how we count a video", ADVERTISING_PAGE.how.some((x) => x.includes('sound off') && x.includes('each quarter') && x.includes('ask not to be tracked')));

// ---- the legal copy
const privacy = MARKET_PRIVACY.find(([h]) => h === 'Advertising')[1];
const helpOf = (q) => MARKET_HELP.flatMap(([, , qa]) => qa).find(([x]) => x === q)?.[1] ?? '';
const why = helpOf('Why am I seeing an ad, and how do I report one?'), advertise = helpOf('Can I advertise on Tyrebiter?');
ok('privacy: a video starts with the sound off, waits for play when asked, comes from us, and only totals are counted, never who',
  privacy.includes('a large banner or a short video in the first ad place there') && privacy.includes('A video ad starts with the sound off once half of it is on screen')
  && privacy.includes('reduce motion or save data') && privacy.includes('we count its plays, how far through each got and the seconds watched, as the same kind of totals')
  && privacy.includes('Ads set no cookies, load nothing from anyone else'));
ok('help: the sound and pausing are yours', why.includes('its buttons pause it, play it again and turn the sound on') && why.includes('it waits for you to press play'));
ok('help: what an advertiser can book, and what the report adds', advertise.includes('a large banner (640 × 360), or a video of up to 30 seconds')
  && advertise.includes("a video's plays, how far through people watched and the seconds watched") && VIDEO_LIMITS.secondsMax === 30);
ok('website terms: an ad is an ad, a video too (no change, so no new version)', JSON.stringify(MARKET_WEBSITE_TERMS).includes('Ads on Tyrebiter are marked “Advertisement”'));

console.log(`videoads: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
