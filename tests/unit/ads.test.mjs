// Our ad spots: the sizes each takes, which banner a spot shows, the checks, links, settings, image sizes and GIF
// clean-up, the pages that never carry an ad, and the database's copies of the same rules (migration 43).
// node --experimental-strip-types tests/unit/ads.test.mjs
import fs from 'fs';
import path from 'path';
import { AD_SPOTS, AD_SPOT_KEYS, AD_SIZES, AD_CHECKS, AD_CHECK_KEYS, AD_IMAGE_MAX, AD_LABEL, NEVER_RUN, AD_DEFAULTS, sizesFor, boxFor, fitsSize, sizeText,
  adSettings, cleanAdSettings, candidates, adFor, adLinkOk, withUtm, bannerProblem, adError, brisbaneStart, brisbaneEnd, brisbaneDate, bannerStatus,
  adFreePath, imageInfo, stripGif, isSpot, isSize, AD_NATIVE_CHECKS, AD_NATIVE_CHECK_KEYS, NATIVE_MAX, NATIVE_MIN, NATIVE_SIZE, NATIVE_LOGO, nativeCopy, nativeProblem,
  nativeAlt, isNative, checksFor, ADVERTISE_PAGE, AD_SPOT_MAPS } from '../../src/lib/ads.ts';
import { AD_SPOT_WHERE, AIM_SPOTS, sizeName } from '../../src/lib/adCampaigns.ts';
import { bannerInput, bannerSave } from '../../src/lib/adminActions.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const sql = read('supabase/migrations/20261206000043_ads.sql');
// a native ad's rules (migration 120: native ads among the listings), and the spots and their sizes as they are now
// (migration 146: the large banner or video in search results, and the skyscraper beside them)
const m120 = read('supabase/migrations/20261231000120_native_ads.sql');
const m146 = read('supabase/migrations/20261231000146_video_ads.sql');

// ---- the database keeps the same rules ----
for (const s of AD_SPOT_KEYS) {
  const m = new RegExp(`when '${s}' then array\\[([^\\]]+)\\]`).exec(m146);
  const dbSizes = m ? m[1].split(',').map((x) => x.trim().replace(/'/g, '')).sort() : [];
  ok(`database: ${s} takes the same sizes`, JSON.stringify(dbSizes) === JSON.stringify(sizesFor([s]).slice().sort()), JSON.stringify(dbSizes));
}
ok('database: the same seven spots (migration 146)', m146.includes(`select array['${AD_SPOT_KEYS.join("', '")}']`) && AD_SPOT_KEYS.join() === 'home,search,rail,lot,watch,native,large'
  && m146.includes(`spots <@ array['${AD_SPOT_KEYS.join("', '")}']`) && m146.includes(`spot = any (array['${AD_SPOT_KEYS.join("', '")}'])`)
  && m146.includes(`spot in ('${AD_SPOT_KEYS.join("', '")}')`));
ok('database: the same checks, in the same order', sql.includes(`select array['${AD_CHECK_KEYS.join("', '")}']`), AD_CHECK_KEYS.join());
ok('database: images are 300 KB at most, in the public ad-banners bucket', /'ad-banners', 'ad-banners', true, 307200/.test(sql) && AD_IMAGE_MAX === 307200);
ok('database (migration 43): anyone read only banners that are running, staff the rest (since migration 118 the site reads them through ad_served(): adcampaigns.test.mjs)', /using \(\(active and starts_at <= now\(\) and \(ends_at is null or ends_at > now\(\)\)\) or \(select public\.is_admin\(\)\)\)/.test(sql));
ok('database: the link, advertiser and deal are for staff only', /create policy ad_banner_private_read on public\.ad_banner_private for select using \(\(select public\.is_admin\(\)\)\)/.test(sql));
ok('database: the settings are public (the site reads them)', /'business', 'app', 'ads'\)\)/.test(sql));
ok('database: counting is for the server only', /revoke execute on function public\.ad_count\(bigint, text, text\) from public, anon, authenticated;/.test(sql)
  && /grant execute on function public\.ad_count\(bigint, text, text\) to service_role;/.test(sql));
