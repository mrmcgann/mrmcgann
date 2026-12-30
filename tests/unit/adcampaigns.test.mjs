// Ad campaigns (migration 118; register section 66): what a spot shows once campaigns are booked (a spot bought by the
// day or the week is the advertiser's alone; one bought by the thousand views is shared, aimed at the page, picked by
// how far behind it is), the staff side's sums and words, and the database's copies of the same rules, word for word;
// and the advertiser's own reports (migration 119; register section 67).
// node --experimental-strip-types tests/unit/adcampaigns.test.mjs
import fs from 'fs';
import { asRenamed } from '../../scripts/renamed.mjs';
import path from 'path';
import { AD_DEFAULTS, ADVERTISE_PAGE, AD_ASK, AD_SIZES, AD_SPOT_KEYS, adFor, adHref, adSeenBody, aimedAt, candidates, listingContext, searchContext, weighted, withUtm } from '../../src/lib/ads.ts';
import {
  AD_BUYS, AD_BUY_KEYS, AIM_CATEGORIES, AIM_SPOTS, AIM_STATES, CAMPAIGN_ERRORS, CAMPAIGN_LIMITS, aimLine, boughtLine, brisbaneToday, campaignDays, campaignGst,
  campaignPrice, campaignProblem, campaignRef, campaignState, clickRate, dayOf, deliveryLine, priceLine, sentence,
  ADVERTISING_PAGE, AD_SPOT_WHERE, PACE, REPORT_WORDS, clicksLine, myCampaignNote, pageCategory, pageState, reportDay, reportRows, reportWhen, sizeName,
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
// the advertiser's own reports (migration 119), with its refusal
const m119 = read('supabase/migrations/20261231000119_ad_reports.sql');
// migration 120: native ads, a sixth spot (the campaign's refusals, the spots it can be aimed in and the report's words for it)
const m120 = read('supabase/migrations/20261231000120_native_ads.sql');
// migration 146: the large banner or video in search results, a seventh spot (its refusal, the spots it can be aimed in, the words for it and its size)
const m146 = read('supabase/migrations/20261231000146_video_ads.sql');
// migration 149: Dealer Ads' refusals
const m149 = asRenamed(read('supabase/migrations/20261231000149_deal_booster.sql'));
const fnOf = (src, name) => { const i = src.indexOf(`function public.${name}(`); return i < 0 ? '' : src.slice(i, src.indexOf('\n$$;', i) > 0 && src.indexOf('\n$$;', i) < (src.indexOf('end $$;', i) < 0 ? Infinity : src.indexOf('end $$;', i)) ? src.indexOf('\n$$;', i) : src.indexOf('end $$;', i)); };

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
// (and since migration 149 the postcode a search is near, for Dealer Ads: dealerads.test.mjs)
ok('context: a search is its category, state and price range', JSON.stringify(searchContext({ cat: 'boats', state: 'QLD', min: '10000', max: '' })) === '{"cat":"boats","state":"QLD","min":10000,"max":null,"pc":null}'
  && JSON.stringify(searchContext({})) === '{"cat":null,"state":null,"min":null,"max":null,"pc":null}' && searchContext({ min: 'abc' }).min === null);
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
  ok(`refusal ${k}: the database says it word for word`, (sql + m119 + m120 + m146 + m149).includes(`'ad_campaign:${words.replace(/'/g, "''")}'`), words);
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
ok('aim: the same spots, states and categories as the database', m146.includes(`select array['${AIM_SPOTS.join("', '")}']`) && sql.includes(`array['${AIM_STATES.join("', '")}']`)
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
  === '{"id":7,"name":" Boats ","advertiser":"Bayside","contact":null,"spot":"lot","buy":"views","starts_on":"2027-01-04","ends_on":"2027-01-31","views":50000,"rate":25.5,"categories":["boats"],"states":[],"price_min":null,"price_max":90000,"note":null,"store":null,"postcodes":[],"remarket":false}',
  JSON.stringify(campaignInput({ campaignId: 7, name: ' Boats ', views: '50,000' })));
ok('input: a banner\'s campaign', bannerSave({ campaignId: 12 }, bannerInput({})).campaign === 12 && bannerSave({ campaignId: '0' }, bannerInput({})).campaign === null && bannerSave({}, bannerInput({})).campaign === null);
ok('admin log: the campaign is what it was about', auditTarget({ campaignId: 12, do: 'pause' }) === 'campaignId:12' && auditTarget({ bannerId: 3, campaignId: 12 }) === 'bannerId:3');

// ---- the words: staff's, the Advertise page's, Privacy and Help ----
ok('staff: campaigns on Admin → Ads', /thousand views/.test(ADS_PAGE.campaigns.note) && ADS_PAGE.campaign.heading('AD-00012', 'Bayside Boats') === 'AD-00012: Bayside Boats'
  && ADS_PAGE.campaign.bannerLine(true, true, 1, 2) === 'On · 1 view · 2 clicks' && /alone/.test(ADS_PAGE.campaigns.note));
ok('advertise: how it\'s bought, by the day, the week or the thousand views (and since migration 149 Dealer Ads)', ADVERTISE_PAGE.buys.length === 4 && /aimed/.test(ADVERTISE_PAGE.buys[2][1])
  && /Dealer Ads/.test(ADVERTISE_PAGE.buys[3][0]) && /you never learn who saw yours/.test(ADVERTISE_PAGE.buys[3][1])
  && /three banners/.test(ADVERTISE_PAGE.buysNote) && !/by the week\.?$/i.test(ADVERTISE_PAGE.need[4][1]) && AD_ASK.points.includes('By the day, the week or the thousand views'));
ok('advertise: the new website shows how it\'s bought', /w\.buysTitle/.test(read('web/src/app/pages/advertise.ts')) && /@for \(b of w\.buys/.test(read('web/src/app/pages/advertise.ts')));
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('privacy: ads are aimed at the page (and Dealer Ads at its audience, which members can turn off); totals only', /Advertising/.test(Object.keys(privacy).join())
  && /aimed at the kind of page it's on/.test(privacy.Advertising) && /Show me ads based on what I look at/.test(privacy.Advertising) && /totals/.test(privacy.Advertising)
  && /cookies/.test(privacy.Advertising));
const help = MARKET_HELP.flatMap(([, , qs]) => qs);
const ask = help.find(([q]) => q === 'Can I advertise on Tyrebiter?');
ok('help: can I advertise on Tyrebiter?', !!ask && /by the day/.test(ask[1]) && /thousand views/.test(ask[1]) && /Advertisement/.test(ask[1]));

// ---- the advertiser's own (migration 119): counted by size and page, their reports, the pace and the report's words ----
ok('counting: a click is counted by size and page', adHref(12, 'lot', '728x90', { cat: 'cars', state: 'qld', min: 9000, max: 9000 }) === '/go/ad/12?s=lot&z=728x90&c=cars&st=QLD'
  && adHref(12, 'home', null, null) === '/go/ad/12?s=home' && adHref(3, 'search', '300x250', { cat: 'car-parts' }) === '/go/ad/3?s=search&z=300x250&c=car-parts');
ok('counting: a view too, and nothing about the person', adSeenBody(12, 'lot', '728x90', { cat: 'cars', state: 'QLD', min: 9000 }) === '{"id":12,"s":"lot","z":"728x90","c":"cars","st":"QLD"}'
  && adSeenBody(12, 'watch', null) === '{"id":12,"s":"watch"}');
ok('counting: the database keeps each only when it\'s one there is', /v_size text := case when p_size = any\(ad_spot_sizes\(p_spot\)\) then p_size else '' end;/.test(m119)
  && /v_cat text := case when p_cat = any\(selling_categories\(\)\) then p_cat else '' end;/.test(m119)
  && /primary key \(day, banner_id, spot, size, cat, state\)/.test(m119));
// (a view is written with everything else counted that second: Services/Tally.cs, tally_save())
ok('counting: both counters pass them on', /tally\.AdAsync\(id\.Value, spot, "view", size, cat, state\)/.test(read('api/src/Tyrebiter.Api/Endpoints/TelemetryEndpoints.cs'))
  && /select ad_count\(\$1, \$2, 'click', \$3::text, \$4::text, \$5::text\)/.test(read('api/src/Tyrebiter.Api/Endpoints/GoEndpoints.cs'))
  && /adSeenBody\(id, spot, untracked\(\(\) => this\.size\(\)\), untracked\(\(\) => this\.ctx\(\)\)\)/.test(read('web/src/app/shared/ad-slot.ts')));
ok('pace: the database\'s, and campaignState()\'s Behind', PACE.behind === 0.9 && PACE.onTrack === 0.95 && PACE.settleDays === 2
  && m119.includes(`v_shown < v_expected * ${PACE.behind}`) && m119.includes(`v_shown >= v_expected * ${PACE.onTrack}`) && m119.includes(`interval '${PACE.settleDays} days'`)
  && campaignState({ status: 'booked', buy: 'views', starts_on: '2027-01-01', ends_on: '2027-01-10', views: 10000, shown: 4499 }, Date.parse('2027-01-05T14:00:00Z')).label === 'Behind'
  && campaignState({ status: 'booked', buy: 'views', starts_on: '2027-01-01', ends_on: '2027-01-10', views: 10000, shown: 4500 }, Date.parse('2027-01-05T14:00:00Z')).label === 'On track');
const sqlWords = (fn) => Object.fromEntries([...fnOf(m146, fn).matchAll(/when '([^']*)' then '([^']*)'/g)].map((x) => [x[1], x[2]]));
ok('words: where each spot is, as the database says it', JSON.stringify(sqlWords('ad_spot_where')) === JSON.stringify(AD_SPOT_WHERE), JSON.stringify(sqlWords('ad_spot_where')));
const sizes = sqlWords('ad_size_name');
ok('words: each size, as the database names it', Object.keys(AD_SIZES).every((k) => sizes[k] === sizeName(k)) && Object.keys(sizes).length === Object.keys(AD_SIZES).length
  && fnOf(m146, 'ad_size_name').includes(`else '${REPORT_WORDS.notRecorded}'`) && sizeName('') === 'Not recorded' && sizeName('728x90') === 'Leaderboard 728 × 90');
ok('words: a page not about one category or state, as the sheet says it', m119.includes(`'${REPORT_WORDS.noCategory}'`) && m119.includes(`'${REPORT_WORDS.noState}'`)
  && pageCategory('') === REPORT_WORDS.noCategory && pageCategory('boats') === 'Boats & marine' && pageState('QLD') === 'Queensland' && pageState('') === REPORT_WORDS.noState);
ok('words: a click-through rate, as the database writes it (none without views)', clickRate(1000, 8) === '0.8%' && clickRate(3, 1) === '33.33%' && clickRate(0, 0) === ''
  && clickRate(4, 4) === '100%' && /rtrim\(rtrim\(to_char\(round\(coalesce\(p_clicks, 0\) \* 100\.0 \/ p_views, 2\), 'FM9990\.00'\), '0'\), '\.'\) \|\| '%'/.test(m119));
ok('words: a day, as the report writes it', reportDay('2027-01-04') === '4 January 2027' && reportDay('2026-12-31') === '31 December 2026' && reportWhen('2027-01-31T22:30:00Z') === '1 February 2027'
  && m119.includes(`to_char(c.starts_on, 'FMDD FMMonth YYYY')`));
ok('words: clicks and their rate', clicksLine(1000, 8) === '8 clicks (0.8%)' && clicksLine(0, 1) === '1 click' && JSON.stringify(reportRows([{ key: 'QLD', views: 1200, clicks: 3 }, { key: '', views: 10, clicks: 0 }], pageState))
  === '[{"label":"Queensland","value":1200,"sub":"3 clicks (0.25%)"},{"label":"Not about one state","value":10,"sub":"0 clicks (0%)"}]');
const then = Date.parse('2027-01-05T02:00:00Z');
const mine = (x) => ({ status: 'booked', buy: 'views', starts_on: '2027-01-01', ends_on: '2027-01-31', views: 50000, shown: 1000, running: 1, cancelled_why: null, reported_at: null, ...x });
ok('note: what\'s happening, and what we\'ll do', myCampaignNote(mine({}), then) === ADVERTISING_PAGE.notes.behind && myCampaignNote(mine({ shown: 7000 }), then) === null
  && myCampaignNote(mine({ running: 0 }), then) === ADVERTISING_PAGE.notes.noBanner && myCampaignNote(mine({ status: 'paused' }), then) === ADVERTISING_PAGE.notes.paused
  && myCampaignNote(mine({ status: 'cancelled', cancelled_why: 'They asked us to stop it' }), then) === 'Cancelled: They asked us to stop it'
  && myCampaignNote(mine({ ends_on: '2027-01-03' }), then) === ADVERTISING_PAGE.notes.short
  && myCampaignNote(mine({ ends_on: '2027-01-03', shown: 50000, reported_at: '2027-01-03T23:05:00Z' }), then) === 'Its report was sent on 4 January 2027.'
  && myCampaignNote(mine({ buy: 'day', views: null, ends_on: '2027-01-03', reported_at: null }), then) === null);
ok('note: the report\'s promise is kept: what\'s short or behind goes to our team', /we'll be in touch about the rest/.test(ADVERTISING_PAGE.notes.short) && /be in touch about the rest/.test(m119)
  && /when 'short' then|then 'short' end as why/.test(m119) && /then 'behind'/.test(m119));
ok('how we count: as the counters do', ADVERTISING_PAGE.how.some((x) => /30 views or 5 clicks an hour/.test(x))
  && /new\(30, TimeSpan\.FromHours\(1\)\)/.test(read('api/src/Tyrebiter.Api/Endpoints/TelemetryEndpoints.cs')) && /\$"adclick:\{banner\}:\{ip\}", 5, 3600/.test(read('api/src/Tyrebiter.Api/Endpoints/GoEndpoints.cs'))
  && withUtm('https://bayside.example/boats', 'lot') === 'https://bayside.example/boats?utm_source=tyrebiter&utm_medium=display&utm_campaign=lot'
  && ADVERTISING_PAGE.how.some((x) => x.includes('utm_source=tyrebiter') && x.includes('utm_medium=display') && x.includes('utm_campaign')));
ok('the advertiser\'s: never our name for it, our note or the other bookings', !/'name', c\.name/.test(fnOf(m119, 'ad_campaign_mine')) && !/note/.test(fnOf(m119, 'ad_campaign_mine'))
  && !/taken/.test(fnOf(m119, 'my_ad_campaign')) && !/p\.name/.test(fnOf(m119, 'ad_campaign_banners')) && !/c\.name/.test(fnOf(m119, 'ad_campaign_report_text'))
  && /lower\(c\.contact\) = ad_advertiser_email\(\)/.test(fnOf(m119, 'my_ad_campaign')) && /p\.deleted_at is null/.test(fnOf(m119, 'ad_advertiser_email')));
ok('staff: the advertiser is told why it was cancelled, and the page says so', /we tell the advertiser/.test(ADS_PAGE.campaign.cancelWhy) && /zz_ad_campaign_cancel_told/.test(m119));
ok('advertise: see how it\'s going any time, and the report when it ends', /any time/.test(ADVERTISE_PAGE.steps[3][0]) && /morning after it ends/.test(ADVERTISE_PAGE.steps[3][1])
  && /falls behind, we talk to you before it ends/.test(ADVERTISE_PAGE.buysNote) && /size and page/.test(ADVERTISE_PAGE.steps[3][1]));
ok('privacy: counted by size and the page, and the advertiser\'s own', /by the ad's size and by the category and state of the page/.test(privacy.Advertising)
  && /logs in with the email address you gave us/.test(privacy.Advertising));
ok('privacy and help: native ads among the listings (migration 120)', /native ads among the listings in search results/.test(privacy.Advertising)
  && /a native ad among the listings in search results, laid out like a listing/.test(ask[1]) && /bought by the thousand views/.test(ask[1]));
ok('help: see it in My Tyrebiter, and the report', /open Advertising in My Tyrebiter/.test(ask[1]) && /morning after it ends/.test(ask[1]) && /falls behind, we talk to you before it ends/.test(ask[1]));
ok('the spots: every one has its place in a sentence', AD_SPOT_KEYS.every((k) => typeof AD_SPOT_WHERE[k] === 'string'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
