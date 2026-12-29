// Stock uploads and dealer feeds (migration 77; src/lib/stockFile.ts): the file's columns and the names each goes by
// (no name belongs to two columns), what a cell can say (every key a real category, kind, fuel or gearbox), the
// declarations a business makes once (held to the API's and the register's), the template, and words that never
// promise views or sales and never say "vehicle" where it can be anything.
import fs from 'fs';
import * as S from '../../src/lib/stockFile.ts';
import { CAT, FUELS, TRANS } from '../../src/lib/vehicles.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { DEALER_NAV } from '../../src/lib/dealerWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, MARKET_SELLER_TERMS, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// the columns: keys once, heads once, every name belongs to one column (or the reader couldn't tell them apart)
const keys = S.STOCK_COLUMNS.map((c) => c.key);
ok('columns: each key once', new Set(keys).size === keys.length, keys);
const owner = new Map();
const clash = [];
for (const c of S.STOCK_COLUMNS) for (const n of [c.head, ...c.names].map(norm)) { if (owner.has(n) && owner.get(n) !== c.key) clash.push([n, owner.get(n), c.key]); owner.set(n, c.key); }
ok('columns: no name belongs to two columns', clash.length === 0, clash);
ok('columns: the stock number and the price are needed, and a feed always has them', S.STOCK_COLUMNS.find((c) => c.key === 'stock_ref')?.need === true
  && S.STOCK_COLUMNS.find((c) => c.key === 'asking_price')?.need === true);
const price = S.STOCK_COLUMNS.find((c) => c.key === 'asking_price').names;
ok('columns: a drive-away price is read before a plain price (the single price, ACL s 48)', price.indexOf('drive away price') < price.indexOf('price') && price.indexOf('drive away price') >= 0, price);
ok('columns: "Photo 1", "Image URL 2" and "Picture3" are photos by their numbers, "Photos" is not numbered',
  ['photo 1', 'image url 2', 'picture3', 'img 12'].every((n) => S.STOCK_PHOTO_COLUMN.test(n)) && !S.STOCK_PHOTO_COLUMN.test('photos'));
ok('columns: every example is in its own column (the template reads back)', S.STOCK_COLUMNS.every((c) => typeof c.example === 'string'));

// what a cell can say: every target a real category (sold here), kind, fuel or gearbox
const catBad = Object.entries(S.STOCK_VALUES.categories).filter(([, v]) => {
  const [cat, kind] = v.split(':');
  return !MARKET_CATEGORIES.includes(cat) || (kind && !CAT[cat]?.kinds.some(([k]) => k === kind));
});
ok('values: every category name leads to a category we sell (and a kind it has)', catBad.length === 0, catBad);
const kindBad = Object.entries(S.STOCK_VALUES.kinds).flatMap(([cat, m]) => Object.entries(m).filter(([, k]) => !CAT[cat]?.kinds.some(([x]) => x === k)).map((x) => [cat, ...x]));
ok('values: every kind name leads to a kind of its category', kindBad.length === 0, kindBad);
ok('values: fuels and gearboxes are List an item\'s', Object.keys(S.STOCK_VALUES.fuels).every((k) => FUELS.some(([f]) => f === k))
  && Object.keys(S.STOCK_VALUES.transmissions).every((k) => TRANS.some(([t]) => t === k)));
ok('values: the states by code and name', S.STOCK_VALUES.states.queensland === 'QLD' && S.STOCK_VALUES.states['australian capital territory'] === 'ACT' && S.STOCK_VALUES.states.wa === 'WA');
ok('values: a word is yes or no, never both; sold or taken off, never both', !S.STOCK_VALUES.yes.some((w) => S.STOCK_VALUES.no.includes(w))
  && !S.STOCK_VALUES.sold.some((w) => S.STOCK_VALUES.off.includes(w)));
ok('values: the marketplace\'s categories only (no utes or vans of their own: they\'re cars)', S.STOCK_CATEGORY_WORDS.every((c) => MARKET_CATEGORIES.includes(c.key))
  && S.STOCK_CATEGORY_WORDS.length === MARKET_CATEGORIES.length);