ok('database: staff changes are logged', /'ad_banners', 'id'\), \('ad_banner_private', 'banner_id'\)/.test(sql) && /zz_audit_admin/.test(sql));

// ---- spots and sizes ----
ok('sizes: the reference site\'s display sizes (with its in-search banner and skyscraper), then its native ad\'s picture and logo',
  JSON.stringify(Object.keys(AD_SIZES)) === '["970x250","728x90","640x360","300x250","300x600","160x600","702x367","200x200"]'
  && AD_SIZES['300x600'].h === 600 && AD_SIZES['160x600'].w === 160 && AD_SIZES['640x360'].h === 360 && AD_SIZES['702x367'].w === 702 && AD_SIZES['702x367'].h === 367 && AD_SIZES['200x200'].w === 200);
ok('sizes: what a banner for the home page and the rail needs, biggest first', JSON.stringify(sizesFor(['rail', 'home'])) === '["970x250","728x90","300x250","300x600","160x600"]');
ok('sizes: in-feed, truck pages and the watchlist take a leaderboard and a box', ['search', 'lot', 'watch'].every((s) => JSON.stringify(sizesFor([s])) === '["728x90","300x250"]'));
ok('fit: a phone gets the box, a tablet the leaderboard, a wide screen the billboard', boxFor('home', 340) === '300x250' && boxFor('home', 727) === '300x250'
  && boxFor('home', 728) === '728x90' && boxFor('home', 969) === '728x90' && boxFor('home', 970) === '970x250' && boxFor('home', 0) === '300x250');
ok('fit: the rail is the skyscraper where it\'s narrower, the half page from 300 (migration 146)', boxFor('rail', 0) === '160x600' && boxFor('rail', 299) === '160x600'
  && boxFor('rail', 300) === '300x600' && boxFor('rail', 2000) === '300x600');
ok('fit: a truck page never gets a billboard', boxFor('lot', 2000) === '728x90');
ok('images: exactly the size, or exactly twice it', fitsSize('970x250', 970, 250) && fitsSize('970x250', 1940, 500) && !fitsSize('970x250', 1455, 375) && !fitsSize('300x250', 300, 251) && !fitsSize('728x90', 728, 728));
ok('words: sizes as people write them', sizeText('728x90') === '728 × 90');
ok('kinds', isSpot('rail') && !isSpot('sidebar') && isSize('300x250') && !isSize('320x50'));
ok('labels: an ad says so; ours say they are ours; the empty card says what it is', AD_LABEL.paid === 'Advertisement' && AD_LABEL.ours === 'From Tyrebiter' && AD_LABEL.ask === 'Ad space');
ok('spots: in the marketplace\'s words (listings, never trucks)', Object.values(AD_SPOTS).every((s) => !/truck/i.test(s.label + s.where)) && AD_SPOTS.lot.label === 'Listing pages');
ok('never run: tobacco and vaping (the law), gambling and competitors (our choice)', /Tobacco, e-cigarettes and vapes/.test(NEVER_RUN.join()) && /Gambling/.test(NEVER_RUN.join()) && /Other marketplaces, classifieds and auction sites/.test(NEVER_RUN.join()));
ok('checks: six, each a full sentence', AD_CHECKS.length === 6 && AD_CHECKS.every(([, t]) => t.length > 30 && /\.$/.test(t)) && /comparison rate/.test(AD_CHECKS.map(([, t]) => t).join()));

// ---- settings ----
ok('settings: the defaults (the card on the home page, the rail and truck pages; not in results or watchlists)', JSON.stringify(adSettings(null)) === JSON.stringify(AD_DEFAULTS)
  && AD_DEFAULTS.placeholder.home && AD_DEFAULTS.placeholder.rail && AD_DEFAULTS.placeholder.lot && !AD_DEFAULTS.placeholder.search && !AD_DEFAULTS.placeholder.watch);
