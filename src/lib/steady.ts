// Keeping on when an answer doesn't come (build 24). A page or an app that asks Tyrebiter for something and hears nothing
// asks again by itself, a little later each time, and says plainly that it's doing that; and something somebody pressed is
// sent again under the same name (the API's Endpoints/Once.cs), so it's only ever done once. Nobody's logged out, told
// something isn't there or told they did something wrong because we didn't answer.
// The website's side is web/src/app/core/steady.ts; the apps' are the kits' Steady (shared.json "steady", held by app.json's
// cases). Pure, and imports nothing (it's in the website's first download): tests/unit/steady.test.mjs.

export const STEADY = {
  /** what a press is called, the same however often it's sent */
  header: "Idempotency-Key",
  /** how long before asking again (seconds): what a page shows, for as long as it's open, the last of these over and over */
  reads: [1, 2, 4, 8, 15, 30],
  /** and something pressed: only while whoever pressed it is still watching */
  presses: [0.5, 1, 2, 4],
  /** and never begun again once they've been watching this long (seconds) */
  enough: 20,
  /** something went wrong on our side with one thing (a 500): asked for this many more times, then said */
  wrong: 2,
  /** no answer for this long (seconds) is looked into, before the try itself is given up on */
  slow: 4,
  /** and looking into it is asking for something tiny, which gets this long */
  look: 4,
  /** nobody's told until it's gone on this long (seconds): most hiccups are over by then */
  quiet: 2,
  /** a press we never heard back about keeps its name this long (minutes), so pressing it again can't do it twice */
  same: 10,
  /** anything older than this (minutes) says when it's from */
  old: 3,
  /** how long one try gets (seconds) before it counts as no answer: what a page shows; a live price, which is asked for again
   *  in a moment anyway; and something pressed can take longer (a bank's asked, say), and the edge gives up on it after 30 */
  tries: { read: 20, poll: 6, press: 35 },
  /** an app's screen isn't left open the way a page is: what it shows is asked for a couple of times more (seconds between),
   *  then it says so, and it's asked for again once we're answering. With a copy kept on the device from last time, a new one
   *  gets `copy` seconds before that's shown instead, or `known` once it's known that nothing's answering; one's kept `keep` hours */
  app: { reads: [1, 2], copy: 6, known: 2, keep: 24 },
} as const;

/** What our own "not now" says when it's worth asking again: we're too busy or our database is away, Stripe hasn't told us yet, or the edge couldn't reach us. */
const NOT_YET: readonly string[] = ["busy", "stripe_waiting", "unreached"];

/**
 * No answer: nothing got through (0), or whoever did answer is only passing on that we didn't, or that we can't just yet. A
 * "not now" in our own words is an answer (the photo search is off, the couriers are busy) unless its code says it's one of
 * those. `said`: what came with it, as it was read.
 */
export function noAnswer(status: number, said?: unknown): boolean {
  if (status === 0) return true;
  if (status !== 502 && status !== 503 && status !== 504) return false;
  const s = said !== null && typeof said === "object" ? (said as { error?: unknown; code?: unknown }) : {};
  return typeof s.error !== "string" || !s.error || NOT_YET.includes(String(s.code));
}

/** An answer that says nothing about what was asked for: none, something of ours went wrong, or we've been asked too often. */
export const saysNothing = (status: number, said?: unknown): boolean => noAnswer(status, said) || status === 500 || status === 429 || status === 408;

/** Whether something pressed is sent again: there was no answer, or the first one's still going. Anything else we said is the answer. */
export const pressAgain = (status: number, said?: unknown): boolean =>
  noAnswer(status, said) || (status === 409 && (said as { code?: unknown } | null | undefined)?.code === "running");

/**
 * What to say once something pressed has been sent often enough. `heard`: what came back each time, in order. Our own words
 * ("we're very busy, try again") only when every one of them was us saying it hadn't been done: if any was no answer, or us
 * saying we don't know either (`unsure`), it may have been, and that's what's said. The page's own name for it goes with the
 * next press, so pressing it again is safe either way.
 */
