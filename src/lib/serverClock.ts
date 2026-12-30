// What time it is by our clock, not the device's (build 25). An auction closes on the second we say, so a countdown that went by
// a phone's own clock, which can be minutes out, would say there's time left when there isn't. Every answer says when it was asked
// for and when it left us (X-Now: two times, in thousandths of a second; the edge puts it on as it's sent), and we know when we
// asked and when it came, by the device's steady clock (one nobody can set): so ours is somewhere between the two, however long we
// kept it waiting for, and each answer narrows it down.
// The website's is web/src/app/core/steady.ts; the apps' are the kits' ServerClock (held by app.json's cases). Pure, and imports
// nothing: it's in the website's first download. tests/unit/liveprices.test.mjs.

/** How far ahead of the device's steady clock ours is: somewhere from `low` to `high` (milliseconds). */
export interface ClockRange { low: number; high: number }

/** When a question reached us and when its answer left, by our clock (milliseconds), and how exact that is; null when an answer doesn't say. An ordinary Date is one time, to the second. */
export function clockSaid(now: string | null | undefined, date: string | null | undefined): { came: number; left: number; exact: boolean } | null {
  const [came, left] = String(now ?? "").split(" ").map(Number);
  if (came > 0 && left >= came) return { came, left, exact: true };
  const at = Date.parse(date ?? "");
  return Number.isNaN(at) ? null : { came: at + 999, left: at, exact: false };
}

/**
 * Narrowed down by one more answer: `sent` and `got` by the device's steady clock, and when it `came` to us and `left`. One that
 * says it's later than we thought it could be means what we had was old, or the device has been asleep (its steady clock stops): it
 * starts again from this. One that says it's earlier is only an old answer, kept somewhere on the way, and says nothing about now.
 */
export function clockTuned(was: ClockRange | null, sent: number, got: number, said: { came: number; left: number }): ClockRange {
  const low = said.left - got, high = said.came + 1 - sent;
  if (!was || low > was.high) return { low, high };
  if (high < was.low) return was;
  return { low: Math.max(low, was.low), high: Math.min(high, was.high) };
}

/** What a device knows of our clock, and whether it's had it from us to the thousandth of a second. */
export interface OurClock extends ClockRange { exact: boolean }

/**
 * What it knows after an answer to a question sent at `sent` that came at `got`, by its steady clock, from the answer's X-Now, Date
 * and Cache-Control. Once we've said it exactly an ordinary date adds nothing; and an answer a device is let keep may be its own copy,
 * from a while ago.
 */
export function clockHeard(was: OurClock | null, sent: number, got: number, now: string | null | undefined, date: string | null | undefined, cache: string | null | undefined): OurClock | null {
  const said = clockSaid(now, date);
  if (!said || (was?.exact && !said.exact) || /max-age=[1-9]/.test(cache ?? "")) return was;
  const next = clockTuned(said.exact === was?.exact ? was : null, sent, got, said);
  return next === was ? was : { ...next, exact: said.exact };
}

/** What to add to the device's steady clock for the time by ours. */
export const clockAhead = (c: ClockRange): number => (c.low + c.high) / 2;