// the declarations: five, the API's keys, the register's positions; a dealer's own stock in place of a private seller's
const acks = S.DEALER_STOCK_ACKS.map(([k]) => k);
ok('declarations: five, each its own key', acks.join() === 'stock,price,duties,true,handover', acks);
ok('declarations: its own stock, single prices, its licence\'s duties', /own stock/.test(S.DEALER_STOCK_ACKS[0][1]) && /single price/.test(S.DEALER_STOCK_ACKS[1][1])
  && /statutory warranty/.test(S.DEALER_STOCK_ACKS[2][1]) && /licence number/.test(S.DEALER_STOCK_ACKS[2][1]));
const shared = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).stock;
ok('declarations and words: the API\'s are these (shared.json)', shared.acks.join() === acks.join() && JSON.stringify(shared.words) === JSON.stringify(S.STOCK_WORDS)
  && JSON.stringify(shared.columns.map((c) => c.key)) === JSON.stringify(keys));
const m77 = read('supabase/migrations/20261231000077_stock_uploads.sql');
ok('migration: one open listing a stock number, server-only tables, the description in take', m77.includes('create unique index if not exists lots_stock_ref_open')
  && m77.includes('alter table public.stock_imports enable row level security') && m77.includes('dealer_words(l.take)') && !m77.includes('dealer_words(l.body)'));

// the words: plain, never promising, and the database's refusals worded
const words = text([S.STOCK_WORDS, S.STOCK_UPLOAD_PAGE, S.DEALER_STOCK_ACKS, S.STOCK_COLUMNS]);
ok('words: never a number of views, enquiries or sales promised', !/(more|extra) (views|enquiries|leads|buyers)|sell faster|guarantee/i.test(words));
ok('words: never "vehicle" where it can be anything', !/\bvehicles?\b/i.test(words.replace(/vehicle category|vehicle identification number|passenger vehicle|sports utility vehicle|gross vehicle mass/gi, '')));
ok('words: the stock refusals are worded', ['stock_full', 'stock_listed', 'stock_gone', 'stock_running', 'stock_settings', 'stock_row'].every((c) => !errorWords(c).text.startsWith('Something')));
ok('words: every reason a business can\'t load stock, and why a photo didn\'t come in', ['no_store', 'not_live', 'not_authenticated', 'suspended', 'in_debt', 'acks', 'gst', 'running'].every((k) => S.STOCK_WORDS.cant[k])
  && ['not_image', 'too_big', 'address', 'unreachable', 'status', 'limit'].every((k) => S.STOCK_WORDS.photo[k]));
ok('page: the package, a row and the counts in words', S.STOCK_UPLOAD_PAGE.package('Premium', 1, 20) === 'Your Premium dealer package covers 20 listings at once. 1 is up now.'
  && S.STOCK_UPLOAD_PAGE.row(4, 'U3') === 'Row 4, stock number U3' && S.STOCK_UPLOAD_PAGE.row(null, 'U3') === 'stock number U3'
  && S.STOCK_UPLOAD_PAGE.photosWaiting(1) === '1 photo still to come in. Each new listing goes live once its photos are in.');
ok('page: on the dealer dashboard\'s menu', DEALER_NAV.some(([p, n]) => p === '/dealer/upload' && n === 'Stock upload'));

// the template: every column's head, then a row of examples (Excel-friendly)
const t = S.stockTemplate();
ok('template: a BOM, the heads and one example row, CRLF', t.startsWith('\uFEFF') && t.split('\r\n')[0].replace('\uFEFF', '') === S.STOCK_COLUMNS.map((c) => c.head).join(',')
  && t.trim().split('\r\n').length === 2);