export function pressSaid(heard: readonly { status: number; said?: unknown }[]): string {
  const words = (h: { said?: unknown }) => (h.said !== null && typeof h.said === "object" ? h.said as { error?: unknown; code?: unknown; unsure?: unknown } : {});
  const last = heard.length ? words(heard[heard.length - 1]) : {};
  const maybe = heard.some((h) => { const s = words(h); return h.status !== 409 && (typeof s.error !== "string" || !s.error || s.code === "unreached" || s.unsure === true); });
  return maybe || typeof last.error !== "string" ? TROUBLE.unsure : last.error;
}

/**
 * How long to wait before the next try (seconds), after so many: about as long as the list says, never everyone at the same
 * moment, and no sooner than we asked for (Retry-After, half a minute at most). Null once there have been enough (what a
 * page shows is asked for as long as it's open; `app`: what an app's screen does).
 */
export function waitBefore(kind: "reads" | "presses" | "app", tries: number, random: number, retryAfter?: string | null): number | null {
  const waits: readonly number[] = kind === "app" ? STEADY.app.reads : STEADY[kind];
  if (kind !== "reads" && tries > waits.length) return null;
  const asked = /^\d{1,4}$/.test(String(retryAfter ?? "").trim()) ? Math.min(Number(retryAfter), 30) : 0;
  const wait = Math.max(waits[Math.min(tries, waits.length) - 1], asked);
  return Math.round(wait * (0.75 + 0.5 * random) * 1000) / 1000;
}

export const TROUBLE = {
  /** across the top while nothing's answering */
  reaching: "We can't reach Tyrebiter just now. We'll keep trying.",
  offline: "You're offline. We'll carry on once you're connected again.",
  /** most of it is, but something on the page isn't coming */
  some: "Part of this page isn't loading just now. We'll keep trying.",
  /** or something on it went wrong, on our side */
  broken: "Something on this page didn't load, and that's on our side.",
  /** beside any of them, or on its own: what's on the page isn't new ({time}: "9:41 pm", or with its day) */
  from: "What you can see is from {time}, so prices may have moved on.",
  again: "Try now",
  reload: "Load it again",
  status: "See what's happening ›",
  /** something was pressed, and we never heard back */
  unsure: "We didn't hear back, so we can't say yet whether that went through. Press it again: it's only ever done once.",
  /** and once we have: a bid that turned out to be in, or not */
  bidIn: "Your bid did go through.",
  bidOut: "Your bid didn't go through. Press it again.",
  /** and something that can't be sent twice (a file, a password) */
  unreached: "Tyrebiter can't be reached. Check your connection and try again.",
  /** what the edge says for us when it can't reach us (infra/fastly.tf's words) */
  away: "Tyrebiter isn't answering just now. Try again in a minute or two.",
  /** logging out, which only we can do */
  stillIn: "We couldn't log you out: Tyrebiter can't be reached just now. You're still logged in on this device.",
} as const;

/**
 * How old an answer is (seconds), when it isn't a new one: the edge's last good copy, or ours while our database is away.
 * Each says so (`oldCopy`: X-Old-Copy, how old it was when it was given), and Age is how long the edge has had it since.
 * 0 for a new one, however long the edge has kept it.
 */
export function oldBy(oldCopy: string | null | undefined, age: string | null | undefined): number {
  const seconds = (v: string | null | undefined) => (/^\d{1,9}$/.test(String(v ?? "").trim()) ? Number(v) : 0);
  const was = seconds(oldCopy);
  return was > 0 ? was + seconds(age) : 0;
}

/** "What you can see is from 9:41 pm…", or null while it's new: how old it is by the same clock as `now` (milliseconds). */
export function fromLine(at: number | null, now: number, said: (at: number) => string): string | null {
  return at === null || now - at < STEADY.old * 60_000 ? null : TROUBLE.from.replace("{time}", said(at));
}

/** The status page kept apart from the site, at an address anyone can guess: https://status.<domain>. None for a test site. */
export function statusPageFor(siteUrl: string): string | null {
  let host: string;
  try {
    host = new URL(siteUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.startsWith("www.")) host = host.slice(4);
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  return `https://status.${host}`;
}
