// The clock's last jobs, as cases the C# tests check (written into words.cases.json by export-words.mjs): the SEO
// checks and Search Console's rows (src/lib/seoChecks.ts; SeoChecks.cs), the numbers (src/lib/metrics.ts; Metrics.cs),
// what the insights engine notices and the briefing email (src/lib/insightWords.ts; InsightWords.cs), Site health's
// rules on both hosts (src/lib/healthChecks.ts; HealthChecks.cs), and Claude Code's progress (src/lib/claudeBrief.ts;
// ClaudeProgress.cs). Random inputs come from a fixed seed, so the file only changes when the words do.
import { lotIssues, pageIssues, gscRows } from '../../src/lib/seoChecks.ts';
import { expectedCtr } from '../../src/lib/seo.ts';
import { KPIS, MARKET_KPIS, kpiValue, change, fmtValue, breakdown } from '../../src/lib/metrics.ts';
import { moverInsights, opsWords, marketOpsWords, growthWords, seoWords, headlineLines, briefingBody, briefingTitle, bySeverity, summaryPrompt, safeTerm } from '../../src/lib/insightWords.ts';
import { evaluate, overall, ago, directAlert } from '../../src/lib/healthChecks.ts';
import { parseClaudeComment, claudeComments, fixState } from '../../src/lib/claudeBrief.ts';

// a small seeded generator (mulberry32): the same cases every run
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ch = (...codes) => String.fromCharCode(...codes);
const emoji = ch(0xd83d, 0xde97);

/** A call that may throw: its answer, or what it threw (JavaScript's error name). */
const tryIt = (f) => { try { return { value: f() }; } catch (e) { return { threw: e?.name || 'Error' }; } };