ok('settings: what is stored wins, the defaults fill gaps, junk is ignored', (() => { const s = adSettings({ spots: { lot: false, bogus: true }, placeholder: { home: 'yes' }, contact: ' ads@supertrucker.com.au ' });
  return s.spots.lot === false && s.spots.home === true && s.placeholder.home === true && !('bogus' in s.spots) && s.contact === 'ads@supertrucker.com.au'; })());
ok('settings: a bad email is dropped', adSettings({ contact: 'not an email' }).contact === '');
ok('save: refused with an unknown spot, a non-yes/no value or a bad email', 'error' in cleanAdSettings({ spots: { side: true }, placeholder: {} })
  && 'error' in cleanAdSettings({ spots: { home: 'on' }, placeholder: {} }) && 'error' in cleanAdSettings({ spots: {}, placeholder: {}, contact: 'x@' }) && 'error' in cleanAdSettings(null));
ok('save: a good one passes, cleaned', (() => { const c = cleanAdSettings({ spots: { home: false }, placeholder: { lot: false }, contact: '' }); return 'value' in c && c.value.spots.home === false && c.value.placeholder.lot === false && c.value.spots.rail === true; })());

// ---- which banner a spot shows ----
const now = Date.parse('2026-12-10T02:00:00Z');
const img = { '970x250': 'banners/a.png', '728x90': 'banners/b.png', '300x250': 'banners/c.png', '300x600': 'banners/d.png' };
const B = (id, kind, spots, extra = {}) => ({ id, kind, alt: 'An ad', spots, images: img, external: true, starts_at: '2026-12-01T00:00:00Z', ends_at: null, ...extra });
const S = adSettings(null);
const paid = B(1, 'paid', ['home', 'lot']), ours = B(2, 'ours', ['home', 'search']), paid2 = B(3, 'paid', ['home']);
ok('pick: a paid ad comes first', adFor('home', S, [ours, paid], now)?.banner?.id === 1);
ok('pick: ours where no paid ad runs', adFor('search', S, [ours, paid], now)?.banner?.id === 2);
ok('pick: the "Ad space" card where nothing runs and it is ticked', adFor('rail', S, [ours, paid], now)?.show === 'ask');
ok('pick: nothing where nothing runs and the card is off', adFor('watch', S, [ours, paid], now) === null);
ok('pick: nothing at all when the spot is off', adFor('home', { ...S, spots: { ...S.spots, home: false } }, [paid], now) === null);
ok('pick: several paid ads take turns', adFor('home', S, [paid, paid2], now, 0)?.banner?.id === 1 && adFor('home', S, [paid, paid2], now, 1)?.banner?.id === 3 && adFor('home', S, [paid, paid2], now, -1)?.banner?.id === 3);
ok('pick: finished and future bookings are left out (a cached page can outlive one)', adFor('home', S, [B(4, 'paid', ['home'], { ends_at: '2026-12-09T00:00:00Z' })], now)?.show === 'ask'
  && adFor('home', S, [B(5, 'paid', ['home'], { starts_at: '2026-12-11T00:00:00Z' })], now)?.show === 'ask');
ok('pick: before the browser knows the time, nothing is left out (the server and the browser agree)', adFor('home', S, [B(4, 'paid', ['home'], { ends_at: '2026-12-09T00:00:00Z' })], null)?.banner?.id === 4);
ok('pick: a banner missing a size its spot needs is never shown', candidates('home', S, [B(6, 'paid', ['home'], { images: { '728x90': 'x', '300x250': 'y' } })], now).length === 0);

// ---- links ----
for (const good of ['/sell', '/', '/auctions?cat=trucks&type=tipper', 'https://dealer.com.au/offer?x=1#top']) ok(`link ok: ${good}`, adLinkOk(good));
for (const bad of ['//evil.example/x', '/\\evil.example', 'http://dealer.com.au', 'javascript:alert(1)', 'https://deal er.com.au', '', '/a b', 'https://x.com/<script>', 'https://x.com\\y', 'x'.repeat(501), 'mailto:a@b.c'])
  ok(`link refused: ${bad.slice(0, 30)}`, !adLinkOk(bad));
