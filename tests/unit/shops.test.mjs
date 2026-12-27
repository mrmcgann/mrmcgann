// A business's own online shop (migration 139; src/lib/shopWords.ts): its limits word for word with the database's, a
// product's price and title on Tyrebiter as the database works them out, a shop's address as the website reads it, the
// functions migration 139 copies held to the ones they replace (only the shop added), who can call what, the places that
// carry it (the dashboard's menu and rights, the team's roles, the stock file's words, the API's routes and the clock),
// and the legal copy that says it.
import fs from 'fs';
import * as S from '../../src/lib/shopWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { DEALER_NAV } from '../../src/lib/dealerWords.ts';
import { DEALER_PAGE_RIGHTS, TEAM_ROLES } from '../../src/lib/teamWords.ts';
import { STOCK_WORDS } from '../../src/lib/stockFile.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m139file = files.find((f) => f.includes('000139_online_shops'));
const m139 = read(MIG + m139file);
const said = (s) => errorWords(`online_shop:${s}`).text;

// ---- the limits: the database's own (snake_case there)
const limits = JSON.parse(`{${/function public\.shop_limits\(\) returns jsonb[\s\S]*?jsonb_build_object\(([\s\S]*?)\)\s*\$\$/.exec(m139)[1]
  .replace(/'([a-z_]+)'\s*,\s*(-?\d+)/g, '"$1": $2')}}`);
const camel = (k) => k.replace(/_([a-z])/g, (_, x) => x.toUpperCase());
ok('limits: the database\'s, word for word', Object.keys(limits).length === Object.keys(S.SHOP_LIMITS).length
  && Object.entries(limits).every(([k, v]) => S.SHOP_LIMITS[camel(k)] === v), JSON.stringify(limits));
ok('limits: 5,000 products, prices changed from -50% to 100%, checked hourly, off after a day unchecked, 8 tries to send a sale',
  S.SHOP_LIMITS.items === 5000 && S.SHOP_LIMITS.adjustMin === -50 && S.SHOP_LIMITS.adjustMax === 100 && S.SHOP_LIMITS.syncMinutes === 60
  && S.SHOP_LIMITS.staleHours === 24 && S.SHOP_LIMITS.orderTries === 8 && S.SHOP_LIMITS.keepDays === 30 && S.SHOP_LIMITS.ordersDays === 365);

// ---- a price on Tyrebiter: the database's own answers (its DB test asks shop_price() the same)
for (const [price, round, adjust, want] of [[59.95, 'nearest', 0, 60], [59.49, 'nearest', 0, 59], [59.01, 'up', 0, 60], [59.99, 'down', 0, 59], [100, 'nearest', 10, 110],
  [0.4, 'nearest', 0, 1], [0, 'nearest', 0, null], [10.005, 'nearest', -50, 5], ['59.95', null, null, 60], [1.005, 'nearest', 0, 1], [59.5, 'nearest', 0, 60],
  [59.5, 'down', 0, 59], [99.99, 'nearest', -50, 50], [10000000, 'nearest', 0, 5000000], [null, 'nearest', 0, null], ['abc', 'nearest', 0, null], [-5, 'nearest', 0, null],
  [59.995, 'down', 0, 60], [12.34, 'up', 100, 25], [12.34, 'nearest', 100, 25]]) {
  ok(`price: ${price} ${round} ${adjust}% is ${want}`, S.shopPrice(price, round, adjust) === want, S.shopPrice(price, round, adjust));
}
ok('price: the database\'s sum, to the cent in whole numbers', m139.includes("from (select round(coalesce(p_price, 0) * 100) * (100 + coalesce(p_adjust, 0)) v) x")
  && m139.includes("when 'up' then ceil(v / 10000) when 'down' then floor(v / 10000) else floor((v + 5000) / 10000) end)::int))"));
ok('price: the page\'s example', S.SHOP_PAGE.example('$59.95', '$60') === 'A product at $59.95 in your shop lists at $60.');

