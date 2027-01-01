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
  support: { name: "Customer support", does: "Contact messages, dispute reports and sales that fell through. Looks up members and listings, locks an account for a member who rings, corrects a listing on its seller's word and gives free promotions." },
  safety: { name: "Trust & safety", does: "Listing reports, questions, feedback reports, chats someone reported, the automatic checks and some of what they pass, patterns, risk scores and alarms. Takes listings down, removes bidders, ends chats, locks accounts, and bans or suspends members or changes their membership. Can shut a door when somebody's got in." },
  finance: { name: "Finance", does: "Balances, top-ups and cash-outs, refunds and adjustments, the money pages (the ledger, Stripe, the bank statement and month-end), monthly invoicing, prices, what vehicle checks cost us and paying creators. Can stop every cash-out." },
  sales: { name: "Sales", does: "Stores and dealers, ads and campaigns, partners and leads, creators and free promotions." },
  marketing: { name: "Marketing", does: "Insights, who comes back, SEO, the newsletter, Reviews & advice and the New Car Showroom." },
  tech: { name: "Tech", does: "Site health, early warning and Claude Code's fixes (an owner puts a fix live), new versions (holding them, sending one now or putting one back), the backup city, the on-call rota, alarms, the status page and more time to bid. Can shut a door when somebody's got in." },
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
  // what somebody's asked to do that takes two people (migration 182): each sees what they could say yes to
  "two-people": ANYONE,
  // alarms, and the doors that can be shut in a hurry (migration 184)
  alarms: ["safety", "tech"],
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
  store: ["sales", "safety"], "software-off": ["sales", "safety"], "location-out": ["sales", "safety"], "store-pin-off": ["sales", "safety"], "store-name": ["sales", "safety"], "store-make": ["sales"], "store-lender": ["sales", "safety"], "listing-offer-off": ["sales", "safety"],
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
  // the team itself: owners only; a passkey for the staff pages (migration 182) is an owner's to say yes to, and an only owner's new one
  // anybody who keeps the site up can say no to; somebody logged out everywhere, now
  "staff-add": [], "staff-roles": [], "staff-remove": [], "staff-confirm": [], "staff-out": [], "staff-key": ["tech"],
  // saying yes or no to what takes two people (the database asks whether their role includes it)
  "staff-ask": ANYONE,
  // somebody who's lost the email address on their account (migration 181): two people, three days, and the member told at once
  "account-email": ["support"], "account-email-stop": ["support", "safety"],
  // alarms (migration 184): what one was, and a door shut in a hurry (the database goes by which door, and only an owner opens one again)
  "alarm-close": ["safety", "tech"], door: ["safety", "finance", "tech"],
  // a member who rings to say somebody's in their account: locked for them, and looked into
  "account-lock": ["support", "safety"], "account-lock-seen": ["safety"],
  // something private on a staff page, shown to somebody whose job needs it: kept each time (STAFF_DETAILS says who sees what)
  show: ["support", "safety", "finance"],
  // the leads spreadsheet: everybody who asked a partner to ring them, at once
  "leads-file": ["sales"],
};

/**
 * What wants their passkey again, there and then (used in the last STAFF_LIMITS.touchMinutes), however they're logged in: it moves money,
 * closes an account, changes the team, changes what everybody sees or what runs. So does putting Claude Code's fix live, closing an account
 * from a dispute report, and every file there is to download. (Migration 182; Security/OurTeam.cs.)
 */
