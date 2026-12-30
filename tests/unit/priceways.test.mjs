// How an asking price shows (migration 164; register section 118): in full, plus GST with the full price just as big beside it, or
// on application for something new. What each way is for, the refusals and the sums are the database's, word for word and to the
// dollar; the functions it writes out again are the ones they replace with only this added; no screen shows a price before GST
// without the full one; and one with no price is never shown, sorted or counted as $0.
import fs from 'fs';
import * as P from '../../src/lib/priceWays.ts';
import { BLANK_LISTING, formFromRow, isPartsCategory, listingRow, stepProblem } from '../../src/lib/listItem.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { LOT_WORDS, gstLine, saleLines, watchOfferLines } from '../../src/lib/buyWords.ts';
import { marketCompareRows } from '../../src/lib/compareRows.ts';
import { FINANCE_PAGE, financeStartPrice } from '../../src/lib/pageWords.ts';
import { FINANCE_BOX } from '../../src/lib/finance.ts';
import { suggestEmailLine } from '../../src/lib/suggestEmails.ts';
import { newsletterBody } from '../../src/lib/newsletterWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { STOCK_COLUMNS, STOCK_WORDS } from '../../src/lib/stockFile.ts';
import { API_FIELDS } from '../../src/lib/publicApi.ts';
import { DEFAULT_FEES } from '../../src/lib/types.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const { file, sql } = migration('000164_price_ways');
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ---------- the functions written out again: [what it was, what it is, how many times (once, unless it says)] ----------
const COPIES = [
  ['lot_classified_rules', [
    ["    if new.asking_price is not null then new.start_price := new.asking_price; end if;\n",
      "    -- price on application (migration 164): no price anywhere, so nothing sorts, filters or adds up by one\n"
      + "    if new.price_type = 'poa' then\n      new.asking_price := null;\n      new.start_price := 0;\n      new.near_offer := false;\n      new.was_price := null;\n      new.sale_ends_at := null;\n"
      + "    elsif new.asking_price is not null then new.start_price := new.asking_price; end if;\n"],
    ["  elsif new.asking_price is not null or new.near_offer then\n    new.asking_price := null;\n", "  elsif new.asking_price is not null or new.near_offer or new.price_type <> 'asking' then\n    new.asking_price := null;\n    new.price_type := 'asking';\n"],
  ]],
  ['lot_market_listing', [["    if coalesce(new.start_price, 0) < 1 then\n", "    if coalesce(new.start_price, 0) < 1 and new.price_type <> 'poa' then\n"]]],
  ['search_price', [
    ["then 'greatest(l.current_bid, l.start_price)'", "then 'nullif(greatest(l.current_bid, l.start_price), 0)'"],
    ["else 'coalesce(l.sold_price, greatest(l.current_bid, l.start_price))'", "else 'coalesce(l.sold_price, nullif(greatest(l.current_bid, l.start_price), 0))'"],
  ]],
  ['search_lots', [["when 'price_desc' then p || ' desc'", "when 'price_desc' then p || ' desc nulls last'"]]],
  ['search_doc', [
    ["'price_live', greatest(l.current_bid, l.start_price),", "'price_live', nullif(greatest(l.current_bid, l.start_price), 0),"],
    ["'price_shown', coalesce(l.sold_price, greatest(l.current_bid, l.start_price)),", "'price_shown', coalesce(l.sold_price, nullif(greatest(l.current_bid, l.start_price), 0)),"],
  ]],
  ['queue_search_alerts', [
    ["case when l.method = 'tender' then 'tender' else '$'", "case when l.method = 'tender' then 'tender' when l.price_type <> 'asking' then asking_price_words(l.price_type, l.asking_price) else '$'"],
    ["(s.f_cat = 'cheap' and greatest(l.current_bid, l.start_price) < 5000)", "(s.f_cat = 'cheap' and nullif(greatest(l.current_bid, l.start_price), 0) < 5000)"],
    ["greatest(l.current_bid, l.start_price) >= s.f_min", "nullif(greatest(l.current_bid, l.start_price), 0) >= s.f_min"],
    ["greatest(l.current_bid, l.start_price) <= s.f_max", "nullif(greatest(l.current_bid, l.start_price), 0) <= s.f_max"],
  ]],
  ['listing_lot_band', [["4 + listing_band(l.asking_price))", "case when l.price_type = 'poa' then 6 else 4 + listing_band(l.asking_price) end)"]]],
  ['seller_edit_listing', [
    ["  if l.method = 'classified' then\n    if v_new.asking_price is null or",
      "  if l.method = 'classified' then\n    -- price on application (migration 164) has none; plus GST, it's the full price\n    if v_new.price_type is null then v_new.price_type := l.price_type; end if;\n    if v_new.price_type = 'poa' then\n      v_new.asking_price := null;\n    elsif v_new.asking_price is null or"],
    ["case when l.method = 'classified' then 4 + listing_band(v_new.asking_price) else", "case when l.method = 'classified' then case when v_new.price_type = 'poa' then 6 else 4 + listing_band(v_new.asking_price) end else"],
    ["'asking_price', 'near_offer', 'show_phone', 'quantity');", "'asking_price', 'price_type', 'near_offer', 'show_phone', 'quantity');"],
    ["asking_price = case when l.method = 'classified' then v_new.asking_price end,", "asking_price = case when l.method = 'classified' then v_new.asking_price end, price_type = case when l.method = 'classified' then coalesce(v_new.price_type, l.price_type) else 'asking' end,"],
  ]],
  ['stock_row_columns', [["'asking_price', 'near_offer',", "'asking_price', 'price_type', 'near_offer',"]]],
  ['lot_price_line', [["  select case when p_method = 'classified' and p_asking is not null\n", "  select case when p_method = 'classified' and p_asking is null then 'Price on application.'\n    when p_method = 'classified'\n"]]],
  ['notify_seller_live', [
    ["then 'It''s listed at $' || to_char(new.asking_price, 'FM999,999,990') ||", "then case when new.price_type = 'poa' then 'It''s listed with ' else 'It''s listed at ' end || asking_price_words(new.price_type, new.asking_price) ||"],
  ]],
  ['screen_reasons', [['"rights", "offensive"', '"rights", "price", "offensive"']]],
  ['screen_listing_doc', [
    ["when 'classified' then 'an asking price of $' || screen_money(l.asking_price) ||", "when 'classified' then case when l.price_type = 'poa' then 'price on application, which is only for something new' else 'an asking price of ' || asking_price_words(l.price_type, l.asking_price) end ||"],
  ]],
  ['partner_stock_doc', [
    ["    'quantity', case when l.method = 'buynow' then l.quantity - l.quantity_sold end,\n",
      "    'price_type', case when l.method = 'classified' then l.price_type end,\n    'price_before_gst', case when l.method = 'classified' and l.price_type = 'plus_gst' then before_gst(l.asking_price) end,\n    'quantity', case when l.method = 'buynow' then l.quantity - l.quantity_sold end,\n"],
  ]],
  ['api_listing_doc', [
    ["    'near_offer', case when l.method = 'classified' then l.near_offer end,\n",
      "    'price_type', case when l.method = 'classified' then l.price_type end,\n    'price_before_gst', case when l.method = 'classified' and l.price_type = 'plus_gst' then before_gst(l.asking_price) end,\n    'near_offer', case when l.method = 'classified' then l.near_offer end,\n"],
  ]],
  ['watch_offer_text', [
    ["else p_store || ' is offering you something extra with it, at its asking price of $' || to_char(p_was, 'FM999,999,990') || ': \"' ||",
      "else p_store || ' is offering you something extra with it' || coalesce(', at its asking price of $' || to_char(p_was, 'FM999,999,990'), '') || ': \"' ||"],
  ]],
  // one with price on application isn't in the market's figures: there's no price to count, and what's made to order isn't
  // what the rest of them are
  ['market_sold', [["     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id\n", "     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id and l.price_type <> 'poa'\n"]]],
  ['market_months_fill', [["     where l.category is not null and l.fees->>'pay_mode' = 'direct')\n", "     where l.category is not null and l.fees->>'pay_mode' = 'direct' and l.price_type <> 'poa')\n"]]],
  ['insight_you', [["and l.category = f->>'cat' and l.published_at is not null\n", "and l.category = f->>'cat' and l.published_at is not null and l.price_type <> 'poa'\n"]]],
  ['dealer_stock_market', [
    ["           l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') open, l.status = 'live' live,", "           l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') open, l.status = 'live' and l.price_type <> 'poa' live,"],
  ]],
  ['dealer_stock', [["'status', l.status, 'method', l.method,", "'status', l.status, 'method', l.method, 'price_type', l.price_type,"]]],
  ['dealer_stock_csv', [
    ["case when r->>'method' = 'classified' then 'Asking price' else 'Auction' end,", "case when r->>'method' = 'classified' then case r->>'price_type' when 'poa' then 'Price on application' when 'plus_gst' then 'Asking price, shown plus GST' else 'Asking price' end else 'Auction' end,"],
  ]],
  ['dealer_offers', [["'title', l.title, 'asking_price', l.asking_price,", "'title', l.title, 'asking_price', l.asking_price, 'price_type', l.price_type,"]]],
  ['admin_listings', [["l.start_price, l.buy_now_price,", "l.method, l.asking_price, l.price_type, l.start_price, l.buy_now_price,"]]],
];

