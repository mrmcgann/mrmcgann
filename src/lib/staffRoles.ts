// Staff roles (migration 128; register section 75): what each person on our team can use in the staff pages. An owner
// has everything; everyone else has the roles an owner gives them, each a set of pages and actions, so people only
// reach the members' details and the powers their job needs (the OAIC's "need-to-know"; the ACSC's Essential Eight,
// "restrict administrative privileges"). A role's access pauses after 45 days without use, or a year without an owner
// checking it's still needed (the Essential Eight's Maturity Level Two), until an owner confirms it; an owner's never
// pauses, so the business always keeps its keys. The API refuses what a role doesn't include, and the database gives a
// role's powers only inside a request the API has checked (is_admin(), migration 128). Pure and import-free: both
// websites, the API (shared.json "admin" → "staff"; Words/StaffRoles.cs) and the unit tests share it
// (tests/unit/staffroles.test.mjs, which holds the database's lists to these word for word).

export const STAFF_ROLE_KEYS = ["owner", "support", "safety", "finance", "sales", "marketing", "tech"] as const;
export type StaffRole = (typeof STAFF_ROLE_KEYS)[number];

/** Every role but the owner's: what anyone on the team can use. */
const ANYONE: readonly StaffRole[] = ["support", "safety", "finance", "sales", "marketing", "tech"];

/** Each role's name and what it includes, as the Staff page says them (staff_role_name() in the database: the names). */
export const STAFF_ROLES: Record<StaffRole, { name: string; does: string }> = {
  owner: { name: "Owner", does: "Everything, including who's on the team and what each can do, the site's settings and the admin log. An owner's access never pauses." },
  support: { name: "Customer support", does: "Contact messages, dispute reports and sales that fell through. Looks up members and listings, corrects a listing on its seller's word and gives free promotions." },
  safety: { name: "Trust & safety", does: "Listing reports, questions, feedback reports, chats someone reported, the automatic checks and some of what they pass, patterns and risk scores. Takes listings down, removes bidders, ends chats, and bans or suspends members or changes their membership." },
  finance: { name: "Finance", does: "Balances, top-ups and cash-outs, refunds and adjustments, the money pages (the ledger, Stripe, the bank statement and month-end), monthly invoicing, prices, what vehicle checks cost us and paying creators." },
  sales: { name: "Sales", does: "Stores and dealers, ads and campaigns, partners and leads, creators and free promotions." },
  marketing: { name: "Marketing", does: "Insights, who comes back, SEO, the newsletter, Reviews & advice and the New Car Showroom." },
  tech: { name: "Tech", does: "Site health and Claude Code's fixes (an owner puts a fix live), new versions (holding them, sending one now or putting one back), the on-call rota, the status page and more time to bid." },
};

/**
 * Each staff page, by its address after /admin/ ("" is the dashboard), and the roles that can open it. An owner can
 * open every one; a page that isn't here is the owner's alone. staff_page_roles() in the database, word for word: a
 * staff email or alert goes to the staff who can open the page it links to.
 */
export const STAFF_PAGES: Record<string, readonly StaffRole[]> = {
  "": ANYONE, // the dashboard: what's waiting on the team
  queue: ANYONE, // each sees their own roles' kinds
  waits: ["support", "safety", "finance", "sales", "tech"], // how long those kinds waited: every role that has some
  "on-call": ANYONE, // anyone paged can see who's on and say they're on it
  settings: ANYONE, // every price and limit as members see them: nothing to change there
  listings: ["support", "safety", "finance", "sales"],
  users: ["support", "safety", "finance"],
  "sales-problems": ["support"], disputes: ["support"], messages: ["support"],
  reports: ["safety"], checks: ["safety"], questions: ["safety"], feedback: ["safety"], chats: ["safety"],
  stores: ["sales", "safety"],
  balances: ["finance"], money: ["finance"], "month-end": ["finance"], prices: ["finance"], invoicing: ["finance"],
  creators: ["sales", "finance"],
  ads: ["sales"], partners: ["sales"], leads: ["sales"],
  "car-ratings": ["support"],
  // what our vehicle checks cost us, what they're sold for, and turning them on and off (migration 160)
  "vehicle-checks": ["finance", "support"],
  // couriers members have booked (migration 162): the ones that need a hand, and what goes on top of the courier's price
  couriers: ["support", "finance"],
  insights: ["marketing"], customers: ["marketing"], seo: ["marketing"], newsletter: ["marketing"],
  // Reviews & advice, and what the New Car Showroom's menu opens (migration 168)
  articles: ["marketing"], "new-cars": ["marketing", "sales"],
  health: ["tech"], "early-warning": ["tech"], updates: ["tech"], "backup-city": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
  security: [], staff: [],
};