// ---- a title with its options, cut at a word to 80
for (const [title, options, want] of [['Brake pads', 'Front', 'Brake pads – Front'], ['  Brake   pads ', '', 'Brake pads'], ['Brake pads', '  ', 'Brake pads'],
  ['Brake pads', null, 'Brake pads'], ['Head unit', 'Black / 7 inch', 'Head unit – Black / 7 inch']]) {
  ok(`title: ${JSON.stringify([title, options])}`, S.shopTitle(title, options) === want, S.shopTitle(title, options));
}
const long = S.shopTitle('Long word '.repeat(12), null);
ok('title: cut at a word to 80', long.length <= 80 && long.endsWith('word') && long === 'Long word '.repeat(8).trim(), long);
ok('title: one word longer than 80 is cut at 80', S.shopTitle('x'.repeat(90), null) === 'x'.repeat(80));
ok('title: the database cuts the same way', m139.includes("coalesce(nullif(btrim(substring(s from '^(.{1,80})(?=\\s)')), ''), left(s, 80))")
  && m139.includes("then ' – ' || btrim(p_options)"));

// ---- a shop's address
for (const [given, want] of [['pia-parts', 'pia-parts.myshopify.com'], ['https://Pia-Parts.myshopify.com/products/x', 'pia-parts.myshopify.com'],
  ['admin.shopify.com/store/pia-parts', 'pia-parts.myshopify.com'], ['www.piaparts.com.au', null], ['pia parts', null], ['pia-parts.myshopify.com.evil.example', null],
  ['pïa-parts', null], ['', null], ['a'.repeat(201), null]]) {
  ok(`Shopify address: ${JSON.stringify(given).slice(0, 40)}`, S.shopDomain(given) === want, S.shopDomain(given));
}
for (const [given, want] of [['www.piaparts.com.au', 'https://www.piaparts.com.au'], ['http://www.piaparts.com.au/shop/', 'https://www.piaparts.com.au/shop'],
  ['https://piaparts.com.au/wp-admin/admin.php?page=wc-settings', 'https://piaparts.com.au'], ['https://192.168.1.10', null], ['https://shop.internal', null],
  ['https://user:pw@piaparts.com.au', null], ['https://piaparts.com.au:8443', null], ['ftp://piaparts.com.au', null], ['https://bücher.example', null], ['piaparts', null]]) {
  ok(`WooCommerce address: ${given}`, S.wooAddress(given) === want, S.wooAddress(given));
}
const shared = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
ok('addresses: the API reads them from the same words, with exported cases', shared.shops?.shopify?.domain === S.SHOPIFY.domain
  && read('api/src/Tyrebiter.Api/Words/Shops.cs').includes('public static string? ShopifyDomain(') && read('api/tests/Tyrebiter.Api.Tests/WordsTests.cs').includes('"wooAddress" => Shops.WooAddress(')
  && read('api/tools/export-words.mjs').includes("fn: 'shopDomain'"));

// ---- what the connection asks of each shop, and the API's copy of it
ok('Shopify: only its products, their stock and orders', S.SHOPIFY.scopes.join() === 'read_products,read_inventory,write_orders'
  && JSON.stringify(shared.shops.shopify.scopes) === JSON.stringify(S.SHOPIFY.scopes) && shared.shops.shopify.version === S.SHOPIFY.version);
ok('Shopify: told of a product\'s change, its stock and being removed', S.SHOPIFY.topics.join() === 'PRODUCTS_CREATE,PRODUCTS_UPDATE,PRODUCTS_DELETE,INVENTORY_LEVELS_UPDATE,APP_UNINSTALLED');
ok('WooCommerce: its REST API and webhooks', S.WOOCOMMERCE.version === 'wc/v3' && JSON.stringify(shared.shops.woo.topics) === JSON.stringify(S.WOOCOMMERCE.topics));
ok('the API\'s words, word for word', JSON.stringify(shared.shops.said) === JSON.stringify(S.SHOP_SAID) && JSON.stringify(shared.shops.limits) === JSON.stringify(S.SHOP_LIMITS));
const ep = read('api/src/Tyrebiter.Api/Endpoints/ShopEndpoints.cs');
ok('the API: the business\'s routes and each shop\'s', ['"/api/dealer/shop"', '"/api/dealer/shop/products"', '"/api/shops/shopify/callback"', '"/api/shops/shopify/webhook"',
  '"/api/shops/woocommerce/keys"', '"/api/shops/woocommerce/webhook/{link:long}"'].every((r) => ep.includes(r)));