export const STAFF_TOUCH: readonly string[] = [
  "topup-record", "balance-withdrawal", "balance-adjust", "fee-refund", "listing-fee-refund", "billing", "billing-payment", "billing-store", "billing-retry", "bank-statement", "bank-resolve", "stripe-resolve", "creator-pay", "creator-adjust",
  "price-plan", "price-cancel", "prices-restore", "price-test-plan", "price-test-stop", "vehicle-costs", "courier-settings", "month-close", "month-reopen", "month-settings", "ledger-account", "settings",
  "ban", "member", "membership", "account-email", "account-lock", "door", "alarm-close", "staff-add", "staff-roles", "staff-remove", "staff-confirm", "staff-out", "staff-key", "staff-ask",
  "partner-save", "ad-save", "leads-file", "newsletter-send", "status-post", "extend-closing", "article-do",
  "api-app", "switch", "outages", "update-now", "update-undo", "update-hold", "city-move", "city-cancel",
];

/**
 * What takes two people: from this many dollars, or (0) always. In smaller pieces it takes two all the same: once it comes to twice as much
 * for one member in a week, or ten times as much by one person in a day (STAFF_LIMITS.twoMember, twoDay). A bank statement does when a line
 * of it would put that much on somebody's balance. Making somebody an owner, or taking an owner away, always does, and so does moving an
 * account to another email address. With nobody else on the team who could say yes, it goes ahead and everybody's told.
 */
export const STAFF_TWO = { "balance-adjust": 200, "topup-record": 500, "balance-withdrawal": 1000, "fee-refund": 500, "bank-statement": 500, "billing-payment": 2000, billing: 10000, "account-email": 0 } as const;

/** What's hidden on a staff page until somebody asks to see it, and who can. */
export const STAFF_DETAILS: Record<string, readonly StaffRole[]> = {
  email: ["support", "safety", "finance"], mobile: ["support", "safety", "finance"], address: ["support", "safety"],
  // where a cash-out's to be paid
  bank: ["finance"],
};

/**
 * The staff pages that show an email, a mobile or a street as it is, because writing to them, ringing them or sending them something is what
 * the page is for. On every other page they're hidden until somebody asks to see one (STAFF_DETAILS), a page that's added tomorrow included:
 * the API hides them itself as the answer leaves (Security/Doors.cs).
 */
export const STAFF_SHOWN = ["messages", "leads", "partners", "stores", "ads", "couriers", "creators", "api-apps", "on-call", "security", "staff", "two-people"] as const;

/** The settings staff change on their own pages (the "settings" action) and who can change each; every other one is the owner's. */
export const SETTING_ROLES: Record<string, readonly StaffRole[]> = {
  newsletter: ["marketing"], insights: ["marketing"], seo: ["marketing"], ads: ["sales"],
};

/** Each kind in the queue (queue_days()) and the roles it's waiting on: staff_queue_roles() in the database, word for word. */
export const QUEUE_ROLES: Record<string, readonly StaffRole[]> = {
  locked: ["safety"], report: ["safety"], check: ["safety"], background: ["safety"], pattern: ["safety"], risk: ["safety"], feedback: ["safety"], chat: ["safety"], sample: ["safety"],
  dispute: ["support"], sale: ["support"], message: ["support"], courier: ["support"],
  store: ["sales", "safety"], licence: ["sales", "safety"], make: ["sales"], lender: ["sales", "safety"], campaign: ["sales"], adcomplaint: ["sales"],
  invoicing: ["finance"], cashout: ["finance"], apiapp: ["tech"],
};

/**
 * When staff access pauses (staff_limits() in the database): after this many days without opening the staff pages, or
 * this many since an owner last confirmed it's needed (or gave it); Site health warns this many days before.
 */