/**
 * Each staff action (POST /api/admin/{action}, and the API's own: "ad-image", "ad-video", "health" and "ask") and the roles that
 * can do it. An owner can do every one; an action that isn't here is the owner's alone. "settings" goes by the
 * setting (SETTING_ROLES); closing a member's account from a dispute report also needs trust & safety; putting Claude
 * Code's fix live ("health" with "fix-merge") is an owner's.
 */
export const STAFF_ACTIONS: Record<string, readonly StaffRole[]> = {
  // insights, SEO and the newsletter
  insight: ["marketing"], "insights-refresh": ["marketing"], "briefing-send": ["marketing"], "seo-audit": ["marketing"], indexnow: ["marketing"],
  "gsc-sync": ["marketing"], "newsletter-send": ["marketing"],
  // Reviews & advice (migration 168): writing one, its pictures, putting it up or taking it down, and publishers' feeds; the New Car Showroom
  "article-preview": ["marketing"], "article-save": ["marketing"], "article-do": ["marketing"], "article-picture": ["marketing"], "article-starters": ["marketing"],
  "article-feed-save": ["marketing"], "article-feed-end": ["marketing"], "article-feed-read": ["marketing"], "new-cars-set": ["marketing", "sales"],
  // members' messages, sales that fell through and dispute reports
  "contact-done": ["support"], "failed-sale": ["support"], dispute: ["support"],
  // notes on a member (migration 129): whoever opens a member's page writes them
  "member-note": ["support", "safety", "finance"],
  // listings
  "listing-correct": ["support", "safety"], "listing-give": ["support", "sales"], "listing-withdraw": ["safety"], "listing-video-off": ["safety"], "spin-spot-off": ["safety"],
  // a vehicle's background check (migration 157): asked again, said to be the right vehicle, or dealt with
  background: ["safety", "support"],
  // a car's safety and fuel ratings (migration 158): taken off one listing or put back, and what they're worked out on
  "listing-ratings": ["support", "safety"], "car-ratings": ["support"],
  // vehicle checks and history reports (migration 160): what they cost us, and turning them on or off
  "vehicle-costs": ["finance"], "vehicle-switch": ["finance", "support"],
  // a courier booking (migration 162): dealt with, given back, or its extra charge passed on or not; and what goes on top
  courier: ["support", "finance"], "courier-settings": ["finance"],
  "remove-bidder": ["safety"], "listing-fee-refund": ["finance"],
  // refunds of our fees (migration 142): any fee, in part or in full, back the way it was paid
  "fee-refund": ["finance"],
  // keeping the marketplace safe
  report: ["safety"], "hide-question": ["safety"], feedback: ["safety"], screen: ["safety"], "screen-sample": ["safety"], "screen-settings": ["safety"], pattern: ["safety"], risk: ["safety"], chat: ["safety"],
  ban: ["safety"], member: ["safety"], membership: ["safety"],
  // money
  "topup-record": ["finance"], "balance-withdrawal": ["finance"], "balance-adjust": ["finance"],
  "ledger-account": ["finance"], "ledger-check": ["finance"], "stripe-match": ["finance"], "stripe-resolve": ["finance"], "bank-statement": ["finance"], "bank-resolve": ["finance"], "month-close": ["finance"], "month-settings": ["finance"], "month-reopen": [],
  "price-plan": ["finance"], "price-cancel": ["finance"], "prices-restore": ["finance"], "prices-check": ["finance"],
  // price tests (migration 145): planning one, and stopping or cancelling it
  "price-test-plan": ["finance"], "price-test-stop": ["finance"],
  billing: ["finance"], "billing-payment": ["finance"], "billing-retry": ["finance"], "billing-store": ["finance"],
  // AutoPay (migration 133): turning it off on a member's account, saying why
  "autopay-off": ["finance", "support"],
  "creator-adjust": ["finance"], "creator-pay": ["finance"],
  // stores, ads, partners and creators
  store: ["sales", "safety"], "software-off": ["sales", "safety"], "location-out": ["sales", "safety"], "store-pin-off": ["sales", "safety"], "store-make": ["sales"], "store-lender": ["sales", "safety"], "listing-offer-off": ["sales", "safety"],
  // boosts for dealers (migration 165): whether they're for sale, and for cars too
  "boost-settings": ["sales"],
  "ad-save": ["sales"], "ad-stop": ["sales"], "ad-image": ["sales"], "ad-video": ["sales"], "ad-campaign-save": ["sales"], "ad-campaign": ["sales"], "ad-complaint": ["sales"],
  "partner-save": ["sales"], "lead-update": ["sales"],
  "creator-save": ["sales"], "creator-end": ["sales"], "creator-reinstate": ["sales"], "creator-attach": ["sales"], "creator-detach": ["sales"],
  // the queue (each kind its own roles, checked by the database) and "I'm on it" when the site breaks
  queue: ANYONE, "incident-ack": ANYONE,
  // keeping the site up
  health: ["tech"], ask: ["tech"], "oncall-shift": ["tech"], "status-post": ["tech"], "extend-closing": ["tech"], "status-notice": ["tech"], outages: ["tech"],
  // new versions (migration 178): held, sent now, or put back
  "update-hold": ["tech"], "update-now": ["tech"], "update-undo": ["tech"],
  // knowing before members do (migration 180): the dates we keep, a part turned off in a hurry, and why something went wrong (whoever's paged says whether that was it)
  "kept-date": ["tech"], switch: ["tech"], "cause-again": ANYONE, "cause-verdict": ANYONE,
  // everyone moved to the other city (migration 179): an owner's to press
  "city-move": [], "city-cancel": [],
  // the API for businesses (migration 140): its applications approved, declined, suspended or set going again
  "api-app": ["tech"],
  // the team itself: owners only
  "staff-add": [], "staff-roles": [], "staff-remove": [], "staff-confirm": [],
};

