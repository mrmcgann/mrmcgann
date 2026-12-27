/**
 * Price tests, the reference site's way (migration 145; register section 94). The reference site's fees pages say that from time to time
 * it tests new pricing on its fees, by raising a price or offering a discount, for a limited time, so some members are
 * offered a different price than others. Ours are for a listing's packages and promotions only: staff try a price with
 * some members chosen at random (Admin → Prices), everyone else pays the usual price, and the two groups are compared.
 * A member always sees their own price before they pay, with the usual price beside it, and a higher price is only
 * ever charged to members emailed about it 14 full days before, as the Terms promise of a rise.
 *
 * Pure: the database's limits and words word for word (unit `pricetests` holds them), the member's lines (the plan
 * picker on the website and in both apps, through shared.json), the staff page's words, the form's check, and what came
 * of a test in numbers (priceTestView()).
 */
import { moneyAuto as money } from "./format.ts";
import { isParts } from "./listingPlans.ts";

/** The limits, word for word with price_test_limits() */
export const PRICE_TEST_LIMITS = { items: 12, shareMin: 1, shareMax: 50, daysMin: 7, daysMax: 56, notice: 14, least: 100, keepDays: 730 } as const;

/** What a test can try: a listing's packages and promotions, and a part's (price_test_products(), catalogue codes) */
export const PRICE_TEST_PRODUCTS = [
  "auction.basic", "auction.standard", "auction.premium", "asking.basic", "asking.standard", "asking.premium",
  "extra.subtitle", "extra.highlight", "extra.feature", "parts.basic", "parts.standard", "parts.premium",
  "parts.subtitle", "parts.highlight", "parts.feature",
] as const;
export type PriceTestProduct = (typeof PRICE_TEST_PRODUCTS)[number];

/** A package priced by what the listing is worth has a band (0, 1, 2); a promotion and a part's prices don't */
export const priceTestBanded = (product: string) => /^(auction|asking)\./.test(product);

// ---------------------------------------------------------------------------------------------------------------------
// The member's side: the plan picker (GET /api/listing-fee's `test` and `usualPrices`)
// ---------------------------------------------------------------------------------------------------------------------

/** What the plan picker says of a member's test prices (price_test_saw()): some lower than usual, some higher (only once
 *  they were told, until the test's last day) */
export interface PriceTestSaw {
  lower: boolean;
  higher: boolean;
  until: string | null;
  untilWords: string | null;
  told: string | null;
  toldWords: string | null;
}

/** Sentences with their blanks ({amount}, {until}, {told}), filled by priceTestLine() and usualLine() here and the same
 *  way in both apps (shared.json's sell.priceTest; app.json's cases) */
export const PRICE_TEST_WORDS = {
  usual: "Usually {amount}",
  lower: "Some of your prices are lower than usual: we're trying different prices with members chosen at random.",
  higher: "Some of your prices are higher than usual until {until}, as we emailed you on {told}: we're trying different prices with members chosen at random.",
  both: "Some of your prices are lower than usual, and some higher until {until}, as we emailed you on {told}: we're trying different prices with members chosen at random.",
  why: "Why is my price different?",
  href: "/help#h-selling",
  /** the sell page, beside the fees everyone sees */
  sell: "From time to time we try a different price with some members chosen at random, for a limited time. You'll always see your own price before you pay.",
} as const;

/** A sentence's blanks filled ({name} → its value; a blank without one stays as it is) */
export function fillBlanks(sentence: string, blanks: Record<string, string | number>): string {
  return sentence.replace(/\{(\w+)\}/g, (all, key: string) => (key in blanks ? String(blanks[key]) : all));
}

/** The plan picker's line about a member's test prices, or null when none of theirs is different */
export function priceTestLine(t?: PriceTestSaw | null): string | null {
  if (!t || (!t.lower && !t.higher)) return null;
  const blanks = { until: t.untilWords ?? "", told: t.toldWords ?? "" };
  if (t.lower && t.higher) return fillBlanks(PRICE_TEST_WORDS.both, blanks);
  return fillBlanks(t.higher ? PRICE_TEST_WORDS.higher : PRICE_TEST_WORDS.lower, blanks);
}

