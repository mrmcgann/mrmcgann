// Dealer Ads (migration 149; register section 98; src/lib/ads.ts, adOptions.ts, adCampaigns.ts, promotions.ts): a
// business's own ads, as the reference site sells them to its dealers, booked by our team by the thousand views on the home page or
// in search results, from $1,230 and at least $410 a month before GST, aimed by the page and at its audience: the postcodes
// it's for (a member's own, or a search near one) and the members who looked at its listings or listings like them. The
// limits, spots and refusals held to the database's, the five functions migration 149 copies held to the ones they
// replace, the picking with a member's own audience, why an ad is theirs, the switch to turn it off, the API's endpoints,
// the website's pages, and the legal copy saying so.
import fs from 'fs';
import { asRenamed } from '../../scripts/renamed.mjs';
import * as A from '../../src/lib/ads.ts';
import * as O from '../../src/lib/adOptions.ts';
import * as C from '../../src/lib/adCampaigns.ts';
import { DEALER_ADS_PAGE } from '../../src/lib/promotions.ts';
import { campaignInput } from '../../src/lib/adminActions.ts';
import { ADS_PAGE, STORES_ADMIN } from '../../src/lib/staffWords.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_WEBSITE_TERMS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m149file = files.find((f) => f.includes('000149_deal_booster'));
// (in the names migration 156 gave them)
const m149 = asRenamed(read(MIG + m149file));
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
/** a function as the last migration before 149 left it, and the file it's in */
const before = (name) => { let t = null, at = null; for (const f of files) { if (f >= m149file) break; const x = fnText(asRenamed(read(MIG + f)), name); if (x) { t = x; at = f; } } return { text: t, file: at }; };

// ---- the limits, spots and refusals: the database's are the words'
const lim = m149.match(/dealer_ads_limits\(\) returns jsonb[^$]*\$\$\s*select '([^']+)'::jsonb/);
ok("limits: the database's", lim && JSON.stringify(JSON.parse(lim[1])) === JSON.stringify(A.DEALER_ADS_LIMITS), lim?.[1]);
ok("limits: the reference site's NZ$1,500 and NZ$500 a month at 0.82, a month 365.25 / 12 days, 200 postcodes, 30 days of looks",
  A.DEALER_ADS_LIMITS.least === 1230 && A.DEALER_ADS_LIMITS.monthly === 410 && A.DEALER_ADS_LIMITS.month === 365.25 / 12 && A.DEALER_ADS_LIMITS.postcodes === 200 && A.DEALER_ADS_LIMITS.lookDays === 30
  && Math.round(1500 * 0.82) === A.DEALER_ADS_LIMITS.least && Math.round(500 * 0.82) === A.DEALER_ADS_LIMITS.monthly);
ok("spots: the home page and search results (between, the large place, a native ad), the database's", m149.includes(`select array['${A.DEALER_ADS_SPOTS.join("', '")}']`)
  && A.DEALER_ADS_SPOTS.join() === 'home,search,large,native' && C.DEALER_ADS_SPOTS === A.DEALER_ADS_SPOTS);
const dealerAdsWords = ['store', 'storeLive', 'storeLocked', 'postcodes', 'postcodesMany', 'remarket', 'audience', 'dealerAdsBuy', 'dealerAdsSpot', 'dealerAdsLeast'];
for (const k of dealerAdsWords) {
  const w = C.CAMPAIGN_ERRORS[k];
  ok(`refusals: ${k} word for word with the database`, typeof w === 'string' && m149.includes(`'ad_campaign:${w.replaceAll("'", "''")}'`), w);
}
ok('refusals: the least says the limits', C.CAMPAIGN_ERRORS.dealerAdsLeast.includes('$1,230') && C.CAMPAIGN_ERRORS.dealerAdsLeast.includes('$410')
  && C.CAMPAIGN_ERRORS.postcodesMany.includes(String(A.DEALER_ADS_LIMITS.postcodes)));
