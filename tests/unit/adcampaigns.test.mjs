// Ad campaigns (migration 118; register section 66): what a spot shows once campaigns are booked (a spot bought by the
// day or the week is the advertiser's alone; one bought by the thousand views is shared, aimed at the page, picked by
// how far behind it is), the staff side's sums and words, and the database's copies of the same rules, word for word.
// node --experimental-strip-types tests/unit/adcampaigns.test.mjs
import fs from 'fs';
import path from 'path';
import { AD_DEFAULTS, ADVERTISE_PAGE, AD_ASK, adFor, aimedAt, candidates, listingContext, searchContext, weighted } from '../../src/lib/ads.ts';
import {
  AD_BUYS, AD_BUY_KEYS, AIM_CATEGORIES, AIM_SPOTS, AIM_STATES, CAMPAIGN_ERRORS, CAMPAIGN_LIMITS, aimLine, boughtLine, brisbaneToday, campaignDays, campaignGst,
  campaignPrice, campaignProblem, campaignRef, campaignState, clickRate, dayOf, deliveryLine, priceLine, sentence,
} from '../../src/lib/adCampaigns.ts';
import { campaignInput, bannerSave, bannerInput } from '../../src/lib/adminActions.ts';
import { auditTarget } from '../../src/lib/adminWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { ADS_PAGE } from '../../src/lib/staffWords.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const sql = read('supabase/migrations/20261231000118_ad_campaigns.sql');

// ---- what a spot shows ----
const now = Date.parse('2026-12-23T03:00:00Z');
const S = { ...AD_DEFAULTS, placeholder: { ...AD_DEFAULTS.placeholder } };
const imgs = { '300x250': 'a', '728x90': 'b', '970x250': 'c', '300x600': 'd' };
const B = (id, kind, spots, extra = {}) => ({ id, kind, alt: 'x', spots, images: imgs, external: false, starts_at: '2026-12-01T00:00:00Z', ends_at: null, ...extra });
const ours = B(1, 'ours', ['lot', 'search', 'home']);
const day = B(2, 'paid', ['home'], { buy: 'day' });
const boats = B(3, 'paid', ['lot'], { buy: 'views', weight: 900, aim: { cats: ['boats'], states: ['QLD'], min: null, max: null } });
const everywhere = B(4, 'paid', ['lot', 'search'], { buy: 'views', weight: 100, aim: { cats: [], states: [], min: null, max: null } });
const pricey = B(5, 'paid', ['lot'], { buy: 'views', weight: 50, aim: { cats: [], states: [], min: 50000, max: 150000 } });
const before = B(6, 'paid', ['search']);
const all = [ours, day, boats, everywhere, pricey, before];
const qldBoat = { cat: 'boats', state: 'QLD', min: 32000, max: 32000 };

ok('pick: a spot bought by the day is theirs alone', adFor('home', S, all, now)?.banner?.id === 2 && candidates('home', S, all, now).length === 1);
ok('pick: a paid banner from before campaigns still has its spot to itself', candidates('search', S, all, now, qldBoat).map((b) => b.id).join() === '6');
ok('pick: views campaigns aimed at the page, by weight', candidates('lot', S, all, now, qldBoat).map((b) => b.id).join() === '3,4');
ok('pick: one aimed elsewhere never shows (a car page in Victoria)', candidates('lot', S, all, now, { cat: 'cars', state: 'VIC', min: 20000, max: 20000 }).map((b) => b.id).join() === '4');
ok('pick: a page with nothing to say about itself shows only those aimed at every page', candidates('lot', S, all, now).map((b) => b.id).join() === '4');
ok('pick: a price range must meet the page\'s', candidates('lot', S, all, now, { cat: 'cars', state: 'VIC', min: 80000, max: 80000 }).map((b) => b.id).join() === '4,5');
ok('pick: ours when no campaign is aimed at the page', candidates('lot', S, [ours, boats], now, { cat: 'cars' }).map((b) => b.id).join() === '1');
ok('pick: one with no views left to show today (weight 0) is left out', candidates('lot', S, [ours, { ...boats, weight: 0 }], now, qldBoat).map((b) => b.id).join() === '1');
// the weights: 900 and 100, so n chooses where along them it falls
const picks = Array.from({ length: 1000 }, (_, n) => weighted([boats, everywhere], n).id);
const share = picks.filter((id) => id === 3).length / picks.length;
ok('weights: the campaign furthest behind shows most (about 9 in 10)', share > 0.85 && share < 0.95, String(share));
ok('weights: the server, not knowing n, picks the first', adFor('lot', S, all, null, 0, qldBoat)?.banner?.id === 3);
const even = [{ ...boats, weight: 100 }, everywhere];
ok('weights: two spots on one page (n and n + 1) differ when two campaigns are equally behind', weighted(even, 0).id !== weighted(even, 1).id);
ok('aim: none aims at every page', aimedAt(undefined, {}) && aimedAt(null, { cat: 'cars' }));
ok('aim: states read in any case', aimedAt({ cats: [], states: ['QLD'], min: null, max: null }, { state: 'qld' }));
ok('aim: an open-ended page range meets a band', aimedAt({ cats: [], states: [], min: 10000, max: 20000 }, { min: 15000 }) && !aimedAt({ cats: [], states: [], min: 10000, max: 20000 }, { min: 25000 })
  && aimedAt({ cats: [], states: [], min: 10000, max: null }, { max: 12000 }) && !aimedAt({ cats: [], states: [], min: 10000, max: null }, { max: 9000 }));