/** "Usually $39" beside a member's price that isn't the usual one; null when it's the same (or there's no usual price) */
export function usualLine(price: number, usual: number | null | undefined): string | null {
  if (usual == null || !Number.isFinite(usual) || Math.round(usual * 100) === Math.round(price * 100)) return null;
  return fillBlanks(PRICE_TEST_WORDS.usual, { amount: money(usual) });
}

// ---------------------------------------------------------------------------------------------------------------------
// Staff: planning one (Admin → Prices), checked here first in the database's own words
// ---------------------------------------------------------------------------------------------------------------------

/** The database's refusals (admin_price_test_plan()), word for word: `price_test:` and these, without the full stop */
export const PRICE_TEST_ERRORS = {
  name: "Give the test a name of 3 to 60 characters.",
  why: "Say why you're trying it, in 3 to 300 characters.",
  items: "Choose a price to try.",
  tooMany: "A test tries 12 prices at most.",
  share: "The test group is 1% to 50% of members, in whole percent.",
  days: "Choose the days it starts and ends.",
  starts: "A test starts from tomorrow, and within a year.",
  length: "A test runs for 1 to 8 weeks.",
  product: "Only a listing's package or promotion can be tried.",
  band: "Choose a price band for each package, and none for a promotion.",
  amount: "Give each test price in dollars, from $0 to $10,000.",
  once: "Each price is in a test once.",
  categories: "Choose categories we sell.",
  noneFor: "A category chosen has none of the prices being tried.",
} as const;

/** A test as staff plan it (POST /api/admin/price-test-plan's `test`) */
export interface PriceTestForm {
  name: string;
  why: string;
  items: { product: string; band: number | null; amount: number | string }[];
  share: number | string;
  starts_on: string;
  ends_on: string;
  categories?: string[] | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Days between two "YYYY-MM-DD" days (b − a), or null when either isn't a day */
function daysBetween(a: string, b: string): number | null {
  if (!DAY.test(a) || !DAY.test(b)) return null;
  const x = Date.parse(`${a}T00:00:00Z`), y = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(x) || !Number.isFinite(y) || new Date(x).toISOString().slice(0, 10) !== a || new Date(y).toISOString().slice(0, 10) !== b) return null;
  return Math.round((y - x) / 86_400_000);
}