// parts and gear (migrations 91 and 155): Buy Now only from a file, the way the reference site's bulk listing tool takes them
const col = (k) => S.STOCK_COLUMNS.find((c) => c.key === k);
ok('parts: a quantity, pick-up, shipping and shipping per item, each said to be for parts and gear',
  ['quantity', 'pickup', 'shipping', 'ship_per'].every((k) => col(k)?.what.startsWith('For parts and gear')));
ok('parts: a Buy Now price is read as the price, a drive-away price still first', price.indexOf('buy now price') > price.indexOf('drive away price') && price.indexOf('buy now price') < price.indexOf('price'));
ok('parts: shipping as the reference site writes it (cost=label; up to 10), with 0 taking a listing down',
  col('shipping').what.includes('15=Courier Australia-wide; 8=Brisbane metro') && col('shipping').what.includes('up to 10') && col('quantity').what.includes('0 takes the listing down'));
const disjoint = (...lists) => lists.every((a, i) => lists.every((b, j) => i === j || !a.some((w) => b.includes(w))));
ok('parts: a shipping word is free, none or later, never two of them', disjoint(S.STOCK_VALUES.shipFree, S.STOCK_VALUES.shipNone, S.STOCK_VALUES.shipLater));
ok('a condition is new, a demonstrator or used, never two of them, and its column says what each is (migration 168)', disjoint(...Object.values(S.STOCK_VALUES.conditions))
  && Object.keys(S.STOCK_VALUES.conditions).join() === 'new,demo,used' && /^New, Demo or Used/.test(col('condition').what) && col('condition').what.includes('Parts and gear are New or Used'));
ok('parts: every word as the reader reads it (lower case, no marks)', [...S.STOCK_VALUES.pickupOnly, ...S.STOCK_VALUES.shipFree, ...S.STOCK_VALUES.shipNone, ...S.STOCK_VALUES.shipLater,
  ...Object.values(S.STOCK_VALUES.conditions).flat()].every((w) => w === norm(w)));
ok('parts: parts and stereos by their other names', S.STOCK_VALUES.categories['auto parts'] === 'car-parts' && S.STOCK_VALUES.categories['car audio'] === 'car-stereos'
  && S.STOCK_VALUES.categories['wheels and tyres'] === 'car-parts:wheels-tyres');
ok('parts: free without a package, said on the page and when a file\'s row needs one', /free/.test(S.STOCK_UPLOAD_PAGE.noPackage) && /dealer package/.test(S.STOCK_WORDS.needPackage)
  && S.STOCK_WORDS.cant.not_live === S.STOCK_UPLOAD_PAGE.notLive && !('no_package' in S.STOCK_WORDS.cant));
const m91 = read('supabase/migrations/20261231000091_bulk_parts.sql');
ok('parts: the database lists a part Buy Now only, free, and keeps its stock level', m91.includes("v_method = 'buynow' and not coalesce(p_row->>'category' = any (parts_categories()), false)")
  && m91.includes("'Out of stock'") && m91.includes('function public.stock_quantity(') && m91.includes("when not store_live(s) then 'not_live'"));
const cs = read('api/src/Tyrebiter.Api/Services/StockImport.cs') + read('api/src/Tyrebiter.Api/Words/Stock.cs');
const usedWords = [...cs.matchAll(/(?<![A-Za-z.])(?:Stock\.)?Words\("([a-zA-Z_.]+)"/g)].map((m) => m[1]).filter((w) => !w.endsWith('.'));
const hasWord = (path) => path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), S.STOCK_WORDS) !== undefined;
ok('words: each the API reads is there', usedWords.length > 20 && usedWords.every(hasWord), usedWords.filter((w) => !hasWord(w)));

// the legal copy says so
ok('legal: the seller terms, Help and Privacy describe stock files', text(MARKET_SELLER_TERMS).includes('Stock files.') && text(MARKET_HELP).includes('Can I load my stock from a spreadsheet or my dealer software?')
  && text(MARKET_PRIVACY).includes('If your business loads its stock from files'));
ok('legal: the register settles it', read('docs/legal-basis.md').includes('## 31. Stock uploads and dealer feeds'));

console.log(`stock: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
