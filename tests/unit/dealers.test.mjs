// Dealer packages (migration 75; src/lib/dealers.ts): Trade Me's levels at its rates in Australian dollars, what each
// lists with (as the database's dealer_plan()), a plan's price by the month (store_plan_price()), and words that say
// what each level does, never a number of views or enquiries.
import fs from 'fs';
import * as D from '../../src/lib/dealers.ts';
import { PLAN_WORDS, MY_WORDS } from '../../src/lib/sellWords.ts';
import { STORES_ADMIN } from '../../src/lib/staffWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { storeInvoice } from '../../src/lib/paper.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m75 = read('supabase/migrations/20261231000075_dealer_packages.sql');
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// the prices: Trade Me's rates per listing from July 2024 (AutoTalk: Enhanced NZ$96, Premium NZ$164, Ultimate NZ$236 before
// GST), up 5% in July 2025 and at least 5% in October 2026, at A$0.82 to the NZ dollar; Lite and Standard from Enhanced by
// Trade Me's own engagement figures (1, 1.7 and 2); whole dollars before GST, GST added
const enhanced = 96 * 1.05 * 1.05 * 0.82;
const exGst = { lite: Math.round(enhanced / 2), standard: Math.round(enhanced * 1.7 / 2), enhanced: Math.round(enhanced),
  premium: Math.round(164 * 1.05 * 1.05 * 0.82), ultimate: Math.round(236 * 1.05 * 1.05 * 0.82) };
ok("prices: Trade Me's rates in Australian dollars, $43, $74, $87, $148 and $213 before GST", JSON.stringify(exGst) === JSON.stringify({ lite: 43, standard: 74, enhanced: 87, premium: 148, ultimate: 213 }), exGst);
const prices = D.dealerPrices(null);
ok('prices: GST included, each listing a month, the settings the migration writes', D.DEALER_TIERS.every((t) => Math.round(exGst[t] * 1.1 * 100) / 100 === prices[t])
  && m75.includes(`'lite', ${prices.lite}, 'standard', ${prices.standard}, 'enhanced', ${prices.enhanced}, 'premium', ${prices.premium}, 'ultimate', ${prices.ultimate}`), prices);
ok('prices: the settings win, and nonsense falls back', D.dealerPrices({ dealer_packages: { lite: 50, premium: 'x', ultimate: -1 } }).lite === 50
  && D.dealerPrices({ dealer_packages: { premium: 'x' } }).premium === prices.premium && D.dealerPrices({ dealer_packages: { ultimate: -1 } }).ultimate === prices.ultimate);
ok('limits: 10 to 500 listings, as the settings say', JSON.stringify(D.dealerLimits(null)) === '{"min":10,"max":500}' && m75.includes("'dealer_limits', jsonb_build_object('min', 10, 'max', 500)")
  && JSON.stringify(D.dealerLimits({ dealer_limits: { min: 5, max: 50 } })) === '{"min":5,"max":50}' && JSON.stringify(D.dealerLimits({ dealer_limits: { min: 'a', max: 2.5 } })) === '{"min":10,"max":500}');
ok("a plan's price by the month: each listing times how many (store_plan_price()), or the store on its own", D.planPrice('premium', 20, null) === 3256 && D.planPrice('lite', 10, null) === 473
  && D.planPrice('ultimate', 30, null) === 7029 && D.planPrice('store', null, null) === 71.5 && D.planPrice('store', 20, { store_price: 80 }) === 80 && D.planPrice('enhanced', 13, null) === 1244.1);
ok('plans: the five levels in order, and the store on its own', D.DEALER_TIERS.join() === 'lite,standard,enhanced,premium,ultimate' && D.isStorePlan('store') && D.isStorePlan('ultimate')
  && !D.isStorePlan('gold') && !D.isDealerTier('store') && !D.isDealerTier(null) && m75.includes("array['lite', 'standard', 'enhanced', 'premium', 'ultimate']"));

// what each level lists with: word for word with dealer_plan()
for (const t of D.DEALER_TIERS) {
  const p = D.DEALER_PLAN[t];
  ok(`${t}: lists with ${p.package}${p.extras.length ? ' and ' + p.extras.join() : ''}, as dealer_plan() says`, m75.includes(`when '${t}' then '{"package": "${p.package}", "extras": [${p.extras.map((e) => `"${e}"`).join(', ')}]}'::jsonb`));
  ok(`${t}: its name is the level's (Dealers.cs names it the same)`, D.DEALER_LEVELS[t].name === t[0].toUpperCase() + t.slice(1) && D.dealerName(t) === D.DEALER_LEVELS[t].name);
}
ok('the promotion rank puts each level in its place: Ultimate, Premium, Enhanced, Standard, Lite, then Basic', /case when dealer_tier = 'ultimate' then 5 when package = 'premium' then 4 when dealer_tier = 'enhanced' then 3\s+when package = 'standard' then 2 when dealer_tier = 'lite' then 1 else 0 end/.test(m75));