/** What's wrong with a test before it's sent (the database checks again, and the rest: usual prices, overlaps, notice) */
export function priceTestProblem(f: PriceTestForm, today: string, sold: readonly string[] = []): string | null {
  const e = PRICE_TEST_ERRORS;
  const name = String(f.name ?? "").trim(), why = String(f.why ?? "").trim();
  if (name.length < 3 || name.length > 60) return e.name;
  if (why.length < 3 || why.length > 300) return e.why;
  if (!Array.isArray(f.items) || f.items.length === 0) return e.items;
  if (f.items.length > PRICE_TEST_LIMITS.items) return e.tooMany;
  const pct = typeof f.share === "string" ? (f.share.trim() === "" ? NaN : Number(f.share)) : f.share;
  if (!Number.isInteger(pct) || pct < PRICE_TEST_LIMITS.shareMin || pct > PRICE_TEST_LIMITS.shareMax) return e.share;
  const start = daysBetween(today, String(f.starts_on ?? "")), length = daysBetween(String(f.starts_on ?? ""), String(f.ends_on ?? ""));
  if (start == null || length == null) return e.days;
  if (start < 1 || start > 366) return e.starts;
  if (length < PRICE_TEST_LIMITS.daysMin - 1 || length > PRICE_TEST_LIMITS.daysMax - 1) return e.length;
  const seen = new Set<string>();
  for (const i of f.items) {
    if (!(PRICE_TEST_PRODUCTS as readonly string[]).includes(i.product)) return e.product;
    const banded = priceTestBanded(i.product);
    if (banded ? !(i.band === 0 || i.band === 1 || i.band === 2) : i.band != null) return e.band;
    const amount = typeof i.amount === "string" ? (i.amount.trim() === "" ? NaN : Number(i.amount)) : i.amount;
    if (!Number.isFinite(amount) || amount < 0 || amount > 10_000) return e.amount;
    const key = `${i.product}:${i.band ?? -1}`;
    if (seen.has(key)) return e.once;
    seen.add(key);
  }
  const cats = f.categories ?? [];
  if (cats.length) {
    if (sold.length && cats.some((c) => !sold.includes(c))) return e.categories;
    if (cats.some((c) => !f.items.some((i) => i.product.startsWith("parts.") === isParts(c)))) return e.noneFor;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Staff: a test, where it's up to, and what came of it
// ---------------------------------------------------------------------------------------------------------------------

/** A moment's day on Brisbane's clock ("YYYY-MM-DD"; Queensland has no daylight saving), or a day as it is */
export function brisbaneDayOf(at: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const t = Date.parse(at);
  return Number.isFinite(t) ? new Date(t + 10 * 3_600_000).toISOString().slice(0, 10) : at;
}

export type PriceTestState = "planned" | "running" | "ended" | "stopped" | "cancelled";
export const PRICE_TEST_STATES: Record<PriceTestState, string> = {
  planned: "Planned", running: "Running", ended: "Ended", stopped: "Stopped early", cancelled: "Cancelled",
};

/** A tried price as the API gives it (price_test_doc()'s items) */
export interface PriceTestItem {
  product: string; band: number | null; name: string; amount: number; words: string; usual: number | null; usualWords: string | null;
}
/** One group's numbers (price_test_results()): members who saw their prices, how many listed, our fees and their squares */
export interface PriceTestGroup { n: number; listed: number; money: number; moneySq: number }
export interface PriceTestResults {
  test: PriceTestGroup; control: PriceTestGroup; least: number;
  items: { product: string; band: number | null; test: number; control: number }[];
}
/** A test for staff (price_test_doc(), with its results on its own page) */
export interface PriceTest {
  id: number; name: string; why: string; state: PriceTestState; starts_on: string; ends_on: string; share: number; rise: boolean;
  categories: string[] | null; told: number; told_at: string | null; planned_at: string; planned_by: string | null;
  stopped_at: string | null; stop_why: string | null; stopped_by: string | null; items: PriceTestItem[];
  seen: { test: number; control: number }; results?: PriceTestResults; stoppedTold?: number;
}

/** 95 times in 100 */
const Z = 1.96;
const rateOf = (g: PriceTestGroup) => (g.n > 0 ? g.listed / g.n : 0);
const meanOf = (g: PriceTestGroup) => (g.n > 0 ? g.money / g.n : 0);
function varianceOf(g: PriceTestGroup): number {
  if (g.n < 2) return 0;
  const m = meanOf(g);
  return Math.max((g.moneySq - g.n * m * m) / (g.n - 1), 0);
}

/** How likely the test group is to list, less everyone else's, and the range it's most likely in (95 times in 100) */
export function listedDifference(t: PriceTestGroup, c: PriceTestGroup): { diff: number; low: number; high: number } {
  const pt = rateOf(t), pc = rateOf(c);
  const se = Math.sqrt((t.n ? (pt * (1 - pt)) / t.n : 0) + (c.n ? (pc * (1 - pc)) / c.n : 0));
  const diff = pt - pc;
  return { diff, low: diff - Z * se, high: diff + Z * se };
}

/** What we earned from each member in the test group, less everyone else, and its range (Welch's, 95 times in 100) */
export function moneyDifference(t: PriceTestGroup, c: PriceTestGroup): { diff: number; low: number; high: number } {
  const se = Math.sqrt((t.n ? varianceOf(t) / t.n : 0) + (c.n ? varianceOf(c) / c.n : 0));
  const diff = meanOf(t) - meanOf(c);
  return { diff, low: diff - Z * se, high: diff + Z * se };
}

export type PriceTestVerdict = "early" | "higher" | "lower" | "same";
const verdictOf = (early: boolean, r: { low: number; high: number }): PriceTestVerdict =>
  early ? "early" : r.low > 0 ? "higher" : r.high < 0 ? "lower" : "same";

const points = (x: number) => (Math.abs(x) * 100).toFixed(1);
const cents = (x: number) => money(Math.round(Math.abs(x) * 100) / 100);
const share = (part: number, of: number) => (of > 0 ? `${((part / of) * 100).toFixed(1)}%` : "0%");
const count = (n: number) => n.toLocaleString("en-AU");

/** The staff page's words */
export const PRICE_TESTS_PAGE = {
  head: "Price tests",
  lede: "Try a different price for a listing's package or promotion with some members chosen at random, for 1 to 8 weeks, and compare what they do with everyone else. Members always see their own price before they pay, with the usual price beside it.",
  rules: "A lower price can start tomorrow, and nobody is emailed. A higher price is emailed to the members in its test group when it's planned, and can't start for 14 full days, as the Terms promise of a rise: only those members pay it. One price is in one test at a time, and a listing a dealer package covers is never in one.",
  none: "No price tests yet.",
  plan: "Plan a price test",
  name: "Name (staff only)",
  namePlaceholder: "Standard for less",
  why: "What you want to find out (staff only)",
  prices: "Prices to try",
  price: "Price",
  choose: "Choose a price",
  option: (name: string, words: string | null) => (words ? `${name} (usually ${words})` : name),
  amount: "Test price, GST included ($)",
  add: "Add another price",
  remove: "Remove",
  categories: "Categories",
  everyCategory: "Every category its prices are for",
  onlySome: "Only some categories",
  share: "Test group (% of members)",
  shareHint: "Chosen at random from their account alone, and the same all through the test. Everyone else pays the usual prices.",
  starts: "Starts on",
  ends: "Ends on",
  daysHint: "Brisbane days, both included: 1 to 8 weeks. A higher price can start 15 days from today at the earliest.",
  check: "Check it",
  checking: "Checking…",
  lower: (group: number, members: number) => `Lower prices only, so nobody is emailed. About ${count(group)} of ${count(members)} members are in its test group.`,
  rise: (group: number) => `It costs some members more, so the ${count(group)} ${group === 1 ? "member" : "members"} in its test group will be emailed this now:`,
  confirm: (rise: boolean, group: number) => (rise ? `Plan it and email ${count(group)} ${group === 1 ? "member" : "members"}` : "Plan it"),
  edit: "Change it",
  done: (told: number) => (told ? `Planned, and emailed to ${count(told)} ${told === 1 ? "member" : "members"}.` : "Planned."),
  itemLine: (x: { name: string; words: string; usualWords: string | null }) => `${x.name}: ${x.words}${x.usualWords ? ` (usually ${x.usualWords})` : ""}`,
  dates: (from: string, to: string) => `${from} to ${to}`,
  shareLine: (n: number) => `${n}% of members in its test group`,
  inCategories: (names: string[] | null) => (names && names.length ? `Only in ${names.join(", ")}` : "In every category its prices are for"),
  toldLine: (n: number, day: string) => `A higher price: emailed to ${count(n)} ${n === 1 ? "member" : "members"} on ${day}.`,
  seenLine: (t: number, c: number) => `Seen by ${count(t)} in its test group and ${count(c)} others.`,
  stoppedLine: (cancelled: boolean, day: string, why: string, who: string | null) =>
    `${cancelled ? "Cancelled" : "Stopped"} on ${day}${who ? ` by ${who}` : ""}: ${why}`,
  open: "What came of it",
  back: "All price tests",
  stop: (running: boolean) => (running ? "Stop this test" : "Cancel this test"),
  stopAsk: (running: boolean, told: number) =>
    (running ? "Stop it now? Everyone pays the usual prices straight away." : "Cancel it?") + (told ? " The members emailed about it are told." : ""),
  stopWhy: "Why (staff only)",
  stopped: (told: number) => (told ? `Done, and ${count(told)} ${told === 1 ? "member" : "members"} told.` : "Done."),
  // what came of it
  results: "What came of it",
  resultsLede: "Members who saw their prices on a listing a tried price is for, while it ran, in each group: how many listed, what we earned from them, and what they chose.",
  columns: ["", "Test group", "Everyone else"],
  saw: "Saw their prices",
  listed: "Listed something",
  earned: "Our fees, for each member",
  bought: (name: string) => `Chose ${name}`,
  early: (least: number, t: number, c: number) =>
    `Too early to tell: each group needs at least ${count(least)} members who've seen their prices (the test group has ${count(t)}, everyone else ${count(c)}).`,
  listedLine: (v: PriceTestVerdict, r: { low: number; high: number }) =>
    v === "higher" ? `The test group listed more often: between ${points(r.low)} and ${points(r.high)} percentage points more.`
      : v === "lower" ? `The test group listed less often: between ${points(r.high)} and ${points(r.low)} percentage points less.`
      : v === "same" ? "No clear difference in how often they listed yet." : "",
  earnedLine: (v: PriceTestVerdict, r: { low: number; high: number }) =>
    v === "higher" ? `We earned more from each member in the test group: between ${cents(r.low)} and ${cents(r.high)} more.`
      : v === "lower" ? `We earned less from each member in the test group: between ${cents(r.high)} and ${cents(r.low)} less.`
      : v === "same" ? "No clear difference in what we earned from each member yet." : "",
  // a member's staff page
  memberHead: "Price tests",
  memberLead: "The tests they've seen prices for or were emailed about, and those planned or running they're in. Each member's group is chosen at random.",
  memberLine: (state: PriceTestState, grp: string | null, seen: string | null, told: boolean) =>
    `${PRICE_TEST_STATES[state] ?? state}: ${grp === "test" ? "in its test group" : grp === "control" ? "paying the usual prices" : "in neither group"}`
    + `${seen ? `, first saw its prices on ${seen}` : ""}${told ? ", emailed about it" : ""}`,
  how: "Each range is where the real difference most likely is, 95 times in 100. A member's group is chosen at random, so the difference comes from the price. Our fees are what members paid for listings its prices are for, after they first saw their prices, less nothing refunded later.",
} as const;

/** What came of a test, in words and numbers: each group's row, whether the test group listed more or less often and
 *  earned us more or less, and what each group chose */
export function priceTestView(r: PriceTestResults, items: { name: string }[] = []) {
  const w = PRICE_TESTS_PAGE;
  const early = r.test.n < r.least || r.control.n < r.least;
  const listed = listedDifference(r.test, r.control), earned = moneyDifference(r.test, r.control);
  const lv = verdictOf(early, listed), mv = verdictOf(early, earned);
  const row = (label: string, t: string, c: string) => ({ label, test: t, control: c });
  return {
    early,
    earlyLine: early ? w.early(r.least, r.test.n, r.control.n) : null,
    rows: [
      row(w.saw, count(r.test.n), count(r.control.n)),
      row(w.listed, `${count(r.test.listed)} (${share(r.test.listed, r.test.n)})`, `${count(r.control.listed)} (${share(r.control.listed, r.control.n)})`),
      row(w.earned, money(Math.round(meanOf(r.test) * 100) / 100), money(Math.round(meanOf(r.control) * 100) / 100)),
      ...r.items.map((x, i) => row(w.bought(items[i]?.name ?? x.product), `${count(x.test)} (${share(x.test, r.test.n)})`, `${count(x.control)} (${share(x.control, r.control.n)})`)),
    ],
    listed: { verdict: lv, line: w.listedLine(lv, listed) },
    earned: { verdict: mv, line: w.earnedLine(mv, earned) },
  };
}