ok('the least: round(monthly × days / month, 2), as the database works it out', m149.includes("round((dealer_ads_limits()->>'monthly')::numeric * (v_to - v_from + 1) / (dealer_ads_limits()->>'month')::numeric, 2)")
  && C.dealerAdsLeast('2027-01-01', '2027-01-30') === 1230 && C.dealerAdsLeast('2027-01-01', '2027-06-30') === Math.round(410 * 181 / (365.25 / 12) * 100) / 100
  && C.dealerAdsLeast('2027-01-01', '2027-06-30') > 1230
  && C.dealerAdsLeast('2027-01-01', '2027-01-01') === 1230);

// ---- booking: the database's checks, in order, before it's sent
const today = '2027-01-04';
const base = { id: null, name: 'Boost summer', advertiser: '', contact: '', spot: 'search', buy: 'views', starts_on: today, ends_on: '2027-02-02', views: 100000, rate: 13,
  categories: [], states: [], price_min: null, price_max: null, note: '', store: 68, postcodes: ['4350', '4352'], remarket: true };
const said = (f, was) => C.campaignProblem({ ...base, ...f }, today, was);
const e = (k) => C.sentence(C.CAMPAIGN_ERRORS[k]);
ok("booking: Dealer Ads' advertiser and email are its business's when left empty", said({}) === null && said({ store: null }) === e('advertiser'));
ok('booking: the business by its number', said({ store: 1.5 }) === e('store') && said({ store: -2 }) === e('store'));
ok('booking: its business stays once it has a banner', said({ store: 69 }, { starts_on: today, ends_on: '2027-02-02', spot: 'search', buy: 'views', banners: 1, shown: 0, store_id: 68 }) === e('storeLocked')
  && said({}, { starts_on: today, ends_on: '2027-02-02', spot: 'search', buy: 'views', banners: 1, shown: 0, store_id: 68 }) === null);
ok('booking: postcodes of 4 numbers, up to 200 (the database also checks each is one in Australia)', said({ postcodes: ['435'] }) === e('postcodes') && said({ postcodes: ['43500'] }) === e('postcodes')
  && said({ postcodes: Array.from({ length: 201 }, (_, i) => String(1000 + i)) }) === e('postcodesMany') && said({ postcodes: Array.from({ length: 200 }, (_, i) => String(1000 + i)) }) === null);
ok('booking: only Dealer Ads has an audience', said({ store: null, advertiser: 'Bayside', postcodes: [], remarket: true }) === e('audience')
  && said({ store: null, advertiser: 'Bayside', postcodes: ['4350'], remarket: false }) === e('audience') && said({ store: null, advertiser: 'Bayside', postcodes: [], remarket: false }) === null);
ok('booking: by the thousand views, on the home page or in search results', said({ buy: 'day', views: null, postcodes: [], remarket: false }) === e('dealerAdsBuy')
  && said({ spot: 'lot' }) === e('dealerAdsSpot') && said({ spot: 'watch' }) === e('dealerAdsSpot') && said({ spot: 'home' }) === null && said({ spot: 'native' }) === null && said({ spot: 'large' }) === null);
ok('booking: at least its least', said({ views: 90000 }) === e('dealerAdsLeast') && said({ views: 95000, rate: 12.95 }) === null && said({ ends_on: '2027-05-03' }) === e('dealerAdsLeast'));
ok('booking: the database checks its business first, then the rest, its audience last', m149.indexOf("'ad_campaign:choose the business'") < m149.indexOf("'ad_campaign:give the campaign a name")
  && m149.indexOf("'ad_campaign:the home page and watchlists show") < m149.indexOf("'ad_campaign:list postcodes of 4 numbers")
  && m149.indexOf("'ad_campaign:list postcodes of 4 numbers") < m149.indexOf("'ad_campaign:Dealer Ads cost at least"));