export const STAFF_LIMITS = {
  idleDays: 45, checkDays: 365, warnDays: 14,
  // the staff pages open for this long after their passkey's used, or this many minutes of nothing; the riskiest things want it again; an
  // only owner's new passkey waits this long; a yes from a second person lasts a day
  keyHours: 12, idleMinutes: 60, touchMinutes: 5, waitHours: 72, askHours: 24,
  // how many members' pages, and how many private details, one person can look at in an hour and a day
  peopleHour: 100, peopleDay: 400, detailsHour: 60, detailsDay: 200,
  // what takes two people in one go takes them in pieces too: this many times as much for one member in a week, or by one person in a day
  twoMember: 2, twoDay: 10,
} as const;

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
    shut: "We've shut the staff pages to everyone but owners for now, while we look into something. An owner opens them again.",
  },
  closeAccount: "Closing a member's account is part of the trust & safety role.",
  useStaffPage: "Give or take away staff access on Admin → Staff.",
  ownerOnly: "Only an owner can do that to someone on the team.",
  keyFirst: "Use your passkey to open the staff pages.",
  touchFirst: "Use your passkey first.",
  noPasskey: "The staff pages open with a passkey. Add one under Log-in and security first.",
  tooManyLooks: "You've looked at more members than anybody's job usually needs, so there's no more for now. We've told the owners: ask one of them.",
  second: "This takes two people. We've asked {who}. Once one of them has said yes, do it again just as it is.",
  secondNo: "{who} said no to this: {why}",
  secondWait: "This takes two people, and whoever could have said yes to it has just left the team, lost that role or lost their passkey. One person can do it alone from {at}, and everybody's told.",
  details: "Your role doesn't include seeing that.",
};

/** The staff pages' door, once we sign members in ourselves (migration 182): a passkey an owner has said yes to, used today. */
export const STAFF_KEY = {
  touchTitle: "Use your passkey to open the staff pages.",
  touchLede: "It's asked for once a day, once on each network you work from, after an hour away, and again before the things that matter most.",
  use: "Use my passkey",
  waitingTitle: "An owner has to say yes to this passkey first.",
  waitingLede: "It hasn't opened our staff pages before. We've told the owners, and one of them will ask you about it, face to face or on a number they know. If it isn't yours, somebody has got into your account: ring an owner now.",
  waitingAlone: (when: string) => `There's no other owner to say yes to it, so it opens the staff pages on ${when}. Everybody who keeps the site up has been told, and can say no.`,
  noTitle: "This passkey doesn't open the staff pages.",
  noLede: "An owner said no to it, or took it off. Ring one of them.",
  noneTitle: "You need a passkey to open the staff pages.",
  noneLede: "It's your fingerprint, your face, your screen lock, or a security key you plug in. There's nothing anybody could talk you into reading out, and it doesn't work on a page that only looks like ours. Add one, then come back here.",
  add: "Add a passkey",
  again: "Try again",
};

/** Two people (/admin/two-people; migration 182): saying yes or no to what somebody else has asked to do. */
export const TWO_PAGE = {
  title: "Two people",
  heading: "Two people.",
  lede: "Moving a lot of money, making somebody an owner and moving a member's account to another email address take two of us. Ask whoever it is about it before you say yes, face to face or on a number you know, and never because a message says it's urgent.",
  waiting: "Waiting for an answer",
  nothing: "Nothing's waiting for you.",
  asked: (who: string, when: string) => `${who} asked ${when}`,
  until: (when: string) => `It runs out ${when}`,
  yes: "Yes, I've asked them about it",
  yesAsk: "You've asked them, face to face or on a number you know?",
  no: "No",
  noWhy: "Why not (they're told)",
  notYet: "You can say no. You can say yes once your role, and your passkey, have been yours for three days.",
  saidYes: "Said yes. They do it again, just as it was, and it goes through once.",
  saidNo: "Said no, and they've been told why.",
  mine: "What you've asked for",
  mineNone: "Nothing in the last week.",
  done: "What's been answered",
  doneNone: "Nothing yet.",
  /** where one's up to */
  state: (x: { ok: boolean | null; by: string | null; note: string | null; used: boolean }) =>
    x.ok === false ? `${x.by || "Somebody"} said no${x.note ? `: ${x.note}` : ""}` : x.ok ? `${x.by || "Somebody"} said yes${x.used ? ", and it's done" : ": do it again, just as it was, within a day"}`
      : x.used ? "Nobody else could say yes, so one person did it, and everybody was told" : "Waiting for an answer",
  stateTheirs: (x: { ok: boolean | null; by: string | null; note: string | null; used: boolean }) =>
    x.ok === false ? `${x.by || "Somebody"} said no${x.note ? `: ${x.note}` : ""}` : x.ok ? `${x.by || "Somebody"} said yes${x.used ? ", and it was done" : ""}`
      : "Nobody else could say yes, so one person did it, and everybody was told",
  goBack: "Back to where it was",
};

