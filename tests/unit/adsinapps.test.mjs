// Ads in the apps (migration 121; src/lib/adOptions.ts): where the ads go among a list of results (the website's places),
// "About this ad" (why it's there, word for word, and reporting it, as Apple's App Review Guideline 2.5.18 asks of an app
// with ads), the reasons and limit held to the database's, both apps' spots (Discover, search results, listings and the
// watchlist; never a dealer's branded listing), the website's ads with the same options, and the legal copy saying so.
import fs from 'fs';
import * as O from '../../src/lib/adOptions.ts';
import { AD_SPOTS, ADVERTISE_PAGE } from '../../src/lib/ads.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m121 = read('supabase/migrations/20261231000121_ads_in_apps.sql');
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));
const slots = (count, cols) => O.feedAdSlots(count, cols).map((s) => `${s.spot}${s.n}@${s.after}`).join(' ');

// where they go: a phone's one column as the website's search page (the search spot after the 4th and the 10th, a native
// ad after the 7th); a tablet's grid as the category pages (after the 6th, the 12th and the 18th, on whole rows); only
// between listings, never after the last
ok('one column: after the 4th, 7th and 10th, only between listings', slots(30, 1) === 'search0@4 native0@7 search1@10' && slots(8, 1) === 'search0@4 native0@7'
  && slots(7, 1) === 'search0@4' && slots(4, 1) === '' && slots(0, 1) === '', [slots(30, 1), slots(8, 1), slots(7, 1)]);
ok('a grid: whole rows, a row apart when two would share one', slots(40, 2) === 'search0@6 native0@12 search1@18' && slots(40, 3) === 'search0@6 native0@12 search1@18'
  && slots(40, 4) === 'search0@8 native0@12 search1@20' && slots(40, 5) === 'search0@10 native0@15 search1@20', [slots(40, 4), slots(40, 5)]);
ok('a grid of 7: the first two rounded up to the same row, so the native ad goes a row down', slots(40, 7) === 'search0@7 native0@14 search1@21', slots(40, 7));
ok('nonsense columns are one', slots(30, 0) === slots(30, 1) && slots(30, NaN) === slots(30, 1) && slots(30, -3) === slots(30, 1));

// why it's there
const aim = (a) => ({ kind: 'paid', buy: 'views', aim: a });
ok('why: ours, a spot booked by the day or week, views shared, and what a campaign was aimed at', O.adWhy({ kind: 'ours' }) === O.AD_OPTIONS.ours
  && O.adWhy({ kind: 'paid', buy: 'day' }) === O.AD_OPTIONS.owned && O.adWhy({ kind: 'paid', buy: 'week' }) === O.AD_OPTIONS.owned && O.adWhy({ kind: 'paid' }) === O.AD_OPTIONS.owned
  && O.adWhy(aim(null)) === O.AD_OPTIONS.shared && O.adWhy(aim({ cats: [], states: [], min: null, max: null })) === O.AD_OPTIONS.shared);
ok('why: aimed, in words', O.adWhy(aim({ cats: ['cars'], states: ['QLD', 'NSW'], min: 15000, max: 60000 })) === 'A business chose to show it on searches and listings for Cars in Queensland or New South Wales, priced $15,000 to $60,000.'
  && O.adAimWhat({ cats: [], states: ['qld', 'VIC'], min: null, max: null }) === 'anything in Queensland or Victoria'
  && O.adAimWhat({ cats: ['boats', 'caravans', 'cars'], states: [], min: 20000, max: null }) === 'Boats & marine, Caravans & motorhomes and Cars, priced from $20,000'
  && O.adAimWhat({ cats: ['nope'], states: ['ZZ'], min: null, max: 5000 }) === 'nope in ZZ, priced up to $5,000', O.adAimWhat({ cats: ['boats', 'caravans', 'cars'], states: [], min: 20000, max: null }));
