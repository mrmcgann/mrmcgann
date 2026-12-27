// Tyrebiter the reference site's way (migration 50): the balance, authentication, parts prices and the categories (migration 155's) hold
// together between the database and the website.
import fs from 'fs';
import { balanceRules, topUpFee, withdrawalPayout, minWithdrawal, balanceError, authenticateLine, topUpFeeLine, withdrawLine, BALANCE_PAYS,
  AUTH_UNLOCKS, ENTRY_LABEL } from '../../src/lib/balance.ts';
import { lotBand, isParts, planPrice, packagePrice, extraPrice, bandLabel, PARTS_BAND } from '../../src/lib/listingPlans.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { CAT, CATEGORIES } from '../../src/lib/vehicles.ts';
import { parseQuery } from '../../src/lib/search.ts';
import { certNeeded } from '../../src/lib/transfer.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m50 = fs.readFileSync(new URL('../../supabase/migrations/20261211000050_balance_authentication.sql', import.meta.url), 'utf8');
const m155 = fs.readFileSync(new URL('../../supabase/migrations/20261231000155_parts_and_gear.sql', import.meta.url), 'utf8');

// the settings the migration stores are the website's defaults
const sqlBalance = m50.match(/'balance', jsonb_build_object\(([\s\S]*?)\)\)/)?.[1] || '';
const pairs = Object.fromEntries([...sqlBalance.matchAll(/'([a-z_]+)', ([\d.]+)/g)].map((x) => [x[1], Number(x[2])]));
const r = balanceRules();
ok('balance: the migration stores the website\'s defaults', pairs.min_topup === r.minTopup && pairs.max_topup === r.maxTopup && pairs.topup_fee_rate === r.feeRate
  && pairs.topup_fee_min === r.feeMin && pairs.withdrawal_fee === r.withdrawalFee && pairs.min_withdrawal === r.minWithdrawal, JSON.stringify([pairs, r]));
ok('balance: topup_fee() is 2.5% at least $1, as topUpFee', /greatest\(balance_setting\('topup_fee_min', 1\), round\(coalesce\(p_amount, 0\) \* balance_setting\('topup_fee_rate', 0\.025\), 2\)\)/.test(m50));
ok('balance: $1 on $10, $1 on $39, $2.50 on $100, $25 on $1,000', topUpFee(10) === 1 && topUpFee(39) === 1 && topUpFee(100) === 2.5 && topUpFee(1000) === 25);
ok('balance: the fee follows the settings', topUpFee(100, { topup_fee_rate: 0.03, topup_fee_min: 2 }) === 3 && topUpFee(10, { topup_fee_rate: 0.03, topup_fee_min: 2 }) === 2);
ok('withdrawal: $20 pays $15.90; at least $10', withdrawalPayout(20) === 15.9 && minWithdrawal() === 10 && minWithdrawal({ withdrawal_fee: 12 }) === 13);
ok('balance: the words', /at least \$10 to get authenticated/.test(authenticateLine()) && /2\.5% \(at least \$1\)/.test(topUpFeeLine()) && /less a \$4\.10 fee/.test(withdrawLine())
  && /never pays another member/.test(BALANCE_PAYS) && AUTH_UNLOCKS.length === 4 && ENTRY_LABEL.success_fee === 'Success fee');
ok('balance: never "non-refundable"', !/non-refundable/i.test([authenticateLine(), topUpFeeLine(), withdrawLine(), BALANCE_PAYS].join(' ')));
ok('balance: refusals in words', /needs \$49 and your balance has \$10/.test(balanceError('balance_short:49:10')) && /authenticated/.test(balanceError('not_authenticated'))
  && /at least \$10/.test(balanceError('topup_min:10')) && /can't withdraw more than that/.test(balanceError('withdrawal_over:38.75')) && balanceError('other') === null);
for (const code of ['not_authenticated', 'topup_min', 'topup_max', 'topup_busy', 'bad_method', 'balance_short', 'withdrawal_min', 'withdrawal_over', 'withdrawal_open', 'withdrawal_closed']) {
  ok(`balance: the database raises ${code}`, m50.includes(`'${code}`), code);
}

// parts: free to list, the reference site's general-item promotions in Australian dollars, a 9.9% success fee at most $409
const sqlParts = m50.match(/'parts', jsonb_build_object\(([\s\S]*?)\)\)\n/)?.[1] || '';
ok('parts: the migration\'s prices are the website\'s', /'basic', 0, 'standard', 0\.81, 'premium', 3\.24/.test(sqlParts) && /'subtitle', 0\.45, 'highlight', 0\.81, 'feature', 2\.83/.test(sqlParts)
  && /'success_rate', 0\.099, 'success_cap', 409/.test(sqlParts), sqlParts);