ok('the API: Shopify\'s own requests to remove a shop\'s data are answered', ep.includes('case "shop/redact":') && ep.includes('customers/data_request and customers/redact'));
const clock = read('api/src/Tyrebiter.Api/Services/Clock.cs');
ok('the clock: the shops every minute, tidied daily', clock.includes('"online shops"') && clock.includes('Due("shops_prune", 5, 10)'));

// ---- refusals, as the database raises them
ok('refusals: through the website\'s words', said('choose Shopify or WooCommerce') === 'Choose Shopify or WooCommerce.'
  && said('connect your shop first') === 'Connect your shop first.' && m139.includes("raise exception 'online_shop:choose Shopify or WooCommerce'"));
ok('refusals: a stock file never takes a shop\'s stock number', STOCK_WORDS.shopRef.includes('SHOP-123') && read('api/src/Tyrebiter.Api/Words/Stock.cs').includes('ShopRef'));

// ---- the dashboard: its page, who uses it, and the team's roles word for word with the database's
const nav = DEALER_NAV.map(([p]) => p);
ok('menu: Online shop after Stock upload', nav.indexOf('/dealer/shop') === nav.indexOf('/dealer/upload') + 1
  && DEALER_NAV.find(([p]) => p === '/dealer/shop')?.[1] === S.SHOP_PAGE.menu);
ok('rights: the stock right, as the database asks', DEALER_PAGE_RIGHTS.find(([p]) => p === '/dealer/shop')?.[1] === 'stock'
  && m139.includes("dealer_need('stock')") && /dealer_shop_connect[\s\S]*?dealer_need\('settings'\)/.test(m139) && /dealer_shop_disconnect\(\) returns jsonb[\s\S]*?dealer_need\('settings'\)/.test(m139));
const roleSql = (r) => new RegExp(`when '${r}' then '([^']+)'`).exec(m139.slice(m139.indexOf('function public.dealer_role_can(')))?.[1];
ok('roles: a manager\'s and the stock role\'s include the online shop, word for word', ['manager', 'stock'].every((r) => TEAM_ROLES.find((x) => x.id === r)?.can === roleSql(r)
  && roleSql(r).includes('the online shop')), JSON.stringify([roleSql('manager'), roleSql('stock')]));
ok('routes: the website\'s page', read('web/src/app/pages/dealer/routes.ts').includes("path: 'shop'"));

// ---- the functions migration 139 copies, held to the ones they replace (only the shop added)
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
const copied = { stock_current: '000077_', stock_import_start: '000081_', stock_imports_recent: '000091_', stock_down: '000091_', stock_prune: '000081_', dealer_role_can: '000137_' };
const later = files.filter((f) => f > m139file && new RegExp(`function public\\.(${Object.keys(copied).join('|')})\\(`).test(read(MIG + f)));
ok('copies: nothing after migration 139 changes them again (or this test moves on with it)', later.length === 0, later);
const undo = {
  stock_current: (t) => t.replace(' and l.shop_item is null', ''),
  stock_import_start: (t) => t.replace("source not in ('api', 'shop')) then", "source <> 'api') then").replace("if p_source not in ('api', 'shop') then update", "if p_source <> 'api' then update"),
  stock_imports_recent: (t) => t.replace("x.source not in ('api', 'shop')", "x.source <> 'api'"),
  stock_down: (t) => t.replace(`                                  when v_source = 'api' then 'Taken down by your software'
                                  when v_source = 'shop' then 'Taken down from your online shop' else`, `                                  when v_source = 'api' then 'Taken down by your software' else`),
  stock_prune: (t) => t.replaceAll("source not in ('api', 'shop')", "source <> 'api'").replace('-- the API\'s calls and the shops\' syncs: a week', '-- the API\'s calls: a week')
    .replace("where source in ('api', 'shop') and", "where source = 'api' and"),
  dealer_role_can: (t) => t.replaceAll('stock uploads, the online shop, top picks', 'stock uploads, top picks'),
};
for (const [name, from] of Object.entries(copied)) {
  const priorFile = files.filter((f) => f < m139file && read(MIG + f).includes(`create or replace function public.${name}(`)).at(-1);
  ok(`copies: ${name} replaces the one in migration ${from.slice(3, 6)}`, priorFile?.includes(from), priorFile);
  const was = fnText(read(MIG + priorFile), name), now = fnText(m139, name);
  ok(`copies: ${name} is the one it replaces with only the shop added`, !!now && now !== was && undo[name](now) === was, `${undo[name](now ?? '')}\n---\n${was}`);
}

