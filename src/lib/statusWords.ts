// The status page (migration 101): whether Tyrebiter is working, what's being fixed and what maintenance is planned, the
// way the reference site's Site status announcements tell members, in Statuspage's order of where a problem is up to (here in
// plainer words). And moving auctions' closes later when the site wasn't working around them, the reference site's "normal
// practice ... to extend affected auctions". Pure: tests/unit/oncall.test.mjs holds the lists and numbers to the migration
// (status_parts(), status_limits(), extend_limits(), the posts' statuses) and the times to status_when().

/** status_parts(), in order, with what members call each. */
export const STATUS_PARTS: [key: string, label: string][] = [
  ["website", "Website"], ["apps", "Apps"], ["login", "Logging in"], ["search", "Search and browsing"],
  ["buying", "Bidding and buying"], ["selling", "Listing and selling"], ["payments", "Payments and your balance"], ["messages", "Emails and alerts"],
];
export const partLabel = (k: string) => STATUS_PARTS.find(([x]) => x === k)?.[1] ?? k;

/** status_limits(), word for word. */
export const STATUS_LIMITS = { title: [5, 120], body: [5, 1000], maintenanceDays: 7, upcomingDays: 14, pastDays: 30, updates: 20, past: 30 } as const;

export type PostKind = "incident" | "maintenance";
/** Where a post is up to: a problem's (Statuspage's investigating, identified, monitoring, resolved) and planned
 *  maintenance's (scheduled, in progress, completed), each in members' words. The last of each closes it. */
export const POST_STATUSES: Record<PostKind, [key: string, label: string][]> = {
  incident: [["investigating", "Looking into it"], ["identified", "Found the cause"], ["monitoring", "Fixed: keeping an eye on it"], ["resolved", "Fixed"]],
  maintenance: [["scheduled", "Planned"], ["in_progress", "Under way"], ["completed", "Done"]],
};
export const statusLabel = (kind: string, status: string) => (POST_STATUSES[kind as PostKind] ?? []).find(([k]) => k === status)?.[1] ?? status;
export const CLOSING_STATUSES = ["resolved", "completed"];

/** How bad a problem is (status_posts.impact). */
export const IMPACTS: [key: string, label: string][] = [["minor", "Some things aren't working properly"], ["major", "Not working"]];

/** How a part of the site is now, and the page as a whole (status_page()'s state). */
export type PartState = "ok" | "minor" | "major" | "maintenance";
export const PART_STATES: Record<PartState, string> = { ok: "Working", minor: "Some problems", major: "Not working", maintenance: "Maintenance" };
export const PAGE_STATES: Record<PartState, string> = {
  ok: "Everything's working",
  minor: "Some things aren't working properly",
  major: "Tyrebiter isn't working properly",
  maintenance: "Planned maintenance is under way",
};

/** A post as status_page() gives it (staff also see who wrote it and each update, and the problem it's about). */
export interface StatusPost {
  id: number; kind: PostKind; title: string; impact: "minor" | "major" | null; status: string; parts: string[];
  starts_at: string; ends_at: string | null; resolved_at: string | null; created_at: string; updated_at: string;
  updates: { status: string; body: string; at: string; by?: string | null }[]; by?: string | null; incident?: number | null;
}
export interface StatusPage {
  at: string; state: PartState; parts: { key: string; state: PartState }[]; current: StatusPost[]; past: StatusPost[];
  /** GET /api/status: the page kept apart from the site (https://status.<domain>), once it's set up */
  elsewhere?: string | null;
}

/** The page kept apart from the site (status.<domain>, src/lib/statusSite.ts): the browser reads it again every minute;
 *  the API writes it within a minute of each change and at least every few minutes besides, so after a quarter of an
 *  hour without one the page says Tyrebiter may not be working (and Site health says why). */