// what staff send, as the API reads it (= AdminActions.CampaignInput: exported cases hold the two together)
const ci = campaignInput({ name: 'x', store: '68', postcodes: '4350, 4352;4355\n 4356\t', remarket: true });
ok("staff's input: its business, postcodes typed or listed, remarketing only when it's true", ci.store === 68 && ci.postcodes.join() === '4350,4352,4355,4356' && ci.remarket === true
  && campaignInput({ store: 0, postcodes: ['4350', 7], remarket: 'true' }).store === null && campaignInput({ postcodes: ['4350', 7] }).postcodes.join() === '4350'
  && campaignInput({ remarket: 'true' }).remarket === false && C.postcodesOf(' 4350,,4352 ').join() === '4350,4352');

// ---- what a spot shows: an audience's ads only for their own (or a search near one of its postcodes)
const S = { spots: Object.fromEntries(A.AD_SPOT_KEYS.map((k) => [k, true])), placeholder: Object.fromEntries(A.AD_SPOT_KEYS.map((k) => [k, false])), contact: '' };
const B = (id, spots, more = {}) => ({ id, kind: 'paid', alt: 'x', spots, images: { '970x250': 'a', '728x90': 'b', '300x250': 'c', '702x367': 'd', '200x200': 'e' }, external: false,
  starts_at: '2027-01-01T00:00:00Z', ends_at: null, buy: 'views', weight: 100, ...more });
const noAim = { cats: [], states: [], min: null, max: null };
const near = B(41, ['home', 'search'], { campaign: 41, aim: { ...noAim, who: true, pcs: ['4350'] } });
const looked = B(42, ['search'], { campaign: 42, aim: { ...noAim, cats: ['cars'], who: true, pcs: [] } });
const plain = B(5, ['search'], { campaign: 5, aim: noAim });
const ours = B(1, ['home', 'search'], { kind: 'ours', buy: undefined, weight: undefined });
const now = Date.parse('2027-01-10T00:00:00Z');
const ids = (spot, ctx, mine) => A.candidates(spot, S, [near, looked, plain, ours], now, ctx, mine).map((b) => b.id).join();
ok("picking: nobody's audience, only the page's ads", ids('search', { cat: 'cars' }, null) === '5' && ids('home', {}, null) === '1');
ok('picking: a search near one of its postcodes shows it, whoever is looking', ids('search', { cat: 'cars', pc: '4350' }, null) === '41,5' && ids('search', { pc: '4000' }, null) === '5');
ok('picking: a member in it (where they live, or what they looked at) sees it, still aimed by the page', ids('search', { cat: 'cars' }, { on: true, place: [41], looked: [42] }) === '41,42,5'
  && ids('search', { cat: 'boats' }, { on: true, place: [], looked: [42] }) === '5' && ids('home', {}, { on: true, place: [41], looked: [] }) === '41');
ok('picking: adFor and inSearchLarge take the audience too', A.adFor('home', S, [near, ours], now, 0, {}, { on: true, place: [41], looked: [] })?.banner?.id === 41
  && A.adFor('home', S, [near, ours], now, 0, {}, null)?.banner?.id === 1 && A.inSearchLarge.length === 3);
ok('why it\'s theirs: the page first, then where they live, then what they looked at; none when it isn\'t', A.adChosen(near, { pc: '4350' }, { on: true, place: [41], looked: [] }) === 'near'
  && A.adChosen(near, {}, { on: true, place: [41], looked: [41] }) === 'place' && A.adChosen(looked, {}, { on: true, place: [], looked: [42] }) === 'looked'
  && A.adChosen(looked, {}, null) === null && A.adChosen(plain, { pc: '4350' }, { on: true, place: [5], looked: [] }) === null);
ok("the page's postcode: a search near a place or a postcode", A.searchContext({ near: 'Toowoomba, QLD 4350' }).pc === '4350' && A.searchContext({ near: '4350' }).pc === '4350'
  && A.searchContext({ near: 'Toowoomba' }).pc === null && A.searchContext({}).pc === null && A.nearPostcode('43500') === null);
ok("a member's audience as it's kept: anything else is none", JSON.stringify(A.audienceOf({ on: true, place: [41, 'x', -1, 2.5], looked: [42] })) === '{"on":true,"place":[41],"looked":[42]}'
  && JSON.stringify(A.audienceOf(null)) === JSON.stringify(A.NO_AUDIENCE) && A.audienceOf({ on: 'true' }).on === false);