/** The settings staff change on their own pages (the "settings" action) and who can change each; every other one is the owner's. */
export const SETTING_ROLES: Record<string, readonly StaffRole[]> = {
  newsletter: ["marketing"], insights: ["marketing"], seo: ["marketing"], ads: ["sales"],
};

/** Each kind in the queue (queue_days()) and the roles it's waiting on: staff_queue_roles() in the database, word for word. */
export const QUEUE_ROLES: Record<string, readonly StaffRole[]> = {
  report: ["safety"], check: ["safety"], background: ["safety"], pattern: ["safety"], risk: ["safety"], feedback: ["safety"], chat: ["safety"], sample: ["safety"],
  dispute: ["support"], sale: ["support"], message: ["support"], courier: ["support"],
  store: ["sales", "safety"], licence: ["sales", "safety"], make: ["sales"], lender: ["sales", "safety"], campaign: ["sales"], adcomplaint: ["sales"],
  invoicing: ["finance"], cashout: ["finance"], apiapp: ["tech"],
};

/**
 * When staff access pauses (staff_limits() in the database): after this many days without opening the staff pages, or
 * this many since an owner last confirmed it's needed (or gave it); Site health warns this many days before.
 */
export const STAFF_LIMITS = { idleDays: 45, checkDays: 365, warnDays: 14 } as const;

/** Whether someone with these roles may use something allowed to these (an owner may use everything). */
export function staffHas(roles: readonly string[] | null | undefined, allowed: readonly string[] | undefined): boolean {
  if (!roles?.length) return false;
  return roles.includes("owner") || !!allowed?.some((r) => roles.includes(r));
}