// the words: what each level does, never a number of views, enquiries or sales (ACL s 4)
const words = text({ L: D.DEALER_LEVELS, P: D.DEALER_PERKS, W: D.DEALER_WORDS, S: D.DEALER_SERVER_WORDS });
ok('words: no promise of views, enquiries or sales', !/views|enquir|more sales|guarantee|\d+(\.\d+)?\s*(x|times)/i.test(words), words.match(/views|enquir|guarantee/i));
ok('words: never "vehicle" (a package covers any listing)', !/\bvehicles?\b/i.test(words));
ok('words: a business price is "+ GST", the full price beside it', D.DEALER_WORDS.month(3256) === '$2,960 + GST a month ($3,256)' && D.DEALER_WORDS.each(162.8) === '$148 + GST each listing a month'
  && D.DEALER_WORDS.storeOnlyLine(71.5) === 'Your store page on its own, $65 + GST a month. Each listing pays its own listing fee.');
ok('words: what a change does, and when', D.DEALER_WORDS.changeNow(7029, 'Wednesday 20 January').startsWith('$6,390 + GST a month from now. We charge the difference for the rest of this month')
  && D.DEALER_WORDS.changeNext(473, 'Wednesday 20 January') === '$430 + GST a month from Wednesday 20 January, when your next month starts. Until then you keep what you have.'
  && D.DEALER_WORDS.over(1).startsWith('1 listing over its number') && D.DEALER_WORDS.over(3).startsWith('3 listings over its number')
  && D.DEALER_WORDS.waiting(null, null, 'Friday 1 January') === 'From Friday 1 January, your store has no dealer package.');
ok('the plan picker: covered, saying how much of the package is in use', D.coveredLine('premium', 3, 20, true) === 'Covered by your Premium dealer package (3 of 20 in use): its options cost nothing. Choose more and you pay just the difference.'
  && D.coveredLine('lite', 1, 10, false) === 'Covered by your Lite dealer package.' && D.DEALER_WORDS.byPackage('Enhanced') === 'Your Enhanced dealer package');
ok("Stripe's lines, filled in", D.fillWords(D.DEALER_SERVER_WORDS.dealerLine, { name: 'Premium', store: 'Dee Motors' }) === 'Tyrebiter Premium dealer package: Dee Motors'
  && D.fillWords(D.DEALER_SERVER_WORDS.dealerAbout, { limit: 20 }).startsWith('Up to 20 listings at once') && D.fillWords('{a}{b}', { a: 1 }) === '1');
ok('Your store: the pay line for a package', D.dealerPayLine('premium', 20, 3256).startsWith('Premium dealer package for 20 listings at once: $2,960 + GST a month ($3,256), by card.'));
ok('My listings: a listing the package stopped covering', MY_WORDS.endedPackage.includes('dealer package') && m75.includes("then 'package'") && !!PLAN_WORDS.paid);
ok("staff words: never a level's name (the staff words' own rule)", !/premium/i.test(text(STORES_ADMIN)) && STORES_ADMIN.plan('Lite', 10, 3) === 'Lite dealer package, 10 listings at once (3 in use)');

// the refusals, in words
for (const [code, want] of [['plan_dealer', 'licensed motor dealers'], ['plan_paying', 'Change my package'], ['plan_same', "That's the package you have."], ['plan_unknown', 'Choose one of the packages.'],
  ['plan_cancelled', 'stopped paying'], ['plan_not_paying', 'pay for your first month'], ['no_store', 'Set up your store first.']]) {
  ok(`refusal ${code} in words`, errorWords(code).text.includes(want) && !errorWords(code).unexpected && m75.includes(`'${code}'`), errorWords(code));
}
ok('refusal plan_limit says the fewest and most', errorWords('plan_limit:a package covers from 10 to 500 listings at once').text === 'A package covers from 10 to 500 listings at once.');

// the tax invoice for a month of a package, and for the rest of one
const b = { legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Example Street, Brisbane QLD 4000', phone: '1300 000 000', email: 'help@tyrebiter.example', site: 'tyrebiter.com.au' };
const lines = (pay) => storeInvoice(pay, null, b).paper.ops.filter((o) => o.text).map((o) => o.text).join('|');
const month = lines({ id: 5, amount: 3256, gst: 296, status: 'paid', paid_at: '2026-12-20T02:00:00Z', plan: 'premium', listing_limit: 20, part: false, stores: { name: 'Dee Motors' } });
const part = lines({ id: 6, amount: 1200, gst: 109.09, status: 'paid', paid_at: '2026-12-20T02:00:00Z', plan: 'ultimate', listing_limit: 30, part: true, stores: null });
const store = lines({ id: 7, amount: 71.5, gst: 6.5, status: 'paid', paid_at: '2026-12-20T02:00:00Z', plan: 'store', stores: null });
ok('invoice: a month of a dealer package names its level and number', month.includes('Premium dealer package on Tyrebiter') && month.includes('Premium dealer package, 20 listings: one month'), month);
ok('invoice: the rest of a month after a dearer change', part.includes('Ultimate dealer package, 30 listings: the rest of the month'), part);
ok('invoice: the store on its own as before', store.includes('Store page on Tyrebiter') && store.includes('Store page: one month') && !store.includes('dealer package'), store);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