ok('aim: a broken aim from a stale page can\'t break a spot', aimedAt({}, {}) && !aimedAt({ cats: ['boats'] }, {}));
ok('context: a search is its category, state and price range', JSON.stringify(searchContext({ cat: 'boats', state: 'QLD', min: '10000', max: '' })) === '{"cat":"boats","state":"QLD","min":10000,"max":null}'
  && JSON.stringify(searchContext({})) === '{"cat":null,"state":null,"min":null,"max":null}' && searchContext({ min: 'abc' }).min === null);
ok('context: a listing is its category, state and its price now', JSON.stringify(listingContext({ category: 'cars', state: 'NSW', current_bid: 12500, start_price: 9000 })) === '{"cat":"cars","state":"NSW","min":12500,"max":12500}'
  && listingContext({ category: 'cars', state: null, current_bid: 0, start_price: 9000 }).min === 9000 && listingContext({ category: 'cars', current_bid: 0, start_price: 0 }).min === null);

// ---- the staff side ----
ok('buys: by the day, the week and the thousand views', AD_BUY_KEYS.join() === 'day,week,views' && AD_BUYS.views.rate === 'a thousand views' && /alone/.test(AD_BUYS.day.hint));
ok('ref: a booking number', campaignRef(12) === 'AD-00012' && campaignRef(123456) === 'AD-123456' && sql.includes("select 'AD-' || lpad(p_id::text, 5, '0')"));
ok('days: both counted', campaignDays('2027-01-04', '2027-01-04') === 1 && campaignDays('2027-01-04', '2027-01-17') === 14 && campaignDays('2027-02-27', '2027-03-01') === 3);
ok('days: only real ones', dayOf('2027-02-28') === '2027-02-28' && dayOf('2027-02-30') === null && dayOf('4/1/2027') === null && dayOf(7) === null);
ok('price: each day, each week, each thousand views (the database\'s ad_campaign_price())', campaignPrice({ buy: 'day', rate: 150.5, starts_on: '2027-01-01', ends_on: '2027-01-03', views: null }) === 451.5
  && campaignPrice({ buy: 'week', rate: 400, starts_on: '2027-01-04', ends_on: '2027-01-17', views: null }) === 800
  && campaignPrice({ buy: 'views', rate: 25, starts_on: '2027-01-01', ends_on: '2027-01-31', views: 50000 }) === 1250
  && campaignPrice({ buy: 'views', rate: 12.34, starts_on: '2027-01-01', ends_on: '2027-01-31', views: 55000 }) === 678.7
  && /when 'day' then p_rate \* \(p_ends - p_starts \+ 1\)/.test(sql) && /when 'week' then p_rate \* \(\(p_ends - p_starts \+ 1\) \/ 7\)/.test(sql) && /when 'views' then p_rate \* p_views \/ 1000\.0/.test(sql));