for (const [name, changes] of COPIES) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only this changed`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...sql.matchAll(/create or replace function public\.([a-z_0-9]+)\(/g)].map((m) => m[1]);
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file)).sort(), COPIES.map(([n]) => n).sort());
// (migration 165 puts boosts in the default order: boosts.test.mjs holds its search_lots() to this one; migration 175 only reads from somewhere quicker:
// rush.test.mjs and the database test)
const later = writtenAgain(COPIES.map(([n]) => n), file).filter((f) => !/000(165|175)_/.test(f));
ok('copies: nothing after migration 164 changes them again but migrations 165 and 175 (or this list moves on)', later.length === 0, later.join(', '));

// ---------- what each way is for, and the refusals ----------
const listed = (s) => s.replace(/'/g, '').split(',').map((x) => x.trim());
const ways = fnText(sql, 'price_way_categories');
same('categories: plus GST is trucks, buses and trailers', listed(/when 'plus_gst' then array\[([^\]]*)\]/.exec(ways)[1]), [...P.PRICE_WAY_CATEGORIES.plus_gst]);
same('categories: and on application those and boats', listed(/when 'poa' then array\[([^\]]*)\]/.exec(ways)[1]), [...P.PRICE_WAY_CATEGORIES.poa]);
ok('categories: each one we sell, never parts or gear', Object.values(P.PRICE_WAY_CATEGORIES).flat().every((c) => MARKET_CATEGORIES.includes(c) && !isPartsCategory(c)));
const { missing, check, ...theirs } = P.PRICE_WAY_ERRORS;
const refusals = [...sql.matchAll(/raise exception 'price_way:((?:[^']|'')*)'/g)].map((m) => errorWords(`price_way:${m[1].replaceAll("''", "'")}`).text);
ok('refusals: each one the database makes is one of ours, and ours are all there', refusals.length >= 6 && refusals.every((s) => Object.values(theirs).includes(s))
  && Object.values(theirs).every((s) => refusals.includes(s)), JSON.stringify(refusals.filter((s) => !Object.values(theirs).includes(s))));
ok('refusals: the form\'s own say what to do', missing === 'Set the price before GST.' && check === 'Check the price before GST.');
ok('refusals: a watchlist offer on one with no price is something extra', errorWords('watch_offer_poa').text.includes('something extra'));

// ---------- the sums ----------
ok("sums: the database's", /ceil\(p \* 11 \/ 10\)/.test(fnText(sql, 'with_gst')) && /floor\(p \* 10 \/ 11\)/.test(fnText(sql, 'before_gst')), fnText(sql, 'with_gst'));
{
  let bad = 0;
  for (let before = 1; before <= 200000; before++) {
    const full = P.withGst(before);
    // never less than the two together, never a dollar more; and the price before it is the one the dealer gave
    if (full * 10 < before * 11 || (full - 1) * 10 >= before * 11 || P.beforeGst(full) !== before) bad++;
  }
  for (let full = 11; full <= 200000; full++) if (P.fullPrice(P.beforeGst(full), full) !== full) bad++;
  ok('sums: the full price is never under the price before GST with its GST, for every whole dollar to $200,000, and a kept price stays to the dollar', bad === 0, bad);
}
same('sums: $45,000 + GST is $49,500, and back', [P.withGst(45000), P.beforeGst(49500), P.fullPrice(45000, 49500), P.fullPrice(45455, 50000), P.fullPrice(null, 50000)], [49500, 45000, 49500, 50001, null]);

// ---------- what buyers read ----------
const full = { price_type: 'asking', asking_price: 49500, near_offer: true }, plus = { ...full, price_type: 'plus_gst' }, poa = { price_type: 'poa', asking_price: null, start_price: 0, near_offer: false };
same('words: the full price', [P.askingView(full), P.askingText(full), P.askingText(full, true), P.askingShort(full)], [{ poa: false, price: '$49,500', full: null }, '$49,500', '$49,500 or near offer', '$49,500']);
same('words: plus GST, always with the full price', [P.askingView(plus), P.askingText(plus), P.askingShort(plus)], [{ poa: false, price: '$45,000 + GST', full: '$49,500' }, '$45,000 + GST ($49,500 including GST)', '$49,500']);
same('words: on application', [P.askingView(poa), P.askingText(poa, true), P.askingShort(poa)], [{ poa: true, price: 'Price on application', full: null }, 'Price on application', 'Price on application']);
same('words: a list that gives only a price: none is on application', [P.askingText({ asking_price: null, start_price: 0 }), P.askingText({ asking_price: 18500 })], ['Price on application', '$18,500']);
const sql_words = fnText(sql, 'asking_price_words');
ok("words: the database's say the same", sql_words.includes("' + GST ($'") && sql_words.includes("' including GST)'") && sql_words.includes("then 'price on application'"), sql_words);

// ---------- the form ----------
const form = { ...BLANK_LISTING, category: 'trucks', kind: 'tipper', title: '2027 Isuzu FRR', sale: 'classified' }, all = ['asking', 'plus_gst', 'poa'];
const price = (f, w = all) => stepProblem('price', { ...form, ...f }, { business: true, ways: w });
same('form: plus GST keeps the full price', [price({ price_type: 'plus_gst', price_before_gst: '45000' }), listingRow({ ...form, price_type: 'plus_gst', price_before_gst: '45000' })].map((x) => (x ? { p: x.price_type, a: x.asking_price, s: x.start_price } : x)),
  [null, { p: 'plus_gst', a: 49500, s: 49500 }]);
{
  const r = listingRow({ ...form, price_type: 'poa', condition: 'new', near_offer: true, asking_price: '49500' });
  same('form: on application keeps no price', { p: r.price_type, a: r.asking_price, s: r.start_price, n: r.near_offer, c: r.condition }, { p: 'poa', a: null, s: 0, n: false, c: 'new' });
  same('form: and comes back as it was', [formFromRow({ ...r, method: 'classified' }).price_type, formFromRow({ ...r, method: 'classified' }).condition, formFromRow({ ...r, method: 'classified' }).asking_price], ['poa', 'new', '']);
}
same('form: who and what', [price({ price_type: 'poa', condition: 'new' }, null), price({ price_type: 'poa', condition: 'new' }, ['asking']), price({ price_type: 'plus_gst', price_before_gst: '45000' }, ['asking', 'poa']), price({ price_type: 'poa' }),
  price({ price_type: 'poa', condition: 'new', registration: 'registered' }), price({ price_type: 'poa', condition: 'new', category: 'cars' }), price({ price_type: 'plus_gst', price_before_gst: '45000', category: 'boats' }), price({ price_type: 'plus_gst' })],
[theirs.package, theirs.package, theirs.gst, theirs.isNew, theirs.registered, theirs.poaFor, theirs.plusFor, missing]);
ok('form: what it says it is stays, whichever way its price shows (migration 168)', ['new', 'demo', 'used'].every((c) => listingRow({ ...form, asking_price: '49500', condition: c }).condition === c
  && listingRow({ ...form, price_type: 'plus_gst', price_before_gst: '45000', condition: c }).condition === c) && listingRow({ ...form, asking_price: '49500' }).condition === null);
ok('form: a category that can\'t show it another way shows the full price', listingRow({ ...form, category: 'cars', price_type: 'plus_gst', price_before_gst: '45000', asking_price: '49500' }).price_type === 'asking');

// ---------- on every screen ----------
{
  // the full price beside the one before GST (Australian Consumer Law s 48), wherever either is shown: a screen takes both from
  // askingView(), or the full one alone; it never works a price before GST out, or types one, for itself
  const files = (dir, ext) => fs.readdirSync(new URL(`../../${dir}`, import.meta.url), { recursive: true }).map((f) => `${dir}/${f}`)
    .filter((f) => ext.test(f) && !/\.(spec|test)\./.test(f));
  const screens = [...files('web/src/app', /\.ts$/), ...files('src/app', /\.tsx$/), ...files('src/components', /\.tsx$/), ...files('mobile/src', /\.tsx$/),
    ...files('ios/Tyrebiter/Sources', /\.swift$/), ...files('android/app/src/main/java/au/com/tyrebiter/app/ui', /\.kt$/)].map((f) => [f, read(f)]);
  const shows = screens.filter(([, s]) => /askingView\(/.test(s));
  ok('screens: the ones that show how a price is asked are found', shows.length >= 15 && ['web/src/app/shared/lot-card.ts', 'ios/Tyrebiter/Sources/Cards.swift', 'android/app/src/main/java/au/com/tyrebiter/app/ui/Cards.kt']
    .every((f) => shows.some(([x]) => x === f)), shows.map(([f]) => f));
  same('screens: each shows the full price', shows.filter(([, s]) => !/\.full\b|\.short\b/.test(s)).map(([f]) => f), []);
  // Start a listing works it out both ways as the seller types; nothing else does
  same('screens: none works one out for itself', screens.filter(([f, s]) => !/list-item\.ts$|ListItemView\.swift$|\/ListItem\.kt$/.test(f) && /\b(beforeGst|withGst)\(/.test(s)).map(([f]) => f), []);
  const asks = screens.filter(([, s]) => /asking_price|askingPrice/.test(s));
  same('screens: none types one', asks.filter(([, s]) => /\+ GST/.test(s)).map(([f]) => f), []);
  // and as big: the same style on each platform's listing page
  const style = (f, one, both) => { const m = [...read(f).matchAll(one)].map((x) => x[1]); return m.length === both && new Set(m).size === 1; };
  ok('screens: as big as the price before GST, on every platform', style('web/src/app/shared/asking-box.ts', /class="(\w+)"[^>]*data-testid="asking-(?:price|full)"/g, 2)
    && style('src/components/AskingBox.tsx', /className="(\w+)"[^>]*data-testid="asking-(?:price|full)"/g, 2) && style('mobile/src/ui/AskingBox.tsx', /<T v="(\w+)"[^>]*>\{ask\.(?:price|full)\}/g, 2)
    && style('ios/Tyrebiter/Sources/AskingBox.swift', /(figure)\((?:ask\.price|full)\)\.accessibilityIdentifier/g, 2)
    && style('android/app/src/main/java/au/com/tyrebiter/app/ui/AskingBox.kt', /style = (T\.\w+), modifier = Modifier\.testTag\("asking-(?:price|full)"\)/g, 2));
}

// ---------- never $0 ----------
const base = { id: 1, title: 'x', suburb: 'Yatala', state: 'QLD', method: 'classified', bid_count: 0, current_bid: null, buy_now_price: null, ends_at: '2027-02-01T00:00:00Z' };
const said = [suggestEmailLine({ ...base, ...poa }), newsletterBody([{ ...base, ...poa }], [], { fees: DEFAULT_FEES, siteUrl: 'https://x.example', market: true }), JSON.stringify(marketCompareRows([{ ...base, ...poa, status: 'live', category: 'trucks' }], String))];
ok('no price: emails and Compare say it\'s on application, never $0', said.every((s) => /price on application/i.test(s) && !/\$0\b/.test(s)), said.join(' | '));
ok('no price: the finance page starts at its own figure', financeStartPrice({ method: 'classified', asking_price: null, start_price: 0 }, null) === financeStartPrice(null, null));
ok('no price: the search puts it last whichever way prices are sorted, and in no range', fnText(sql, 'search_lots').includes("when 'price_desc' then p || ' desc nulls last'") && (fnText(sql, 'search_price').match(/nullif\(greatest\(l\.current_bid, l\.start_price\), 0\)/g) ?? []).length === 2
  && /"price_desc" => \[Desc\(price, nullsLast: true\)\]/.test(read('api/src/Tyrebiter.Api/Search/EngineQuery.cs')));
same('payment: how the price on the listing includes GST, by the way it shows', [{ price_type: 'asking' }, { price_type: 'plus_gst' }, { price_type: 'poa' }, { price_type: 'poa', gst_status: 'none' }].map((l) => gstLine({ gst_status: 'inc', ...l })),
  [LOT_WORDS.gstInc, 'The seller is registered for GST: the full price includes it, and they give you a tax invoice.', 'The seller is registered for GST: when you ask for the price, ask for the one with GST in it. They give you a tax invoice.', '']);
ok('finance: worked out on the full price, and it says so', FINANCE_BOX.note({ amount: 71500, months: 60, rate: 6.99, basis: 'x' }, false, true, 'plus_gst').includes('$71,500 (the full price, including GST) over 5 years')
  && FINANCE_PAGE.listing(9, false, true, 'plus_gst').includes('The price shown is its full price, including GST.') && FINANCE_PAGE.listing(9, false, true, 'poa').includes('Its price is on application'));
ok('was and now: with GST named when the price shows without it', /including GST/.test(JSON.stringify(saleLines({ method: 'classified', price_type: 'plus_gst', asking_price: 49500, was_price: 55000, sale_ends_at: '2027-01-02T09:00:00Z' }, Date.parse('2026-12-29T00:00:00Z')))));
{
  const lines = watchOfferLines({ id: 1, store: 'Westside Trucks', slug: 'w', kind: 'extra', price: null, was: null, asking: null, extra: 'A free first service', last_day: '2027-01-02', state: 'QLD', ends_at: '2027-01-02T14:00:00Z' });
  ok('watchlist offers: something extra on one with no price', !/\$/.test(JSON.stringify(lines)) && JSON.stringify(lines).includes('A free first service'), JSON.stringify(lines));
}

// ---------- files and software ----------
ok('stock files: a price before GST has a column of its own, and Price says it\'s the full one', STOCK_COLUMNS.some((c) => c.key === 'price_before_gst') && /including every charge/.test(STOCK_COLUMNS.find((c) => c.key === 'asking_price').what));
ok('stock files: one that says there\'s more to pay is refused, not listed as it is', /full price a buyer pays/.test(STOCK_WORDS.priceMore) && /full price/.test(STOCK_WORDS.priceFull) && STOCK_WORDS.priceMatch.includes('{ex} plus GST is {full}'));
ok('our API: how it shows, and the price before GST', ['price_type', 'price_before_gst'].every((k) => JSON.stringify(API_FIELDS).includes(`"${k}"`)));

console.log(`price ways: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