ok('parts: car parts and stereos are the parts band', isParts('car-parts') && isParts('car-stereos') && !isParts('cars') && lotBand('car-parts', 50000) === PARTS_BAND && lotBand('cars', 25000) === 2);
ok('parts: free Basic, $3.24 Premium, a $0.45 subtitle', packagePrice('basic', PARTS_BAND) === 0 && packagePrice('premium', PARTS_BAND) === 3.24
  && extraPrice('subtitle', null, PARTS_BAND) === 0.45 && planPrice({ package: 'standard', extras: ['feature'] }, PARTS_BAND) === 3.64 && bandLabel(PARTS_BAND) === 'Parts and gear');
ok('vehicles: prices unchanged ($49 Basic over $20,000, $5 subtitle)', packagePrice('basic', 2) === 49 && extraPrice('subtitle') === 5);

// the reference site's 13 categories, with motorbike parts, motorbike gear and boat parts of their own (migration 155), A to Z
const sqlCats = m155.match(/then array\[([^\]]+)\]\n    else coalesce\(\(select array\(select jsonb_array_elements_text\(value->'categories'\)\)/)?.[1]?.replace(/'/g, '').split(',') || [];
ok('categories: the website and the database list the same 16, in the same order', MARKET_CATEGORIES.join() === sqlCats.map((c) => c.trim()).join() && sqlCats.length === 16, JSON.stringify([MARKET_CATEGORIES, sqlCats]));
ok('categories: each has a name, a picture and its kinds', MARKET_CATEGORIES.every((k) => CAT[k] && CAT[k].label && CAT[k].silhouette && CAT[k].kinds.length >= 3));
ok("categories: the names on the reference site, and our three", ['Aircraft', 'Boat parts & accessories', 'Boats & marine', 'Buses', 'Car parts & accessories', 'Car stereos', 'Caravans & motorhomes', 'Cars', 'Horse floats',
  'Motorbike helmets & clothing', 'Motorbike parts & accessories', 'Motorbikes', 'Specialist cars', 'Trailers', 'Trucks', 'Wrecked cars'].join() === MARKET_CATEGORIES.map((k) => CAT[k].label).join(), MARKET_CATEGORIES.map((k) => CAT[k].label).join());
ok('categories: utes and vans are kinds of car', CAT.cars.kinds.some(([k]) => k === 'ute') && CAT.cars.kinds.some(([k]) => k === 'van'));
const sqlTypes = m155.match(/lots_vehicle_type_check\n  check \(vehicle_type in \(([^)]+)\)\)/)?.[1]?.replace(/['\s]/g, '').split(',') || [];
ok('categories: every picture is a vehicle type the database accepts', CATEGORIES.every((c) => sqlTypes.includes(c.silhouette)), JSON.stringify(sqlTypes));
const p1 = parseQuery('dual cab ute under 30k'), p2 = parseQuery('horse float'), p3 = parseQuery('cessna plane'), p4 = parseQuery('carplay head unit'), p5 = parseQuery('hj kingswood classic');
ok('search: "ute" is a car of the ute kind', p1.f.cat === 'cars' && p1.f.type === 'ute', JSON.stringify(p1.f));
ok('search: horse floats, planes, head units and classics find their categories', p2.f.cat === 'horse-floats' && p3.f.cat === 'aircraft' && p4.f.cat === 'car-stereos'
  && p5.f.cat === 'specialist-cars', JSON.stringify([p2.f, p3.f, p4.f, p5.f]));
ok('certificates: none for parts or aircraft; a horse float is a trailer, a specialist car a car', certNeeded('NSW', 2015, 'car-parts') === null && certNeeded('QLD', 1978, 'aircraft') === null
  && certNeeded('NSW', 2015, 'horse-floats') === certNeeded('NSW', 2015, 'trailers') && certNeeded('QLD', 2009, 'specialist-cars') === certNeeded('QLD', 2009, 'cars'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