ok('gst: a tenth, to the cent', campaignGst(1250) === 125 && campaignGst(451.5) === 45.15 && campaignGst(678.7) === 67.87);
ok('aim: in words', aimLine({ categories: ['cars', 'boats'], states: ['QLD'], price_min: 10000, price_max: 50000 }) === 'Cars and Boats & marine · Queensland · $10,000 to $50,000'
  && aimLine({ categories: [], states: ['NSW', 'VIC', 'ACT'], price_min: null, price_max: 20000 }) === 'New South Wales, Victoria and Australian Capital Territory · up to $20,000'
  && aimLine({ categories: [], states: [], price_min: 5000, price_max: null }) === 'from $5,000' && aimLine({}) === "Every page it's on");
const row = { buy: 'views', views: 50000, shown: 12340, clicks: 18, rate: 25, price: 1250, spot: 'lot', status: 'booked', starts_on: '2026-12-20', ends_on: '2027-01-18' };
ok('delivery: in words', deliveryLine(row) === '12,340 of 50,000 views (24%) · 18 clicks (0.15%)' && deliveryLine({ buy: 'day', views: null, shown: 1, clicks: 0 }) === '1 view · 0 clicks (0%)'
  && deliveryLine({ buy: 'week', views: null, shown: 0, clicks: 0 }) === '0 views · 0 clicks' && clickRate(0, 0) === '');
ok('price and how it\'s bought, in words', priceLine(row) === '$1,250.00 + GST ($25.00 a thousand views)' && boughtLine(row) === 'By the thousand views, Listing pages');
const st = (c) => campaignState({ ...row, ...c }, now).label;
ok('state: booked, on track, behind, delivered, finished short, paused, cancelled', st({ starts_on: '2027-01-01' }) === 'Booked' && st({ shown: 9000 }) === 'On track' && st({ shown: 3000 }) === 'Behind'
  && st({ shown: 50000 }) === 'Delivered' && st({ starts_on: '2026-11-01', ends_on: '2026-11-30' }) === 'Finished short' && st({ status: 'paused' }) === 'Paused'
  && st({ status: 'cancelled' }) === 'Cancelled' && st({ buy: 'day', views: null }) === 'Running' && st({ buy: 'week', views: null, ends_on: '2026-12-21' }) === 'Finished');
ok('today: Brisbane\'s', brisbaneToday(Date.parse('2026-12-22T14:30:00Z')) === '2026-12-23' && brisbaneToday(Date.parse('2026-12-22T13:59:00Z')) === '2026-12-22');

// ---- the database's refusals, word for word, checked first on the page ----
for (const [k, w] of Object.entries(CAMPAIGN_ERRORS)) {
  const words = typeof w === 'function' ? w('%') : w;
  ok(`refusal ${k}: the database says it word for word`, sql.includes(`'ad_campaign:${words.replace(/'/g, "''")}'`), words);
}
ok('refusals: passed through to staff as sentences', errorWords(`ad_campaign:${CAMPAIGN_ERRORS.taken('AD-00012')}`).text === 'That spot is already booked by the day or week on some of those days (AD-00012).'
  && sentence(CAMPAIGN_ERRORS.name) === 'Give the campaign a name (only staff see it).');
const good = { id: null, name: 'Boats summer', advertiser: 'Bayside Boats', contact: '', spot: 'lot', buy: 'views', starts_on: '2027-01-04', ends_on: '2027-01-31', views: 50000, rate: 25,
  categories: ['boats'], states: ['QLD'], price_min: null, price_max: null, note: '' };