// (since migration 149 a business's Deal Booster can be the person's, and says why: dealbooster.test.mjs)
ok('why: advertisers never learn who; never what someone searched, viewed or bought', /never learn who you are/.test(O.AD_OPTIONS.never) && !/\byou(r)? (searched|viewed|bought)\b/i.test(text(O.AD_OPTIONS)));

// reporting one: the reasons and the note's limit are the database's
const reasons = /select array\[([^\]]*)\]/.exec(m121)?.[1]?.replace(/[\s']/g, '') || '';
ok("reasons: the database's, in its order", reasons === O.AD_REPORT_KEYS.join() && /reason in \('misleading', 'offensive', 'age', 'other'\)/.test(m121), reasons);
ok('reasons: Apple asks for inappropriate ads and ones not suitable for an age', O.AD_REPORT_REASONS.some(([k, l]) => k === 'offensive' && /inappropriate/.test(l))
  && O.AD_REPORT_REASONS.some(([k, l]) => k === 'age' && /young people/.test(l)));
ok("the note: 500 at most, the database's limit", O.AD_REPORT_NOTE_MAX === 500 && m121.includes('char_length(note) between 1 and 500') && m121.includes('char_length(v_note) > 500'));
ok("the database's refusals pass through in its words", errorWords('ad_complaint:choose what\'s wrong with it').text === "Choose what's wrong with it."
  && errorWords('ad_complaint:keep it to 500 characters').text === 'Keep it to 500 characters.' && O.AD_REPORT_ERRORS.bad === "Choose what's wrong with it.",
  errorWords('ad_complaint:keep it to 500 characters'));
ok('a report is never the member who reported it, to anyone but our team', !/advertiser/i.test(/create or replace function public\.ad_complaint_doc[\s\S]*?\$\$;/.exec(m121)?.[0] ?? 'advertiser')
  && /revoke all on public\.ad_complaints from public, anon, authenticated/.test(m121));

// both apps: each spot where the website has it, "About this ad" on every ad, and what they say they are
const ios = read('ios/Tyrebiter/Sources/AdViews.swift');
const android = read('android/app/src/main/java/au/com/tyrebiter/app/ui/Ads.kt');
ok('both apps say which app it is', /app: "ios"/.test(read('ios/Tyrebiter/Sources/AppModel.swift')) && /"android"\)/.test(android));
ok('both apps: "About this ad" on every banner and native ad, as a screen reader says it', (ios.match(/AdOptionsButton\(words: words\)/g) ?? []).length === 2
  && /accessibilityLabel\(words\["button"\]\)/.test(ios) && (android.match(/AdOptionsButton\(words\)/g) ?? []).length === 2 && /contentDescription = words\["button"\]/.test(android));
ok('both apps: why, never, and the reasons to report it', ['whyTitle', 'never', 'report', 'reasonsTitle', 'send', 'sent', 'pick'].every((k) => ios.includes(`words["${k}"]`) && android.includes(`words["${k}"]`)));
ok('both apps: a view is half of it on screen for a second', /\* 0\.5/.test(ios) && /seconds\(1\)/.test(ios) && /\* 0\.5f/.test(android) && /delay\(1000\)/.test(android));
const iosSearch = read('ios/Tyrebiter/Sources/SearchViews.swift'), androidSearch = read('android/app/src/main/java/au/com/tyrebiter/app/ui/SearchScreens.kt');
ok('search results: the website\'s places, aimed at the search', /AdLines\.feedSlots/.test(iosSearch) && /AdLines\.searchContext\(model\.filters\)/.test(iosSearch)
  && /AdLines\.feedSlots/.test(androidSearch) && /AdLines\.searchContext\(view\.filters\)/.test(androidSearch));
ok('Discover: the home spot under the categories', /AdSpotView\(spot: "home", inset: Metrics\.gutter\)/.test(read('ios/Tyrebiter/Sources/DiscoverView.swift'))
  && /rememberAdPick\("home", shared\)/.test(read('android/app/src/main/java/au/com/tyrebiter/app/ui/Discover.kt')));
const iosLot = read('ios/Tyrebiter/Sources/ListingView.swift'), androidLot = read('android/app/src/main/java/au/com/tyrebiter/app/ui/ListingScreen.kt');
ok("a listing: the listing spot, never on a dealer's branded listing", /store\?\.branded != true \{\s*AdSpotView\(spot: "lot"/.test(iosLot)
  && /store\?\.branded != true\) \{\s*LoadAds\(\)\s*AdSpot\("lot"/.test(androidLot));
ok('the watchlist: the watchlist spot', /AdSpotView\(spot: "watch"\)/.test(read('ios/Tyrebiter/Sources/WatchlistsView.swift'))
  && /AdSpot\("watch", shared, nav\)/.test(read('android/app/src/main/java/au/com/tyrebiter/app/ui/Watchlists.kt')));
ok('no spot beside the results in the apps (a phone has no rail)', !/"rail"/.test(ios + android + iosSearch + androidSearch));

// the website: every banner and native ad has the same options (AdAbout), outside the ad's own link, posting to the
// same report as the apps; never on the "Ad space" card or staff's preview
const webSlot = read('web/src/app/shared/ad-slot.ts'), webNative = read('web/src/app/shared/native-ad.ts'), webAbout = read('web/src/app/shared/ad-about.ts');
ok('the website: each banner and native ad opens About this ad',
  /@if \(p\.show === 'banner'\) \{\s*<button #more type="button" class="ad-more"/.test(webSlot)
  && /@if \(about\(\) && p\.show === 'banner'\) \{\s*<tb-ad-about/.test(webSlot)
  && /<\/a>\s*<button #more type="button" class="nat-more"/.test(webNative)
  && /@if \(about\(\) && picked\(\); as b\) \{\s*<tb-ad-about/.test(webNative)
  && /if \(this\.preview\(\) \|\| !d/.test(webNative));
ok("the website's About this ad: adWhy, the reasons and the limit, sent to /api/ads/report", /adWhy\(this\.banner\(\), this\.chosen\(\)\)/.test(webAbout)
  && /AD_REPORT_REASONS/.test(webAbout) && /\[attr\.maxlength\]="max"/.test(webAbout) && /'\/api\/ads\/report', \{ id: this\.banner\(\)\.id, s: this\.spot\(\), reason/.test(webAbout));

// the legal copy and the advertise page say so
const help = MARKET_HELP.flatMap(([, , qs]) => qs);
const why = help.find(([q]) => q === 'Why am I seeing an ad, and how do I report one?')?.[1] ?? '';
ok('Help: why an ad is there, and reporting one from its button, on the website and in the apps', /Every ad has a button with three dots beside it, About this ad/.test(why)
  && !/Contact us/.test(why) && /Advertisers never learn who you are/.test(why) && /Show me ads based on what I look at/.test(why), why);
const ads = MARKET_PRIVACY.find(([h]) => h === 'Advertising')?.[1] ?? '', keep = MARKET_PRIVACY.find(([h]) => h === 'How long we keep it')?.[1] ?? '';
ok('Privacy: the apps count the same way, what a report keeps, and for how long', /Our apps show the same ads, chosen and counted the same way/.test(ads)
  && /anyone can report an ad/.test(ads) && /A report about an ad is deleted a year after our team has dealt with it/.test(keep)
  && /now\(\) - interval '1 year'/.test(m121), ads);
ok('the advertise page and the spots: in our apps too, never beside the results', /in our iPhone and Android apps/.test(ADVERTISE_PAGE.lede)
  && ['home', 'search', 'lot', 'watch', 'native'].every((k) => /In our apps/.test(AD_SPOTS[k].where)) && !/In our apps/.test(AD_SPOTS.rail.where));
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(text(O.AD_OPTIONS) + text(O.AD_REPORT_REASONS) + text(O.AD_REPORT_ERRORS) + why + ads));

console.log(`ads in the apps: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