export function clockCases() {
  const cases = [];
  const r = rng(20261217);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const chance = (p) => r() < p;
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

  // ---- toFixed and toLocaleString as the words use them (ties, binary edges, big and small)
  const fixed = [0, 0.05, 0.125, 0.25, 0.35, 0.45, 1.005, 1.25, 2.5, 3.5, 6.456, 9.95, 9.99, 10.05, 99.95, 123.456, 1234.5678, 0.0001, 5e-7, 1e15 + 0.5, -0.05, -1.25, -2.5, 47.999, 24.05];
  for (const v of fixed) for (const d of [0, 1, 2]) cases.push({ fn: 'toFixed', input: { v, d }, expect: v.toFixed(d) });
  for (let i = 0; i < 40; i++) { const v = Math.round(r() * 1e6) / (10 ** int(0, 4)); cases.push({ fn: 'toFixed', input: { v, d: int(0, 2) }, expect: null }); }
  for (const c of cases) if (c.fn === 'toFixed' && c.expect === null) c.expect = c.input.v.toFixed(c.input.d);

  // ---- the nightly SEO audit's checks
  const cats = ['cars', 'boats', 'trailers', 'car-parts', 'aircraft', 'weird', ''];
  const makes = [null, '', 'Toyota', 'Škoda', 'ISUZU', 'Quintrex'];
  const titles = ['2019 Toyota HiLux SR5', 'toyota hilux', '2015 ŠKODA Octavia RS', 'Quintrex 420 Hornet tinny', 'Steel bull bar', 'x', `Ute ${emoji} for sale`];
  for (let i = 0; i < 70; i++) {
    const lot = {
      id: int(1, 99999), title: pick(titles), category: pick(cats), year: pick([null, 0, 2015, 2024]), make: pick(makes), model: pick([null, '', 'HiLux', 'Octavia']),
      odometer: pick([null, 0, 85000]), hours: pick([null, 120]), take_len: pick([0, 1, 50, 199, 200, 1200]), subtitle: pick([null, 'One owner']),
      cover_path: pick([null, '', 'lots/1/a.jpg']), photos: pick([0, 1, 2, 7, 8, 20]), videos: pick([0, 1]), suburb: pick([null, 'Paddington']), state: pick([null, 'QLD']),
    };
    for (const market of [false, true]) cases.push({ fn: 'lotIssues', input: { lot, market }, expect: lotIssues(lot, market) });
  }
  const goodHead = '<title>2019 Toyota HiLux · 85,000 km · Tyrebiter</title><meta name="description" content="Online auction: 2019 Toyota HiLux SR5, 85,000 km, automatic, diesel, in Paddington QLD. Current bid $24,500.">';
  const pages = [
    `<html><head>${goodHead}<link rel="canonical" href="x"><script type="application/ld+json">{}</script></head><body><h1>x</h1></body></html>`,
    '<html><head><meta name="robots" content="noindex"></head><body><h1>a</h1><h1 class="b">b</h1><h1\tc</h1></body></html>',
    '<HTML><HEAD><TITLE>  Short  </TITLE><META CONTENT="A short one" NAME="description"><LINK REL="canonical"></HEAD><H1>x</H1><SCRIPT TYPE="APPLICATION/LD+JSON">',
    `<title>${'A long title that keeps going and going '.repeat(3)}${emoji} and on</title><meta content="${'d'.repeat(200)}" name="description">`,
    `<title>${'t'.repeat(79)}${emoji}${'t'.repeat(10)}</title>`,
    '<title></title><meta name="description" content=""><h1>',
    '<title>Fine title for this page here</title><meta property="og:x" name="description" data-x="1" content="Middle of the tag description that is long enough to pass the check, at seventy plus characters.">',
    '<h1' + ch(0xa0) + 'x><h1' + ch(0x85) + 'y><h1' + ch(0xfeff) + 'z><h1>',
    '',
  ];
  for (const html of pages) for (const [status, ms] of [[200, 300], [200, 2600], [404, 50], [0, 15000]]) for (const expect of [{ indexable: true, structured: true }, { indexable: true, structured: false }]) {
    const res = { status, ms, html, bytes: status === 200 && html === pages[0] ? 700_000 : html.length };
    cases.push({ fn: 'pageIssues', input: { path: pick(['/', '/lot/12', '/for-sale/cars']), res, expect }, expect: null });
    const c = cases.at(-1); c.expect = pageIssues(c.input.path, res, expect);
  }
  const long = 'q'.repeat(300);
  const gsc = [
    [],
    [{ keys: ['2026-10-01', 'ute auction brisbane', 'https://tyrebiter.com.au/for-sale/utes/qld'], clicks: 3, impressions: 120.0, position: 6.456 }, { keys: ['bad'], clicks: 1, impressions: 1, position: 1 }],
    [{ keys: ['2026-10-01', `${long}a`, 'http://tyrebiter.com.au/lot/1'], clicks: 2, impressions: 10, position: 4 }, { keys: ['2026-10-01', `${long}b`, 'https://tyrebiter.com.au/lot/1'], clicks: 1, impressions: 30, position: 9.125 },
      { keys: ['2026-10-02', `${long}a`, 'https://tyrebiter.com.au/lot/1'], clicks: 5.5, impressions: 5, position: 2.005 }, { keys: ['2026-10-02', `${long}c`, 'https://tyrebiter.com.au/lot/1'], impressions: 5, position: 3 }],
    [{ keys: ['2026-10-03', `${'q'.repeat(299)}${emoji}`, 'https://tyrebiter.com.au'], clicks: 1, impressions: 1, position: 1 }, { keys: ['2026-10-03', 'x', 'ftp://a/b'], clicks: 0, impressions: 0, position: 0 },
      { keys: null, clicks: 1, impressions: 1, position: 1 }, { keys: ['2026-10-03', 'x', '/'], clicks: 0, impressions: 0 }, { keys: ['2026-10-03', 'x', 'HTTPS://tyrebiter.com.au/'], clicks: 1, impressions: 2, position: 1.995 }],
  ];
  for (let i = 0; i < 6; i++) gsc.push(Array.from({ length: int(5, 30) }, () => ({ keys: [pick(['2026-10-01', '2026-10-02']), pick(['hilux', 'ute', 'boat trailer']), pick(['https://tyrebiter.com.au/', 'https://tyrebiter.com.au/lot/1', 'http://tyrebiter.com.au/lot/1'])],
    clicks: int(0, 9), impressions: int(0, 400), position: Math.round(r() * 3000) / 100 })));
  for (const rows of gsc) cases.push({ fn: 'gscRows', input: rows, expect: gscRows(rows) });
  for (const p of [0, 0.5, 1, 1.4, 1.5, 2.5, 3.5, 9.49, 9.5, 10, 10.4, 10.5, 15, 47]) cases.push({ fn: 'expectedCtr', input: p, expect: String(expectedCtr(p)) });

  // ---- the numbers
  const metrics = ['gmv', 'sales', 'lots_closed', 'bids_on_closed', 'lots_closed_no_bids', 'lots_closed_reserve_met', 'lots_published', 'revenue', 'premium', 'admin_fees', 'seller_fees',
    'refunds_amount', 'visitors', 'views', 'signups', 'signups_verified', 'id_verified', 'bidders', 'first_time_bidders', 'pay_hours_sum', 'paid_in_full', 'defaults', 'card_failures',
    'transfer_hours_sum', 'transfers_done', 'collections', 'claims', 'claims_upheld', 'payouts_paid_amount', 'appraisals', 'agreements_signed', 'searches', 'searches_zero',
    'watch_adds', 'partner_clicks', 'partner_leads', 'messages_sent', 'messages_failed'];
  const latests = ['live_lots', 'members_total', 'members_verified', 'balances_due_amount'];
  const sources = ['google', 'bing', 'facebook', 'direct', 'unknown', 'newsletter', 'mystery'];
  const totals = (scale, weekly) => {
    const t = { sum: {}, latest: {} };
    for (const m of metrics) if (chance(0.85)) t.sum[m] = chance(0.1) ? 0 : Math.round(r() * scale * (m.includes('hours') ? 40 : m === 'gmv' || m.endsWith('amount') || m === 'revenue' ? 20000 : 1));
    for (const s of sources) if (chance(0.6)) t.sum[`signups|src:${s}`] = int(0, Math.ceil(scale / 3));
    for (const s of sources) if (chance(0.5)) t.sum[`visitors|src:${s}`] = int(0, scale * 30);
    for (const c of ['cars', 'trucks', 'boats', 'machinery', 'aircraft', 'car-parts', 'horse-floats']) if (chance(0.7)) {
      const closed = int(0, Math.ceil(scale / 2));
      t.sum[`lots_closed|cat:${c}`] = closed; t.sum[`sales|cat:${c}`] = int(0, closed); t.sum[`bids_on_closed|cat:${c}`] = int(0, closed * 9);
    }
    if (t.sum.sales != null && t.sum.lots_closed != null && t.sum.sales > t.sum.lots_closed && chance(0.5)) t.sum.lots_closed = t.sum.sales;
    for (const l of latests) if (chance(0.7)) t.latest[l] = chance(0.15) ? 0 : int(1, weekly ? 60 : 300);
    return t;
  };
  const sets = Array.from({ length: 24 }, (_, i) => totals(pick([3, 12, 40, 150, 600]), i % 2 === 0));
  sets.push({ sum: {}, latest: {} }, { sum: { sales: 3, lots_closed: 2, gmv: 50000, visitors: 0, signups: 5 }, latest: { live_lots: 0 } });
  // every KPI of each set of totals in one case (a missing KPI, and one that can't be worked out, are null)
  const kpiKeys = [...new Set([...KPIS, ...MARKET_KPIS].map((k) => k.key)), 'nonsense'];
  for (const t of sets) cases.push({ fn: 'kpiValues', input: t, expect: Object.fromEntries(kpiKeys.map((key) => { const v = kpiValue(key, t); return [key, v == null ? null : String(v)]; })) });
  const values = [null, 0, 0.004, 0.05, 0.0999, 0.1, 0.125, 0.5, 0.999, 1, 1.5, 9.95, 9.99, 10, 12.5, 47.9, 48, 49.5, 1234.5, 1e6 + 0.5, NaN, Infinity, -3.25];
  for (const v of values) for (const fmt of ['count', 'money', 'pct', 'hours', 'days', 'ratio']) cases.push({ fn: 'fmtValue', input: { v: Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v, fmt }, expect: fmtValue(v, fmt) });
  for (const [a, b] of [[null, 1], [1, null], [0, 0], [5, 0], [0, 5], [5, 4], [3, -6], [1.5, 2.25]]) cases.push({ fn: 'change', input: { now: a, before: b }, expect: change(a, b) == null ? null : String(change(a, b)) });
  for (const t of sets.slice(0, 8)) for (const [metric, prefix, latest] of [['signups', 'src', false], ['visitors', 'src', false], ['lots_closed', 'cat', false], ['live_lots', 'cat', true]])
    cases.push({ fn: 'breakdown', input: { t, metric, prefix, latest }, expect: breakdown(t, metric, prefix, latest) });

  // ---- what the insights engine notices, and the briefing
  for (let i = 0; i + 1 < sets.length; i += 1) for (const market of [false, true]) cases.push({ fn: 'moverInsights', input: { week: sets[i], base: sets[(i * 7 + 3) % sets.length], market }, expect: null });
  // weeks built to move: each mover's volume over its minimum, the base a quarter or four times as busy
  for (let i = 0; i < 16; i++) {
    const week = totals(600, true), base = { sum: {}, latest: {} };
    for (const [k, v] of Object.entries(week.sum)) base.sum[k] = Math.round(v * 4 * pick([0.25, 0.5, 0.8, 1, 1.3, 2, 4]));
    for (const market of [false, true]) cases.push({ fn: 'moverInsights', input: { week, base, market }, expect: null });
  }
  for (const c of cases) if (c.fn === 'moverInsights' && c.expect === null) c.expect = moverInsights(c.input.week, c.input.base, c.input.market);
  const listingTitles = ['2015 Isuzu NPR 200', 'Alloy bull bar', `Tinny ${emoji}`, '2019 Toyota HiLux SR5', 'Horse float, 2 horse', 'Cessna 172'];
  for (let i = 0; i < 30; i++) {
    const ending = chance(0.6) ? Array.from({ length: pick([1, 2, 5, 6, 12]) }, () => ({ id: int(1, 9999), title: pick(listingTitles) })) : [];
    const views = {};
    for (const e of ending) if (chance(0.7)) views[String(e.id)] = int(0, 2500);
    const o = {
      overdue: chance(0.3) ? Array.from({ length: int(1, 3) }, () => Math.round(r() * 5e6) / 100) : [], failed: pick([0, 0, 1, 3]), appraisals: pick([0, 0, 1, 4]), questions: pick([0, 1, 2]),
      transfers: pick([0, 0, 1]), payouts: chance(0.3) ? Array.from({ length: int(1, 4) }, () => Math.round(r() * 3e6) / 100) : [], claims: pick([0, 0, 1, 2]), referrals: pick([0, 1, 5]),
      sent: pick([0, 3, 95, 1000, 5000]), bad: pick([0, 4, 5, 6, 60, 1200]), ending, views, passedLeft: pick([0, 0, 1, 2, 17]),
    };
    cases.push({ fn: 'opsWords', input: o, expect: opsWords(o) });
  }
  for (let i = 0; i < 30; i++) {
    const ending = chance(0.6) ? Array.from({ length: pick([1, 2, 5, 6, 12]) }, () => ({ id: int(1, 9999), title: pick(listingTitles) })) : [];
    const views = {};
    for (const e of ending) if (chance(0.7)) views[String(e.id)] = int(0, 2500);
    const o = {
      cashouts: chance(0.4) ? Array.from({ length: int(1, 4) }, () => Math.round(r() * 2e5) / 100) : [], topups: pick([0, 0, 1, 3]), problems: pick([0, 0, 1, 2]), problemsWaiting: pick([0, 1, 3]),
      reports: pick([0, 0, 1, 5]), feedback: pick([0, 0, 1, 4]), feedbackDue: 0, licences: pick([0, 0, 1]), messages: pick([0, 0, 2]),
      sent: pick([0, 3, 95, 1000, 5000]), bad: pick([0, 4, 5, 6, 60, 1200]), ending, views,
    };
    o.feedbackDue = Math.min(o.feedback, pick([0, 0, 1, 3]));
    // stores waiting for approval (migration 66), drawn from the case's place so the cases after it stay as they were
    o.stores = [0, 0, 1, 2][i % 4];
    cases.push({ fn: 'marketOpsWords', input: o, expect: marketOpsWords(o) });
  }
  const zeroSearches = [['hilux', 9], ['<script>', 50], ['x', 2], ['Toyota HiLux under $30,000', 4], ['bull bar & tow bar (new)', 3], ['ute/van', 3], ['café', 7], ['𝒜𝒷𝒸', 5],
    ['x'.repeat(81), 9], ['a'.repeat(80), 3], ['tab\there', 3], ['em—dash', 3], [`emoji ${emoji}`, 3], ['2.5 tonne', 3], ['50%', 3]];
  for (let i = 0; i < 24; i++) {
    const month = sets[i % sets.length], week = sets[(i + 5) % sets.length];
    const zero = Array.from({ length: int(0, 10) }, () => pick(zeroSearches));
    const gap = chance(0.7) ? [{ lots: pick([2, 3, 9]), avg_gap: pick([0.05, 0.08, 0.125, 0.3]), category: '' }, { lots: 2, avg_gap: 0.5, category: 'cars' }] : [];
    for (const market of [false, true]) cases.push({ fn: 'growthWords', input: { month, week, zero, gap, market }, expect: growthWords({ month, week, zero, gap }, market) });
  }
  const queries = ['ute auction', 'boat trailer qld', 'toyota hilux sr5 for sale', `"quoted"`, 'café racer'];
  for (let i = 0; i < 16; i++) {
    const opp = Array.from({ length: int(0, 6) }, () => ({ query: pick(queries), page: pick(['/for-sale/utes', '/lot/12', '/']), impressions: pick([30, 99, 100, 400, 25000]), clicks: int(0, 30),
      position: pick([3.5, 3.95, 4, 6.25, 6.35, 9.5, 15, 15.05, 19.9]), ctr: pick([0, 0.004, 0.02, 0.05, 0.3]) }));
    const f = { act: pick([0, 0, 1, 12]), watch: pick([0, 4, 5, 40]), opp };
    cases.push({ fn: 'seoWords', input: f, expect: seoWords(f) });
  }
  for (const v of ['hilux', '<b>', 'x'.repeat(80), 'x'.repeat(81), '', 'Toyota HiLux under $30,000', 'café', '𝒜', emoji, 'a_b', 'tab\tx', 'nbsp' + ch(0xa0) + 'x', 'nel' + ch(0x85) + 'x', 'bom' + ch(0xfeff) + 'x', '٣ digits', 'Ⅻ roman'])
    cases.push({ fn: 'safeTerm', input: v, expect: String(safeTerm(v)) });
  for (let i = 0; i < 20; i++) {
    const now = sets[i % sets.length], before = sets[(i * 3 + 1) % sets.length], days = pick([1, 7]);
    const market = i % 2 === 1;
    const lines = headlineLines(now, before, days, 4, market);
    cases.push({ fn: 'headlineLines', input: { now, before, days, market }, expect: lines });
    const ins = ([...(market
      ? marketOpsWords({ cashouts: i % 3 ? [] : [96.9], topups: i % 4, problems: i % 3, problemsWaiting: 1, reports: i % 2, feedback: i % 3, feedbackDue: i % 3 ? 1 : 0, stores: i % 2, licences: 0, messages: i % 2, sent: 10, bad: i % 7, ending: [], views: {} })
      : opsWords({ overdue: [], failed: i % 3, appraisals: 0, questions: 1, transfers: 0, payouts: [], claims: i % 2, referrals: 0, sent: 10, bad: i % 7, ending: [], views: {}, passedLeft: i % 4 })),
      ...moverInsights(now, before, market), ...seoWords({ act: i % 2, watch: 6, opp: [] })]);
    const kind = days === 1 ? 'daily' : 'weekly';
    const ai = pick([null, null, 'A good week. Sales were up.']);
    // the rules' order goes in; the briefing puts the most urgent first
    const sorted = bySeverity(ins);
    cases.push({ fn: 'briefing', input: { kind, lines, insights: ins, ai, market }, expect: { title: briefingTitle(kind, lines), body: briefingBody(kind, lines, sorted, ai), prompt: summaryPrompt(lines, sorted, market), keys: sorted.map((x) => x.key) } });
  }

  // ---- Site health, on the website's host and on Google Cloud
  const NOW = Date.parse('2026-12-17T10:00:00Z');
  const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
  const pgIso = (msAgo) => iso(msAgo).replace('Z', '123+00:00').replace(/\.(\d{3})123/, '.$1456');
  const ages = [20_000, 40_000, 100_000, 3 * 60_000, 8 * 60_000, 2 * 3600_000, 30 * 3600_000, 5 * 86400_000];
  const names = ['lots', 'bids', 'profiles', 'outbox', 'web_events', 'app_errors', 'invoices', 'stores'];
  const reasons = [null, 'Resend 401: API key is invalid', 'invalid number', `Twilio said 21610 for rory@example.com ${emoji}`, 'x'.repeat(300)];
  const lr = rng(71);
  const sr = rng(72);
  const br = rng(73);
  const pr = rng(74);
  const er = rng(83);
  const cr = rng(98);
  const or = rng(101);
  const ar = rng(102);
  const wr = rng(103);
  const rr = rng(104);
  const tr = rng(128);
  const abr = rng(133);
  const bgr = rng(157);
  const vrr = rng(160);
  const cvr = rng(161);
  const cbr = rng(162);
  const mpr = rng(166);
  const afr = rng(168);
  const ncr = rng(1681);
  const mer = rng(172);
  const chr = rng(175);
  const brk = rng(176);
  // closing on the second and live prices (migration 177), from their own generator
  const lvp = rng(177);
  const closedMarks = [{ closed: 1, ms: 1004 }, { closed: 12, ms: 1980 }, { closed: 3000, ms: 15_900 }, { closed: 20_000, ms: 60_000 }, { closed: 20_000, ms: 60_001 }, { closed: 41_250, ms: 5_400_000 },
    { closed: 0, ms: 90_000 }, { closed: '7', ms: '900' }, { closed: 1.4, ms: -3 }, { closed: 2 }, {}, null, 'x'];
  const liveMarks = [{ ms: 3, people: 120, listings: 40 }, { ms: 0 }, { ms: 2000 }, { ms: 2001 }, { ms: 12_340 }, { ms: '45' }, { ms: 2.6 }, { ms: 'x' }, {}, null, 'x'];
  // a new version going up (migration 178), from its own generator
  const upd = rng(178);
  const pickUp = (a) => a[Math.floor(upd() * a.length)], upAt = () => pickUp([iso, pgIso])(pickUp([20_000, 4 * 60_000, 10 * 60_000, 10 * 60_000 + 1, 14 * 60_000, 239 * 60_000, 240 * 60_000 + 1, 23 * 3600_000, 24 * 3600_000 + 1, 49 * 3600_000, 5 * 86400_000, 5 * 86400_000 + 1, 40 * 86400_000]));
  const upOne = (how) => (upd() < 0.08 ? pickUp([{}, 'x', null, [], 7]) : { release: pickUp(['abc1234', 'abc1234', '9f8e7d6', 7, null]), ...how });
  const updateMark = () => ({
    ...(upd() < 0.35 ? { going: upOne({ since: pickUp([upAt(), upAt(), 'x']), ...(upd() < 0.85 ? { seen: pickUp([upAt(), iso(5_000), iso(9_000), null, 7]) } : {}), share: pickUp([0, 5, 25, 50, 100, '25', null]) }) } : {}),
    ...(upd() < 0.2 ? { undoing: upOne({ since: pickUp([upAt(), null]) }) } : {}), ...(upd() < 0.3 ? { waiting: upOne({ since: upAt() }) } : {}),
    ...(upd() < 0.75 ? { last: upOne({ status: pickUp(['done', 'done', 'undone', 'stopped', 'x', null]), at: pickUp([upAt(), upAt(), null]) }) } : {}), ...(upd() < 0.2 ? { hold: pickUp([upAt(), upAt(), 'x', 7]) } : {}),
  });
  // the backup city and the backups (migration 179), from their own generator
  const cty = rng(179);
  // the second outside watcher (migration 180)
  const w2r = rng(180);
  // and what's holding the database up
  const hld = rng(1801), hpick = (a) => a[Math.floor(hld() * a.length)];
  const heldOne = () => ({ pid: 4242, began: '2027-01-01T03:18:05.1+00:00', seconds: hpick([0, 15, 40, 130, 4000, 90_000]), still: hpick([0, 15, 38, 600]), idle: hpick([true, true, false]), waiting: hpick([1, 2, 7, 140]),
    who: hpick(['postgres', 'tyrebiter_api', null, '']), app: hpick([null, '', 'psql', 'a tool of somebody@example.com']), last: hpick(['lock table public.max_bids in share row exclusive mode', "update lots set title = 'x' where id = 9", null, '', 'select 1 '.repeat(40)]) });
  const cpick = (a) => a[Math.floor(cty() * a.length)], HOUR = 3600_000, cAt = () => cpick([iso, pgIso])(cpick([20_000, 5 * 60_000, 59 * 60_000, 60 * 60_000, 60 * 60_000 + 1, 3 * HOUR, 9 * HOUR, 23 * HOUR, 24 * HOUR, 29 * HOUR, 30 * HOUR, 30 * HOUR + 1, 50 * HOUR, 90 * HOUR, 90 * HOUR + 1, 20 * 24 * HOUR, 40 * 24 * HOUR, 40 * 24 * HOUR + 1, 121 * 24 * HOUR]));
  const cityMove = () => ({ kind: cpick(['over', 'lost']), status: cpick(['asked', 'going', 'done', 'done', 'stopped', 'stopped', 'x', null]), from_city: 'sydney', to_city: cpick(['melbourne', 'melbourne', 'sydney', null, 7]), asked_at: cpick([cAt(), cAt(), null, 'x']),
    ...(cty() < 0.7 ? { began_at: cpick([cAt(), null]) } : {}), ...(cty() < 0.7 ? { ended_at: cpick([cAt(), cAt(), null]) } : {}) });
  const cityRun = (ok) => cpick([{ ok, ended_at: cAt(), words: cpick(['It has 3 bids, and there are 900 now.', 'Google answered 503', 'write to somebody@example.com', '', 'x'.repeat(400), 7]) }, { ok, ended_at: cAt() }, { ok, ended_at: null }, { ok, ended_at: cAt(), words: null }, 'x', null, {}]);
  const cityRuns = () => Object.fromEntries(['copied', 'sealed', 'restored', 'opened'].filter(() => cty() < 0.7).map((k) => [k, cty() < 0.05 ? cpick([null, 'x', []]) : { ...(cty() < 0.8 ? { good: cityRun(true) } : {}), ...(cty() < 0.8 ? { last: cityRun(cty() < 0.6) } : {}) }]));
  const cityMark = () => cpick([null, 'x', {}, ...Array.from({ length: 12 }, () => ({ city: cpick([{ city: 'sydney', turn: 1 }, { city: 'melbourne', turn: 2 }, null, {}]), ...(cty() < 0.5 ? { move: cpick([cityMove(), cityMove(), null]) } : {}), ...(cty() < 0.9 ? { backups: cityRuns() } : {}) }))]);
  const cityLook = () => cpick([{ city: 'sydney', other: 'melbourne', problems: [], behind: cpick([0, 12, 240, 999, 1000, 1040, 1100, 9949, 9951, 45_000, 99_400, 100_000, 6_000_000, '240']) }, { city: 'melbourne', other: 'sydney', problems: [], behind: 31 }, { city: 'sydney', other: 'melbourne', problems: [], backup: cAt() },
    { city: 'sydney', other: 'melbourne', problems: ["The API in Melbourne wasn't ready"], behind: 3 }, { city: 'melbourne', other: 'sydney', problems: ["The database in Sydney isn't a copy", "Sydney's clock is some"] }, { problems: 'x' }, { problems: [7, null, 'One'] }, {}, null, 'x']);
  const citySet = () => cpick([{ two: true, copies: true, sealed: true, restores: true }, { two: true, copies: true, sealed: false, restores: true }, { two: false, copies: false, sealed: true, restores: true }, { two: false, copies: false, sealed: false, restores: true }, { two: true, copies: true, sealed: true, restores: false }]);
  const lvAges = [20_000, 59_000, 119_999, 120_000, 4 * 60_000, 5 * 60_000, 5 * 60_000 + 1, 40 * 60_000, 60 * 60_000, 26 * 3600_000];
  // what's stopped (migration 176): bidding, card payments we don't know the end of, and the companies we ask
  const outsideMarks = [{ down: [] }, { down: [{ company: 'stripe', from: iso(12 * 60_000), seen: iso(60_000), calls: 9, why: 'no answer in 10 seconds' }] }, { down: [{ company: 'stripe', from: pgIso(31 * 60_000), why: 'it answered 503' }] },
    { down: [{ company: 'github', from: iso(9 * 3600_000), why: null }] }, { down: [{ company: 'stripe', from: iso(30 * 60_000) }, { company: 'resend', from: iso(3 * 86400_000), why: 'call 0412 345 678' }, { company: 'claude', from: 'x' }, { company: 'verify' }, { company: 'photos', from: iso(-60_000) }] },
    { down: [{ company: 'nobody', from: iso(60_000) }, null, 'x', [], { company: 7 }] }, { down: 'x' }, {}, null, 'x', { down: [{ company: 'search', from: iso(60_000), why: 'x'.repeat(300) }, { company: 'search', from: iso(60_000), why: '' }] }];
  const waitMarks = [{ open: 0, oldest: null }, { open: 1, oldest: 60 }, { open: 2, oldest: 900 }, { open: 2, oldest: 901 }, { open: 1300, oldest: 90_000 }, { open: 1, oldest: 3601 }, { open: '2', oldest: '1200' }, { open: 0, oldest: 5000 }, { open: -1 }, {}, null, 'x', { open: 0.4, oldest: 4000 }];
  const minuteMarks = [{ worked: iso(60_000), bad: 0 }, { worked: iso(120_000), bad: 1 }, { bad: 2 }, { bad: 3 }, { bad: 1204 }, { bad: '4' }, { bad: -2 }, { bad: 0.4 }, {}, null, 'x', { bad: null }];
  const monthMarks = [{ used: true, open: null, days: null, changed: [] }, { used: true, open: '2026-11', days: 3, changed: [] }, { used: true, open: '2026-11', days: 15, changed: [] }, { used: true, open: '2026-10', days: 41, changed: [] },
    { used: true, open: '2026-11', days: 20, changed: ['2026-09'] }, { used: true, changed: ['2026-08', '2026-09', '2026-10'] }, { used: false, open: '2026-11', days: 60, changed: [] }, { used: 'true', open: '2026-11', days: 60 },
    { used: true, open: '2026-13', days: '16' }, { used: true, open: 7, days: 'x', changed: 'x' }, { used: true, changed: [null, 3] }, { used: true, open: '2026-01', days: 1, changed: null }, { used: true, open: '', days: 90 }, {}, 'x', [], null];
  const replyMarks = [{ last: iso(5 * 60_000) }, { last: pgIso(40 * 3600_000) }, { last: iso(10 * 60_000), refused: iso(2 * 3600_000) },
    { last: iso(3 * 3600_000), refused: iso(60_000) }, { refused: pgIso(2 * 3600_000) }, { refused: iso(24 * 3600_000) }, { refused: iso(24 * 3600_000 + 1) },
    { last: iso(60_000), refused: iso(60_000) }, { refused: iso(-5 * 60_000) }, { last: 'x', refused: 7 }, { last: '', refused: '' }, {}, 'x', [], null];
  const oncallMarks = [{ used: true, primary: true, backup: true, texts: true, open: null, acked: false }, { used: true, primary: true, backup: false, texts: true },
    { used: true, primary: false, backup: true, texts: false }, { used: true, primary: true, backup: true, texts: false, open: 12, acked: true }, { used: false, primary: false },
    { used: 'true', primary: 'true', texts: 1 }, {}, { used: true }, { used: true, primary: true, texts: true, backup: 'yes' }, 'x', [], null];
  const statusSiteMarks = [{ ready: true, url: 'https://status.tyrebiter.com.au', written: '2026-12-17T09:58:00.000Z', notice: null },
    { ready: true, url: 'https://status.tyrebiter.com.au/', notice: 'Tyrebiter is down' }, { ready: false, url: null }, { ready: true }, { ready: 'false' },
    { ready: true, url: 'HTTPS://Status.Example.com.au//', notice: '' }, { ready: true, url: 7, notice: 3 }, { ready: true, url: 'http://status.tyrebiter.com.au', notice: `Bidding's down ${emoji}` }, {}, 'x', [], null];
  const watcherMarks = [{ saw: { api: 'ok', web: 'ok' }, failing: [], key: true, people: 2, round: null, last: null, run_url: 'https://github.com/mrmcgann/mrmcgann/actions/runs/9' },
    { saw: { api: 'ok', web: 'down' }, failing: ['web'], key: true, people: 3 }, { failing: ['web', 'api'], key: false, people: 1 }, { key: true, people: 0 },
    { key: 'true', people: '2', failing: 'web' }, { key: true, people: 1.5 }, { key: true, people: -1 }, { key: true, people: 1e400 }, { failing: [7, null, 'WEB'], key: true, people: 4 }, {}, 'x', [], null];
  const statusErrorMarks = [{ error: '403 Forbidden: tyrebiter-api@tyrebiter-prod.iam.gserviceaccount.com does not have storage.objects.create access to the Google Cloud Storage object.' },
    { error: '', url: 'https://status.tyrebiter.com.au' }, { error: 'x'.repeat(300) }, { url: 'https://status.example.com.au' }, { error: 7 }, {}, null, 'x'];
  const screenMarks = [{ ready: true, waiting: 0, oldest: 0, checked: 42, flagged: 3, failed: 0 }, { ready: true, waiting: 2, oldest: 150, checked: 1, flagged: 0, failed: 0 },
    { ready: false, waiting: 12, oldest: 9000, checked: 0, flagged: 0, failed: 0 }, { ready: true, waiting: 40, oldest: 3601, checked: 1200, flagged: 1500, failed: 2 },
    { ready: true, waiting: 1, oldest: 3600, checked: 5, flagged: 1, failed: 1 }, { ready: true, failed: 3 }, {}, { ready: 'true', checked: '7' }, { ready: true, oldest: -5, failed: 0.4, checked: 2.5 }];
  const backgroundMarks = [{ ready: true, owing: true, off: false, supplier: 'Records', waiting: 0, oldest: 0, done: 31, failed: 0, problem: null }, { ready: true, owing: false, done: 1, failed: 0 },
    { ready: false, owing: false, off: false, supplier: null, waiting: 0, oldest: 0, done: 0, failed: 0 }, { ready: true, off: true, waiting: 4, oldest: 90, done: 0 },
    { ready: true, owing: true, waiting: 12, oldest: 3601, done: 2, failed: 1, problem: 'It took too long to answer' }, { ready: true, owing: true, waiting: 1, oldest: 3600, done: 5, failed: 1, problem: 'Refused: call 0412 345 678' },
    { ready: true, failed: 1300, problem: 'x'.repeat(300) }, { ready: true, waiting: 1, oldest: 9000, problem: 7 }, {}, null, 'x', { ready: 'true', done: '7' }, { ready: true, off: 'yes', oldest: -5, failed: 0.4, done: 2.5 },
    // why they can't be on (migration 159)
    { ready: true, owing: true, off: false, done: 0, why_off: { why: 'costs' } }, { ready: true, off: false, why_off: { why: 'price', prices: ['Basic listing', 'Lite dealer package (being tested)'] } }, { ready: true, why_off: { why: 'price', prices: 'x' } },
    { ready: true, why_off: { why: 'price', prices: ['x'.repeat(200), 7, null] } }, { ready: true, off: true, why_off: { why: 'team' } }, { ready: true, done: 3, why_off: null }, { ready: true, done: 3, why_off: 'costs' }, { ready: true, done: 3, why_off: { why: 'other' } }];
  // vehicle history reports (migration 160)
  const reportMarks = [{ ready: true, supplier: 'Records', waiting: 0, oldest: 0, done: 4, failed: 0, problem: null, why_off: null }, { ready: false, waiting: 0, done: 0 }, { ready: false, waiting: 2, oldest: 40 }, { ready: true, waiting: 3, oldest: 901, problem: 'It took too long to answer' },
    { ready: true, waiting: 1, oldest: 900, done: 1, failed: 2, problem: 'Refused' }, { ready: true, failed: 1 }, { ready: true, why_off: { why: 'costs' } }, { ready: true, why_off: { why: 'price', prices: ['Vehicle history report'] } }, { ready: true, why_off: { why: 'team' } },
    { ready: 'true', waiting: 'x' }, {}, null, { ready: true, waiting: 1300, oldest: 90000 }];
  // Value my car by number plate (migration 161)
  const valuerMarks = [{ ready: true, supplier: 'Values', done: 12, failed: 0, problem: null, why_off: null, spent: 18 }, { ready: true, done: 0, failed: 0 }, { ready: false, why_off: 'supplier' }, { ready: true, done: 1400, failed: 3, problem: 'Slow' },
    { ready: true, done: 2, failed: 2, problem: 'Refused: call 0412 345 678' }, { ready: true, done: 0, failed: 1300, problem: 'x'.repeat(300) }, { ready: true, why_off: 'costs' }, { ready: true, why_off: 'budget', done: 3 }, { ready: true, why_off: 'spent', done: 1 },
    { ready: true, why_off: 'team', done: 4 }, { ready: true, why_off: 'page' }, { ready: true, why_off: { why: 'costs' }, done: 1 }, { ready: 'true', done: 1 }, {}, null, 'x', { ready: true, done: '7', failed: 0.4 }, { ready: true, done: 1200, failed: 1500, problem: 7 }];
  const courierMarks = [{ ready: true, supplier: 'Couriers', waiting: 0, oldest: 0, late: 0, done: 14, failed: 0, problem: null, why_off: null }, { ready: true, waiting: 2, oldest: 900, done: 3 }, { ready: true, waiting: 2, oldest: 901, done: 3, problem: 'It took too long to answer' },
    { ready: true, waiting: 1, oldest: 90000, problem: 'Refused: call 0412 345 678' }, { ready: false, waiting: 1, oldest: 60, why_off: { why: 'supplier' } }, { ready: false, waiting: 0, why_off: { why: 'supplier' } }, { ready: true, why_off: { why: 'team' }, done: 4 },
    { ready: false, supplier: 'Transdirect (practice)', waiting: 0, why_off: { why: 'practice' } }, { ready: false, waiting: 2, oldest: 4000, why_off: { why: 'practice' } }, { ready: true, why_off: { why: 'practice' }, done: 2 }, { ready: false, waiting: 0, why_off: 'practice' },
    { ready: true, why_off: { why: 'price' } }, { ready: true, why_off: 'team', done: 1 }, { ready: true, done: 1, failed: 1, problem: 'x'.repeat(300) }, { ready: true, done: 0, failed: 1400 }, { ready: true, done: 9, failed: 2, late: 3 }, { ready: true, done: 1200, late: 1 },
    { ready: 'true', waiting: '3', oldest: '1200' }, { ready: true, waiting: null, oldest: 'x', late: 0.4, done: '7' }, {}, null, 'x', { ready: true }];
  // our own map (migration 166)
  const mapMarks = [{ ready: true, day: '2026-12-01', problem: null }, { ready: true, day: '2026-12-01' }, { ready: false, day: null, problem: "There's no map in its bucket yet" }, { ready: false },
    { ready: true, day: '2025-01-04', problem: null }, { ready: true, day: '2025-01-04', problem: 'Refused: call 0412 345 678' }, { ready: true, day: '2026-06-30', problem: 'x'.repeat(300) },
    { ready: true, day: null }, { ready: true, day: '2026-13-01' }, { ready: true, day: 'today' }, { ready: 'true', day: '2026-12-01' }, { ready: true, day: '1999-12-31' }, { ready: true, day: '2026-02-09', problem: 7 }, {}, null, 'x'];
  const entitlementMarks = [{ listings: 0, stores: 0, live: 120, examples: [] }, { listings: 1, stores: 0, live: 40, examples: [{ kind: 'listing', id: 10842, title: '2019 Toyota Corolla', shows: 'Premium', has: 'Standard' }] },
    { listings: 2, stores: 1, examples: [{ kind: 'listing', id: 12, title: null, shows: 'Basic + Highlight', has: null }, { kind: 'listing', id: 9, title: 'Café racer', shows: 'Standard', has: 'Basic' },
      { kind: 'store', id: 3, name: "Enid's Cars", paid_until: '2027-02-12T00:00:00+10:00', covered: null }] },
    { listings: 7, stores: 2, examples: [{ kind: 'listing', id: 1 }, { kind: 'listing', id: 2, title: 'x'.repeat(90), shows: 'Premium', has: 'Basic' }, { kind: 'store', id: 4, name: null }, { kind: 'store' }, null, 'x', [], { kind: 7, id: '5', shows: 3 }] },
    {}, { listings: '2', stores: null }, { listings: -1, stores: 0.4 }, { stores: 1, examples: 'x' }];
  const catalogueMarks = [{ applied: 0, wrong: 0, products: [] }, { applied: 2, wrong: 0, products: [] }, { applied: 0, restored: 1, wrong: 0, products: [] },
    { applied: 0, wrong: 1, products: [{ product: 'extra.highlight', band: null, name: 'Highlight', settings: '$12', catalogue: '$9' }] },
    { applied: 1, wrong: 5, products: [{ name: 'Basic auction listing, under $5,000', settings: '$25', catalogue: '$19' }, { name: 'Top-up fee', settings: null, catalogue: '2.5% (at least $1)' },
      { name: null, settings: '$3', catalogue: null }, [], { name: 7, settings: true, catalogue: '$4.10' }, { name: 'Cash-out fee', settings: '$5', catalogue: '$4.10' }] },
    {}, { wrong: '2', products: 'x' }, { products: [null, 'x'] }];
  const bankMarks = [{ problems: 0, lines: 240, last_day: '2026-12-16', file: 'CSVData.csv', read: 12, added: 9, recorded: 3, matched_now: 4 }, { problems: 1 }, { problems: 3, lines: 40 },
    {}, { problems: '2' }, { problems: -1 }, { problems: 0.4, recorded: 2 }];
  const stripeMarks = [{ problems: 0, healed: 0, read: 14, lines: 120, last: '2026-12-17T09:41:00Z' }, { problems: 1, healed: 0 }, { problems: 4, healed: 2 }, { problems: 0, healed: 1 },
    { problems: 0, healed: 3, read: 2 }, {}, { problems: '2', healed: null }, { problems: -1, healed: 0.4 }];
  const ledgerChecks = [{ total: 0, unbalanced: 0, unposted: 0, members_off: 0, members_gap: 0, journals: 120, held: 4521.5 }, { total: 0.01, unbalanced: 1, unposted: 0, members_off: 0 },
    { total: 0, unbalanced: 0, unposted: 3, members_off: 1, members_gap: 10 }, { total: 0, unbalanced: 2, unposted: 1, members_off: 2, members_gap: 25.5 }, { total: -0.5 }, {}, { unposted: '2', members_off: null }];
  const autopayMarks = [{ on: 12, told: 0, overdue: 0, late: 0, paid: 9, failed: 1 }, { on: 1, told: 3, overdue: 0, late: 0, paid: 1, failed: 0 },
    { on: 40, told: 2, overdue: 2, late: 0, paid: 30, failed: 3 }, { on: 5, overdue: 0, late: 1 }, { on: 5, overdue: 1, late: 4 }, {}, { on: '3', overdue: '1' },
    { on: -1, overdue: 0.4, late: 0.6, paid: 1.5 }, { overdue: null, late: 'x' }, 'x', [], null];
  const snapshot = () => {
    const s = {};
    if (chance(0.5)) s.now = pick([iso(0), pgIso(0)]);
    if (chance(0.9)) {
      s.clock = {};
      if (chance(0.85)) s.clock.process = { started_at: pick([iso(pick(ages)), pgIso(pick(ages))]), ms: pick([null, 2000]), ok: chance(0.8), failed: chance(0.75) ? [] : pick([['charge winners'], ['status alerts', 'newsletter']]) };
      if (chance(0.8)) s.clock.send = { started_at: iso(pick(ages)), ms: 1000, ok: true, failed: [] };
    }
    if (chance(0.7)) s.clock_unfinished = pick([0, 0, 1, 3, 7]);
    if (chance(0.6)) s.clock_failed_hour = pick([0, 0, 2]);
    if (chance(0.4)) s.clock_slow_ms = pick([null, 1500, 199_999, 250_000]);
    if (chance(0.8)) { s.auctions_overdue = pick([0, 0, 1, 4]); if (s.auctions_overdue && chance(0.7)) s.auctions_overdue_since = iso(pick(ages)); }
    if (chance(0.7)) s.offers_overdue = pick([0, 1, 2]);
    if (chance(0.7)) s.charges_waiting = pick([0, 0, 2]);
    if (chance(0.7)) s.charges_stuck = pick([0, 0, 1]);
    if (chance(0.7)) { s.invoices_day = pick([0, 2, 5, 12]); s.invoices_failed_day = Math.min(s.invoices_day, pick([0, 1, 2, 5])); }
    if (chance(0.7)) { s.outbox_late = pick([0, 0, 3, 30]); if (s.outbox_late && chance(0.8)) s.outbox_oldest = iso(pick([12 * 60_000, 45 * 60_000, 3 * 3600_000])); }
    if (chance(0.8)) {
      s.outbox_hour = {};
      for (const chn of ['email', 'sms', 'push']) if (chance(0.6)) s.outbox_hour[chn] = { sent: pick([0, 1, 10, 50, 300, 12345]), failed: pick([0, 0, 1, 4, 30]), retrying: pick([0, 0, 1, 5]), error: pick(reasons) };
    }
    if (chance(0.6)) s.outbox_stuck = pick([0, 0, 3]);
    if (chance(0.7)) { s.db_max_connections = pick([0, 100, 60]); s.db_connections = pick([5, 20, 47, 80, 95, 99]); }
    if (chance(0.6)) { s.db_long_queries = pick([0, 0, 1, 2]); s.db_longest_s = pick([130, 4000, 90_000]); }
    if (chance(0.5)) s.db_idle_tx = pick([0, 0, 2]);
    if (hld() < 0.5) s.db_held = Array.from({ length: hpick([0, 1, 1, 3]) }, heldOne);
    if (chance(0.7)) s.db_bytes = pick([0, 2 * 1024 ** 3, 6.5 * 1024 ** 3, 7.9 * 1024 ** 3, 300 * 1024 ** 2, 20 * 1024 ** 3]);
    if (chance(0.5)) s.settings = chance(0.7) ? { db_limit_gb: pick([8, 16, 0.5]) } : {};
    if (chance(0.7)) s.no_rls = Array.from({ length: pick([0, 0, 1, 7]) }, (_, i) => names[i]);
    if (chance(0.7)) s.open_views = Array.from({ length: pick([0, 0, 2]) }, (_, i) => names[i]);
    if (chance(0.7)) s.open_functions = Array.from({ length: pick([0, 0, 1, 8]) }, (_, i) => `fn_${names[i]}`);
    if (chance(0.7)) {
      s.errors_recent = pick([0, 3, 12, 25, 200]); s.errors_recent_hours = pick([1, 1.5, 2]); s.errors_base_hourly = pick([0, 0.5, 2, 40]);
      s.errors_by_source = chance(0.5) ? { web: s.errors_recent } : { server: pick([0, 3, 30]), clock: pick([0, 1]), app: 2 };
    }
    if (chance(0.6)) { s.errors_new_hour = pick([0, 0, 1, 3]); s.errors_regressed = pick([0, 0, 1]); }
    if (chance(0.7)) {
      s.admin_mfa = chance(0.8); s.admins = pick([1, 2, 5]); s.admins_no_two_step = pick([0, 0, 1, 2]); s.admins_added_day = pick([0, 0, 0, 1]); s.admin_refused_hour = pick([0, 3, 20, 45]);
    }
    if (chance(0.6)) s.marks = { ...(chance(0.6) ? { stripe_webhook: { at: iso(pick(ages)), value: {} } } : {}), ...(chance(0.5) ? { stripe_webhook_bad: { at: iso(pick(ages)), value: {} } } : {}) };
    if (brk() < 0.4) {
      const kpick = (a) => a[Math.floor(brk() * a.length)];
      s.marks = { ...(s.marks || {}), ...(brk() < 0.7 ? { outside: { at: kpick([iso(kpick(ages)), pgIso(kpick(ages)), '']), value: kpick(outsideMarks) } } : {}),
        ...(brk() < 0.6 ? { payment_waits: { at: kpick([iso(kpick(ages)), null]), value: kpick(waitMarks) } } : {}), ...(brk() < 0.5 ? { site_minutes: { at: iso(kpick(ages)), value: kpick(minuteMarks) } } : {}) };
    }
    if (cty() < 0.8) {
      s.marks = { ...(s.marks || {}), ...(cty() < 0.9 ? { city: { at: iso(20_000), value: cityMark() } } : {}), ...(cty() < 0.8 ? { city_check: { at: cpick([cAt(), cAt(), cAt(), null, 'x']), value: cityLook() } } : {}) };
    }
    if (upd() < 0.7) s.marks = { ...(s.marks || {}), updates: { at: iso(30_000), value: upd() < 0.05 ? pickUp([null, 'x', {}, []]) : updateMark() } };
    if (lvp() < 0.6) {
      const lpick = (a) => a[Math.floor(lvp() * a.length)], at = () => lpick([iso, pgIso])(lpick(lvAges));
      s.marks = { ...(s.marks || {}), ...(lvp() < 0.8 ? { closer: { at: at(), value: {} } } : {}), ...(lvp() < 0.7 ? { closed: { at: at(), value: lpick(closedMarks) } } : {}),
        ...(lvp() < 0.8 ? { live: { at: at(), value: lpick(liveMarks) } } : {}), ...(lvp() < 0.3 ? { live_deaf: { at: at(), value: lpick([{ seconds: 34 }, { seconds: 4000 }, {}, 'x']) } } : {}) };
    }
    // the money ledger's daily check (migration 71), from its own generator so the cases before it stay as they were
    if (lr() < 0.4) {
      const lpick = (a) => a[Math.floor(lr() * a.length)];
      s.marks = { ...(s.marks || {}), ledger: { at: lpick([iso(lpick(ages)), pgIso(lpick(ages)), iso(60 * 3600_000), iso(48 * 3600_000)]), value: lpick(ledgerChecks) } };
    }
    // matching with Stripe (migration 72), from its own generator too
    if (sr() < 0.4) {
      const spick = (a) => a[Math.floor(sr() * a.length)];
      s.marks = { ...(s.marks || {}), stripe: { at: spick([iso(spick(ages)), pgIso(spick(ages)), iso(2.5 * 3600_000), iso(3 * 3600_000)]), value: spick(stripeMarks) } };
    }
    // matching the bank statement (migration 73), from its own generator too
    if (br() < 0.4) {
      const bpick = (a) => a[Math.floor(br() * a.length)];
      s.marks = { ...(s.marks || {}), bank: { at: bpick([iso(bpick(ages)), pgIso(bpick(ages)), iso(4 * 86400_000), iso(4.5 * 86400_000)]), value: bpick(bankMarks) } };
    }
    // the prices (migration 74), from its own generator too
    if (pr() < 0.4) {
      const ppick = (a) => a[Math.floor(pr() * a.length)];
      s.marks = { ...(s.marks || {}), catalogue: { at: ppick([iso(ppick(ages)), pgIso(ppick(ages)), iso(50 * 3600_000), iso(51 * 3600_000)]), value: ppick(catalogueMarks) } };
    }
    // what's on show against what was paid for or given (migration 83), from its own generator too
    if (er() < 0.4) {
      const epick = (a) => a[Math.floor(er() * a.length)];
      s.marks = { ...(s.marks || {}), entitlements: { at: epick([iso(epick(ages)), pgIso(epick(ages)), iso(50 * 3600_000), iso(51 * 3600_000)]), value: epick(entitlementMarks) } };
    }
    // month-end (migration 172), from its own generator too
    if (mer() < 0.4) {
      const mpick = (a) => a[Math.floor(mer() * a.length)];
      s.marks = { ...(s.marks || {}), month_end: { at: mpick([iso(mpick(ages)), pgIso(mpick(ages)), iso(50 * 3600_000), iso(51 * 3600_000)]), value: mpick(monthMarks) } };
    }
    // the automatic checks (migration 98), from its own generator too
    if (cr() < 0.4) {
      const cpick = (a) => a[Math.floor(cr() * a.length)];
      s.marks = { ...(s.marks || {}), screening: { at: cpick([iso(cpick(ages)), pgIso(cpick(ages)), iso(15 * 60_000), iso(15 * 60_000 + 1)]), value: cpick(screenMarks) } };
    }
    // on call (migration 101), from its own generator too
    if (or() < 0.4) {
      const opick = (a) => a[Math.floor(or() * a.length)];
      s.marks = { ...(s.marks || {}), oncall: { at: opick([iso(opick(ages)), pgIso(opick(ages)), '', null]), value: opick(oncallMarks) } };
    }
    // the status page kept apart from the site (register section 56), from its own generator too
    if (ar() < 0.55) {
      const apick = (a) => a[Math.floor(ar() * a.length)];
      const atOf = () => apick([iso(apick(ages)), pgIso(apick(ages)), iso(15 * 60_000), iso(15 * 60_000 + 1), '', null]);
      if (ar() < 0.75) s.marks = { ...(s.marks || {}), status_site: { at: atOf(), value: apick(statusSiteMarks) } };
      if (ar() < 0.5) s.marks = { ...(s.marks || {}), status_site_error: { at: atOf(), value: apick(statusErrorMarks) } };
    }
    // the outside watcher (register section 57), from its own generator too
    if (wr() < 0.6) {
      const wpick = (a) => a[Math.floor(wr() * a.length)];
      s.marks = { ...(s.marks || {}), watcher: { at: wpick([iso(wpick(ages)), pgIso(wpick(ages)), iso(120 * 60_000), iso(120 * 60_000 + 1), iso(15 * 60_000), iso(15 * 60_000 + 1), '', null, 'x']), value: wpick(watcherMarks) } };
    }
    // and two of them (register section 133): what each said last, from its own generator too
    if (w2r() < 0.5) {
      const w2 = (a) => a[Math.floor(w2r() * a.length)], MINS = [0.4, 1, 3, 5, 5.01, 10, 10.01, 15, 15.01, 44, 120, 120.01, 1500];
      const one = () => w2([null, 7, 'x', {}, ...[0, 1, 2, 3, 4, 5].map(() => ({
        at: w2([iso(w2(MINS) * 60_000), iso(w2(MINS) * 60_000), pgIso(w2(MINS) * 60_000), '', null, 9]), key: w2([true, true, true, false, 'true', null]), replies: w2([true, false, null]), down: w2([0, 0, 0, 1, 2, 7, '2', null]), met: w2([true, true, false, null]) }))]);
      const seen = w2([{}, [], null, { github: one() }, { cloudflare: one() }, ...[0, 1, 2, 3, 4, 5].map(() => ({ github: one(), cloudflare: one() }))]);
      s.marks = { ...(s.marks || {}), watcher: { at: w2([iso(w2(MINS) * 60_000), pgIso(w2(MINS) * 60_000), iso(30_000)]), value: { ...w2([watcherMarks[0], watcherMarks[1], { people: 3 }, { people: 0, key: true }]), seen } } };
    }
    // replying to say you're on it (register section 58), from its own generator too
    if (rr() < 0.55) {
      const rpick = (a) => a[Math.floor(rr() * a.length)];
      s.marks = { ...(s.marks || {}), oncall_reply: { at: iso(rpick(ages)), value: rpick(replyMarks) } };
    }
    // AutoPay (migration 133), from its own generator too
    if (abr() < 0.4) {
      const abpick = (a) => a[Math.floor(abr() * a.length)];
      s.marks = { ...(s.marks || {}), autopay: { at: abpick([iso(abpick(ages)), pgIso(abpick(ages)), iso(30 * 60_000), iso(30 * 60_000 + 1), '', null]), value: abpick(autopayMarks) } };
    }
    // background checks on vehicles (migration 157), from its own generator too
    if (bgr() < 0.4) {
      const bgpick = (a) => a[Math.floor(bgr() * a.length)];
      s.marks = { ...(s.marks || {}), background: { at: bgpick([iso(bgpick(ages)), pgIso(bgpick(ages)), iso(15 * 60_000), iso(15 * 60_000 + 1), '', null]), value: bgpick(backgroundMarks) } };
    }
    // vehicle history reports (migration 160), from their own generator too
    if (vrr() < 0.4) {
      const vpick = (a) => a[Math.floor(vrr() * a.length)];
      s.marks = { ...(s.marks || {}), vehicle_reports: { at: vpick([iso(vpick(ages)), pgIso(vpick(ages)), iso(15 * 60_000), iso(15 * 60_000 + 1), '', null]), value: vpick(reportMarks) } };
    }
    // Value my car by number plate (migration 161), from its own generator too
    if (cvr() < 0.4) {
      const cpick = (a) => a[Math.floor(cvr() * a.length)];
      s.marks = { ...(s.marks || {}), car_valuer: { at: cpick([iso(cpick(ages)), pgIso(cpick(ages)), '', null]), value: cpick(valuerMarks) } };
    }
    // couriers (migration 162), from its own generator too
    if (cbr() < 0.4) {
      const cbpick = (a) => a[Math.floor(cbr() * a.length)];
      s.marks = { ...(s.marks || {}), courier: { at: cbpick([iso(cbpick(ages)), pgIso(cbpick(ages)), iso(15 * 60_000), iso(15 * 60_000 + 1), '', null]), value: cbpick(courierMarks) } };
    }
    // our own map (migration 166), from its own generator too
    if (mpr() < 0.4) {
      const mpick = (a) => a[Math.floor(mpr() * a.length)];
      s.marks = { ...(s.marks || {}), maps: { at: mpick([iso(mpick(ages)), pgIso(mpick(ages)), iso(120 * 60_000), iso(120 * 60_000 + 1), '', null]), value: mpick(mapMarks) } };
    }
    // publishers' articles and new cars' prices (migration 168), from their own generators too
    if (afr() < 0.4) {
      const apick = (a) => a[Math.floor(afr() * a.length)];
      s.marks = { ...(s.marks || {}), article_feeds: { at: apick([iso(apick(ages)), pgIso(apick(ages)), iso(180 * 60_000), iso(180 * 60_000 + 1), '', null]), value: apick([
        { running: 2, waiting: 0, failing: [] }, { running: 1, waiting: 1, failing: [] }, { running: 3, waiting: 1200, failing: null }, { running: 0, waiting: 4, failing: [{ name: 'Off' }] },
        { running: 1, waiting: 0, failing: [{ name: 'Sample Motoring', since: iso(9 * 3600_000), problem: "Their website didn't give us the feed. Check its address with them." }] },
        { running: 5, waiting: 2.6, failing: [{ name: 'One' }, { name: 'Two', problem: 'x@example.com said 0412 345 678' }, null, { name: '' }, { name: 'Three', problem: '' }, { name: 'Four', problem: 'y' }, 7] },
        { running: '2', waiting: 'x' }, { running: null }, {}, null]) } };
    }
    if (ncr() < 0.4) {
      const npick = (a) => a[Math.floor(ncr() * a.length)];
      s.marks = { ...(s.marks || {}), new_cars: { at: npick([iso(npick(ages)), pgIso(npick(ages)), iso(48 * 3600_000), iso(48 * 3600_000 + 1), iso(30 * 86400_000), iso(30 * 86400_000 + 1), '', null]), value: npick([
        { models: 412, gone: 0, source: 'Sample Car Data' }, { models: 1, source: '' }, { models: 'x', source: 7 }, { models: 1234.5, source: 'Sample Car Data' }, {}, null]) } };
    }
    // staff roles (migration 128), from its own generator too
    if (tr() < 0.6) {
      const tpick = (a) => a[Math.floor(tr() * a.length)];
      s.staff = tpick([0, 1, 1, 3, 7]); s.staff_owners = tpick([0, 1, 1, 2]); s.staff_paused = tpick([0, 0, 0, 1, 2]);
      s.staff_pausing = tpick([0, 0, 1, 3]); s.staff_owners_idle = tpick([0, 0, 0, 1, 2]);
    }
    if (chance(0.6)) s.holidays = pick([{ days: 0, until: null, states: 0 }, { days: 40, until: '2027-12-31', states: 8 }, { days: 3, until: '2027-01-26', states: 2 }, { days: 12, until: '2027-03-17', states: 4 }, { days: 9, until: '2026-12-01', states: 8 }]);
    if (chance(0.6)) s.form9 = pick([{ no: '', expiry: '' }, { no: '3456789', expiry: '' }, { no: '3456789', expiry: '2026-12-01' }, { no: '3456789', expiry: '2027-01-20' }, { no: '3456789', expiry: '2028-06-30' }, { no: '  ', expiry: '2028-06-30' }, { no: '1', expiry: '30/06/2028' }]);
    if (chance(0.8)) s.jobs = Object.fromEntries(['metrics_backfill', 'seo_audit', 'insights'].filter(() => chance(0.7)).map((k) => [k, pick(['2026-12-17', '2026-12-16'])]));
    if (chance(0.45)) s.market = pick([true, true, false]);
    return s;
  };
  const setupOf = () => ({
    ...(chance(0.15) ? {} : { host: pick(['vercel', 'cloud', 'cloud']) }),
    production: chance(0.7), testMode: chance(0.2), siteUrl: pick(['https://tyrebiter.com.au', 'https://tyrebiter.com.au', 'http://localhost:3000', 'http://127.0.0.1:8080']),
    stripe: pick(['live', 'live', 'test', 'missing']), stripeWebhook: chance(0.8), email: chance(0.85), sms: chance(0.8), smsVerify: chance(0.85), cronSecret: chance(0.85), linkSecret: chance(0.8),
    ...(chance(0.8) ? { business: pick([[], [], ['The ABN'], ['The legal name', 'The ABN', 'The phone number']]) } : {}),
    ...(chance(0.6) ? { smsSender: pick(['', '+61400000000', 'Tyrebiter', 'Tyrebiter Australia', 'Tyre-biter', 'Tyrebiter ' + emoji]) } : {}),
    ...(chance(0.6) ? { signIn: pick(['forwarding', 'shared', 'missing', 'own']) } : {}),
  });
  const probes = [null, { at: iso(60_000), results: [] },
    { at: iso(60_000), results: [{ path: '/', status: 200, ms: 420 }, { path: '/api/home', status: 200, ms: 180.6 }] },
    { at: iso(4 * 60_000), results: [{ path: '/', status: 502, ms: 900 }, { path: '/api/home', status: 0, ms: 10_000, error: 'no answer in 10 seconds' }] },
    { at: iso(30_000), results: [{ path: '/', status: 200, ms: 4100 }, { path: '/api/home', status: 404, ms: 50 }] },
    { at: iso(30_000), results: [{ path: '/', status: 0, ms: 3, error: "couldn't connect" }] }];
  const clocks = [{ day: '2026-12-17', hour: 2, minute: 0 }, { day: '2026-12-17', hour: 5, minute: 10 }, { day: '2026-12-17', hour: 8, minute: 30 }, { day: '2026-12-17', hour: 20, minute: 0 }];
  for (let i = 0; i < 140; i++) {
    const s = snapshot(), setup = setupOf(), probe = pick(probes), clock = pick(clocks);
    if (chr() < 0.6) s.clock = { ...(s.clock || {}), chores: { started_at: iso([30_000, 8 * 60_000, 20 * 60_000 + 1, 45 * 60_000, 60 * 60_000 + 1, 5 * 3600_000][Math.floor(chr() * 6)]), ms: 4000, ok: chr() < 0.7, failed: chr() < 0.7 ? [] : ['invoicing', 'pattern sweep'].slice(0, 1 + Math.floor(chr() * 2)) } };
    if (wr() < 0.5) setup.watch = wr() < 0.7;
    if (cty() < 0.8) setup.cities = citySet();
    const rx = rr();
    if (rx < 0.3) setup.replies = true; else if (rx < 0.5) setup.replies = false; else if (rx < 0.55) setup.replies = 'true';
    const opts = { ...(chance(0.8) ? { dbMs: pick([3, 40, 999.6, 1500, 4000]) } : {}), ...(s.now && chance(0.3) ? {} : { now: NOW }), ...(hld() < 0.5 ? { dbSpeed: hpick([null, {}, { usual: 1.4, times: 900, slow: 0 }, { usual: 1.5, times: 1440, slow: 2 }, { usual: 0.3, times: 61, slow: 12 }, { usual: 48.5, times: 300, slow: 1 }, { slow: 3 }]) } : {}) };
    const checks = evaluate(s, setup, probe, clock, opts);
    cases.push({ fn: 'evaluate', input: { s, setup, probe, clock, opts }, expect: { checks, overall: overall(checks) } });
  }
  for (const ms of [-5, 0, 499, 500, 89_999, 90_000, 5_369_999, 5_370_000, 129_599_999, 129_600_000, 4 * 86400_000, 1e12]) cases.push({ fn: 'ago', input: ms, expect: ago(ms) });
  for (const reason of ['timeout', '<b>x</b> & y', '']) for (const host of [undefined, 'vercel', 'cloud']) cases.push({ fn: 'directAlert', input: { reason, site: 'https://tyrebiter.com.au', host: host ?? null }, expect: directAlert(reason, 'https://tyrebiter.com.au', host) });

  // ---- Claude Code's progress comments
  const bodies = [
    '**Claude finished @rory\'s task** —— [View job run](https://github.com/x/y/actions/runs/1)\n\n---\nFixed the null check in `src/lib/x.ts`.\n\n[`claude/issue-12-20261217`](https://github.com/x/y/tree/claude/issue-12-20261217) • [Create PR ➔](https://github.com/x/y/compare/main...claude/issue-12-20261217?quick_pull=1)',
    'Claude Code is working… <img src="https://github.com/user-attachments/spinner.gif" width="14px" height="14px" style="vertical-align: middle; margin-left: 4px;" />\n\nI\'ll look at the error.\n\n[View job run](https://github.com/x/y/actions/runs/2)',
    '**Claude encountered an error** —— [View job run](https://github.com/x/y/actions/runs/3)\n\n---\nThe tests failed.',
    'CLAUDE CODE IS WORKING...\n\nStarting.', 'Claude Code is working.. nearly', 'Some other comment', '', '   **Claude finished**', '**Claude finishedly**',
    '**Claude finished** the job\n\nsee https://github.com/x/y/compare/main...claude%2Ffix-%E2%9C%93?expand=1',
    '**Claude finished** the job\n\nsee https://github.com/x/y/tree/claude/fix-it" more',
    '**Claude finished** bad branch https://github.com/x/y/compare/main...claude-%E0%A4%A?x',
    `**Claude finished**\n---\n${'s'.repeat(2999)}${emoji}`, `**Claude finished**\n---\na\n---\nb\n\n\n\n\nc`, 'Claude Code is working…\n\n\n\nstep\r\n---\r\nnot a split',
  ];
  for (const body of bodies) for (const at of ['2026-12-17T10:00:00Z']) cases.push({ fn: 'parseClaudeComment', input: { body, at }, expect: tryIt(() => parseClaudeComment(body, at)) });
  const comments = [
    { body: bodies[1], updated_at: '2026-12-17T10:00:00Z', user: { login: 'claude[bot]' } },
    { body: bodies[0], updated_at: '2026-12-17T10:05:00Z', user: { login: 'Claude[Bot]' } },
    { body: bodies[2], updated_at: '2026-12-17T09:00:00.500+00:00', user: { login: 'claude[bot]' } },
    { body: bodies[0], updated_at: 'not a date', user: { login: 'claude[bot]' } },
    { body: bodies[0], updated_at: '2026-12-18T00:00:00Z', user: { login: 'someone' } },
    { body: bodies[5], updated_at: '2026-12-18T00:00:00Z', user: { login: 'claude[bot]' } },
    { body: bodies[3], updated_at: '2026-12-17T10:05:00Z', user: null },
  ];
  for (const set of [[], comments, comments.slice(0, 3), [comments[3], comments[0], comments[2]], [comments[1], comments[0]]])
    for (const bot of ['claude[bot]', 'tyrebiter-claude[bot]']) cases.push({ fn: 'claudeComments', input: { comments: set, bot }, expect: tryIt(() => claudeComments(set, bot)) });
  cases.push({ fn: 'claudeComments', input: { comments: [{ body: bodies[11], updated_at: '2026-12-17T10:00:00Z', user: { login: 'claude[bot]' } }], bot: 'claude[bot]' }, expect: tryIt(() => claudeComments([{ body: bodies[11], updated_at: '2026-12-17T10:00:00Z', user: { login: 'claude[bot]' } }], 'claude[bot]')) });
  const progress = [null, { state: 'working', branch: null, summary: '', at: '2026-12-17T10:00:00Z' }, { state: 'done', branch: 'claude/x', summary: 'done', at: '2026-12-17T10:00:00Z' },
    { state: 'error', branch: null, summary: 'x', at: '2026-12-17T10:00:00Z' }, { state: 'done', branch: null, summary: '', at: 'nonsense' }];
  for (const issueOpen of [true, false]) for (const latest of progress) for (const pr of [undefined, null, { state: 'open', merged: false }, { state: 'closed', merged: true }, { state: 'closed', merged: false }])
    for (const repliedAt of [undefined, null, '2026-12-17T09:00:00+00:00', '2026-12-17T10:00:00.000001+00:00', '2026-12-17T11:00:00Z']) {
      const o = { issueOpen, latest, ...(pr === undefined ? {} : { pr }), ...(repliedAt === undefined ? {} : { repliedAt }) };
      cases.push({ fn: 'fixState', input: o, expect: fixState(o) });
    }
  return cases;
}