// the database's ad_link_ok() has the same rule (the DB test runs these too)
ok('link: the database rule is the same expression', sql.includes(`p_link ~ '^(https://[^[:space:]<>"\\\\]+|/([^/\\\\[:space:]<>"][^[:space:]<>"\\\\]*)?)$'`));
ok('utm: an advertiser sees the visit came from us, and which spot', withUtm('https://dealer.com.au/offer?x=1', 'lot') === 'https://dealer.com.au/offer?x=1&utm_source=tyrebiter&utm_medium=display&utm_campaign=lot');
ok('utm: their own tags are kept; our pages are left alone', withUtm('https://d.com.au/?utm_source=x', 'home') === 'https://d.com.au/?utm_source=x' && withUtm('/sell', 'home') === '/sell');

// ---- saving a banner ----
const good = { kind: 'paid', name: 'Dealer Dec', advertiser: 'Dealer Pty Ltd', link: 'https://dealer.com.au', alt: 'New tippers in stock', spots: ['home'],
  images: { '970x250': 'banners/0b0e8f0e-1111-4222-8333-944455556666.png', '728x90': 'banners/0b0e8f0e-1111-4222-8333-944455556667.jpg', '300x250': 'banners/0b0e8f0e-1111-4222-8333-944455556668.webp' },
  starts: '2026-12-10', ends: '2026-12-24', active: true, checks: AD_CHECK_KEYS };
ok('banner: a complete one passes', bannerProblem(good) === null, bannerProblem(good));
ok('banner: a paid ad names its advertiser', /advertiser/.test(bannerProblem({ ...good, advertiser: ' ' }) || ''));
ok('banner: ours needs no advertiser', bannerProblem({ ...good, kind: 'ours', advertiser: '' }) === null);
ok('banner: every size its spots need', /970 × 250/.test(bannerProblem({ ...good, images: { ...good.images, '970x250': '' } }) || '') && /300 × 600/.test(bannerProblem({ ...good, spots: ['home', 'rail'] }) || ''));
ok('banner: only our own uploads', /Add the/.test(bannerProblem({ ...good, images: { ...good.images, '728x90': 'https://elsewhere.com/x.png' } }) || ''));
ok('banner: it runs only once every check is made; it can be saved switched off', /every check/.test(bannerProblem({ ...good, checks: AD_CHECK_KEYS.slice(1) }) || '') && bannerProblem({ ...good, checks: [], active: false }) === null);
ok('banner: dates the right way round, words for screen readers, a spot', /end date/.test(bannerProblem({ ...good, ends: '2026-12-01' }) || '') && /screen readers/.test(bannerProblem({ ...good, alt: 'x' }) || '')
  && /spot/.test(bannerProblem({ ...good, spots: [] }) || '') && /spot/.test(bannerProblem({ ...good, spots: ['home', 'sidebar'] }) || ''));
ok('errors: the database\'s answers in plain words', /every check/.test(adError('ERROR: ad_checks') || '') && /image/.test(adError('ad_image:970x250') || '') && adError('something else') === null);
ok('dates: a day in Brisbane starts at midnight and ends a second before the next', brisbaneStart('2026-12-10') === '2026-12-10T00:00:00+10:00' && brisbaneEnd('2026-12-24') === '2026-12-24T23:59:59+10:00'
  && brisbaneStart('10/12/2026') === null && brisbaneDate('2026-12-09T15:30:00Z') === '2026-12-10' && brisbaneDate(null) === '');
ok('status: in words', bannerStatus({ active: true, starts_at: '2026-12-01T00:00:00Z', ends_at: null, checked: true }, now) === 'Running'
  && bannerStatus({ active: true, starts_at: '2026-12-20T00:00:00Z', ends_at: null, checked: true }, now) === 'Booked'
  && bannerStatus({ active: true, starts_at: '2026-11-01T00:00:00Z', ends_at: '2026-12-01T00:00:00Z', checked: true }, now) === 'Finished'
  && bannerStatus({ active: false, starts_at: '2026-11-01T00:00:00Z', ends_at: null, checked: true }, now) === 'Stopped'
  && bannerStatus({ active: false, starts_at: '2026-11-01T00:00:00Z', ends_at: null, checked: false }, now) === 'Off (checks not made)');