/** The staff page an address is on: its first part after /admin/ ("" for the dashboard), or null when it isn't a staff page. */
export function staffPageOf(path: string): string | null {
  const p = path.split(/[?#]/)[0];
  if (p === "/admin" || p === "/admin/") return "";
  if (!p.startsWith("/admin/")) return null;
  return p.slice("/admin/".length).split("/")[0];
}

/** Whether these roles can open the page at this address (an owner, every staff page). */
export function staffCanOpen(roles: readonly string[] | null | undefined, path: string): boolean {
  const page = staffPageOf(path);
  if (page === null) return false;
  return staffHas(roles, STAFF_PAGES[page]);
}

/** Whether these roles can do this action, with the request it was sent with (a setting goes by its key; closing an account by trust & safety too). */
export function staffCanDo(roles: readonly string[] | null | undefined, action: string, body?: Record<string, unknown> | null): boolean {
  if (action === "settings") {
    const key = typeof body?.key === "string" ? body.key : "";
    return staffHas(roles, SETTING_ROLES[key]);
  }
  // Claude Code's fix goes live only when an owner says so: tech finds the problem and sends it, an owner puts it live
  if (action === "health" && body?.action === "fix-merge") return staffHas(roles, []);
  if (!staffHas(roles, STAFF_ACTIONS[action])) return false;
  if (action === "dispute" && body?.closeAccount === true) return staffHas(roles, ["safety"]);
  return true;
}

/** The roles in the order the Staff page lists them, each once, unknown ones left out. */
export function cleanRoles(roles: readonly unknown[] | null | undefined): StaffRole[] {
  const given = new Set((roles ?? []).filter((r): r is string => typeof r === "string"));
  return STAFF_ROLE_KEYS.filter((k) => given.has(k));
}

/** Roles in words: "Owner", "Finance and Sales", "Customer support, Finance and Tech" (staff_roles_words() in the database). */
export function staffRolesLine(roles: readonly unknown[] | null | undefined): string {
  const names = cleanRoles(roles).map((r) => STAFF_ROLES[r].name);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What the API says when it refuses a page or an action (Words/StaffRoles.cs). */
export const STAFF_REFUSALS = {
  notYourRole: "Your role doesn't include that. Ask an owner if you need it.",
  paused: {
    idle: "Your staff access is paused: it hasn't been used for 45 days. Ask an owner to turn it back on.",
    check: "Your staff access is paused: it's been a year since an owner checked you still need it. Ask an owner to turn it back on.",
  },
  closeAccount: "Closing a member's account is part of the trust & safety role.",
  useStaffPage: "Give or take away staff access on Admin → Staff.",
  ownerOnly: "Only an owner can do that to someone on the team.",
};

/** The Staff page (/admin/staff, owners only): who's on the team, what each can do, and giving or taking away access. */
export const STAFF_PAGE = {
  title: "Staff",
  heading: "Staff.",
  lede: "Who's on the team and what each person can do. Give people only the roles their job needs: members' details and the money stay with the people who need them.",
  add: "Add someone",
  addLede: "They need a Tyrebiter account first, with the email address you enter here. They'll set up two-step sign-in the first time they open Admin.",
  email: "Their email address",
  roles: "Roles",
  addButton: "Give them access",
  noRoles: "Choose at least one role.",
  noEmail: "Enter their email address.",
  added: (who: string) => `${who} can use Admin now.`,
  team: (n: number) => `On the team (${n})`,
  you: "You",
  noName: "No name yet",
  twoStep: "Two-step",
  setUp: "Set up",
  notYet: "Not yet",
  lastUsed: "Last used Admin",
  never: "Not yet",
  addedOn: (when: string, by: string | null) => `Added ${when}${by ? ` by ${by}` : ""}`,
  checkedOn: (when: string, by: string | null) => `Checked ${when}${by ? ` by ${by}` : ""}`,
  pausesOn: (when: string) => `Pauses ${when} unless it's used or confirmed`,
  pausedIdle: "Paused: not used for 45 days",
  pausedCheck: "Paused: a year since anyone checked it's needed",
  ownerNeverPauses: "An owner's access never pauses",
  saveRoles: "Save roles",
  rolesSaved: "Roles saved.",
  confirm: "Still needs it",
  confirmLede: "Confirms they still need their access: it starts again if it was paused.",
  confirmed: "Confirmed: their access is on for another year.",
  remove: "Take away access",
  removeWhy: "Why they're leaving the team (they're told their access has ended)",
  removeAsk: (who: string) => `Take away ${who}'s staff access? They keep their Tyrebiter account as a member.`,
  removed: "Their staff access has ended.",
  yourself: "Another owner changes your own roles.",
  whatTitle: "What each role includes",
  howTitle: "How access stays safe",
  how: [
    "Everyone on the team uses two-step sign-in: a code from their phone as well as their password.",
    "Each person sees the pages their roles include, and the API and the database refuse the rest.",
    "Access pauses after 45 days without use, or a year since an owner last confirmed it, until an owner confirms it again (the Essential Eight's rule for privileged access).",
    "Every change is in the admin log, and every owner is told when someone joins or leaves the team.",
  ],
  logTitle: "Changes to the team",
  logNone: "No changes yet.",
  logLine: (action: string) => ({
    "staff-add": "Added someone", "staff-roles": "Changed roles", "staff-remove": "Took away access", "staff-confirm": "Confirmed access",
    "admin added": "Became staff", "admin removed": "Left the team",
  } as Record<string, string>)[action] ?? action,
};

/** A change to the team as the Staff page lists it: "Added someone: mia@example.com (Finance and Tech)". */
export function staffLogText(action: string, detail: unknown): string {
  const d = (detail && typeof detail === "object" && !Array.isArray(detail) ? detail : {}) as Record<string, unknown>;
  const email = typeof d.email === "string" && d.email.trim() ? d.email.trim() : null;
  const roles = Array.isArray(d.roles) && cleanRoles(d.roles).length ? staffRolesLine(d.roles) : null;
  const why = typeof d.why === "string" && d.why.trim() ? d.why.trim() : null;
  return `${STAFF_PAGE.logLine(action)}${email ? `: ${email}` : ""}${roles ? ` (${roles})` : ""}${why ? `. ${why}` : ""}`;
}

/** Around every staff page: what someone sees when their role doesn't include the page, or their access is paused. */
export const STAFF_ROLE_SHELL = {
  noRole: "Your role doesn't include this page.",
  noRoleLede: "Ask an owner if you need it. The pages your roles include are in the menu.",
  home: "Back to the dashboard",
  pausedTitle: "Your staff access is paused.",
  pausedHome: "Back to Tyrebiter",
  roles: (line: string) => `Your roles: ${line}`,
  ownerLive: "An owner puts it live.",
};
