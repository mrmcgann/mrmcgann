// When the apps can't reach Tyrebiter (docs/legal-basis.md section 59): the way apps point people to their status page
// when the service itself is down (Slack's "Slack is having trouble connecting", with its status page), both native
// apps look at the status page kept apart from the site (status.<domain>, section 56) when a call to the API fails, and
// say what it says in a banner over every screen, with a link to it. Nothing about the member goes with it. Pure: both
// kits are held to these words and rules by tests/fixtures/words/app.json (api/tools/export-shared.mjs), and
// tests/unit/appstatus.test.mjs holds them here.
import { STATUS_SITE, isStale, readNotice, readStatus } from "./statusSite.ts";
import { PAGE_STATES, STATUS_SITE_TIMES, statusLabel } from "./statusWords.ts";
import type { ApiSaw } from "./watchWords.ts";

/** The banner's own words (the rest are the status page's). */
export const APP_STATUS = {
  /** nothing on the status page says what's wrong (it's up to date and says everything's working, or it can't be read) */
  unreachable: "We can't reach Tyrebiter right now",
  /** under the banner's title when nothing posted says more */
  tryAgain: "Try again in a few minutes.",
  /** the link to the status page */
  link: "See what's happening ›",
} as const;

/** How often the apps look, in seconds: no more than one check every `gap` while all's well (so a call that keeps
 *  failing doesn't check each time), every `again` while the banner's up (the status page's own refresh), and each
 *  check waits `timeout` for an answer. */
export const APP_STATUS_TIMES = { gap: 30, again: STATUS_SITE_TIMES.refreshSeconds, timeout: 10 } as const;

/** Whether a call's answer starts a check: one that couldn't connect (status 0), or an answer of 500 or more (the edge's
 *  own 502, 503 or 504 when it can't reach the API; the API's 500 or 503 when its database can't be reached). */
export const troubled = (status: number) => status === 0 || status >= 500;

/** What a check found, from /api/health (never kept at the edge: readHealth() in watchWords.ts) and whether the status
 *  page's status.json answered: "fine" while the API answers (all's well, a check failing or its clock stopped: the
 *  app still works), "down" when it doesn't but the status page does (the phone's online: the banner), else "offline"
 *  (the phone can't reach anything: no banner, each screen says it couldn't connect). */
export type AppReach = "fine" | "down" | "offline";
export function appReach(health: ApiSaw, pageAnswered: boolean): AppReach {
  if (health === "ok" || health === "check" || health === "clock") return "fine";
  return pageAnswered ? "down" : "offline";
}

/** The banner: a title, a line under it (or none) and the link. */
export interface AppBanner { title: string; line: string | null }

/**
 * What the banner says, from the status page's status.json and notice.json as they came (anything else is read as
 * nothing) and the time by the server that sent status.json: a notice staff put up from GitHub (its title: the page has
 * the rest); else the problem posted (the first one, or maintenance under way) and where it's up to ("Looking into
 * it."); else, once the API has stopped updating the page, that Tyrebiter may not be working; else how the page says
 * Tyrebiter is going when that isn't "everything's working"; else that we can't reach it.
 */
export function appBanner(status: unknown, notice: unknown, now: number): AppBanner {
  const n = readNotice(notice);
  if (n) return { title: n.title, line: null };
  const page = readStatus(status);
  const post = page?.current.find((p) => p.kind === "incident") ?? page?.current.find((p) => p.kind === "maintenance" && p.status === "in_progress");
  if (post) {
    const said = statusLabel(post.kind, post.status);
    return { title: post.title, line: said ? `${said}.` : APP_STATUS.tryAgain };
  }
  if (page && isStale(page.at, now)) return { title: STATUS_SITE.staleState, line: APP_STATUS.tryAgain };
  if (page && page.state !== "ok") return { title: PAGE_STATES[page.state], line: APP_STATUS.tryAgain };
  return { title: APP_STATUS.unreachable, line: APP_STATUS.tryAgain };
}

/** The status page for an app that hasn't been told where it is yet (/api/app/config's status, which it keeps):
 *  status.<the site's domain> (the www. left off), for a site on a domain; else none (a phone's own address, say). */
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