// ---- pages that never carry an ad ----
for (const p of ['/live/weekly-1', '/join', '/signin', '/account', '/account/creator', '/admin', '/admin/ads', '/sell', '/sell/dashboard', '/seller-agreement', '/offers/9', '/handover/x', '/c/dave', '/terms', '/privacy', '/finance', '/advertise'])
  ok(`no ads: ${p}`, adFreePath(p));
for (const p of ['/', '/auctions', '/lot/10432', '/watchlist', '/sales/weekly-2026-12-07', '/for-sale/trucks', '/makes/isuzu', '/calendar', '/compare', '/selling-tips'])
  ok(`ads allowed: ${p}`, !adFreePath(p));
// and no spot is placed on them: AdSlot appears only where it should
const uses = (dir) => {
  const out = [];
  const walk = (d) => { for (const f of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name) && /AdSlot|withFeedAds/.test(read(p))) out.push(p); } };
  walk(dir);
  return out;
};
ok('placed: never in the live room, joining, accounts, staff pages, selling, offers or payments', ['src/app/live', 'src/app/join', 'src/app/account', 'src/app/admin', 'src/app/sell', 'src/app/offers', 'src/app/signin', 'src/app/seller-agreement', 'src/app/finance', 'src/app/insurance']
  .every((d) => !fs.existsSync(path.join(root, d)) || uses(d).length === 0), ['src/app/live', 'src/app/admin', 'src/app/account'].map(uses).flat().join());