export const STATUS_SITE_TIMES = { refreshSeconds: 60, heartbeatSeconds: 300, staleMinutes: 15 } as const;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Wednesday 23 December, 11:00 am" (Brisbane, which has no daylight saving): status_when() in the migration. */
export function statusWhen(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const d = new Date(at + 10 * 3600_000);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** The public page (/status). */
export const STATUS_PAGE = {
  title: "Site status",
  description: "Whether Tyrebiter is working, what we're fixing, and the maintenance we've planned.",
  heading: "Site status.",
  partsTitle: "How each part is going",
  nowTitle: "What's happening",
  plannedTitle: "Planned maintenance",
  pastTitle: "The last 30 days",
  noPast: "Nothing to report in the last 30 days.",
  affects: (parts: string[]) => `Affects: ${STATUS_PARTS.filter(([k]) => parts.includes(k)).map(([, l]) => l.toLowerCase()).join(", ")}`,
  when: (startsAt: string, endsAt: string | null) => endsAt ? `${statusWhen(startsAt)} to ${statusWhen(endsAt)} (Brisbane time)` : `${statusWhen(startsAt)} (Brisbane time)`,
  updated: (when: string) => `${statusWhen(when)} (Brisbane time)`,
  closes: "When the site isn't working properly around the time auctions close, or we've planned maintenance then, we move those auctions' closes later so everyone gets a fair chance to bid, and we say so here.",
  help: "Something not working for you that isn't here?",
  contact: "Tell us",
  failed: "We couldn't load the status just now. If Tyrebiter isn't working, we're already on it: try again in a few minutes.",
  /** "You can also check this page at status.tyrebiter.com.au, which stays up even when Tyrebiter doesn't." */
  elsewhere: { before: "You can also check this page at", after: "which stays up even when Tyrebiter doesn't." },
};

/** The page's address without its "https://", as members would type it ("status.tyrebiter.com.au"). */
export const statusHost = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");

/** Why closes are moved (closing_extensions.reason), as staff choose it. */
export const EXTEND_REASONS: [key: "outage" | "maintenance", label: string][] = [["outage", "The site wasn't working properly"], ["maintenance", "Planned maintenance"]];

/** extend_limits(), word for word. */
export const EXTEND_LIMITS = { hours: 24, window: 24, backDays: 2, aheadDays: 30, why: [5, 300], first: 10 } as const;

/** A post on the status page, as staff write it (/admin/site-status), and moving closes later. */
export const SITE_STATUS_PAGE = {
  title: "Site status",
  heading: "Site status.",
  lede: "What members see at /status: post a problem as soon as you know about it, update it as it goes, and say when it's fixed. Post planned maintenance a few days ahead.",
  viewPublic: "See the page members see",
  openTitle: "Up now",
  noneOpen: "Nothing's posted right now: the page says everything's working.",
  recentTitle: "The last 90 days",
  noneRecent: "Nothing in the last 90 days.",
  postTitle: "Post something",
  kind: "What is it",
  kinds: [["incident", "A problem"], ["maintenance", "Planned maintenance"]] as [PostKind, string][],
  titleLabel: "Title",
  titleHint: "What members will see, in a few words: “Bidding isn't working”",
  parts: "What it affects",
  impact: "How bad it is",
  status: "Where it's up to",
  starts: "Starts",
  ends: "Ends",
  times: "Brisbane time",
  body: "What to tell members",
  bodyHint: "What's happening and what members can do, in a sentence or two.",
  incident: (id: number, title: string) => `It's about the problem the on-call person was paged for (#${id}: ${title})`,
  post: "Post it",
  posted: "Posted: it's on the status page now.",
  updateTitle: "Add an update",
  update: "Add it",
  updated: "Added to the status page.",
  closed: (label: string) => `Closed: ${label.toLowerCase()}.`,
  by: (name: string | null | undefined, when: string) => `${name ?? "By itself"}, ${when}`,
  // more time to bid
  extendTitle: "More time to bid",
  extendLede: "When the site wasn't working properly around the time auctions closed (or before planned maintenance), move the close of the auctions due to close then later. Their bidders, watchers and sellers are told, and the post you choose says so. Auctions that have already closed stay closed.",
  from: "Due to close from",
  to: "Until",
  hours: "Move them later by",
  hoursUnit: (n: number) => n === 1 ? "1 hour" : `${n} hours`,
  why: "Why",
  note: "What happened (kept with the change)",
  onPost: "Say so on",
  noPost: "No post",
  check: "Check it",
  checked: (n: number) => n === 0 ? "No auctions are due to close then (or they've been moved already)." : n === 1 ? "1 auction is due to close then:" : `${n} auctions are due to close then:`,
  firstFew: (n: number, shown: number) => n > shown ? `The first ${shown}:` : "",
  moveLine: (title: string, was: string, now: string) => `${title}: ${was} → ${now}`,
  move: (n: number) => n === 1 ? "Move it later" : `Move all ${n} later`,
  confirm: "Their bidders, watchers and sellers are told straight away. Go ahead?",
  moved: (n: number) => n === 1 ? "Done: 1 auction closes later, and its bidders, watchers and seller have been told." : `Done: ${n} auctions close later, and their bidders, watchers and sellers have been told.`,
  movesTitle: "Closes moved (the last 90 days)",
  noMoves: "None.",
  moveRecord: (n: number, hours: number, from: string, to: string) => `${n === 1 ? "1 auction" : `${n} auctions`} due between ${from} and ${to}, ${hours === 1 ? "1 hour" : `${hours} hours`} later`,
  // when nobody can bid, and a company that isn't answering (migration 176)
  outagesTitle: "When something stops working",
  outagesLede: (least: number, after: number) => `If nobody can bid for ${least} minutes or more, nothing closes until they can. Then every auction that was due while they couldn't, or in the ${after} minutes after, closes later by itself: by at least an hour, and by a day once it's gone on for two hours. Its bidders, watchers and seller are told, and the status page says so.`,
  outagesOn: "This is on.",
  outagesOff: "This is off, so auctions close on time even when nobody can bid.",
  outagesTurnOff: "Turn it off",
  outagesTurnOn: "Turn it on",
  outagesConfirm: "Auctions then close on time even when nobody can bid. Go ahead?",
  outagesNone: "It hasn't been needed in the last 90 days.",
  outageRecord: (minutes: number, from: string, listings: number, hours: number) => `Nobody could bid for ${minutes === 1 ? "1 minute" : `${minutes.toLocaleString("en-AU")} minutes`}, from ${from}: ${listings === 0 ? "no auctions were due" : `${listings === 1 ? "1 auction" : `${listings.toLocaleString("en-AU")} auctions`} moved at least ${hours === 1 ? "an hour" : `${hours} hours`} later`}`,
  outageMoving: "still being moved",
  awayTitle: "Companies that aren't answering",
  awayNone: "Every company we use is answering.",
  awayLine: (name: string, when: string, stops: string) => `${name}, since ${when}. What stops: ${stops}.`,
  // the page kept apart from the site (status.<domain>)
  apartTitle: "Kept apart from the site",
  apartLine: "Members can also see this page at the address below, on a server of its own, so it stays up even when Tyrebiter doesn't.",
  apartUpdated: (when: string) => `Updated ${when} (Brisbane time).`,
  apartNever: "It hasn't been updated yet: the clock does it every minute.",
  apartOff: "It isn't set up yet, so members can only see the status here on the site (infra/README.md, step 13).",
  noticeTitle: "A notice is up",
  noticeLede: "Posted from GitHub (Actions → Post to the status page), for when the site can't be used at all. It stays at the top of the page until it's taken down.",
  noticePosted: (when: string) => `Posted ${when} (Brisbane time).`,
  noticeOff: "Take it down",
  noticeConfirm: "Members stop seeing it within a minute. Go ahead?",
  noticeUnread: "We couldn't read the page kept apart just now: try again in a minute.",
};