const today = '2026-12-23';
const p = (f, was) => campaignProblem({ ...good, ...f }, today, was);
ok('problem: a good one', p({}) === null);
ok('problem: in the order the database checks', p({ name: 'x' }) === sentence(CAMPAIGN_ERRORS.name) && p({ advertiser: ' ' }) === sentence(CAMPAIGN_ERRORS.advertiser)
  && p({ contact: 'nope' }) === sentence(CAMPAIGN_ERRORS.contact) && p({ spot: 'sidebar' }) === sentence(CAMPAIGN_ERRORS.spot) && p({ buy: 'month' }) === sentence(CAMPAIGN_ERRORS.buy)
  && p({ ends_on: '2027-01-01' }) === sentence(CAMPAIGN_ERRORS.dates) && p({ ends_on: '2028-01-05' }) === sentence(CAMPAIGN_ERRORS.long) && p({ starts_on: '2026-12-22' }) === sentence(CAMPAIGN_ERRORS.past)
  && p({ buy: 'week', categories: [], states: [], views: null, ends_on: '2027-01-30' }) === sentence(CAMPAIGN_ERRORS.week) && p({ buy: 'week', categories: [], states: [], views: null }) === null && p({ views: 50500 }) === sentence(CAMPAIGN_ERRORS.views) && p({ views: 999 }) === sentence(CAMPAIGN_ERRORS.views)
  && p({ rate: 0 }) === sentence(CAMPAIGN_ERRORS.rate) && p({ rate: 10.005 }) === sentence(CAMPAIGN_ERRORS.rate) && p({ categories: ['spaceships'] }) === sentence(CAMPAIGN_ERRORS.cats)
  && p({ states: ['NZ'] }) === sentence(CAMPAIGN_ERRORS.states) && p({ price_min: 50000, price_max: 10000 }) === sentence(CAMPAIGN_ERRORS.price) && p({ price_min: 10.5 }) === sentence(CAMPAIGN_ERRORS.price)
  && p({ buy: 'day', views: null }) === sentence(CAMPAIGN_ERRORS.aimBuy) && p({ spot: 'home' }) === sentence(CAMPAIGN_ERRORS.aimSpot));
const was = { starts_on: '2026-12-20', ends_on: '2027-01-18', spot: 'lot', buy: 'views', banners: 2, shown: 12340 };
ok('problem: a change once it has banners and has started', p({ id: 1, starts_on: '2026-12-20', ends_on: '2027-01-18' }, was) === null
  && p({ id: 1, starts_on: '2026-12-21', ends_on: '2027-01-18' }, was) === sentence(CAMPAIGN_ERRORS.started) && p({ id: 1, spot: 'search', starts_on: '2026-12-20' }, was) === sentence(CAMPAIGN_ERRORS.locked)
  && p({ id: 1, starts_on: '2026-12-20', ends_on: '2026-12-22' }, was) === sentence(CAMPAIGN_ERRORS.ended) && p({ id: 1, starts_on: '2026-12-20', views: 10000 }, was) === sentence(CAMPAIGN_ERRORS.fewer));
ok('limits: the database\'s', CAMPAIGN_LIMITS.viewsMin === 1000 && CAMPAIGN_LIMITS.viewsMax === 10000000 && CAMPAIGN_LIMITS.banners === 3 && /views between 1000 and 10000000 and views % 1000 = 0/.test(sql)
  && /ends_on - starts_on <= 365/.test(sql) && /rate > 0 and rate <= 1000000/.test(sql) && /\) >= 3 then\n\s+raise exception 'ad_campaign:a campaign has three banners at most/.test(sql));
ok('aim: the same spots, states and categories as the database', sql.includes(`select array['${AIM_SPOTS.join("', '")}']`) && sql.includes(`array['${AIM_STATES.join("', '")}']`)
  && [...AIM_CATEGORIES].sort().join() === [...MARKET_CATEGORIES].sort().join() && /any \(selling_categories\(\)\)/.test(sql));

// ---- the database: a spot to one advertiser each day, the public list, who may call what ----
ok('database: day and week bookings never overlap (nor a banner from before campaigns)', /c\.buy in \('day', 'week'\) and c\.status <> 'cancelled'/.test(sql) && /b\.campaign_id is null and b\.active and p_spot = any\(b\.spots\)/.test(sql)
  && /pg_advisory_xact_lock\(hashtext\('ad_spot:' \|\| v_spot\)\)/.test(sql));
ok('database: the site reads banners only through ad_served(); the rows are for staff', /create policy ad_banners_read on public\.ad_banners for select using \(\(select public\.is_admin\(\)\)\);/.test(sql)
  && /'status_page', 'ad_served'\]/.test(sql) && /grant execute on function public\.ad_served\(\) to anon, authenticated, service_role;/.test(sql));
