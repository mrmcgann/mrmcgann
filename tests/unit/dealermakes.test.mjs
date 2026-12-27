// Dealers by make (migration 111; src/lib/dealerMakes.ts): the reference site's "Dealers by Make" ("Nissan Dealers in NZ"),
// with the one thing the reference site's lists say about a business checked first: that the maker authorised it. The database's
// lists and refusals word for word; every make on our list fits what the database keeps and has an address the directory
// reads; a store's page as it was, with its makes added; who asks (the settings right) and who decides (our team); the
// queue; the menu, the team's activity, our team's words; and the words, never "vehicle".
import fs from 'fs';
import * as M from '../../src/lib/dealerMakes.ts';
import * as W from '../../src/lib/dealerWords.ts';
import * as TW from '../../src/lib/teamWords.ts';
import * as D from '../../src/lib/dealerDirectory.ts';
import { STORE_PAGE } from '../../src/lib/pageWords.ts';
import { STORES_ADMIN } from '../../src/lib/staffWords.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { QUEUE_DAYS, QUEUE_KINDS, QUEUE_PAGE, queueTitle, queueDetail, queueLink } from '../../src/lib/queueWords.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m109 = read('supabase/migrations/20261231000109_other_locations.sql');
const m111 = read('supabase/migrations/20261231000111_dealers_by_make.sql');
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?\\$\\$;`).exec(sql)?.[0] || '';
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// what a make can be for, each in words, and how many: the database's
ok('categories: the database\'s, in its order', fnOf(m111, 'dealer_make_categories').includes(`array[${M.MAKE_CATEGORIES.map((k) => `'${k}'`).join(', ')}]`));
const kinds = fnOf(m111, 'dealer_make_kind');
ok('kinds: each word for word', M.MAKE_CATEGORIES.every((k) => kinds.includes(`when '${k}' then '${M.MAKE_KINDS[k]}'`)), kinds);
ok('max: 30, as store_makes_max() says', M.STORE_MAKES_MAX === 30 && fnOf(m111, 'store_makes_max').includes('select 30'));
ok('categories: each one the marketplace sells', M.MAKE_CATEGORIES.every((k) => MARKET_CATEGORIES.includes(k) && M.isMakeCategory(k))
  && !M.isMakeCategory('car-parts') && !M.isMakeCategory('utes') && !M.isMakeCategory(null));

// every make on our list: what the database keeps (its check), the same address both ways, one the directory reads, and
// never two makes at one address
const keep = /^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$/;
ok('make: the database checks what it keeps the same way', m111.includes("constraint store_makes_make check (make ~ '^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$')")
  && fnOf(m111, 'store_makes_ask').includes("if v_make !~ '^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$' then raise exception 'store_makes:choose a make'; end if;"));
const sqlSlug = (p) => p.trim().toLowerCase().replace(/[^a-z0-9 -]+/g, '').replace(/[ -]+/g, '-') || null;
ok('address: dealer_make_slug() as written here', fnOf(m111, 'dealer_make_slug').includes("regexp_replace(regexp_replace(lower(btrim(coalesce(p, ''))), '[^a-z0-9 -]+', '', 'g'), '[ -]+', '-', 'g')"));
const all = M.checkableMakes();
ok('our list: makes for every kind', all.length > 60 && M.makeChoices().every((g) => g.makes.length > 0), M.makeChoices().map((g) => [g.key, g.makes.length]));
ok('our list: each one the database keeps', all.every((m) => keep.test(m)), all.filter((m) => !keep.test(m)));
ok('our list: each one\'s address the same as the database\'s', all.every((m) => sqlSlug(m) === M.makeSlug(m)), all.filter((m) => sqlSlug(m) !== M.makeSlug(m)));
const reads = /^[a-z0-9]+(-[a-z0-9]+)*$/;
ok('our list: each address one the directory reads', fnOf(m111, 'dealer_directory').includes("char_length(mk) <= 40 and mk ~ '^[a-z0-9]+(-[a-z0-9]+)*$'")
  && all.every((m) => reads.test(M.makeSlug(m)) && M.makeSlug(m).length <= 40), all.filter((m) => !reads.test(M.makeSlug(m))));
ok('our list: never two makes at one address', new Set(all.map(M.makeSlug)).size === all.length);
ok('our list: each found again from its address', all.every((m) => M.makeOfSlug(M.makeSlug(m)) === m) && M.makeOfSlug('nothing-like-it') === null && M.makeOfSlug('') === null
  && M.makeOfSlug('Mercedes-Benz') === (all.includes('Mercedes-Benz') ? 'Mercedes-Benz' : null));
ok('a make as our list writes it, for what it\'s for', M.makeFor('cars', '  toyota ') === 'Toyota' && M.makeFor('trucks', 'ISUZU') === 'Isuzu'
  && M.makeFor('boats', 'Toyota') === null && M.makeFor('car-parts', 'Toyota') === null && M.makeFor('cars', '') === null
  && M.makeFor('cars', 'mercedes  benz') === null && M.makeFor('cars', 'mercedes-benz') === 'Mercedes-Benz');

// in words
ok('words: a make with what for, and a store\'s line', M.makeWhat('Toyota', 'cars') === 'Toyota (cars)' && M.makeWhat('Jayco', 'caravans') === 'Jayco (caravans and motorhomes)'
  && M.kindsLine(['buses', 'cars']) === 'cars and buses' && M.kindsLine(['trucks', 'cars', 'buses']) === 'cars, buses and trucks' && M.kindsLine(null) === ''
  && M.authorisedLine([{ make: 'Isuzu', slug: 'isuzu', categories: ['trucks'] }, { make: 'Toyota', slug: 'toyota', categories: ['buses', 'cars'] }]) === 'Isuzu (trucks) and Toyota (cars and buses)'
  && M.authorisedLine([]) === '' && M.authorisedSentence([{ make: 'Yamaha', slug: 'yamaha', categories: ['motorbikes', 'boats'] }]) === 'Authorised dealer for Yamaha (motorbikes and boats).'
  && M.authorisedSentence(null) === '');
ok('words: the store page\'s', STORE_PAGE.authorised === 'Authorised dealer for');

// every refusal, word for word with the database's (a passthrough, capitalised with a full stop), and each the page says
// first is one of them
const said = (t) => `${t[0].toUpperCase()}${t.slice(1)}.`;
const refusals = [...m111.matchAll(/'store_makes:((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'"));
ok('refusals: the database\'s', refusals.length >= 10, refusals);
ok('refusals: each the page says first, word for word', Object.values(M.MAKE_ERRORS).every((w) => refusals.map(said).includes(w)), Object.values(M.MAKE_ERRORS));
ok('refusals: passed through in the API\'s words', errorWords('store_makes:choose a make').text === M.MAKE_ERRORS.make
  && errorWords("store_makes:the link needs to start https:// and be the address of a page on the maker's website").text === M.MAKE_ERRORS.link
  && errorWords('store_makes:Toyota (cars) is on your store already').text === 'Toyota (cars) is on your store already.'
  && errorWords("store_makes:you've asked us to check 20 makes today. Try again tomorrow").text === "You've asked us to check 20 makes today. Try again tomorrow.");
ok('checked first: what for, then the make, then the link', M.makeProblem({}) === M.MAKE_ERRORS.category && M.makeProblem({ category: 'cars' }) === M.MAKE_ERRORS.make
  && M.makeProblem({ category: 'cars', make: 'Toyota', link: 'http://toyota.example/dealers' }) === M.MAKE_ERRORS.link
  && M.makeProblem({ category: 'cars', make: 'toyota', link: ' https://www.toyota.example/dealers ' }) === null
  && M.makeProblem({ category: 'cars', make: 'Toyota', link: '' }) === null);
ok('the link: the dealer services\' rule', m111.includes('constraint store_makes_link check (link is null or public.dealer_service_link_ok(link))'));

// the table: anyone reads what's shown on a store on show (never who asked or how we checked); everything else through
// the functions
ok('read: what\'s shown, on a store on show', m111.includes("using (status = 'approved' and exists (select 1 from public.stores s where s.id = store_makes.store_id and public.store_live(s)));")
  && m111.includes('grant select (store_id, category, make, make_slug, status) on public.store_makes to anon, authenticated;')
  && m111.includes('revoke all on public.store_makes from public, anon, authenticated;'));
ok('checked: an approved make says how, a make we ended says why', m111.includes("constraint store_makes_checked check (status <> 'approved' or (checked_at is not null and char_length(coalesce(note, '')) between 5 and 300))")
  && m111.includes("constraint store_makes_why check (not ended_by_us or char_length(coalesce(why, '')) between 5 and 300)"));
ok('once: one open a make and what for', m111.includes("create unique index if not exists store_makes_open on public.store_makes (store_id, category, lower(make)) where status in ('asked', 'approved');"));
ok('in the admin log', m111.includes("create trigger zz_audit_admin after insert or update or delete on public.store_makes for each row execute function public.audit_admin_write('id');"));

// the store's page: migration 109's, with its makes added
const page = fnOf(m111, 'store_page');
const line = ",\n      'makes', store_makes_shown(s.id))";
ok("store page: migration 109's, with its makes added", page.includes(line) && page.replace(line, ')') === fnOf(m109, 'store_page'), page.slice(-200));
ok('store page: only what\'s been checked', fnOf(m111, 'store_makes_shown').includes("m.status = 'approved'"));

// the directory: migration 110's, with the make (no suburb or kind with it)
const dir = fnOf(m111, 'dealer_directory');
ok('directory: by make, and each dealer\'s makes', dir.includes('p_make text default null') && dir.includes('and (ok.mk is null or ok.mk = any (d.makes))')
  && dir.includes("(mk is null or (tw is null and ty is null"));
ok('directory: the 5-argument one is gone', m111.includes('drop function if exists public.dealer_directory(text, text, text, text, int);'));
ok('directory: read as whoever asks', /function public\.dealer_directory\([\s\S]*?language sql stable set search_path = public as/.test(dir) && !dir.includes('security definer'));

// who asks and takes off: the settings (the owner, a manager); who decides: our team
for (const f of ['store_makes', 'store_makes_ask', 'store_makes_cancel', 'store_makes_remove']) ok(`right: ${f} needs the settings`, fnOf(m111, f).includes("dealer_need('settings')"));
ok('right: the page needs the settings', TW.pageRight('/dealer/makes') === 'settings');
const admin = fnOf(m111, 'admin_store_make');
ok('staff: only our team, saying how or why', admin.includes("if not is_admin() then raise exception 'forbidden'; end if;") && admin.includes("raise exception 'reason_needed'"));
ok('staff: how it was checked stays ours; why it was declined or taken off is the business\'s', admin.includes("note = v_note where id = m.id;") && admin.includes("ended_by_us = true, why = v_note")
  && fnOf(m111, 'store_makes').includes("'why', case when m.ended_by_us then m.why end") && !fnOf(m111, 'store_makes').includes("'note'"));
ok('grants: anyone\'s, the server\'s, a member\'s', m111.includes("'public.dealer_directory(text, text, text, text, int, text)', 'public.dealer_directory_index()', 'public.store_page(text)'")
  && m111.includes("foreach f in array array['public.store_makes_shown(bigint)', 'public.store_makes_prune()', 'public.queue_items()']")
  && m111.includes("'public.store_makes_remove(bigint)', 'public.admin_store_make(bigint, text, text)'"));

// the queue: two business days, and each one shown again a year after it was last checked
ok('queue: two business days', QUEUE_DAYS.make === 2 && m111.includes('"licence": 2, "make": 2,') && QUEUE_KINDS.some((k) => k.key === 'make'));
const items = fnOf(m111, 'queue_items');
ok('queue: asked, or a year since its last check', items.includes("m.status = 'asked'") && items.includes("interval '1 year'"));
const item = { kind: 'make', item: '5', facts: { store: 12, name: 'Wacol Toyota', make: 'Toyota', kind: 'cars', link: 'https://www.toyota.example/dealers', again: false } };
ok('queue: in words, opening the store', queueTitle(item) === 'Toyota (cars): Wacol Toyota'
  && queueDetail(item) === `${QUEUE_PAGE.makeAsked} · ${QUEUE_PAGE.makeLink(item.facts.link)}`
  && queueDetail({ ...item, facts: { ...item.facts, again: true, link: null } }).startsWith('Back: a year since')
  && JSON.stringify(queueLink(item)) === JSON.stringify({ path: '/admin/stores', query: { id: '12' } }));

// the menu, the team's activity and our team's words
const nav = W.DEALER_NAV.map(([p]) => p);
ok('menu: Authorised makes after Other locations', nav.indexOf('/dealer/makes') === nav.indexOf('/dealer/locations') + 1
  && W.DEALER_NAV.some(([p, n]) => p === '/dealer/makes' && n === M.MAKES_PAGE.title));
ok('activity: the kinds the database keeps', m111.includes("'make_ask', 'make_cancel', 'make_remove', 'make_decision'));"));
const act = (action, detail) => TW.activityLine({ who: 'Sue Staff', action, detail });
ok('activity: in words', act('make_ask', { make: 'Toyota', kind: 'cars' }) === 'Sue Staff asked us to check Toyota (cars)'
  && act('make_cancel', { make: 'Toyota', kind: 'cars' }) === 'Sue Staff cancelled the ask to check Toyota (cars)'
  && act('make_remove', { make: 'Toyota', kind: 'cars' }) === "Sue Staff took Toyota (cars) off the store's authorised makes"
  && act('make_decision', { tyrebiter: true, decision: 'approve', make: 'Isuzu', kind: 'trucks' }) === "Tyrebiter added Isuzu (trucks) to the store's authorised makes"
  && act('make_decision', { tyrebiter: true, decision: 'decline', make: 'Isuzu', kind: 'trucks' }) === "Tyrebiter couldn't add Isuzu (trucks) to the store's authorised makes"
  && act('make_decision', { tyrebiter: true, decision: 'remove', make: 'Isuzu', kind: 'trucks' }) === "Tyrebiter took Isuzu (trucks) off the store's authorised makes");
ok('staff words: each action said', ACTION_WORDS.makeApproved.includes('its owner has been told') && ACTION_WORDS.makeDeclined.includes('told why')
  && ACTION_WORDS.makeConfirmed.includes('a year') && /staff only/.test(STORES_ADMIN.makeApproveHow) && /owner sees/.test(STORES_ADMIN.makeDeclineWhy)
  && STORES_ADMIN.makesToCheck(3) === 'Makes to check (3)' && STORES_ADMIN.makeLine('Toyota', 'cars', 'shown') === 'Toyota (cars): shown');
const storesPage = read('web/src/app/pages/admin/stores.ts');
const everyday = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs');
ok('staff: Admin -> Stores decides, and the API takes it', storesPage.includes('action="store-make"') && everyday.includes('case "store-make":'));

// the directory's words by make: the reference site's headings, and what we checked
ok('directory: a make\'s heading and lede', D.directoryTitle(D.directoryPlace(null, null, 'toyota')) === 'Toyota dealers in Australia'
  && D.directoryTitle(D.directoryPlace(null, null, 'toyota', 'qld')) === 'Toyota dealers in Queensland'
  && D.directoryPlace(null, null, 'nothing-like-it') === null && D.directoryPlace(null, null, 'toyota', 'nz') === null
  && D.directoryLede(D.directoryPlace(null, null, 'toyota', 'qld')).includes("We check each one is on Toyota's own dealer list before it shows here, and again every year."));
ok('directory: each make with a dealer, and each in a state, in the sitemap', JSON.stringify(D.directoryPaths({
  makes: [{ slug: 'toyota', name: 'Toyota', dealers: 2 }, { slug: 'nothing-like-it', name: 'Nothing', dealers: 1 }, { slug: 'isuzu', name: 'Isuzu', dealers: 0 }],
  make_states: [{ slug: 'toyota', name: 'Toyota', state: 'QLD', dealers: 1 }, { slug: 'toyota', name: 'Toyota', state: 'NZ', dealers: 1 }],
})) === JSON.stringify(['/dealers/make/toyota', '/dealers/make/toyota/qld']));
ok('directory: a make\'s address', D.directoryHref({ make: 'toyota', state: 'QLD' }) === '/dealers/make/toyota/qld' && D.directoryHref({ make: 'toyota' }) === '/dealers/make/toyota');

// never "vehicle", never a maker's logo, never "official", "approved by" or a promise for the maker
const words = text(M.MAKES_PAGE) + text(M.MAKE_ERRORS) + STORE_PAGE.authorised + STORES_ADMIN.makesLede;
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(words));
ok('words: never "official" or a word for the maker\'s endorsement', !/\bofficial|endorse|recommended by|approved by\b/i.test(words + D.DIRECTORY_WORDS.authorised('Toyota', 'cars')));
const webMakes = read('web/src/app/pages/dealer/makes.ts') + read('web/src/app/pages/store.ts') + read('web/src/app/pages/dealers.ts');
ok('pages: no maker\'s logo', !/logo/i.test(read('web/src/app/pages/dealer/makes.ts')) && !/make[A-Za-z]*Logo|makeLogo|make_logo/.test(webMakes));

// the legal copy says it
const terms = text(LEGAL_DOCS);
ok('legal: the buyer terms, seller terms, Help and Privacy say so', terms.includes('<b>Authorised makes.</b>') && terms.includes("What's an authorised dealer?")
  && terms.includes('How do I show the makes my business is an authorised dealer for?') && terms.includes('the makes you ask us to show it')
  && terms.includes('The directory also lists the authorised dealers for a make') && terms.includes('Australian Consumer Law s 29(1)(h)')
  && terms.includes('a make a store asked us to show for 12 months after'));

console.log(`dealers by make: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
