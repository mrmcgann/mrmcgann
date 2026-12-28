// What a seller writes in their own listing (migration 112; src/lib/listingWords.ts), checked the way the reference site checks it:
// no word over 20 characters in a title or subtitle, a subtitle up to 50 characters with no angle brackets, and a business
// never saying its buyers have no refunds, returns, warranty or guarantees, or that it's sold as is ("no refunds for
// change of mind" is fine; a private seller may sell as is). The rules on phrases a seller writes; the database's
// patterns, limits and words, word for word; the trigger's place among the listing's own; List an item, the plan picker,
// a business's standard subtitle and staff corrections by who's selling; the refusals in the seller's words; the API's
// copy of every pattern; a business's answers (migration 113), store page and enquiry forms (migration 114), its note on
// how to pay and its watchlist offers (migration 115), its shipping words (migration 116), its feedback (migration 117);
// and the legal copy.
import fs from 'fs';
import * as L from '../../src/lib/listingWords.ts';
import { BLANK_LISTING, stepProblem, listingProblem } from '../../src/lib/listItem.ts';
import { optionsProblem, SUBTITLE_MAX, EXTRAS } from '../../src/lib/listingPlans.ts';
import { LISTING_TEXT_MAX, LISTING_TEXT_PAGE } from '../../src/lib/dealerWords.ts';
import { STOCK_COLUMNS } from '../../src/lib/stockFile.ts';
import { correctionInput } from '../../src/lib/adminActions.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { storeProblem } from '../../src/lib/stores.ts';
import { templateProblem } from '../../src/lib/shipTemplates.ts';
import { feedbackError } from '../../src/lib/feedback.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m112 = read('supabase/migrations/20261231000112_listing_words.sql');
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?\\$\\$;`).exec(sql)?.[0] || '';
const text = (x) => JSON.stringify(x);

// ---------- the rules, on what sellers write ----------
const flagged = ['Sold as is', 'SOLD AS-IS!', 'As is, where is.', 'as-is where-is', 'No refunds', 'no refund on sale items', 'NO REFUNDS!!! NO RETURNS!!!',
  'Sold without warranty', 'no guarantees given', 'NO WARRANTIES', 'without guarantee', 'no-refunds', 'no\u00a0refunds',
  'No refunds (and no warranty) for change of mind', 'no refunds for change of mind no warranty', 'No warranty for change of mind', 'Sold as is. No refunds for change of mind.'];
const fine = ['No refunds for change of mind.', 'No refunds or returns for a change of mind', 'no returns if you change your mind', 'no refunds if you simply change your mind',
  'Change of mind: no refunds.', 'No refunds (change of mind)', 'No refunds or exchanges on change of mind purchases', 'no refunds, for change of mind',
  'No refunds for change of mind. No returns for change of mind.', 'no refunds\nfor change of mind', 'Great ute, runs as is perfect', 'Returns accepted within 30 days',
  'No time wasters', 'Car is sold as inspected', 'refunds: no', 'no exchanges', '', 'One owner, full service history, new tyres and a tow bar.'];
for (const s of flagged) ok(`rights: flags ${JSON.stringify(s)}`, L.excludesRights(s) === true);
for (const s of fine) ok(`rights: allows ${JSON.stringify(s)}`, L.excludesRights(s) === false);
ok('rights: nothing is nothing', L.excludesRights(null) === false && L.excludesRights(undefined) === false);
ok('words: 20 characters is a word, 21 too long; a space, tab, line break or non-breaking space ends one', !L.hasLongWord('a'.repeat(20)) && L.hasLongWord('a'.repeat(21))
  && !L.hasLongWord(`${'a'.repeat(20)} ${'b'.repeat(20)}`) && !L.hasLongWord(`${'a'.repeat(20)}\u00a0${'b'.repeat(20)}`) && !L.hasLongWord(`${'a'.repeat(20)}\t${'b'.repeat(20)}`)
  && L.hasLongWord('Mercedes-Benz-Actros-2653') && !L.hasLongWord('Mercedes-Benz Actros 2653') && !L.hasLongWord(null));
ok('subtitle: no angle brackets', L.hasSubtitleMarks('One owner <b>') && L.hasSubtitleMarks('Fuel > 10L') && !L.hasSubtitleMarks('One owner, logbooks'));
ok('the order: the subtitle\'s length, a long word in the title then the subtitle, its marks, then a business\'s rights in the title, subtitle, description',
  L.listingWordsProblem('a'.repeat(30), 'x'.repeat(51), 'Sold as is', true) === L.LISTING_WORDS.subtitleLong
  && L.listingWordsProblem('a'.repeat(30), 'y'.repeat(30), 'Sold as is', true) === L.LISTING_WORDS.titleWord
  && L.listingWordsProblem('Toyota', 'y'.repeat(30), null, true) === L.LISTING_WORDS.subtitleWord
  && L.listingWordsProblem('Toyota', 'Logbooks <full>', 'Sold as is', true) === L.LISTING_WORDS.subtitleMarks
  && L.listingWordsProblem('Toyota sold as is', 'no returns', 'Sold as is', true) === L.LISTING_WORDS.rights('title')
  && L.listingWordsProblem('Toyota', 'no returns', 'Sold as is', true) === L.LISTING_WORDS.rights('subtitle')
  && L.listingWordsProblem('Toyota', 'Logbooks', 'Sold as is', true) === L.LISTING_WORDS.rights('description')
  && L.listingWordsProblem('Toyota', 'Logbooks', 'Sold as is', false) === null && L.listingWordsProblem(null, null, null, true) === null);
ok('limits: the reference site\'s 50 and 20, and the plan picker\'s and the listing text\'s are the same', L.SUBTITLE_MAX === 50 && L.WORD_MAX === 20 && SUBTITLE_MAX === 50
  && LISTING_TEXT_MAX.subtitle === 50 && L.LONG_WORD.endsWith('{21}') && EXTRAS.subtitle.does.includes('up to 50 characters')
  && STOCK_COLUMNS.find((c) => c.key === 'subtitle')?.what?.startsWith('Up to 50 characters, each word up to 20')
  && STOCK_COLUMNS.find((c) => c.key === 'description')?.what?.includes("or that it's sold as is"));

// ---------- the database: every pattern, limit and word, word for word ----------
const sql = (s) => s.replaceAll("'", "''");
ok('database: a long word, as LONG_WORD', fnOf(m112, 'listing_long_word').includes(`'${L.LONG_WORD}'`));
const rights = fnOf(m112, 'listing_text_excludes_rights');
ok('database: the rights check reads words as RIGHTS_SPLIT, takes out RIGHTS_LAWFUL in order, then looks for RIGHTS_EXCLUDED',
  rights.includes(`'${L.RIGHTS_SPLIT}'`) && L.RIGHTS_LAWFUL.length === 2 && rights.indexOf(`'${L.RIGHTS_LAWFUL[0]}'`) > 0
  && rights.indexOf(`'${L.RIGHTS_LAWFUL[1]}'`) > rights.indexOf(`'${L.RIGHTS_LAWFUL[0]}'`) && rights.includes(`~ '${L.RIGHTS_EXCLUDED}'`)
  && (rights.match(/' \|', 'g'\)/g) || []).length === 2 && rights.includes("' ' || lower(regexp_replace(coalesce(p, ''), "));
const said = (w) => sql(w[0].toLowerCase() + w.slice(1, -1));
const problem = fnOf(m112, 'listing_words_problem');
ok('database: each refusal in LISTING_WORDS\' words (lower case first, no full stop: errorWords() adds both)',
  [L.LISTING_WORDS.subtitleLong, L.LISTING_WORDS.titleWord, L.LISTING_WORDS.subtitleWord, L.LISTING_WORDS.subtitleMarks,
    L.LISTING_WORDS.rights('title'), L.LISTING_WORDS.rights('subtitle'), L.LISTING_WORDS.rights('description')].every((w) => problem.includes(`'${said(w)}'`))
  && problem.includes(`> ${L.SUBTITLE_MAX} then`) && problem.includes(`'${L.SUBTITLE_MARKS}'`));
ok('database: in the same order as listingWordsProblem()', ['subtitle is up to', 'words in the title', 'words in the subtitle', 'out of the subtitle\'',
  'out of the title anything', 'out of the subtitle anything', 'out of the description anything'].map((k) => problem.indexOf(k)).every((n, i, a) => n > 0 && (i === 0 || n > a[i - 1])));
ok('refusals: in the seller\'s words, as List an item says them', [L.LISTING_WORDS.subtitleLong, L.LISTING_WORDS.titleWord, L.LISTING_WORDS.rights('description')]
  .every((w) => errorWords(`listing_words:${said(w).replaceAll("''", "'")}`).text === w));
const trig = fnOf(m112, 'lots_listing_words');
ok('database: only what changed, or every part as a draft goes live (or is made live); nothing outside the marketplace',
  trig.includes("v_publish := new.status in ('scheduled', 'live') and old.status = 'draft'") && trig.includes('new.title is distinct from old.title')
  && trig.includes('new.subtitle is distinct from old.subtitle') && trig.includes('new.take is distinct from old.take')
  && trig.includes("if new.status is null or new.status not in ('scheduled', 'live') then return new") && trig.includes('if not platform_mode() then return new')
  && trig.includes("select p.membership = 'business' from profiles p where p.id = new.seller_id), new.seller_type = 'business')")
  && trig.includes("raise exception 'listing_words:%'"));
ok('database: it runs first of the checks as a listing goes live, and before the correction log (triggers fire in name order)',
  m112.includes('create trigger lot_000_listing_words before insert or update of title, subtitle, take, status on public.lots')
  && ['lot_000_classified', 'lot_000_listing_words', 'lot_001_price_since', 'lot_00_market_rules', 'lot_01_market_listing', 'lot_a_seller_type', 'lot_corrections_log', 'lot_publish_check']
    .every((t, i, a) => i === 0 || a[i - 1] < t));
ok('database: the plan picker\'s subtitle is up to 50, and a business\'s standard subtitle follows a listing\'s rules',
  fnOf(m112, 'seller_listing_options').includes("> 50 then raise exception 'subtitle_long:a subtitle is up to 50 characters'")
  && fnOf(m112, 'listing_text_problem').includes('public.listing_long_word(p_subtitle)') && fnOf(m112, 'listing_text_problem').includes("p_subtitle ~ '[<>]'")
  && fnOf(m112, 'listing_text_problem').includes('"No refunds for change of mind" is fine'));
ok('database: the rules are anyone\'s, the trigger\'s nobody else\'s', m112.includes("'public.listing_words_problem(text, text, text, boolean)'")
  && m112.includes("revoke all on function public.lots_listing_words() from public, anon, authenticated"));

// ---------- List an item, the plan picker and staff corrections, by who's selling ----------
const car = { ...BLANK_LISTING, category: 'cars', kind: 'sedan', title: '2018 Toyota Camry Ascent', description: 'One owner, full service history, new tyres last year.',
  make: 'Toyota', model: 'Camry', year: '2018', odometer: '120000', registration: 'unregistered', suburb: 'Penrith', state: 'NSW', postcode: '2750', start_price: '9000' };
ok('List an item: as it was for a car that follows the rules', stepProblem('details', car) === null && stepProblem('details', car, { business: true }) === null);
ok('List an item: the reference site\'s word rules for everyone', stepProblem('details', { ...car, subtitle: 'x'.repeat(51) }) === L.LISTING_WORDS.subtitleLong
  && stepProblem('details', { ...car, title: 'Toyota Camry Ascent-Sport-Hybrid-SL' }) === L.LISTING_WORDS.titleWord
  && stepProblem('details', { ...car, title: 'Toyota Camry Ascent-Sport-Hybrid' }) === null
  && stepProblem('details', { ...car, subtitle: 'Logbooks <full>' }) === L.LISTING_WORDS.subtitleMarks
  && stepProblem('details', { ...car, subtitle: 'x'.repeat(50).replace(/(.{10})/g, '$1 ').slice(0, 50) }) === null);
const asIs = { ...car, description: 'One owner, full service history. Sold as is, where is.' };
ok('List an item: a business can\'t sell as is, a private seller can', stepProblem('details', asIs, { business: true }) === L.LISTING_WORDS.rights('description')
  && stepProblem('details', asIs) === null && stepProblem('details', asIs, { business: false }) === null
  && listingProblem(asIs, { business: true })?.step === 'details' && listingProblem(asIs, { business: true })?.problem === L.LISTING_WORDS.rights('description'));
ok('List an item: contact details are still said first', stepProblem('details', { ...car, subtitle: 'ring 0412 345 678 sold as is' }, { business: true }).startsWith('Leave phone numbers'));
ok('the plan picker: the subtitle\'s words', optionsProblem({ subtitle: 'x'.repeat(51) }) === 'A subtitle is up to 50 characters.'
  && optionsProblem({ subtitle: 'a'.repeat(21) }) === L.LISTING_WORDS.subtitleWord && optionsProblem({ subtitle: 'Logbooks <full>' }) === L.LISTING_WORDS.subtitleMarks
  && optionsProblem({ subtitle: 'One owner, logbooks' }) === null);
const row = { category: 'cars', kind: 'sedan', title: '2018 Toyota Camry Ascent', take: 'One owner, full service history, new tyres last year.', make: 'Toyota', model: 'Camry',
  year: 2018, odometer: 120000, registration: 'unregistered', suburb: 'Penrith', state: 'NSW', postcode: '2750', method: 'auction', start_price: 9000 };
const fix = { changes: { description: 'One owner, full service history. Sold as is.' }, note: 'The seller asked by email' };
ok('staff corrections: a business\'s listing keeps its buyers\' rights, a private seller\'s can say as is',
  correctionInput({ ...row, seller_type: 'business' }, fix).error === L.LISTING_WORDS.rights('description') && !correctionInput({ ...row, seller_type: 'private' }, fix).error);
ok('the listing text page says the rules', LISTING_TEXT_PAGE.rules.includes('sold as is') && LISTING_TEXT_PAGE.rules.includes('no refunds for change of mind')
  && LISTING_TEXT_PAGE.rules.includes('up to 50 characters'));

// ---------- the API's copy (shared.json "listItem": ListItem.cs and Plans.cs read it) ----------
const shared = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).listItem;
ok('API: the limits, patterns and words, as the website has them', shared.subtitleMax === 50 && shared.wordMax === 20 && shared.listingRx.longWord === L.LONG_WORD
  && shared.listingRx.marks === L.SUBTITLE_MARKS && shared.listingRx.split === L.RIGHTS_SPLIT && text(shared.listingRx.lawful) === text(L.RIGHTS_LAWFUL)
  && shared.listingRx.excluded === L.RIGHTS_EXCLUDED && shared.listingWords.titleWord === L.LISTING_WORDS.titleWord
  && shared.listingWords.rights.replace('{where}', 'subtitle') === L.LISTING_WORDS.rights('subtitle'));
// a business's answers to buyers' questions (migration 113): the same rule, in LISTING_WORDS' words, whoever writes them
const m113 = read('supabase/migrations/20261231000113_answer_words.sql');
const answerRule = fnOf(m113, 'answer_words_problem'), answerTrig = fnOf(m113, 'lot_questions_answer_words');
ok('answers: a business\'s answer follows the rights rule, in LISTING_WORDS.rights("answer")\'s words',
  answerRule.includes('p_business and public.listing_text_excludes_rights(p_answer)') && answerRule.includes(`'${said(L.LISTING_WORDS.rights('answer'))}'`)
  && errorWords(`listing_words:${said(L.LISTING_WORDS.rights('answer')).replaceAll("''", "'")}`).text === L.LISTING_WORDS.rights('answer'));
ok('answers: checked as one is written or changed, in the marketplace, by the seller\'s membership, whoever writes it',
  answerTrig.includes('new.answer is not distinct from old.answer') && answerTrig.includes('if not platform_mode() then return new')
  && answerTrig.includes("p.membership = 'business'") && answerTrig.includes("raise exception 'listing_words:%'")
  && /create trigger aa_lot_questions_answer_words before insert or update of answer on public\.lot_questions/.test(m113)
  && ['seller_answer_question', 'dealer_answer_question'].every((f) => !m113.includes(`function public.${f}`)));
// a business's store page and enquiry forms (migration 114): the same rule, in LISTING_WORDS.storeRights()' words at
// STORE_WORDS_WHERE's place, each part as it changes; every store is a business's
const m114 = read('supabase/migrations/20261231000114_store_words.sql');
const storeWords = fnOf(m114, 'store_rights_words'), storeTrig = fnOf(m114, 'stores_listing_words'), replyTrig = fnOf(m114, 'store_private_reply_words');
const W = L.STORE_WORDS_WHERE, S = (w) => L.LISTING_WORDS.storeRights(w);
const [head, tail] = said(L.LISTING_WORDS.storeRights('{where}')).split('{where}');
ok('stores: the words, as LISTING_WORDS.storeRights() says them', storeWords.includes(`'${head}' || p_where || '${tail}'`));
ok('stores: each place, as STORE_WORDS_WHERE names it, in storeProblem()\'s order (the tagline, About, the pages, a banner) then the viewing form',
  [W.tagline, W.about, W.page('%s'), W.banner, W.viewing].map((w) => storeTrig.indexOf(sql(w))).every((n, i, a) => n > 0 && (i === 0 || n > a[i - 1]))
  && storeTrig.includes(`store_rights_words(format('${sql(W.page('%s'))}', e->>'title'))`) && replyTrig.includes(`store_rights_words('${sql(W.reply)}')`));
ok('stores: the refusals in the business\'s words', [W.tagline, W.about, W.page('Returns'), W.banner, W.viewing, W.reply]
  .every((w) => errorWords(`listing_words:${said(S(w)).replaceAll("''", "'")}`).text === S(w)));
ok('stores: each part as it\'s made or changed, in the marketplace, so older words stay until they change',
  storeTrig.includes('if not platform_mode() then return new') && ['tagline', 'about', 'pages', 'promos', 'viewing_note'].every((c) => storeTrig.includes(`new.${c} is distinct from old.${c}`))
  && storeTrig.includes("e->>'title'") && storeTrig.includes("e->>'body'") && storeTrig.includes("e->>'alt'")
  && /create trigger aa_stores_listing_words before insert or update of tagline, about, pages, promos, viewing_note on public\.stores/.test(m114)
  && replyTrig.includes('if not platform_mode() then return new') && ['reply_subject', 'reply_open', 'reply_closed'].every((c) => replyTrig.includes(`new.${c} is distinct from old.${c}`))
  && replyTrig.includes("tg_op = 'INSERT' and exists (select 1 from store_private x where x.store_id = new.store_id)")
  && /create trigger aa_store_private_reply_words before insert or update of reply_subject, reply_open, reply_closed on public\.store_private/.test(m114)
  && ['store_save', 'store_forms_save', 'store_forms_save_core'].every((f) => !m114.includes(`function public.${f}`))
  && m114.includes('revoke all on function public.stores_listing_words() from public, anon, authenticated')
  && m114.includes('revoke all on function public.store_private_reply_words() from public, anon, authenticated'));
const st = { slug: 'tia-trades', name: 'Tia Trades' }, promo = (alt) => [{ path: `x/promo-${'0'.repeat(36)}.jpg`, alt }];
ok('stores: storeProblem() says it before a store is saved, naming the box, after each box\'s own rules',
  storeProblem({ ...st, tagline: 'Utes, sold as is' }) === S(W.tagline) && storeProblem({ ...st, tagline: 'Call 0412 345 678. No refunds' })?.startsWith('Put your phone number')
  && storeProblem({ ...st, about: 'Family owned. All cars sold AS-IS, where is.' }) === S(W.about) && storeProblem({ ...st, about: 'a'.repeat(2001) + ' no refunds' })?.startsWith('About your business is up to')
  && storeProblem({ ...st, pages: [{ title: ' Returns ', body: 'No refunds.' }] }) === S(W.page('Returns'))
  && storeProblem({ ...st, pages: [{ title: 'Hours', body: 'Mon to Fri' }, { title: 'No warranty', body: 'Sorry.' }] }) === S(W.page('No warranty'))
  && storeProblem({ ...st, promos: promo('Everything sold as is') }) === S(W.banner)
  && storeProblem({ ...st, tagline: 'No refunds for change of mind', about: 'No refunds for change of mind.', pages: [{ title: 'Returns', body: 'No refunds for change of mind.' }],
    promos: promo('No refunds for change of mind') }) === null);
ok('forms: the viewing form\'s line, then the automatic reply\'s subject and messages', L.formsRightsProblem({ note: 'No warranty', subject: 'Sold as is' }) === S(W.viewing)
  && L.formsRightsProblem({ note: 'Test drives welcome', closed: 'No refunds' }) === S(W.reply) && L.formsRightsProblem({ subject: 'Sold as is' }) === S(W.reply)
  && L.formsRightsProblem({ subject: 'Thanks', open: 'No refunds for change of mind.' }) === null && L.formsRightsProblem({}) === null
  && read('web/src/app/pages/dealer/forms.ts').includes('const rights = formsRightsProblem({ note: this.note(), subject: this.subject(), open: this.openText(), closed: this.closedText() });'));
const storesCs = read('api/src/Tyrebiter.Api/Words/Stores.cs');
ok('API: the store words and places, as the website has them, in storeProblem()\'s order',
  shared.listingWords.storeRights.replace('{where}', W.about) === S(W.about) && shared.storeWhere.page.replace('{title}', 'Returns') === W.page('Returns')
  && ['tagline', 'about', 'banner', 'viewing', 'reply'].every((k) => shared.storeWhere[k] === W[k])
  && ['ListItem.StoreRights("tagline")', 'ListItem.StoreRights("about")', 'ListItem.StoreRights("page", title)', 'ListItem.StoreRights("banner")'].every((x) => storesCs.includes(x)));
// a business's note on how to pay and its watchlist offers' something extra (migration 115): the last of what it writes
const m115 = read('supabase/migrations/20261231000115_pay_offer_words.sql');
const payRule = fnOf(m115, 'pay_note_words_problem'), payTrig = fnOf(m115, 'lots_pay_note_words'), offerSend = fnOf(m115, 'watch_offer_send');
const PAY = L.LISTING_WORDS.rights('other way to pay');
ok('pay note: a business\'s follows the rights rule, in LISTING_WORDS.rights("other way to pay")\'s words',
  payRule.includes('p_business and public.listing_text_excludes_rights(p_note)') && payRule.includes(`'${said(PAY)}'`)
  && errorWords(`listing_words:${said(PAY).replaceAll("''", "'")}`).text === PAY);
ok('pay note: checked as it changes or as a draft goes live, in the marketplace, by the seller\'s membership, after the listing\'s own words',
  payTrig.includes("(new.status in ('scheduled', 'live') and old.status = 'draft') or new.pay_note is distinct from old.pay_note")
  && payTrig.includes('if new.pay_note is null or not platform_mode() then return new') && payTrig.includes("p.membership = 'business'")
  && payTrig.includes("raise exception 'listing_words:%'")
  && /create trigger lot_000_pay_note_words before insert or update of pay_note, status on public\.lots/.test(m115)
  && ['lot_000_classified', 'lot_000_listing_words', 'lot_000_pay_note_words', 'lot_001_price_since', 'lot_00_market_rules', 'lot_publish_check']
    .every((t, i, a) => i === 0 || a[i - 1] < t));
const car2 = { ...car, pay_methods: ['other'], pay_note: 'Cash on pick-up, no refunds' };
ok('pay note: List an item says it for a business, only when "other" is a way to pay, after its contact check',
  stepProblem('delivery', car2, { business: true }) === PAY && stepProblem('delivery', car2) === null && stepProblem('delivery', car2, { business: false }) === null
  && stepProblem('delivery', { ...car2, pay_methods: ['bank'] }, { business: true }) === null
  && stepProblem('delivery', { ...car2, pay_note: 'Cash. No refunds for change of mind.' }, { business: true }) === null
  && stepProblem('delivery', { ...car2, pay_note: 'Ring 0412 345 678, sold as is' }, { business: true })?.startsWith('Leave phone numbers')
  && listingProblem(car2, { business: true })?.step === 'delivery');
ok('pay note: the API says the same', read('api/src/Tyrebiter.Api/Words/ListItem.cs')
  .includes('if (business && f.PayMethods.Contains("other") && ExcludesRights(f.S("pay_note"))) return ListingWord("rights", "other way to pay");'));
ok('offers: the something extra is checked first, checked or sent, in LISTING_WORDS.storeRights() at STORE_WORDS_WHERE.offer\'s place, then the offer as it was',
  m115.includes('alter function public.watch_offer_send(bigint, text, numeric, text, int, boolean) rename to watch_offer_send_core;')
  && offerSend.includes("if p_kind = 'extra' and platform_mode() and listing_text_excludes_rights(p_extra) then")
  && offerSend.includes(`store_rights_words('${sql(W.offer)}')`) && offerSend.includes('return watch_offer_send_core(p_lot, p_kind, p_amount, p_extra, p_days, p_dry);')
  && errorWords(`listing_words:${said(S(W.offer)).replaceAll("''", "'")}`).text === S(W.offer) && shared.storeWhere.offer === W.offer
  && m115.includes('revoke all on function public.watch_offer_send_core(bigint, text, numeric, text, int, boolean) from public, anon, authenticated;')
  && m115.includes('grant execute on function public.watch_offer_send(bigint, text, numeric, text, int, boolean) to authenticated, service_role;'));
// a business's shipping words (migration 116): its shipping options (a listing's and a template's), and what it tells its
// buyer after a sale (the note with a shipping cost, the courier's name)
const m116 = read('supabase/migrations/20261231000116_shipping_words.sql');
const shipRule = fnOf(m116, 'shipping_words_problem'), shipTrig = fnOf(m116, 'lots_shipping_words'), tplTrig = fnOf(m116, 'shipping_templates_words'),
  saleTrig = fnOf(m116, 'invoices_ship_words');
const SHIP = L.LISTING_WORDS.rights('shipping options');
ok('shipping options: a business\'s follow the rights rule, each one\'s words, in LISTING_WORDS.rights("shipping options")\'s words; only the new ones when there were some',
  shipRule.includes("p_business and exists") && shipRule.includes("public.listing_text_excludes_rights(e->>'label')")
  && shipRule.includes("btrim(coalesce(o->>'label', '')) = btrim(coalesce(e->>'label', ''))") && shipRule.includes(`'${said(SHIP)}'`)
  && errorWords(`listing_words:${said(SHIP).replaceAll("''", "'")}`).text === SHIP);
ok('shipping options: every option as a listing goes live, the new ones as they change, in the marketplace, by the seller\'s membership, after a template\'s are taken',
  shipTrig.includes("elsif new.status in ('scheduled', 'live') and old.status = 'draft' then") && shipTrig.includes('elsif new.shipping is distinct from old.shipping then')
  && shipTrig.includes('v_old := old.shipping;') && shipTrig.includes('if not platform_mode() then return new') && shipTrig.includes("p.membership = 'business'")
  && shipTrig.includes("raise exception 'listing_words:%'")
  && /create trigger lot_00_ship_words before insert or update of shipping, ship_template, status on public\.lots/.test(m116)
  && ['lot_000_listing_words', 'lot_000_pay_note_words', 'lot_00_market_rules', 'lot_00_ship_template', 'lot_00_ship_words', 'lot_01_market_listing', 'lot_publish_check']
    .every((t, i, a) => i === 0 || a[i - 1] < t));
ok('shipping options: a business member\'s template as it\'s made (every option) or changed (the new ones)',
  tplTrig.includes('if new.shipping is not distinct from old.shipping then return new') && tplTrig.includes('v_old := old.shipping;')
  && tplTrig.includes("p.membership = 'business'") && tplTrig.includes('if not platform_mode() then return new')
  && /create trigger aa_shipping_templates_words before insert or update of shipping on public\.shipping_templates/.test(m116)
  && !m116.includes('function public.shipping_template_save'));
const parts = { ...BLANK_LISTING, category: 'car-parts', kind: 'exterior', pickup: 'allowed', shipping: [{ label: 'Brisbane metro', cost: 8 }, { label: 'Courier, no returns', cost: 15 }] };
ok('shipping options: List an item says it for a business, after the shipping\'s own rules and before how to pay, and the templates page the same',
  stepProblem('delivery', parts, { business: true }) === SHIP && stepProblem('delivery', parts) === null && stepProblem('delivery', parts, { business: false }) === null
  && stepProblem('delivery', { ...parts, pickup: 'must' }, { business: true }) === null
  && stepProblem('delivery', { ...parts, shipping: [{ label: 'Courier (no returns for change of mind)', cost: 15 }] }, { business: true }) === null
  && stepProblem('delivery', { ...parts, ship_free: true }, { business: true })?.startsWith('Choose one')
  && stepProblem('delivery', { ...parts, pay_methods: ['other'], pay_note: 'Cash, no refunds' }, { business: true }) === SHIP
  && templateProblem({ name: 'Parts', ...parts, handling: 1, cutoff: '12:00', times: ['1-3', '2-5'] }, { business: true }) === SHIP
  && templateProblem({ name: 'Parts', ...parts }, { business: false }) !== SHIP && templateProblem({ name: 'Parts', ...parts }) !== SHIP
  && read('web/src/app/pages/sell/shipping-templates.ts').includes('templateProblem(d, this.seller())'));
ok('shipping options: the API says the same, a template by its member\'s membership', read('api/src/Tyrebiter.Api/Words/ListItem.cs')
  .includes('if (business && ship.OfType<JsonObject>().Any((o) => ExcludesRights(Js.String(o["label"])))) return ListingWord("rights", "shipping options");')
  && read('api/src/Tyrebiter.Api/Endpoints/ShipTemplateEndpoints.cs').includes('ListItem.StepProblem("delivery", form, business)'));
ok('after the sale: the note with a shipping cost and the courier\'s name, as each changes, when the listing was a business\'s, at STORE_WORDS_WHERE\'s places',
  saleTrig.includes("store_rights_words('" + sql(W.shipNote) + "')") && saleTrig.includes("store_rights_words('" + sql(W.courier) + "')")
  && saleTrig.indexOf(sql(W.shipNote)) < saleTrig.indexOf(sql(W.courier))
  && saleTrig.includes('new.ship_note is distinct from old.ship_note') && saleTrig.includes('new.sent_courier is distinct from old.sent_courier')
  && saleTrig.includes("l.seller_type = 'business'") && saleTrig.includes('not platform_mode()')
  && /create trigger aa_invoices_ship_words before insert or update of ship_note, sent_courier on public\.invoices/.test(m116)
  && [W.shipNote, W.courier].every((w) => errorWords(`listing_words:${said(S(w)).replaceAll("''", "'")}`).text === S(w))
  && shared.storeWhere.shipNote === W.shipNote && shared.storeWhere.courier === W.courier
  && !['seller_send_shipping', 'seller_mark_sent'].some((f) => m116.includes(`function public.${f}`)));
ok('shipping words: the rule is anyone\'s, the triggers their tables\' own',
  m116.includes('grant execute on function public.shipping_words_problem(jsonb, jsonb, boolean) to anon, authenticated, service_role;')
  && ['lots_shipping_words', 'shipping_templates_words', 'invoices_ship_words'].every((f) => m116.includes(`revoke all on function public.${f}() from public, anon, authenticated;`)));
// a business's feedback words (migration 117): the feedback it leaves for its buyer and its reply to its buyer's feedback,
// on its public page; a buyer's feedback never checked
const m117 = read('supabase/migrations/20261231000117_feedback_words.sql');
const feedbackTrig = fnOf(m117, 'member_feedback_words');
ok('feedback: a business seller\'s feedback for its buyer and its reply to its buyer\'s, as each is written or changed, at STORE_WORDS_WHERE\'s places',
  feedbackTrig.includes("v_comment := new.from_role = 'seller'") && feedbackTrig.includes("v_reply := new.from_role = 'buyer'")
  && feedbackTrig.includes('new.comment is distinct from old.comment') && feedbackTrig.includes('new.reply is distinct from old.reply')
  && feedbackTrig.includes("l.seller_type = 'business'") && feedbackTrig.includes('not platform_mode()')
  && feedbackTrig.includes("store_rights_words('" + sql(W.feedback) + "')") && feedbackTrig.includes("store_rights_words('" + sql(W.feedbackReply) + "')")
  && /create trigger aa_member_feedback_words before insert or update of comment, reply on public\.member_feedback/.test(m117)
  && !['leave_feedback', 'reply_feedback', 'admin_feedback'].some((f) => m117.includes(`function public.${f}`))
  && m117.includes('revoke all on function public.member_feedback_words() from public, anon, authenticated;'));
ok('feedback: the refusals in the business\'s words, on the website and through the API', [W.feedback, W.feedbackReply].every((w) => {
  const db = `listing_words:${said(S(w)).replaceAll("''", "'")}`;
  return errorWords(db).text === S(w) && feedbackError(db) === S(w);
}) && shared.storeWhere.feedback === W.feedback && shared.storeWhere.feedbackReply === W.feedbackReply);
const listCs = read('api/src/Tyrebiter.Api/Words/ListItem.cs'), stockCs = read('api/src/Tyrebiter.Api/Words/Stock.cs'), endpoints = read('api/src/Tyrebiter.Api/Endpoints/ListingsEndpoints.cs');
ok('API: a stock file is a business\'s, and List an item is checked by the member\'s membership', stockCs.includes('ListItem.StepProblem(step, f, business: true, ways: ways)')
  && endpoints.split('ListItem.StepProblem(each, form, business, identity, ways)').length === 4 && /var business = me\["membership"\]/.test(endpoints)
  && /public static string\? StepProblem\(string step, Form f, bool business = false, bool identity = false, IReadOnlyCollection<string>\? ways = null\)/.test(listCs));

// ---------- the words: never "vehicle", and the legal copy ----------
ok('words: never "vehicle", and the rights sentence says the law', !/\bvehicles?\b/i.test(text(L.LISTING_WORDS) + L.LISTING_WORDS.rights('title'))
  && L.LISTING_WORDS.rights('title').includes('Australian Consumer Law') && L.LISTING_WORDS.rights('title').includes('"No refunds for change of mind" is fine.'));
const seller = text(LEGAL_DOCS);
ok('legal: the seller terms and Help say the rules', seller.includes('Words in a title or subtitle are up to 20 characters each, and a subtitle up to 50 characters')
  && seller.includes('Selling as a business, never say buyers have no refunds, returns, warranty or guarantees, or that it’s sold as is')
  && seller.includes('A private seller can sell as is, and still tells buyers the faults they know about') && seller.includes("What can't I say in my listing?")
  && seller.includes("or that it's sold as is, in your listing (its shipping options and note on how to pay too), your answers, your store page, your automatic reply, your live chats, your watchlist offers, the shipping details you send a buyer after a sale, or your feedback and replies to feedback:")
  && seller.includes("Selling as a business, your feedback and your replies can't say buyers have no refunds, returns, warranty or guarantees, or that it's sold as is")
  && seller.includes('we tell you what to change when you save it')
  && seller.includes("keep phone numbers, emails and web addresses out of it (buyers contact you from the listing), and like your listings it can't say buyers have no refunds or that it's sold as is.")
  && seller.includes("it isn't a place for other offers, and like your listings it can't say buyers have no refunds or that it's sold as is.")
  && seller.includes('What you put in your store (your name, logo, banners, words, opening hours, automatic reply, phone number and website) is yours, must be true')
  && !seller.includes('up to 70 characters'));

console.log(`listing words: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