/** The passkeys that open the staff pages, on the Staff page. */
export const STAFF_KEYS = {
  title: "Passkeys that open the staff pages",
  lede: "The staff pages open with a passkey and nothing else, and each new one waits here until an owner says yes. Ask whoever it is first, face to face or on a number you know: somebody who has got hold of their log-in looks just like them here.",
  asked: (when: string) => `first used ${when}`,
  opens: (when: string) => `There's no other owner to say yes to it, so it opens the staff pages on ${when} unless somebody says no.`,
  yes: "Yes, it's theirs",
  yesAsk: "You've asked them, face to face or on a number you know?",
  no: "No",
  noWhy: "Why not (they're told)",
  okBy: (by: string, when: string) => `${by} ${when}`,
  saidYesBy: (by: string) => `${by} said yes to it`,
  first: "the first owner's, from",
  itself: "nobody said no to it, so it opens them since",
  used: (when: string) => `last used ${when}`,
  waiting: "Waiting for a yes",
  on: "Opens the staff pages",
  gone: "It's off their account now, so it opens nothing",
  off: "Take it off",
  offWhy: "Why (they're told)",
  offAsk: "It stops opening the staff pages now, wherever they are.",
  mine: "Another owner says yes to yours.",
  none: "Hasn't got a passkey yet, so the staff pages don't open for them",
  has: "Has a passkey",
  out: "Log them out everywhere",
  outAsk: (who: string) => `Log ${who} out on every device, now?`,
  saidYes: "Said yes. It opens the staff pages the next time they use it.",
  saidNo: "Said no, and they've been told.",
  takenOff: "Taken off, and they've been told.",
};

/** Something private on a staff page, hidden until somebody who needs it asks (STAFF_DETAILS). */
export const SHOWN = {
  show: "Show",
  aria: { email: "Show their email address", mobile: "Show their mobile", address: "Show their address", bank: "Show the account number" } as Record<string, string>,
  addressName: "Address",
  hidden: "hidden",
};

/** Who on the team has looked at members: on a member's own page (owners and trust & safety), and for everybody on Security (owners). */
export const LOOKS = {
  title: "Who's looked",
  lede: "Each time somebody on the team opens this member's page, or asks to see something private on it. Kept for a year, and nobody can change it.",
  none: "Nobody has in the last year.",
  line: (x: { who: string | null; kind: string; what: string | null }) =>
    `${x.who || "Somebody who's left"} ${x.kind === "detail" ? `asked for their ${{ email: "email address", mobile: "mobile", address: "address", bank: "account number" }[x.what ?? ""] ?? "details"}` : x.kind === "file" ? "downloaded a file with them in it" : "looked"}`,
  allTitle: "Who's looked at members",
  allLede: "How many members' pages each person has opened, and how many private details they've asked to see. Past a limit nobody's job gets near, they see no more and you're told.",
  columns: ["Who", "Last 24 hours", "7 days", "30 days", "Private details", "Members"],
  latest: "The latest 100",
  /** the staff page they were on, as it was kept ("listings/10432") */
  at: (page: string) => { const [p, one] = page.split("/"); return `on ${({ users: "a member's page", listings: one ? `listing ${one}` : "a listing", disputes: "a dispute report", chats: "a reported chat", creators: "a creator's members",
    "sales-problems": "sales that fell through", invoicing: "monthly invoicing", leads: "the partners' file", reports: "reports", balances: "balances" } as Record<string, string>)[p] ?? p}`; },
};

