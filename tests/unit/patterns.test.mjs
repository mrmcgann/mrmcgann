// Patterns (migration 99): linked accounts, shill bidding and payment fraud, for a person to look at. The numbers and
// kinds are the database's (pattern_limits(), member_patterns, identity_keys, cashout_risks()); the words put each one
// for our team, and the terms tell members who can't bid and how we look for shill bidding.
import fs from 'fs';
import {
  CASHOUT_WORDS, LINK_KINDS, MEMBER_PAGE, PATTERN_KINDS, PATTERN_KIND_KEYS, PATTERN_LIMITS, linkLine, patternLabel, patternLine, riskLine, riskSummary,
} from '../../src/lib/patternWords.ts';
import { ACTION_WORDS, bidsRemovedNote } from '../../src/lib/adminActions.ts';
import { AUDIT_TARGETS, auditTarget } from '../../src/lib/adminWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_TERMS_VERSION } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m99 = fs.readFileSync(new URL('../../supabase/migrations/20261231000099_patterns.sql', import.meta.url), 'utf8');
const list = (re) => (m99.match(re)?.[1] || '').match(/'([a-z_]+)'/g)?.map((x) => x.slice(1, -1)) || [];

// ----- the database's numbers and kinds -----
// (the kinds as they are since migration 186, which adds one)
const kinds = (fs.readFileSync(new URL('../../supabase/migrations/20270102000186_scam_warnings.sql', import.meta.url), 'utf8').match(/check \(kind in \(('linked_bidder'[^)]+)\)\)/)?.[1] || '').match(/'([a-z_]+)'/g)?.map((x) => x.slice(1, -1)) || [];
const limits = JSON.parse(m99.match(/select '(\{"days[^']+\})'::jsonb/)[1]);
ok('limits: as pattern_limits() has them', JSON.stringify(limits) === JSON.stringify(PATTERN_LIMITS), JSON.stringify(limits));
ok('kinds: the patterns the database finds', JSON.stringify(kinds) === JSON.stringify(PATTERN_KIND_KEYS)
  && PATTERN_KIND_KEYS.every((k) => PATTERN_KINDS[k]?.label && PATTERN_KINDS[k].look.length > 40), JSON.stringify(kinds));
ok('links: what members can share, and a business\'s team', JSON.stringify([...list(/kind text not null check \(kind in \(('person'[^)]+)\)\)/), 'team'].sort())
  === JSON.stringify(Object.keys(LINK_KINDS).sort()), JSON.stringify(list(/kind text not null check \(kind in \(('person'[^)]+)\)\)/)));