// ---- who can call what: the business's functions as its team; everything else the API's
ok('grants: the business\'s through its team\'s rights', ['dealer_shop()', 'dealer_shop_items(text, text, int)', 'dealer_shop_settings(jsonb)', 'dealer_shop_item(bigint, jsonb)',
  'dealer_shop_items_list(bigint[], boolean)', 'dealer_shop_check()', 'dealer_shop_connect(text, text, text, text)', 'dealer_shop_disconnect()'].every((f) => m139.includes(`'${f}'`))
  && m139.includes("execute format('grant execute on function public.%s to authenticated, service_role', f)"));
const serverFns = [...m139.matchAll(/^create or replace function public\.([a-z_]+)\(/gm)].map((x) => x[1])
  .filter((f) => !f.startsWith('dealer_') && f !== 'shop_limits');
ok('grants: every other function the server\'s alone', serverFns.every((f) => new RegExp(`'${f}\\(`).test(m139))
  && m139.includes("execute format('revoke all on function public.%s from public, anon, authenticated', f)"), serverFns.filter((f) => !new RegExp(`'${f}\\(`).test(m139)));
ok('tables: server only (row-level security, no policies)', ['shop_links', 'shop_items', 'shop_orders'].every((t) => m139.includes(`alter table public.${t} enable row level security;`))
  && !/create policy/.test(m139));
ok('tokens: never on the business\'s page', m139.includes("-- a connection as its business sees it: never a token, a key or a secret") && !/shop_link_doc[\s\S]{0,400}'token'/.test(m139));

// ---- the legal copy says it
const doc = (n) => LEGAL_DOCS[n].content;
const flat = (n) => JSON.stringify(doc(n));
const store = doc('seller-terms').find(([id]) => id === 's-store');
const shopPara = store?.[2]?.find((p) => p.startsWith('<b>Your online shop.</b>')) || '';
ok('seller terms s 11: your online shop', store?.[1] === '11. Stores (for businesses)' && S.SHOP_PAGE.agree.includes('(section 11)')
  && ['Shopify or WooCommerce', 'reads your products and their stock, and adds orders, nothing else', 'Buy Now only', 'for a day',
    "buyer's name, email, mobile", 'so you don\'t sell it twice', 'without their say-so', 'disconnect it any time'].every((w) => shopPara.includes(w)), shopPara);
ok('seller terms: the page\'s agree link goes to section 11', read('web/src/app/pages/dealer/shop.ts').includes('fragment="s-store"'));
ok('Help: can I connect my online shop?', /\["Can I connect my online shop\?","Yes, if your business sells parts and gear \(car, motorbike and boat parts, motorbike helmets and clothing, or car stereos\) in its own online shop on Shopify or WooCommerce/.test(flat('help')));
const privacy = flat('privacy');
ok('Privacy: what we collect, who sees what, how long we keep it', privacy.includes('If your business connects its online shop: the shop')
  && privacy.includes('When you buy from a business that has connected its own online shop, we send your name, email, mobile')
  && privacy.includes("the access the shop gave us is deleted straight away, and the shop's products 30 days later; the record of each sale sent to the shop is kept for a year"));
ok('Privacy: its numbers are the engine\'s', S.SHOP_LIMITS.keepDays === 30 && S.SHOP_LIMITS.ordersDays === 365);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