// ---- why it's there, what advertisers never learn, and the switch
ok("why: Dealer Ads says why it's theirs", O.adWhy(looked, 'looked') === `${O.AD_OPTIONS.aimed.replace('{what}', 'Cars')} ${O.AD_OPTIONS.looked}`
  && O.adWhy(near, 'place') === `${O.AD_OPTIONS.shared} ${O.AD_OPTIONS.place}` && O.adWhy(near, null) === O.AD_OPTIONS.shared && O.adWhy(ours, 'near') === O.AD_OPTIONS.ours);
ok('never: advertisers never learn who you are, where you live or what you looked at; nothing says nothing about you chooses an ad',
  /never learn who you are, where you live or what you've looked at/.test(O.AD_OPTIONS.never) && !/Nothing about you chooses/.test(JSON.stringify(O.AD_OPTIONS)));
ok('the switch: its name, what it does, off', O.ADS_SWITCH.title === 'Show me ads based on what I look at' && /Dealer Ads/.test(O.ADS_SWITCH.hint) && /never learns who saw/.test(O.ADS_SWITCH.hint)
  && O.AD_OPTIONS.personalLink.length > 0);
ok('who it\'s for, in words', O.audienceLine({ postcodes: ['4350', '4352'], remarket: true }, 'your') === 'People in or searching near 4350 and 4352, and members who looked at your listings, or listings like them, in the last 30 days'
  && O.audienceLine({ postcodes: [], remarket: true }) === "Members who looked at the business's listings, or listings like them, in the last 30 days"
  && O.audienceLine({ postcodes: [], remarket: false }) === "Everyone on the pages it's aimed at"
  && O.postcodesLine(Array.from({ length: 10 }, (_, i) => String(4350 + i))) === '4350, 4351, 4352, 4353, 4354, 4355, 4356, 4357 and 2 more');
ok("the dealer's words: the price, booking it, never who", DEALER_ADS_PAGE.lede('$1,230', '$410').includes('$1,230 + GST') && /never know or say who saw/.test(DEALER_ADS_PAGE.reportNote)
  && DEALER_ADS_PAGE.audience(2, true) === '2 postcodes, and members who looked at your listings, or listings like them' && DEALER_ADS_PAGE.audience(0, false) === "Everyone on the pages it's aimed at");
ok("the advertise page: what it is and its price, and that members can turn it off", A.ADVERTISE_PAGE.buys.some(([h, t]) => /Dealer Ads/.test(h) && t.includes('$1,230 + GST') && t.includes('$410 + GST a month') && /turn off ads based on what they look at/.test(t))
  && !A.ADVERTISE_PAGE.buys.some(([, t]) => /Never at the person/.test(t)));
ok("staff's words: the form's and the stores page's", typeof ADS_PAGE.campaignForm.storeHint('$1,230', '$410') === 'string' && ADS_PAGE.campaignForm.storeHint('$1,230', '$410').includes('own ads: for its store on show')
  && ADS_PAGE.campaignForm.least('$1,300.00') === 'At least $1,300.00 before GST for these dates.' && STORES_ADMIN.dealerAds === 'Book Dealer Ads' && ADS_PAGE.campaigns.dealerAds === 'Dealer Ads');

// ---- the database: the public list never says who; an audience only for a business with its store on show; members' own
const served = fnText(m149, 'ad_served');
ok("the public list: each banner's campaign, and Dealer Ads' audience as who and its postcodes, never the business, the price or remarketing", served.includes("jsonb_build_object('buy', l.buy, 'campaign', l.id)")
  && served.includes("jsonb_build_object('who', true, 'pcs', to_jsonb(l.postcodes))") && !/advertiser|'link'|'rate'|'name'|'remarket'|'store'/.test(served.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')));
ok("the public list: Dealer Ads only while its business's store is on show", served.includes('or exists (select 1 from stores s where s.id = c.store_id and store_live(s)))'));
const mine = fnText(m149, 'ad_audience_mine');
ok("a member's own: only while their switch is on, from their postcode and their own Recently viewed in the last 30 days, by why", /where p\.id = \(select auth\.uid\(\)\)/.test(mine)
  && /where me\.ads_personal/.test(mine) && /r\.member = me\.id and r\.viewed_at > now\(\) - make_interval\(days => \(dealer_ads_limits\(\)->>'lookDays'\)::int\)/.test(mine)
  && /'place', coalesce/.test(mine) && /'looked', coalesce\(\(select jsonb_agg\(m\.id order by m\.id\) from mine m where m\.looked and not m\.place\)/.test(mine) && /and store_live\(s\)/.test(mine));
ok('who may call what: the public list and limits anyone, a member their own and their switch, never a visitor', m149.includes('grant execute on function public.ad_served() to anon, authenticated, service_role;')
  && m149.includes('revoke all on function public.ad_audience_mine() from public, anon;') && m149.includes('grant execute on function public.ad_audience_mine() to authenticated, service_role;')
  && m149.includes('revoke all on function public.ads_personal_set(boolean) from public, anon;') && /alter table public\.profiles add column if not exists ads_personal boolean not null default true;/.test(m149));

// ---- the functions migration 149 copies are the ones they replace, but for Dealer Ads' part
const undo = (text, pairs) => pairs.reduce((t, [a, b]) => {
  if (t === null) return null;
  if (t.split(a).length !== 2) { ok("copies: Dealer Ads' part is there once", false, a.slice(0, 90)); return null; }
  return t.replace(a, b);
}, text);
const copies = [
  ['ad_served', '20261231000146_video_ads.sql', [
    ["    select c.id, c.buy, c.views, c.ends_on, c.categories, c.states, c.price_min, c.price_max, c.store_id, c.postcodes, c.remarket,", "    select c.id, c.buy, c.views, c.ends_on, c.categories, c.states, c.price_min, c.price_max,"],
    ["\n       -- Dealer Ads only while its business's store is on show (its ads point there; a store our team took off show,\n       -- or one deleted, stops its ads until our team decides)\n       and ((c.store_id is null and cardinality(c.postcodes) = 0 and not c.remarket)\n         or exists (select 1 from stores s where s.id = c.store_id and store_live(s)))", ''],
    ["jsonb_build_object('buy', l.buy, 'campaign', l.id)", "jsonb_build_object('buy', l.buy)"],
    ["'aim', jsonb_build_object('cats', to_jsonb(l.categories), 'states', to_jsonb(l.states), 'min', l.price_min, 'max', l.price_max)\n             || case when l.store_id is not null and (cardinality(l.postcodes) > 0 or l.remarket)\n                  then jsonb_build_object('who', true, 'pcs', to_jsonb(l.postcodes)) else '{}'::jsonb end) end",
      "'aim', jsonb_build_object('cats', to_jsonb(l.categories), 'states', to_jsonb(l.states), 'min', l.price_min, 'max', l.price_max)) end"],
  ]],
  ['ad_campaign_doc', '20261231000118_ad_campaigns.sql', [
    ["  select to_jsonb(c) || jsonb_build_object(\n    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'live', store_live(s)) from stores s where s.id = c.store_id),\n", "  select to_jsonb(c) || jsonb_build_object(\n"],
  ]],
  ['ad_campaign_mine', '20261231000119_ad_reports.sql', [
    ["    'dealer_ads', case when c.store_id is null then null else jsonb_build_object('postcodes', to_jsonb(c.postcodes), 'remarket', c.remarket) end,\n", ''],
  ]],
  ['dealer_promotions', '20261231000148_dealer_promotions.sql', [
    [",\n    'dealer_ads', dealer_ads_limits(),\n    'dealer_ads_campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'ref', ad_campaign_ref(c.id), 'spot', c.spot, 'status', c.status,\n        'starts_on', c.starts_on, 'ends_on', c.ends_on, 'views', c.views,\n        'shown', coalesce((select sum(t.views) from ad_stats t join ad_banners x on x.id = t.banner_id where x.campaign_id = c.id), 0),\n        'postcodes', cardinality(c.postcodes), 'remarket', c.remarket) order by c.starts_on desc, c.id desc)\n      from ad_campaigns c where c.store_id = v_store and c.ends_on > (now() at time zone 'Australia/Brisbane')::date - 365), '[]'::jsonb));", ');'],
  ]],
];
for (const [name, from, swaps] of copies) {
  const was = before(name);
  const now = undo(fnText(m149, name), swaps);
  ok(`copies: ${name} is migration ${from}'s, but for Dealer Ads' part`, was.file === from && now === was.text, `${was.file}\n${now}\n----\n${was.text}`);
}
// the booking function: migration 146's, with Dealer Ads' blocks and the columns it keeps
const save = fnText(m149, 'admin_ad_campaign_save');
const saveWas = before('admin_ad_campaign_save');
const between = (t, a, b) => { const i = t.indexOf(a), j = t.indexOf(b, i); return i < 0 || j < 0 ? null : [i, j + b.length]; };
let s146 = save;
for (const [a, b] of [["  -- Dealer Ads (migration 149): a business's own ads", "book a new campaign instead';\n  end if;\n\n"], ["  -- Dealer Ads' audience (migration 149)", "  end if;\n\n  -- a spot to one advertiser"]]) {
  const r = between(s146, a, b);
  ok(`copies: the booking's Dealer Ads block "${a.slice(5, 40)}…" is there`, !!r);
  if (r) s146 = s146.slice(0, r[0]) + (b.includes('-- a spot to one advertiser') ? '  -- a spot to one advertiser' : '') + s146.slice(r[1]);
}
s146 = undo(s146, [
  ["  v_store bigint;\n  v_owner uuid;\n  v_pcs text[] := '{}';\n  v_remarket boolean := false;\n", ''],
  [", created_by,\n      store_id, postcodes, remarket)", ', created_by)'],
  [", (select auth.uid()),\n      v_store, v_pcs, v_remarket)", ', (select auth.uid()))'],
  [", updated_at = now(),\n      store_id = v_store, postcodes = v_pcs, remarket = v_remarket\n", ', updated_at = now()\n'],
]);
ok("copies: admin_ad_campaign_save is migration 146's, but for Dealer Ads' part", saveWas.file === '20261231000146_video_ads.sql' && s146 === saveWas.text, `${s146}\n----\n${saveWas.text}`);
const later = files.filter((f) => f > m149file && /function public\.(ad_served|admin_ad_campaign_save|ad_campaign_doc|ad_campaign_mine|dealer_promotions|ad_audience_mine)\(/.test(read(MIG + f)));
ok('copies: nothing after migration 149 changes them again (or this test moves on with it)', later.length === 0, later);

// ---- the API: the member's own, the switch, staff's stores
const adsApi = read('api/src/Tyrebiter.Api/Endpoints/AdEndpoints.cs');
ok("API: GET /api/ads/mine, as the member, never at the edge", /app\.MapGet\("\/api\/ads\/mine", Mine\)\.RequireRateLimiting\("member"\)/.test(adsApi)
  && /Edge\.Private\(ctx\);\s*if \(ctx\.Member\(\) is not \{ \} who\) return Members\.SignInFirst/.test(adsApi) && adsApi.includes('select ad_audience_mine()::text'));
const recentApi = read('api/src/Tyrebiter.Api/Endpoints/RecentEndpoints.cs');
ok("API: the switch on Recently viewed's answer, changed by op ads", recentApi.includes("'ads', coalesce((select p.ads_personal from profiles p where p.id = auth.uid()), true)")
  && recentApi.includes('select ads_personal_set($1::boolean)::text'));
ok("API: staff's ads page lists the stores on show", read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs').includes("from (select * from stores x where store_live(x) order by lower(x.name), x.id limit 2000) s), '[]')"));

// ---- the website: asked for in the browser only when someone's logged in, passed to every spot; the pages
const core = read('web/src/app/core/ads.ts');
ok('website: the audience asked for once, in the browser, only while logged in and a running ad has one', core.includes("this.api.get<unknown>('/api/ads/mine')")
  && /if \(!this\.session\.hasCookie\(\)\) return Promise\.resolve\(\);/.test(core) && /d\.banners\.some\(\(b\) => b\.aim\?\.who\)/.test(core));
for (const f of ['ad-slot.ts', 'native-ad.ts', 'large-ad.ts']) {
  const t = read(`web/src/app/shared/${f}`);
  ok(`website: ${f} picks with the member's audience and says why`, t.includes('this.ads.mine()') && t.includes('[chosen]='));
}
ok("website: About this ad says why, and links to the switch", /adWhy\(this\.banner\(\), this\.chosen\(\)\)/.test(read('web/src/app/shared/ad-about.ts'))
  && read('web/src/app/shared/ad-about.ts').includes('routerLink="/account/recently-viewed" fragment="ads"'));
ok('website: the switch on Recently viewed (#ads), and the ads asking again', /id="ads"/.test(read('web/src/app/pages/member/recently-viewed.ts'))
  && read('web/src/app/pages/member/recently-viewed.ts').includes("void this.injector.get(Ads).loadMine(true);"));
ok("website: staff book one from Admin → Stores, choose the business, its postcodes and remarketing", read('web/src/app/pages/admin/stores.ts').includes("[queryParams]=\"{ c: 'new', store: s.id }\"")
  && /campaign-store/.test(read('web/src/app/shared/ad-campaign-form.ts')) && /campaign-postcodes/.test(read('web/src/app/shared/ad-campaign-form.ts'))
  && /campaign-remarket/.test(read('web/src/app/shared/ad-campaign-form.ts')));
ok("website: the business sees its own on its Offers page, and who it's for in its report", /wo-dealer-ads/.test(read('web/src/app/pages/dealer/offers.ts'))
  && /adv-audience/.test(read('web/src/app/pages/member/advertising.ts')));
ok('website: the booking box has its anchor on both websites', /id="book"/.test(read('web/src/app/pages/advertise.ts')) && /id="book"/.test(read('src/app/advertise/page.tsx')));

// ---- the legal copy says so
const priv = Object.fromEntries(MARKET_PRIVACY);
ok('Privacy: Advertising says Dealer Ads can be aimed at members by postcode and what they looked at, the switch, and that advertisers never learn who', /Dealer Ads/.test(priv.Advertising)
  && /Show me ads based on what I look at/.test(priv.Advertising) && /never/.test(priv.Advertising) && !/never at you: nothing about you or what you've looked at before chooses/.test(priv.Advertising));
ok('Privacy: decisions made with programs', /Dealer Ads/.test(priv['Decisions made with computer programs']));
const helpText = JSON.stringify(MARKET_HELP);
ok('Help: why an ad, and turning it off; advertising with us', /Show me ads based on what I look at/.test(helpText) && /Dealer Ads/.test(helpText) && !/Nothing about you chooses it/.test(helpText));
const sellerStore = JSON.stringify(MARKET_SELLER_TERMS.find(([id]) => id === 's-store'));
ok('seller terms: Dealer Ads (s 11): its price, paid placement, never who saw it', /<b>Dealer Ads\.<\/b> With your store on show/.test(sellerStore)
  && sellerStore.includes(`at least $1,230 + GST, and at least $410 + GST a month`) && /you never learn who saw your ads/.test(sellerStore) && /they stop while your store isn’t on show/.test(sellerStore));
ok("legal: the prices are the limits'", [sellerStore, JSON.stringify(MARKET_HELP)].every((t) => t.includes(`$${A.DEALER_ADS_LIMITS.least.toLocaleString('en-AU')} + GST`) && t.includes(`$${A.DEALER_ADS_LIMITS.monthly} + GST a month`)));
ok('terms: paid placement, not our recommendation (s 14), and the website terms on ads', /Dealer Ads/.test(JSON.stringify(MARKET_TERMS)) && /Dealer Ads/.test(JSON.stringify(MARKET_WEBSITE_TERMS)));

console.log(`dealerads: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