ok('database: never the link, advertiser or price in the public list', (() => { const f = sql.slice(sql.indexOf('create or replace function public.ad_served()'), sql.indexOf('create or replace function public.ad_banner_runs')); return !/advertiser|'link'|rate|'name'/.test(f.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')); })());
ok('database: spread evenly, day by day, through the day', /ceil\(\(l\.views - \(d\.total - d\.today\)\)::numeric \/ \(l\.ends_on - n\.today \+ 1\)\) as today_share/.test(sql)
  && /p\.shown_today < greatest\(ceil\(p\.today_share \* p\.frac\), 1\)/.test(sql) && /p\.last_day or/.test(sql));
ok('database: campaigns are server only, read and changed through functions that check they\'re staff', /revoke all on table public\.ad_campaigns from public, anon, authenticated;/.test(sql)
  && (sql.match(/if not \(select public\.is_admin\(\)\) then raise exception 'not_admin'; end if;/g) || []).length >= 6);
ok('database: staff changes are logged', /create trigger zz_audit_admin after insert or update or delete on public\.ad_campaigns/.test(sql));
ok('database: a banner keeps to its campaign\'s spot and dates', /v_spots := array\[c\.spot\];/.test(sql) && /v_starts := ad_campaign_from\(c\.starts_on\);/.test(sql) && /v_ends := ad_campaign_from\(c\.ends_on \+ 1\);/.test(sql));

// ---- the API's inputs: staff's campaign, and a banner's campaign ----
ok('input: a campaign as staff sent it', JSON.stringify(campaignInput({ campaignId: 7, name: ' Boats ', advertiser: 'Bayside', contact: '', spot: 'lot', buy: 'views', starts: '2027-01-04', ends: '2027-01-31',
  views: '50,000', rate: '$25.50', categories: ['boats', 7], states: 'QLD', priceMin: '', priceMax: 90000, note: '' }))
  === '{"id":7,"name":" Boats ","advertiser":"Bayside","contact":null,"spot":"lot","buy":"views","starts_on":"2027-01-04","ends_on":"2027-01-31","views":50000,"rate":25.5,"categories":["boats"],"states":[],"price_min":null,"price_max":90000,"note":null}',
  JSON.stringify(campaignInput({ campaignId: 7, name: ' Boats ', views: '50,000' })));
ok('input: a banner\'s campaign', bannerSave({ campaignId: 12 }, bannerInput({})).campaign === 12 && bannerSave({ campaignId: '0' }, bannerInput({})).campaign === null && bannerSave({}, bannerInput({})).campaign === null);
ok('admin log: the campaign is what it was about', auditTarget({ campaignId: 12, do: 'pause' }) === 'campaignId:12' && auditTarget({ bannerId: 3, campaignId: 12 }) === 'bannerId:3');

// ---- the words: staff's, the Advertise page's, Privacy and Help ----
ok('staff: campaigns on Admin → Ads', /thousand views/.test(ADS_PAGE.campaigns.note) && ADS_PAGE.campaign.heading('AD-00012', 'Bayside Boats') === 'AD-00012: Bayside Boats'
  && ADS_PAGE.campaign.bannerLine(true, true, 1, 2) === 'On · 1 view · 2 clicks' && /alone/.test(ADS_PAGE.campaigns.note));
ok('advertise: how it\'s bought, by the day, the week or the thousand views', ADVERTISE_PAGE.buys.length === 3 && /aimed/.test(ADVERTISE_PAGE.buys[2][1]) && /Never at the person/.test(ADVERTISE_PAGE.buys[2][1])
  && /three banners/.test(ADVERTISE_PAGE.buysNote) && !/by the week\.?$/i.test(ADVERTISE_PAGE.need[4][1]) && AD_ASK.points.includes('By the day, the week or the thousand views'));
ok('advertise: the new website shows how it\'s bought', /w\.buysTitle/.test(read('web/src/app/pages/advertise.ts')) && /@for \(b of w\.buys/.test(read('web/src/app/pages/advertise.ts')));
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('privacy: ads are aimed at the page, never the person; totals only', /Advertising/.test(Object.keys(privacy).join()) && /never at you/.test(privacy.Advertising) && /totals/.test(privacy.Advertising)
  && /cookies/.test(privacy.Advertising));
const help = MARKET_HELP.flatMap(([, , qs]) => qs);
const ask = help.find(([q]) => q === 'Can I advertise on Tyrebiter?');
ok('help: can I advertise on Tyrebiter?', !!ask && /by the day/.test(ask[1]) && /thousand views/.test(ask[1]) && /Advertisement/.test(ask[1]));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