/** Somebody who's lost the email address on their account, on a member's staff page (migrations 181 and 182). */
export const LOST_EMAIL = {
  title: "They've lost their email address",
  lede: "Nobody on our team can get into anybody's account, set a password or take a second step off. What we can do, for somebody who can't get to their email any more, is move the account to another address. It takes two of us, and three days: both addresses are emailed now, and if anybody uses the account before then, it stays as it is.",
  open: "Move it to another address",
  email: "Their new email address",
  how: "How you checked it's them",
  howHint: "Ring them back on the mobile on their account, and ask what only they'd know: their last few top-ups, or what they've bought and sold. Knowing their name, address and birthday isn't enough: those can be bought.",
  go: "Start it",
  lift: (email: string, when: string) => `On its way to ${email}. It moves on ${when}, unless somebody uses the account before then.`,
  steps: (when: string) => `They've lost their second steps and asked for them to come off, which happens on ${when} unless one of them's used before then.`,
  stop: "Stop it",
  stopAsk: "Their account stays as it is, and they're told.",
};

/** What the API says once one of the team's own things is done, or why it can't be (Endpoints/AdminEndpoints.Staff.cs; the last four are our own sign-in's reasons). */
export const STAFF_SAID = {
  loggedOut: "Logged out everywhere. They'll need their password, and their passkey again for the staff pages.",
  howFirst: "Say how you checked it's them (at least 10 characters).",
  emailMoves: "Started. Their account moves at {at}, unless somebody uses it before then. We've emailed both addresses.",
  emailStopped: "Stopped. Their account stays as it is.",
  noAccount: "That member has never finished joining.",
  sameEmail: "That's the email address they have already.",
  emailTaken: "Another account has that email address.",
  underWay: "Their account is on its way to another email address already, or their second steps are coming off. Stop that first.",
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
  addLedeOwn: "They need a Tyrebiter account first, with the email address you enter here. The staff pages open with a passkey, and an owner says yes to it below the first time they use it.",
  /** how access stays safe, once we sign members in ourselves (migration 182) */
  howOwn: [
    "The staff pages open with a passkey an owner has said yes to, and nothing else: no password or code can be read out, typed into a page that looks like ours, or copied. It's asked for once a day, and again before anything that moves money, closes an account or changes the team.",
    "The riskiest things take two people. Somebody new, or new to a role, can't be the second one for three days, and everybody's told when the team changes.",
    "Each person sees the pages their roles include. Members' emails, mobiles and addresses are hidden until somebody whose job needs one asks for it, and who looked at whom is kept for a year.",
    "Nobody on the team can get into a member's account, set their password, or see what they'd go to on a bid.",
    "Access pauses after 45 days without use, or a year since an owner last confirmed it, until an owner confirms it again (the Essential Eight's rule for privileged access).",
  ],
  how: [
    "Everyone on the team uses two-step sign-in: a code from their phone as well as their password.",
    "Each person sees the pages their roles include, and the API and the database refuse the rest.",
    "Access pauses after 45 days without use, or a year since an owner last confirmed it, until an owner confirms it again (the Essential Eight's rule for privileged access).",
    "Every change is in the admin log, and every owner is told when someone joins or leaves the team.",
  ],
  logTitle: "Changes to the team",
  logNone: "No changes yet.",
  logLine: (action: string) => ({
    "staff-key": "Answered a passkey", "staff-out": "Logged somebody out everywhere", "staff-add": "Added someone", "staff-roles": "Changed roles", "staff-remove": "Took away access", "staff-confirm": "Confirmed access",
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
  shutTitle: "The staff pages are shut for now.",
  pausedHome: "Back to Tyrebiter",
  roles: (line: string) => `Your roles: ${line}`,
  ownerLive: "An owner puts it live.",
};
