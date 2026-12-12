// node --experimental-strip-types --no-warnings api/tools/export-words.mjs [--check]
// The website's other words the API says too, as cases the C# tests check (api/tests/Tyrebiter.Api.Tests/
// words.cases.json): the member name and feedback checks, a saved search's name, the long date and the message telling
// a buyer to pay the seller. Each is written in C# (api/src/Tyrebiter.Api/Words/Words.cs); these cases keep it the
// website's, word for word.
import fs from 'node:fs';
import { memberNameProblem, commentProblem, COMMENT_MAX } from '../../src/lib/feedback.ts';
import { describe } from '../../src/lib/search.ts';
import { dateLong } from '../../src/lib/format.ts';
import { buyerWonDirectLine } from '../../src/lib/marketplace.ts';

// the edges of JavaScript's own rules: what trim() and \s count as space, \d and \b, and case-blindness
const ch = (...codes) => String.fromCharCode(...codes);
const edges = [ch(0xfeff) + 'tia_trades', 'tia_trades' + ch(0x85), ch(0xa0) + 'tia' + ch(0x3000), 'adm' + ch(0x130) + 'n', 'tia_trade' + ch(0x17f)];
const names = [...edges, '', 'ab', 'abc', 'tia_trades', ' tia_trades ', 'Tia.Trades-2', '_tia', '1234', '12345678', 'tia trades', 'a'.repeat(20), 'a'.repeat(21),
  'TyrebiterTeam', 'the_admin', 'helpful_hank', 'sam0412345678', 'sam041234', 'x9', 'support2', 'moderator', 'Ölaf', 'rory.mcgann'];
const commentEdges = ['call ' + ch(0x661, 0x662, 0x663, 0x664, 0x665, 0x666, 0x667, 0x668, 0x669) + ' now', 'go to http' + ch(0x17f) + '://x.y', 'see example.com' + ch(0xe9) + ' ok',
  'tab' + ch(0xa0, 0xa0) + 'spaced' + ch(0xfeff) + ' words', ch(0x85) + 'ok' + ch(0x85), 'line' + ch(0x2028) + 'break here', 'call 0412' + ch(0x2009) + '345' + ch(0x2009) + '678',
  'mixed EXAMPLE.COM case', 'see shop.AU/x', 'the .comma rule', 'try example.com_x'];
const comments = [...commentEdges, '', 'ok', 'Great', 'Great buyer, paid fast', '  spaced   out   words  ', 'a'.repeat(COMMENT_MAX), 'a'.repeat(COMMENT_MAX + 1),
  'call me on 0412 345 678', 'email me at tia@example.com', 'see www.example.org', 'see example.com.au', 'https://x.y', 'number (04) 1234-5678 ok',
  '12345678', '1234567', 'Smooth sale.au', 'Top seller! Would buy again.'];
const filters = [{}, { cat: 'cars' }, { cat: 'cars', make: 'Toyota' }, { make: 'Toyota', model: 'HiLux' }, { cat: 'cars', make: 'Toyota', model: 'HiLux' },
  { cat: 'cheap' }, { cat: 'cars', type: 'ute' }, { cat: 'cars', type: 'mystery' }, { cat: 'boats', q: 'tinny' }, { ymin: '2015', ymax: '2015' },
  { ymin: '2010', ymax: '2018' }, { ymin: '2010' }, { ymax: '2005' }, { min: '5000', max: '30000' }, { max: '30000' }, { min: '1000' },
  { km: '150000' }, { hrs: '2500' }, { ccmin: '250', ccmax: '660' }, { ccmax: '660' }, { ccmin: '1000' }, { lams: '1' }, { lic: 'C' }, { lic: 'LR' },
  { berths: '4' }, { lenmin: '4.5', lenmax: '6' }, { lenmax: '5.2' }, { lenmin: '3' }, { fuel: 'diesel' }, { fuel: 'steam' }, { trans: 'manual' },
  { drive: '4WD' }, { state: 'QLD' }, { seller: 'private' }, { seller: 'business' }, { rego: 'registered' }, { rego: 'unregistered' }, { runs: 'drives' },
  { inspected: '1' }, { wo: 'writeoff' }, { wo: 'clear' }, { how: 'live' }, { sale: '12' }, { nores: '1' }, { buynow: '1' }, { ending: 'today' },
  { ending: 'never' }, { grade: 'A' }, { grade: 'C' }, { q: 'bull bar' },
  { cat: 'motorbikes', make: 'Honda', ymin: '2018', max: '12000', lams: '1', state: 'NSW', nores: '1', ending: '1h', q: 'CBR' }];
const dates = ['2026-12-18T09:00:00Z', '2026-12-31T14:30:00Z', '2027-01-01T13:59:59Z', '2027-06-15T00:00:00+10:00', null];
const won = [['2018 Toyota HiLux', 20000, '2026-12-18T09:00:00Z'], ['Alloy bull bar, new', 450.5, null], ['Quintrex 420 Hornet tinny', 3000, '2027-01-04T06:00:00Z']];

const cases = [
  ...names.map((input) => ({ fn: 'memberNameProblem', input, expect: memberNameProblem(input) })),
  ...comments.map((input) => ({ fn: 'commentProblem', input, expect: commentProblem(input) })),
  ...filters.map((input) => ({ fn: 'describe', input, expect: describe(input) })),
  ...dates.map((input) => ({ fn: 'dateLong', input, expect: dateLong(input) })),
  ...won.map(([title, price, due]) => ({ fn: 'buyerWonDirectLine', input: { title, price, due }, expect: buyerWonDirectLine(title, price, due) })),
];

const file = new URL('../tests/Tyrebiter.Api.Tests/words.cases.json', import.meta.url);
const text = JSON.stringify({ commentMax: COMMENT_MAX, cases }, null, 1) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${file.pathname} is out of date: run node --experimental-strip-types api/tools/export-words.mjs`); process.exit(1); }
} else {
  fs.writeFileSync(file, text);
  console.log(`${cases.length} cases`);
}