ok('placed: the home page billboard (its spacing goes with it, so an empty spot leaves no gap)', /<div className="wrap"><AdSlot spot="home" className="ad-band" \/><\/div>/.test(read('src/app/page.tsx')));
ok('placed: between search results and beside them on wide screens', /withFeedAds\(data\.lots\.map/.test(read('src/app/auctions/AuctionsClient.tsx')) && /<AdSlot spot="rail" only="xwide" \/>/.test(read('src/app/auctions/AuctionsClient.tsx')));
ok('placed: in the weekly auction, category and make pages too', ['src/app/sales/[slug]/page.tsx', 'src/app/for-sale/ForSale.tsx', 'src/app/makes/MakePage.tsx'].every((p) => /withFeedAds\(/.test(read(p))));
ok('placed: a truck page, under its questions in the main column, never in a preview or the bid box', /\{!preview && <AdSlot spot="lot" \/>\}\n\s+<\/div>\n\n\s+<aside className="bidcard"/.test(read('src/components/LotView.tsx')));
ok('placed: the watchlist, under the trucks', /<WatchBoard[^\n]+\n[^\n]+\n\s+<AdSlot spot="watch" \/>/.test(read('src/app/watchlist/page.tsx')));
ok('feed: after the 3rd on a phone, the 6th wider, and again after the 18th', (() => { const f = read('src/components/ads/feed.tsx'); return /i === 2 && items\.length > 3\) out\.push\(<AdSlot key="ad-feed-phone" spot="search" only="phone"/.test(f)
  && /i === 5 && items\.length > 6\) out\.push\(<AdSlot key="ad-feed-wide" spot="search" only="wide"/.test(f) && /i === 17 && items\.length > 18\)/.test(f); })());
ok('no outside scripts: the content rules are unchanged (no ad network hosts)', !/googlesyndication|doubleclick|adservice|adsbygoogle/.test(read('next.config.ts')) && !/adsbygoogle|googlesyndication/.test(read('src/components/ads/AdSlot.tsx')));
ok('clicks go through our own counter, as sponsored links', /href=\{`\/go\/ad\/\$\{banner\.id\}\?s=\$\{spot\}`\}/.test(read('src/components/ads/AdSlot.tsx')) && /rel=\{banner\.external \? "sponsored noopener" : "sponsored"\}/.test(read('src/components/ads/AdSlot.tsx')));

// ---- banner images ----
const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : Array.isArray(p) ? p : [p])));
const le16 = (n) => [n & 255, n >> 8], be16 = (n) => [n >> 8, n & 255], be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], le24 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const png = bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', be32(1940), be32(500), [8, 6, 0, 0, 0]);
ok('image: a PNG and its size', JSON.stringify(imageInfo(png)) === '{"kind":"png","width":1940,"height":500}');
const gifHead = bytes('GIF89a', le16(300), le16(250), [0x80, 0, 0], [0, 0, 0, 255, 255, 255]);
ok('image: a GIF and its size', JSON.stringify(imageInfo(gifHead)) === '{"kind":"gif","width":300,"height":250}');
const jpeg = bytes([0xff, 0xd8], [0xff, 0xe0], be16(16), 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xe1], be16(8), 'Exif', [0, 0], [0xff, 0xc0], be16(17), [8], be16(90), be16(728), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1], [0xff, 0xd9]);
ok('image: a JPEG and its size (after its other segments)', JSON.stringify(imageInfo(jpeg)) === '{"kind":"jpeg","width":728,"height":90}', JSON.stringify(imageInfo(jpeg)));
const riff = (fourcc, body) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', fourcc, [body.length, 0, 0, 0], body);
ok('image: a WebP (extended) and its size', JSON.stringify(imageInfo(riff('VP8X', [0x10, 0, 0, 0, ...le24(599), ...le24(1199)]))) === '{"kind":"webp","width":600,"height":1200}');
ok('image: a WebP (lossy) and its size', JSON.stringify(imageInfo(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(300), ...le16(250), 0, 0]))) === '{"kind":"webp","width":300,"height":250}');
const v = (728 - 1) | ((90 - 1) << 14);
ok('image: a WebP (lossless) and its size', JSON.stringify(imageInfo(riff('VP8L', [0x2f, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255, 0, 0]))) === '{"kind":"webp","width":728,"height":90}');
ok('image: anything else is refused', imageInfo(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')) === null && imageInfo(bytes('%PDF-1.7')) === null && imageInfo(new Uint8Array(0)) === null);

// a GIF keeps what draws it (colours, frames, timing, looping) and loses comments and other applications' data
const comment = bytes([0x21, 0xfe, 5], 'hello', [0]);
const xmp = bytes([0x21, 0xff, 11], 'XMP DataXMP', [3], 'abc', [0]);
const loop = bytes([0x21, 0xff, 11], 'NETSCAPE2.0', [3, 1, 0, 0, 0]);
const gce = bytes([0x21, 0xf9, 4, 0, 10, 0, 0, 0]);
const frame = bytes([0x2c], le16(0), le16(0), le16(300), le16(250), [0], [2], [2, 0x4c, 0x01, 0]);
const gif = bytes(Array.from(gifHead), Array.from(comment), Array.from(xmp), Array.from(loop), Array.from(gce), Array.from(frame), [0x3b]);
const clean = stripGif(gif);
const want = bytes(Array.from(gifHead), Array.from(loop), Array.from(gce), Array.from(frame), [0x3b]);
ok('gif: comments and XMP go; colours, looping, timing and the frame stay', clean && clean.length === want.length && clean.every((b, i) => b === want[i]), clean ? clean.length + ' vs ' + want.length : 'null');
ok('gif: a cut-off file is refused rather than published', stripGif(gif.subarray(0, gif.length - 1)) === null && stripGif(gif.subarray(0, 20)) === null && stripGif(png) === null);

// ---- native ads among the listings (migration 120; register section 68), the way the reference site's are ----
ok('native: the reference site\'s limits on its words (headline 30, line 90, button 25, name 25)', NATIVE_MAX.headline === 30 && NATIVE_MAX.body === 90 && NATIVE_MAX.cta === 25 && NATIVE_MAX.name === 25);
ok('native: its picture and logo are the reference site\'s sizes, its views counted at the picture\'s', NATIVE_SIZE === '702x367' && NATIVE_LOGO === '200x200'
  && JSON.stringify(sizesFor(['native'])) === '["702x367","200x200"]' && boxFor('native', 300) === '702x367' && boxFor('native', 2000) === '702x367'
  && fitsSize('702x367', 1404, 734) && !fitsSize('702x367', 1200, 627));
ok('native: a sixth spot, among the listings, labelled', AD_SPOTS.native.label === 'Native ad in search results' && /\u201cAdvertisement\u201d/.test(AD_SPOTS.native.where)
  && !/truck/i.test(AD_SPOTS.native.where) && AD_SPOT_MAPS.native.filter((b) => b[4] === 'ad').length === 1);
ok('native: never the "Ad space" card among the listings', AD_DEFAULTS.spots.native === true && AD_DEFAULTS.placeholder.native === false
  && adFor('native', { ...S, placeholder: { ...S.placeholder, native: true } }, [], now) === null);
const copy = { headline: ' Summer  sale on\nboats ', body: 'Trailer boats ready to tow away.', cta: 'Get a quote', name: 'Bayside Boats' };
ok('native: its words tidied to one line', JSON.stringify(nativeCopy(copy)) === '{"headline":"Summer sale on boats","body":"Trailer boats ready to tow away.","cta":"Get a quote","name":"Bayside Boats"}'
  && nativeCopy('x') === null && nativeCopy(null) === null && JSON.stringify(nativeCopy({ headline: 7 })) === '{"headline":"","body":"","cta":"","name":""}');
const car = '\u{1F697}';
ok('native: lengths counted in characters as people count them', nativeProblem(nativeCopy({ headline: car.repeat(30), body: car.repeat(90), cta: car.repeat(25), name: car.repeat(25) })) === null
  && /headline/.test(nativeProblem(nativeCopy({ ...copy, headline: car.repeat(31) })) || ''));
ok('native: each part refused in words', /headline/.test(nativeProblem(nativeCopy({ ...copy, headline: 'x'.repeat(31) })) || '') && /line of words/.test(nativeProblem(nativeCopy({ ...copy, body: 'ok' })) || '')
  && /button/.test(nativeProblem(nativeCopy({ ...copy, cta: 'x'.repeat(26) })) || '') && /name the native ad shows/.test(nativeProblem(nativeCopy({ ...copy, name: 'B' })) || '')
  && /headline/.test(nativeProblem(null) || ''));
ok('native: what it says is its headline and its line', nativeAlt(nativeCopy(copy)) === 'Summer sale on boats: Trailer boats ready to tow away.');
ok('native: its own check as well as every banner\'s', AD_NATIVE_CHECK_KEYS.join() === 'native' && /no words on it/.test(AD_NATIVE_CHECKS[0][1]) && /capitals/.test(AD_NATIVE_CHECKS[0][1])
  && checksFor(['native']).join() === [...AD_CHECK_KEYS, 'native'].join() && checksFor(['search']).join() === AD_CHECK_KEYS.join() && isNative(['native']) && !isNative(['search']));
ok('native: a listing look is fine, passing it off as a listing never is', /passes it off as one of our listings/.test(AD_CHECKS[0][1]) && NEVER_RUN.includes('Anything misleading, or passed off as one of our listings'));
const nimg = { '702x367': 'banners/0b0e8f0e-1111-4222-8333-944455556670.jpg', '200x200': 'banners/0b0e8f0e-1111-4222-8333-944455556671.png' };
const nat = { ...good, spots: ['native'], images: nimg, alt: '', native: nativeCopy(copy), checks: [...AD_CHECK_KEYS, 'native'] };
ok('native: a complete one passes (no words for screen readers needed: its own say it)', bannerProblem(nat) === null, bannerProblem(nat));
ok('native: on its own, with its words, picture and logo, and its own check', /on its own/.test(bannerProblem({ ...nat, spots: ['native', 'search'] }) || '')
  && /headline/.test(bannerProblem({ ...nat, native: null }) || '') && /702 × 367/.test(bannerProblem({ ...nat, images: { '200x200': nimg['200x200'] } }) || '')
  && /200 × 200/.test(bannerProblem({ ...nat, images: { '702x367': nimg['702x367'] } }) || '') && /every check/.test(bannerProblem({ ...nat, checks: AD_CHECK_KEYS }) || ''));
const sent = { ...nat, native: copy, alt: 'ignored', campaignId: 12 };
const saved = bannerSave(sent, bannerInput(sent));
ok('native: saved with its tidied words, what it says made from them', saved.alt === 'Summer sale on boats: Trailer boats ready to tow away.' && saved.native?.headline === 'Summer sale on boats' && saved.campaign === 12);
ok('native: a banner carries no words of a native ad', bannerSave({ ...good, native: copy }, bannerInput({ ...good, native: copy })).native === null);
const N = (id, extra = {}) => ({ id, kind: 'paid', alt: 'Boats: sale', spots: ['native'], images: nimg, external: true, starts_at: '2026-12-01T00:00:00Z', ends_at: null,
  buy: 'views', weight: 100, aim: { cats: ['boats'], states: [], min: null, max: null }, native: nativeCopy(copy), ...extra });
ok('native: shown on a search it is aimed at, never on one it is not', adFor('native', S, [N(20)], now, 0, { cat: 'boats' })?.banner?.id === 20 && adFor('native', S, [N(20)], now, 0, { cat: 'cars' }) === null);
ok('native: never without its words or its logo', adFor('native', S, [N(21, { native: null })], now, 0, { cat: 'boats' }) === null
  && adFor('native', S, [N(22, { images: { '702x367': 'banners/x.jpg' } })], now, 0, { cat: 'boats' }) === null);
ok('native: ours where no paid one is aimed', adFor('native', S, [N(23, { kind: 'ours', buy: undefined, weight: undefined, aim: undefined })], now, 0, { cat: 'cars' })?.banner?.id === 23);
ok('native: its clicks tagged as native for the advertiser', withUtm('https://dealer.com.au/offer', 'native') === 'https://dealer.com.au/offer?utm_source=tyrebiter&utm_medium=native&utm_campaign=native');
ok('native: the database\'s limits, check and words are the same', /char_length\(v_h\) < 3 or char_length\(v_h\) > 30/.test(m120) && /char_length\(v_b\) < 3 or char_length\(v_b\) > 90/.test(m120)
  && /char_length\(v_c\) < 2 or char_length\(v_c\) > 25/.test(m120) && /char_length\(v_n\) < 2 or char_length\(v_n\) > 25/.test(m120)
  && NATIVE_MIN.headline === 3 && NATIVE_MIN.body === 3 && NATIVE_MIN.cta === 2 && NATIVE_MIN.name === 2
  && m120.includes(`select array['${AD_NATIVE_CHECK_KEYS.join("', '")}']`) && m146.includes(`select array['${AIM_SPOTS.join("', '")}']`)
  && m120.includes(`when 'native' then '${AD_SPOT_WHERE.native}'`) && m120.includes(`when '702x367' then '${sizeName('702x367')}'`) && m120.includes(`when '200x200' then '${sizeName('200x200')}'`));
ok('native: bought by the thousand views, as the reference site sells its own', /if v_spot = 'native' and v_buy <> 'views' then raise exception 'ad_campaign:a native ad is bought by the thousand views'/.test(m120)
  && /check \(spot <> 'native' or buy = 'views'\)/.test(m120) && /A native ad, and a large banner or video, among the listings are always bought this way/.test(ADVERTISE_PAGE.buys[2][1]));
ok('native: the advertise page says seven spots and what a native ad needs', ADVERTISE_PAGE.spots === 'Seven spots.' && ADVERTISE_PAGE.need.some(([h, t]) => h === 'For a native ad:' && /702 × 367/.test(t) && /200 × 200/.test(t)));
ok('placed: one native ad a page, after the 7th listing in search results and the 12th on category pages', (() => { const f = read('web/src/app/shared/feed-ad.ts');
  return /@if \(i\(\) === 6 && count\(\) > 7\) \{ <tb-native-ad \[ctx\]="ctx\(\)" \/> \}/.test(f) && /@if \(i\(\) === 11 && count\(\) > 12\) \{ <tb-native-ad \[ctx\]="ctx\(\)" \/> \}/.test(f); })());

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