const riskKeys = [...m99.matchAll(/jsonb_build_object\('key', '([a-z]+)'/g)].map((x) => x[1]);
ok('cash-outs: a line for each thing to look at', riskKeys.join() === 'card,name,linked,new,first,patterns' && riskKeys.every((k) => riskLine({ key: k, count: 2, amount: 50 }).length > 10),
  riskKeys.join());

// ----- the words -----
ok('links: in a line', linkLine(['address', 'mobile']) === 'Same address and mobile' && linkLine(['team']) === "On the same business's team"
  && linkLine(['card', 'team']) === "Same card · on the same business's team" && linkLine(['person', 'bank', 'device']) === 'Same name and date of birth, bank account and phone'
  && linkLine(['business']) === 'Same ABN' && linkLine([]) === '' && linkLine(['nonsense']) === '' && linkLine(null) === '', linkLine(['person', 'bank', 'device']));
for (const [kind, facts, want] of [
  ['linked_bidder', { kinds: ['address'], count: 1, live: 1, won: 0 }, 'Same address · Bid on 1 of their auctions (1 live)'],
  ['linked_bidder', { kinds: ['team'], count: 3, live: 0, won: 1 }, "On the same business's team · Bid on 3 of their auctions · Won 1"],
  ['bid_circle', { count: 3, total: 4, live: 3 }, "Bid on 3 of their auctions, of the 4 auctions they've bid on in 90 days, and won none"],
  ['bid_shield', { count: 2, linked_won: false }, 'Withdrew bids in the last hours of 2 of their auctions'],
  ['bid_shield', { count: 1, linked_won: true }, 'Withdrew bids in the last hours of one of their auctions, won by someone linked to them'],
  ['linked_closed', { kinds: ['card'], reason: 'Stolen cards' }, 'Same card · Closed for: Stolen cards'],
  ['linked_closed', { kinds: ['address'], reason: null }, 'Same address'],
  ['bank_changed', { open: 2, live: 1 }, 'Changed with 2 sales waiting for payment and 1 listing live'],
  ['nonsense', {}, ''],
]) ok(`pattern: ${kind}, in a line`, patternLine(kind, facts) === want, patternLine(kind, facts));
ok('pattern: its name, or a safe one', patternLabel('bid_circle') === "Bids on one seller's auctions only" && patternLabel('x') === 'A pattern' && patternLabel(null) === 'A pattern');
ok('cash-outs: what to look at', riskLine({ key: 'card', amount: 50, count: 1 }) === 'Topped up $50.00 by card in the 30 days before'
  && riskLine({ key: 'linked', count: 1 }) === 'Another member uses this bank account' && riskLine({ key: 'linked', count: 3 }) === '3 other members use this bank account'
  && riskLine({ key: 'new' }) === 'Their account is under 30 days old' && riskLine({ key: 'x' }) === '' && riskSummary([]) === null && riskSummary([{ key: 'new' }]) === '1 thing to look at first'
  && riskSummary([{}, {}]) === '2 things to look at first' && CASHOUT_WORDS.heldLine(null) === 'Held' && CASHOUT_WORDS.heldLine('Why.') === 'Held: Why.');
ok('member page: its lines', MEMBER_PAGE.feedback(12, 1, 0) === 'Feedback: 12 positive, 1 neutral, 0 negative' && MEMBER_PAGE.card('visa', '4242') === 'Visa ending 4242'
  && MEMBER_PAGE.cleared('Ada Admin', 'Tue 22 Dec', 'Flatmates.') === 'Ada Admin said it looks fine, Tue 22 Dec: "Flatmates."'
  && MEMBER_PAGE.cleared(null, 'Tue 22 Dec', null) === 'Our team said it looks fine, Tue 22 Dec' && MEMBER_PAGE.notChecked === '(not checked)');

// ----- the staff action and the admin log -----
ok('action: its words', !!ACTION_WORDS.patternItem && !!ACTION_WORDS.patternDo && !!ACTION_WORDS.patternCleared
  && bidsRemovedNote({ removed: 1 }) === 'Their bids are off 1 live auction. They\'re told why.' && bidsRemovedNote({ removed: 2 }) === 'Their bids are off 2 live auctions. They\'re told why.'
  && bidsRemovedNote(null) === 'Their bids are off 0 live auctions. They\'re told why.', bidsRemovedNote({ removed: 2 }));
ok('admin log: the pattern is the target', AUDIT_TARGETS.includes('patternId') && auditTarget({ do: 'clear', patternId: 12, note: 'Flatmates.' }) === 'patternId:12');
const passed = errorWords("pattern:they have no bids on that seller's live auctions");
ok('refusals: the database\'s own words pass through', passed.text === "They have no bids on that seller's live auctions." && !passed.unexpected, JSON.stringify(passed));
ok('refusals: a cash-out held already', errorWords('withdrawal_held').text.startsWith('That cash-out is held already'));

// ----- staff words: never the agent model's, and a listing is never a lot -----
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;
const fns = Object.fromEntries(Object.entries(MEMBER_PAGE).filter(([, v]) => typeof v === 'function').map(([k, f]) => [k, f('X', 'Y', 'Z')]));
const said = JSON.stringify([PATTERN_KINDS, LINK_KINDS, MEMBER_PAGE, fns, CASHOUT_WORDS.held('X', 'Y'), ACTION_WORDS.patternCleared, ACTION_WORDS.bidsRemoved]);
ok('words: never the agent model\'s', !AGENT.test(said) && !/\blots?\b/i.test(said), said.match(AGENT)?.[0] || said.match(/\blots?\b/i)?.[0]);

// ----- what members are told (version 22 December 2026) -----
const all = (doc) => doc.map(([, , ps]) => ps.join(' ')).join(' ');
const terms = all(MARKET_TERMS), seller = all(MARKET_SELLER_TERMS), privacy = MARKET_PRIVACY.map(([h, t]) => `${h} ${t}`).join(' ');
ok('terms: version 22 December 2026 or later', MARKET_TERMS_VERSION >= '2026-12-22');
ok('terms: who can\'t bid on a seller\'s auctions, and what they can do instead', /live or work with/.test(terms) && /Buy Now or an asking price/.test(terms)
  && /live or work with/.test(seller), terms.match(/[^.]*live or work with[^.]*\./)?.[0]);
ok('terms: we look for shill bidding, take those bids off, and the buyer can treat that sale as fraudulent', /shill bidding/i.test(terms) && /treat the sale as fraudulent|treat it as fraudulent/.test(terms + seller));
ok('privacy: cards by Stripe\'s code, never the number, and linked accounts', /never the card number|never your card number/i.test(privacy) && /linked accounts|accounts that are linked/i.test(privacy));
const help = MARKET_HELP.flatMap(([, , qs]) => qs).map(([q, a]) => `${q} ${a}`).join(' ');
ok('help: what shill bidding is', /What's shill bidding\?/.test(help), help.slice(0, 80));

console.log(`patterns: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
