import { BACKUP_HEALTH, CITY_LIMITS, behindBy, cityName, type BackupKind } from "./cityWords.ts";
import { scrub, scrubSql } from "./errorTrack.ts";
import { OUTSIDE } from "./outside.ts";
import { STATUS_SITE_TIMES, statusHost } from "./statusWords.ts";
import { UPDATE_LIMITS } from "./updateWords.ts";
import { WATCH_LIMITS, WATCH_MINUTE } from "./watchLimits.ts";

// The site health rules: given the database's measurements, the setup and the latest self-test, decide what's
// fine, what to watch and what's broken, in plain English with what to do about it. Pure (no Node or Next
// imports), unit-tested in tests/unit/health.test.mjs. The runner is src/lib/health.ts; the API's clock runs the same
// rules (api/src/Tyrebiter.Api/Words/HealthChecks.cs, held to these by exported cases), so each fix says where it's done:
// the website on Vercel and Supabase, or the rebuild on Google Cloud (Cloud Run, Cloud Scheduler, Secret Manager,
// AlloyDB) behind Fastly.

export type Status = "ok" | "warn" | "fail" | "off";
export type Check = { key: string; area: string; status: Status; title: string; detail?: string; fix?: string; action?: QuickFix; value?: number };
export type QuickFix = "run-clock" | "retry-messages" | "let-go";

/** The safe, one-press fixes offered next to a check (a person presses them; Claude can only suggest them). */
export const QUICK_FIXES: Record<QuickFix, { label: string; does: string }> = {
  "run-clock": { label: "Run the clock now", does: "Closes listings that are due, ends offer periods, finishes sales and sends waiting messages." },
  "retry-messages": { label: "Retry failed messages", does: "Sends again the emails, texts and app notifications that gave up in the last 24 hours." },
  "let-go": { label: "Let the others past", does: "Ends whatever's holding the database up. What that had begun is undone, and everything waiting behind it goes on." },
};

/** How long the database usually takes to answer a tiny question, and for how many minutes it's been taking far longer (db_speed_mark()). */
export type DbSpeed = { usual?: number; times?: number; slow?: number };

/** Something in the database that others are waiting behind (db_held()): left open with nothing being done, or still busy. */
export type Held = { pid?: number; seconds?: number; still?: number; idle?: boolean; waiting?: number; who?: string | null; app?: string | null; last?: string | null };

export type Snapshot = {
  now?: string;
  clock?: Record<string, { started_at: string; ms: number | null; ok: boolean; failed: string[] }>;
  clock_last_done?: string | null;
  clock_unfinished?: number;
  clock_failed_hour?: number;
  clock_runs_hour?: number;
  clock_slow_ms?: number | null;
  auctions_overdue?: number;
  auctions_overdue_since?: string | null;
  offers_overdue?: number;
  charges_waiting?: number;
  charges_stuck?: number;
  invoices_day?: number;
  invoices_failed_day?: number;
  outbox_late?: number;
  outbox_oldest?: string | null;
  outbox_stuck?: number;
  outbox_hour?: Record<string, { sent: number; failed: number; retrying: number; error: string | null }>;
  db_connections?: number;
  db_max_connections?: number;
  db_long_queries?: number;
  db_longest_s?: number;
  db_idle_tx?: number;
  db_held?: Held[];
  db_bytes?: number;
  no_rls?: string[];
  open_views?: string[];
  errors_recent?: number;
  errors_recent_hours?: number;
  errors_base_hourly?: number;
  errors_by_source?: Record<string, number>;
  errors_new_hour?: number;
  errors_open?: number;
  errors_regressed?: number;
  jobs?: Record<string, string>;
  marks?: Record<string, { at: string; value: Record<string, unknown> }>;
  settings?: { db_limit_gb?: number };
  admin_mfa?: boolean;
  admins?: number;
  admins_no_two_step?: number;
  admins_added_day?: number;
  admin_refused_hour?: number;
  /** staff roles (migration 128): the team, its owners, access paused, access pausing within 14 days, and owners who haven't opened Admin in 45 days */
  staff?: number;
  staff_owners?: number;
  staff_paused?: number;
  staff_pausing?: number;
  staff_owners_idle?: number;
  open_functions?: string[];
  holidays?: { days: number; until: string | null; states: number };
  /** our Queensland motor dealer licence as sellers' appointment forms print it (settings 'business'), asked separately */
  form9?: { no: string; expiry: string };
  /** the site runs as the marketplace (platform_mode()): members pay each other, so no winner is charged */
  market?: boolean;
};

/** Where the site runs: the website on Vercel with Supabase, or the API on Google Cloud (Cloud Run, Cloud Scheduler,
 *  Secret Manager, AlloyDB) behind Fastly. */
export type Host = "vercel" | "cloud";

export type Setup = {
  host?: Host;            // the website on Vercel unless it says otherwise
  production: boolean;    // the live site (Vercel production, or the API on Cloud Run)
  testMode: boolean;
  siteUrl: string;
  stripe: "live" | "test" | "missing";
  stripeWebhook: boolean;
  email: boolean;
  sms: boolean;
  smsVerify: boolean;
  cronSecret: boolean;
  linkSecret: boolean;    // a separate LINK_SECRET (not falling back to CRON_SECRET); on Google Cloud, Links__Secret
  business?: string[];    // business details still showing their placeholder ("[ABN]" and so on)
  smsSender?: string;     // TWILIO_FROM_NUMBER (sms_from on Google Cloud), when it's a name rather than a number
  // the API's sign-in (/api/auth, Google Cloud only): Supabase Auth with a secret key that forwards each member's own
  // address ("forwarding"), a key that can't ("shared"), or none ("missing")
  signIn?: "forwarding" | "shared" | "missing" | "own";
  // the outside watcher (GitHub, register section 57) has its secret here, so it can check in (the API's Watch__Secret)
  watch?: boolean;
  // on-call texts can be replied to (register section 58): they come from a number of their own, and the API can check
  // Twilio's signature on each reply (only the API knows)
  replies?: boolean;
  // the backup city and the backups (migration 179, infra/cities.tf; the API's): what's set up. Unset, nothing's said of them
  cities?: { two?: boolean; copies?: boolean; sealed?: boolean; restores?: boolean };
};

export type Probe = { at: string; results: { path: string; status: number; ms: number; error?: string }[] } | null;

export type Clock = { day: string; hour: number; minute: number }; // Brisbane time now

// Where each fix is done, by host (the rest of each check's words are the same on both). Exported to the API with the
// other shared lists (api/tools/export-shared.mjs), so it says exactly these.
export const HOST_WORDS = {
  vercel: {
    clockNeverLive: "In Vercel, open the project → Settings → Cron Jobs and check /api/cron/process runs every minute, and that CRON_SECRET is set.",
    clockNeverHere: "On the live site Vercel runs it every minute. Here, press Run the clock now.",
    clockStopped: "Press Run the clock now to catch up. Then in Vercel check Settings → Cron Jobs is on for /api/cron/process and look at its logs.",
    clockUnfinished: "Look at the errors below for the clock, or ask Claude. Vercel's logs for /api/cron/process show the reason.",
    senderNever: "In Vercel → Settings → Cron Jobs, check /api/cron/send runs every minute.",
    senderStopped: "In Vercel → Settings → Cron Jobs, check /api/cron/send, and its logs.",
    charging: "Press Run the clock now. If it stays, check the Stripe key in Vercel and the errors below, or ask Claude.",
    keyAt: "in Vercel",
    dbVerySlow: "Check Supabase → Reports for load, and ask Claude to look at the slow queries.",
    dbSlow: "Usually a busy moment. If it stays, check Supabase → Reports.",
    connsFull: "New visitors may see errors. Check Supabase → Reports; a bigger compute size raises the limit.",
    connsFilling: "Keep an eye on it at busy times. Supabase → Reports shows who's connected.",
    longQueries: "Ask Claude to look. In Supabase → Database → Query performance you can see and stop them.",
    rollBack: "Look at the newest errors below and ask Claude. If a deploy caused it, roll back in Vercel → Deployments (… → Instant Rollback).",
    blockNetwork: "Look at Admin → Security (the log shows the network). If it's not a staff member, block the network in Vercel → Firewall.",
    siteDown: "Check Vercel → Deployments for a failed or bad deploy (roll back if so) and the errors below.",
    testMode: "Test mode is on: payments, SMS codes and ID checks are fake (NEXT_PUBLIC_TEST_MODE)",
    stripeTest: "Stripe has a test key: real cards won't be charged (STRIPE_SECRET_KEY starts sk_test)",
    localSite: "The site address is set to this computer, so links in emails won't work (NEXT_PUBLIC_SITE_URL)",
    changeSetting: "Change it in Vercel → Settings → Environment Variables, then redeploy.",
    noStripe: "Stripe (STRIPE_SECRET_KEY): no card payments",
    noWebhook: "Stripe webhook (STRIPE_WEBHOOK_SECRET): ID checks and some payments won't update",
    noEmail: "Resend (RESEND_API_KEY): no emails",
    noVerify: "Twilio Verify (TWILIO_VERIFY_SERVICE_SID): members can't verify their mobile",
    noSms: "Twilio SMS (TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID): no text alerts",
    noClock: "CRON_SECRET (at least 32 random characters): the clock can't run",
    addKeys: "Add the keys in Vercel → Settings → Environment Variables, then redeploy.",
    webhookSecret: "In Stripe → Developers → Webhooks, open the endpoint for /api/stripe/webhook, reveal its signing secret and put it in Vercel as STRIPE_WEBHOOK_SECRET, then redeploy.",
    business: "Set NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_ABN, NEXT_PUBLIC_BUSINESS_ADDRESS, NEXT_PUBLIC_SUPPORT_PHONE and the bank details (NEXT_PUBLIC_BANK_NAME, NEXT_PUBLIC_BANK_BSB, NEXT_PUBLIC_BANK_ACCOUNT) in Vercel, then redeploy.",
    smsFrom: "TWILIO_FROM_NUMBER",
    database: "Check status.supabase.com and your Supabase project.",
    serverSource: "the server (Next.js on Vercel)",
    fixSettings: "for example a new setting in Vercel, or a migration to run in Supabase",
    prOpened: "Pull request opened. The tests run now, and Vercel makes a preview you can click through.",
    fixLive: "Done. Vercel is putting it live now (about 2 minutes). If the error comes back, it'll reopen here by itself.",
    askPlatform: "Next.js 15 on Vercel, Supabase Postgres, Stripe, Twilio, Resend, an Expo phone app",
    askSettings: "Vercel, Stripe, Twilio, Resend or Supabase",
    askKey: "ANTHROPIC_API_KEY in Vercel",
  },
  cloud: {
    clockNeverLive: "In Google Cloud, open Cloud Scheduler and check the clock's job (/api/cron/process) is enabled and runs every minute.",
    clockNeverHere: "On the live site Cloud Scheduler runs it every minute. Here, press Run the clock now.",
    clockStopped: "Press Run the clock now to catch up. Then in Google Cloud check Cloud Scheduler's job for /api/cron/process is enabled, and look at its logs.",
    clockUnfinished: "Look at the errors below for the clock, or ask Claude. The API's logs in Cloud Run show the reason.",
    senderNever: "In Google Cloud → Cloud Scheduler, check the job for /api/cron/send runs every minute.",
    senderStopped: "In Google Cloud → Cloud Scheduler, check the job for /api/cron/send, and its logs.",
    charging: "Press Run the clock now. If it stays, check the Stripe key in Secret Manager (stripe-secret-key) and the errors below, or ask Claude.",
    keyAt: "in Secret Manager",
    dbVerySlow: "Check the database's Query insights in Google Cloud (AlloyDB) for load, and ask Claude to look at the slow queries.",
    dbSlow: "Usually a busy moment. If it stays, check the database's Query insights in Google Cloud (AlloyDB).",
    connsFull: "New visitors may see errors. Check the database's System insights in Google Cloud (AlloyDB); more CPUs for it (database_cpus in Terraform) raise the limit.",
    connsFilling: "Keep an eye on it at busy times. The database's System insights in Google Cloud (AlloyDB) show who's connected.",
    longQueries: "Ask Claude to look. The database's Query insights in Google Cloud (AlloyDB) show what they are.",
    rollBack: "Look at the newest errors below and ask Claude. If a deploy caused it, roll back in Google Cloud → Cloud Run (the service's revisions: send all traffic to the one before).",
    blockNetwork: "Look at Admin → Security (the log shows the network). If it's not a staff member, block the network in Fastly (the Next-Gen WAF).",
    siteDown: "Check Cloud Run's revisions in Google Cloud for a failed or bad deploy (roll back if so) and the errors below.",
    testMode: "Test mode is on: payments, SMS codes and ID checks are fake (Site__TestMode)",
    stripeTest: "Stripe has a test key: real cards won't be charged (stripe-secret-key in Secret Manager starts sk_test)",
    localSite: "The site address is set to this computer, so links in emails won't work (Site__SiteUrl)",
    changeSetting: "Change it in Terraform (infra/) or Secret Manager, then deploy again.",
    noStripe: "Stripe (stripe-secret-key in Secret Manager): no card payments",
    noWebhook: "Stripe webhook (stripe-webhook-secret): ID checks and some payments won't update",
    noEmail: "Resend (resend-api-key): no emails",
    noVerify: "Twilio Verify (twilio_verify_sid): members can't verify their mobile",
    noSms: "Twilio SMS (twilio_messaging_service_sid or sms_from): no text alerts",
    noClock: "The clock's sign-in (Cron__Audience and Cron__Invoker, which Terraform sets): the clock can't run",
    addKeys: "Add the secrets in Secret Manager and the rest in terraform.tfvars (infra/README.md, step 4), then deploy again.",
    webhookSecret: "In Stripe → Developers → Webhooks, open the endpoint for /api/stripe/webhook, reveal its signing secret and put it in Secret Manager as stripe-webhook-secret, then deploy again.",
    business: "Set business_legal_name, business_abn, business_address and business_phone in terraform.tfvars (infra/), then apply.",
    smsFrom: "sms_from in terraform.tfvars",
    database: "Check the database (AlloyDB) in Google Cloud, and status.cloud.google.com.",
    serverSource: "the API (C# on Google Cloud Run)",
    fixSettings: "for example a secret in Secret Manager, a setting in terraform.tfvars, or a migration to run",
    prOpened: "Pull request opened. The tests run now.",
    fixLive: "Done. CI is putting it live now (about 10 minutes). If the error comes back, it'll reopen here by itself.",
    askPlatform: "a C# API on Google Cloud Run with an AlloyDB (Postgres) database behind Fastly, an Angular website, iPhone and Android apps, Stripe, Twilio and Resend, with sign-in through Supabase Auth",
    askSettings: "Google Cloud (Secret Manager, Cloud Run, Cloud Scheduler), Fastly, Stripe, Twilio, Resend or Supabase",
    askKey: "anthropic-api-key in Secret Manager",
  },
} satisfies Record<Host, Record<string, string>>;

/** Where fixes are done for a setup (the website on Vercel unless it says Google Cloud). */
const whereFor = (setup: Pick<Setup, "host">) => HOST_WORDS[setup.host === "cloud" ? "cloud" : "vercel"];

const MIN = 60_000;
export const ago = (ms: number) => {
  if (ms < 90_000) return `${Math.max(0, Math.round(ms / 1000))} seconds`;
  if (ms < 90 * MIN) return `${Math.round(ms / MIN)} minutes`;
  if (ms < 36 * 60 * MIN) return `${Math.round(ms / (60 * MIN))} hours`;
  return `${Math.round(ms / (24 * 60 * MIN))} days`;
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;
/** Why vehicle checks or reports can't be on (background_why_off(), reports_why_off()): we haven't said what they cost us,
 *  or a price doesn't cover it. */
function notCovered(off: unknown): { detail: string; fix: string } | null {
  const o = (off && typeof off === "object" ? off : {}) as { why?: unknown; prices?: unknown };
  if (o.why === "costs") return { detail: "What the supplier charges us isn't filled in, so nothing's asked for: every check has to be paid for by a price that covers it.", fix: "Fill it in on Admin → Vehicle checks." };
  if (o.why !== "price") return null;
  const names = Array.isArray(o.prices) ? o.prices.map((x) => scrub(String(x), 80)).join("; ") : "";
  return { detail: `What they cost us is more than these prices cover: ${names || "a listing's"}.`, fix: "Raise the prices on Admin → Prices, or correct what they cost us on Admin → Vehicle checks." };
}
const MAP_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const since = (iso: string | null | undefined, now: number) => (iso ? now - new Date(iso).getTime() : null);
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes < 1024 ** 3 ? 2 : 1)} GB`;

/** Every check, in the order they're shown. */
export function evaluate(s: Snapshot, setup: Setup, probe: Probe, clock: Clock, opts: { dbMs?: number; dbSpeed?: DbSpeed | null; now?: number } = {}): Check[] {
  const now = opts.now ?? (s.now ? new Date(s.now).getTime() : Date.now());
  const w = whereFor(setup);
  const cloud = setup.host === "cloud";
  const market = s.market === true;
  const out: Check[] = [];
  const add = (c: Check) => out.push(c);

  // ---- The auction clock (closes listings, ends offer periods, sends alerts and, in the agent model, charges winners;
  // runs every minute)
  const proc = s.clock?.process;
  const procAge = since(proc?.started_at, now);
  const AREA_CLOCK = "Auction clock";
  if (procAge == null) {
    add({ key: "clock.running", area: AREA_CLOCK, status: setup.production ? "fail" : "warn", title: "The auction clock hasn't run yet",
      detail: market ? "Nothing closes listings, ends offer periods or sends alerts until it runs." : "Nothing closes auctions, charges winners or sends alerts until it runs.",
      fix: setup.production ? w.clockNeverLive : w.clockNeverHere,
      action: "run-clock" });
  } else if (procAge > 5 * MIN) {
    add({ key: "clock.running", area: AREA_CLOCK, status: "fail", title: `The auction clock has stopped (last ran ${ago(procAge)} ago)`,
      detail: market ? "Listings aren't closing, offer periods aren't ending and alerts aren't going out." : "Auctions aren't closing, winners aren't being charged and alerts aren't going out.",
      fix: w.clockStopped,
      action: "run-clock", value: Math.round(procAge / 1000) });
  } else if (procAge > 2.5 * MIN) {
    add({ key: "clock.running", area: AREA_CLOCK, status: "warn", title: `The auction clock is late (last ran ${ago(procAge)} ago)`, fix: "It normally catches up by itself. If this stays, press Run the clock now.", action: "run-clock", value: Math.round(procAge / 1000) });
  } else {
    add({ key: "clock.running", area: AREA_CLOCK, status: "ok", title: `The auction clock is running (last ran ${ago(procAge)} ago)`, value: Math.round(procAge / 1000) });
  }

  const unfinished = s.clock_unfinished || 0;
  const lastFailed = proc?.failed || [];
  if (unfinished >= 3) add({ key: "clock.finishing", area: AREA_CLOCK, status: "fail", title: `${plural(unfinished, "clock run")} in the last hour didn't finish`,
    detail: "They ran out of time or crashed part-way, so some work may be waiting.", fix: w.clockUnfinished });
  else if (unfinished > 0 || lastFailed.length || (s.clock_failed_hour || 0) > 0) add({ key: "clock.finishing", area: AREA_CLOCK, status: "warn",
    title: lastFailed.length ? `Part of the last clock run failed: ${lastFailed.join(", ")}` : unfinished ? `${plural(unfinished, "clock run")} in the last hour didn't finish` : `${plural(s.clock_failed_hour || 0, "clock run")} in the last hour had a step fail`,
    detail: "The rest of the run carried on.", fix: "The error is listed under Errors (source: Clock). Ask Claude about it, or send it to Claude Code to fix." });
  else if ((s.clock_slow_ms || 0) > 200_000) add({ key: "clock.finishing", area: AREA_CLOCK, status: "warn", title: `Clock runs are slow (up to ${Math.round((s.clock_slow_ms || 0) / 1000)} seconds of 300)`,
    fix: "Usually a big backlog (many listings closing or messages at once). If it stays slow, ask Claude to look.", value: s.clock_slow_ms || 0 });
  else add({ key: "clock.finishing", area: AREA_CLOCK, status: procAge == null ? "off" : "ok", title: procAge == null ? "No clock runs yet" : "Every clock run in the last hour finished" });

  // the clock's other half (migration 175): the night's sums and anything that asks another company, once it runs apart
  const chores = s.clock?.chores;
  const choresAge = since(chores?.started_at, now);
  if (choresAge != null) {
    const late = (chores?.failed || []) as string[];
    add(choresAge > 60 * MIN
      ? { key: "clock.chores", area: AREA_CLOCK, status: "fail", title: `The clock's longer jobs have stopped (last ran ${ago(choresAge)} ago)`,
          detail: "Listings still close and alerts still go out, but emails about saved searches, invoices, checks and the night's numbers don't.", fix: w.clockStopped, value: Math.round(choresAge / 1000) }
      : choresAge > 20 * MIN
        ? { key: "clock.chores", area: AREA_CLOCK, status: "warn", title: `The clock's longer jobs are late (last ran ${ago(choresAge)} ago)`,
            fix: "One of them is taking a long time, which is usual in the early morning. If this stays, ask Claude.", value: Math.round(choresAge / 1000) }
        : late.length
          ? { key: "clock.chores", area: AREA_CLOCK, status: "warn", title: `Part of the clock's longer jobs failed: ${late.join(", ")}`,
              detail: "The rest of them carried on.", fix: "The error is listed under Errors (source: Clock). Ask Claude about it, or send it to Claude Code to fix." }
          : { key: "clock.chores", area: AREA_CLOCK, status: "ok", title: `The clock's longer jobs are running (last ran ${ago(choresAge)} ago)`, value: Math.round(choresAge / 1000) });
  }

  const overdue = s.auctions_overdue || 0;
  const overdueFor = since(s.auctions_overdue_since, now);
  // while nobody can bid, nothing's closed on purpose (outage_check(), migration 176)
  const held = Math.max(0, Math.round(Number(s.marks?.site_minutes?.value?.bad) || 0));
  add(held > 0
    ? { key: "auctions.closing", area: AREA_CLOCK, status: held >= 3 ? "fail" : "warn", title: `Nothing's closing: nobody could bid for the last ${held === 1 ? "minute" : `${held.toLocaleString("en-AU")} minutes`}`,
        detail: "That's on purpose. Auctions due to close while people can't bid, or in the half hour after, get at least an hour more by themselves once it's over, and everyone's told.",
        fix: "See what else is failing here: once that's fixed they carry on by themselves.", value: held }
    : overdue > 0
    ? { key: "auctions.closing", area: AREA_CLOCK, status: "fail", title: `${plural(overdue, "auction")} past ${overdue === 1 ? "its" : "their"} end time ${overdue === 1 ? "hasn't" : "haven't"} closed`,
        detail: overdueFor ? `The oldest ended ${ago(overdueFor)} ago. Bidders are waiting for a result.` : undefined, fix: "Press Run the clock now. If they still don't close, ask Claude.", action: "run-clock", value: overdue }
    : { key: "auctions.closing", area: AREA_CLOCK, status: "ok", title: "Auctions are closing on time", value: 0 });
  // and on the second they say (migration 177): every server says so each minute that it's there to, once any has been
  const whole = (v: unknown) => Math.max(0, Math.round(Number(v) || 0));
  const closer = since(s.marks?.closer?.at, now);
  if (closer != null) {
    const last = s.marks?.closed, lastAt = since(last?.at, now), n = whole(last?.value?.closed), secs = Math.ceil(whole(last?.value?.ms) / 1000);
    add(closer > 5 * MIN
      ? { key: "auctions.second", area: AREA_CLOCK, status: "warn", title: `Auctions aren't closing on the second (the servers stopped watching for it ${ago(closer)} ago)`,
          detail: "They still close, up to a minute late: the clock does it each minute. Until then their pages say the result's being worked out.",
          fix: "Every API server closes them, so look at the errors below and at the API's logs, or ask Claude.", value: Math.round(closer / 1000) }
      : n && secs > 60 && lastAt != null && lastAt < 60 * MIN
        ? { key: "auctions.second", area: AREA_CLOCK, status: "warn", title: `${plural(n, "listing")} took ${ago(secs * 1000)} to close`,
            detail: "Thousands closing at once take a little while, the ones with bids first. Bids in the meantime don't count.", fix: "If it keeps happening on the hour, ask Claude to look at what's slow.", value: secs }
        : { key: "auctions.second", area: AREA_CLOCK, status: "ok", title: n ? `Auctions close on the second (the last ${n === 1 ? "one" : n.toLocaleString("en-AU")} within ${plural(secs, "second")})` : "Auctions close on the second", value: secs });
  }
  const offers = s.offers_overdue || 0;
  add(offers > 0
    ? { key: "offers.closing", area: AREA_CLOCK, status: "warn", title: `${plural(offers, "listing")} still in offers after ${offers === 1 ? "its" : "their"} decision time`, fix: "Press Run the clock now.", action: "run-clock", value: offers }
    : { key: "offers.closing", area: AREA_CLOCK, status: "ok", title: "Offer periods are ending on time", value: 0 });

  const send = s.clock?.send;
  const sendAge = since(send?.started_at, now);
  add(sendAge == null
    ? { key: "clock.sender", area: AREA_CLOCK, status: setup.production ? "warn" : "off", title: "The message sender hasn't run yet", detail: "The clock also sends messages, so they still go out, just more slowly.",
        fix: setup.production ? w.senderNever : undefined }
    : sendAge > 5 * MIN
      ? { key: "clock.sender", area: AREA_CLOCK, status: "warn", title: `The message sender stopped (last ran ${ago(sendAge)} ago)`, detail: "The clock also sends messages, so they still go out, just more slowly.", fix: w.senderStopped }
      : { key: "clock.sender", area: AREA_CLOCK, status: "ok", title: "The message sender is running" });

  // ---- Payments: winners' cards charged by the clock (the agent model's; in the marketplace buyers pay sellers directly,
  // and members' own card payments go through Stripe's checkout, which the webhook check below watches)
  const AREA_PAY = "Payments";
  if (!market) {
    const waiting = s.charges_waiting || 0, stuck = s.charges_stuck || 0;
    if (waiting || stuck) add({ key: "payments.charging", area: AREA_PAY, status: "fail",
      title: waiting ? `${plural(waiting, "winner")} not charged yet (waiting over 10 minutes)` : `${plural(stuck, "charge")} stuck part-way for over 20 minutes`,
      detail: "Winners are normally charged within a minute of the auction closing.",
      fix: w.charging, action: "run-clock", value: waiting + stuck });
    else add({ key: "payments.charging", area: AREA_PAY, status: "ok", title: "Winners are being charged straight away", value: 0 });
    const inv = s.invoices_day || 0, declined = s.invoices_failed_day || 0;
    add(inv >= 5 && declined / inv > 0.3
      ? { key: "payments.declines", area: AREA_PAY, status: "warn", title: `${declined} of ${inv} charges in the last day were declined`,
          detail: "More than usual. It can be buyers' cards, but a lot at once can mean a Stripe setting.", fix: "Open Invoices to see the reasons, and check the Stripe dashboard → Payments.", value: declined / inv }
      : { key: "payments.declines", area: AREA_PAY, status: "ok", title: inv ? `${declined} of ${plural(inv, "charge")} declined in the last day` : "No charges in the last day", value: inv ? declined / inv : 0 });
  }

  // ---- Messages (email, SMS, app notifications)
  const AREA_MSG = "Messages";
  const late = s.outbox_late || 0;
  const oldest = since(s.outbox_oldest, now);
  add(late > 0
    ? { key: "messages.queue", area: AREA_MSG, status: oldest != null && oldest > 30 * MIN ? "fail" : "warn",
        title: `${plural(late, "message")} waiting more than 10 minutes to send`, detail: oldest != null ? `The oldest has waited ${ago(oldest)}.` : undefined,
        fix: "Press Run the clock now to send them. If they keep waiting, check the email and SMS checks below.", action: "run-clock", value: late }
    : { key: "messages.queue", area: AREA_MSG, status: "ok", title: "Messages are going out on time", value: 0 });
  const names: Record<string, string> = { email: "Emails", sms: "Text messages", push: "App notifications" };
  for (const ch of ["email", "sms", "push"]) {
    const h = s.outbox_hour?.[ch];
    const bad = (h?.failed || 0) + (h?.retrying || 0);
    const total = bad + (h?.sent || 0);
    const label = names[ch];
    const provider = ch === "email" ? "Resend" : ch === "sms" ? "Twilio" : "Expo";
    if (bad >= 5 && bad / Math.max(1, total) > 0.2) add({ key: `messages.${ch}`, area: AREA_MSG, status: "fail", title: `${label} are failing (${bad} of ${total} in the last hour)`,
      detail: h?.error ? `The latest reason: ${scrub(h.error, 240)}` : undefined, fix: `Check your ${provider} account (and its key ${w.keyAt}). Then press Retry failed messages.`, action: (h?.failed || 0) > 0 ? "retry-messages" : undefined, value: bad / Math.max(1, total) });
    else if (bad > 0 && bad / Math.max(1, total) > 0.05) add({ key: `messages.${ch}`, area: AREA_MSG, status: "warn", title: `Some ${label.toLowerCase()} are failing (${bad} of ${total} in the last hour)`,
      detail: h?.error ? `The latest reason: ${scrub(h.error, 240)}` : undefined, fix: "A few failures are normal (a wrong address or number). Many at once means a problem with the provider.", action: (h?.failed || 0) > 0 ? "retry-messages" : undefined, value: bad / Math.max(1, total) });
    else add({ key: `messages.${ch}`, area: AREA_MSG, status: "ok", title: total ? `${label}: ${(h?.sent || 0).toLocaleString("en-AU")} sent in the last hour` : `${label}: none in the last hour`, value: total ? bad / total : 0 });
  }
  const stuckMsgs = s.outbox_stuck || 0;
  add(stuckMsgs
    ? { key: "messages.stuck", area: AREA_MSG, status: "fail", title: `${plural(stuckMsgs, "message")} stuck part-way through sending`, detail: "The sender stopped mid-send and hasn't run since.", fix: "Press Run the clock now.", action: "run-clock", value: stuckMsgs }
    : { key: "messages.stuck", area: AREA_MSG, status: "ok", title: "No messages stuck part-way through sending", value: 0 });

  // ---- Database
  const AREA_DB = "Database";
  const dbMs = opts.dbMs, speed = opts.dbSpeed;
  if (dbMs != null) add(dbMs > 3000
    ? { key: "db.speed", area: AREA_DB, status: "fail", title: `The database is very slow (${(dbMs / 1000).toFixed(1)} s to answer)`, fix: w.dbVerySlow, value: dbMs }
    : dbMs > 1000
      ? { key: "db.speed", area: AREA_DB, status: "warn", title: `The database is slow (${(dbMs / 1000).toFixed(1)} s to answer)`, fix: w.dbSlow, value: dbMs }
      : (speed?.slow || 0) >= 2
      ? { key: "db.speed", area: AREA_DB, status: "warn", title: `The database is slower to answer than usual (${Math.round(dbMs)} ms; it's usually about ${Math.max(1, Math.round(speed?.usual || 0))})`, fix: w.dbSlow, value: dbMs }
      : { key: "db.speed", area: AREA_DB, status: "ok", title: `The database answers in ${Math.round(dbMs)} ms`, value: dbMs });
  const conns = s.db_connections || 0, maxConns = s.db_max_connections || 0;
  if (maxConns) {
    const r = conns / maxConns;
    add(r > 0.9
      ? { key: "db.connections", area: AREA_DB, status: "fail", title: `The database is almost out of connections (${conns} of ${maxConns})`, fix: w.connsFull, value: r }
      : r > 0.75
        ? { key: "db.connections", area: AREA_DB, status: "warn", title: `Database connections are getting full (${conns} of ${maxConns})`, fix: w.connsFilling, value: r }
        : { key: "db.connections", area: AREA_DB, status: "ok", title: `Database connections: ${conns} of ${maxConns} in use`, value: r });
  }
  const longQ = s.db_long_queries || 0, idle = s.db_idle_tx || 0;
  add(longQ || idle
    ? { key: "db.queries", area: AREA_DB, status: "warn", title: longQ ? `${plural(longQ, "database query", "database queries")} running over 2 minutes` : `${plural(idle, "database connection")} left half-way through a change`,
        detail: longQ ? `The longest has run for ${ago((s.db_longest_s || 0) * 1000)}.` : "They hold locks other work may be waiting on.", fix: w.longQueries, value: longQ + idle }
    : { key: "db.queries", area: AREA_DB, status: "ok", title: "No long-running database queries", value: 0 });
  // what's been opened by hand and left, or is taking an age, with others waiting behind it: a bid can't go in until it's let go
  if (Array.isArray(s.db_held)) {
    const h = s.db_held[0], behind = s.db_held.reduce((n, x) => n + (x?.waiting || 0), 0);
    add(h
      ? { key: "db.held", area: AREA_DB, status: "fail", title: `Something ${h.idle ? "left open" : "slow"} in the database is holding others up (${behind} waiting)`,
          detail: `${h.who || "Somebody"}${h.app ? ` (${scrub(h.app, 60)})` : ""} began it ${ago((h.seconds || 0) * 1000)} ago${h.idle ? `, and it's done nothing for ${ago((h.still || 0) * 1000)}` : ""}. The last it asked: ${scrubSql(h.last || "nothing we can see", 160)}`,
          fix: "Press Let the others past. It's ended, and only what it had begun and not finished is undone.", action: "let-go", value: behind }
      : { key: "db.held", area: AREA_DB, status: "ok", title: "Nothing in the database is holding anything else up", value: 0 });
  }
  const limit = (s.settings?.db_limit_gb || 8) * 1024 ** 3;
  if (s.db_bytes != null) {
    const r = s.db_bytes / limit;
    // Supabase's disk is a fixed size on the plan; AlloyDB adds storage as it needs it, so there's nothing to fill up
    add(cloud
      ? { key: "db.size", area: AREA_DB, status: "ok", title: `Database size ${gb(s.db_bytes)}`, detail: "AlloyDB adds storage by itself as it grows.", value: r }
      : r > 0.9
      ? { key: "db.size", area: AREA_DB, status: "fail", title: `The database is nearly full (${gb(s.db_bytes)} of ${gb(limit)})`, fix: "Upgrade the disk in Supabase → Settings → Compute and disk, or change the limit here if your plan is bigger.", value: r }
      : r > 0.75
        ? { key: "db.size", area: AREA_DB, status: "warn", title: `The database is ${Math.round(r * 100)}% full (${gb(s.db_bytes)} of ${gb(limit)})`, fix: "Plan an upgrade in Supabase → Settings → Compute and disk.", value: r }
        : { key: "db.size", area: AREA_DB, status: "ok", title: `Database size ${gb(s.db_bytes)} of ${gb(limit)}`, value: r });
  }

  // ---- Security: tables or views anyone could read through the public API
  const AREA_SEC = "Security";
  const noRls = s.no_rls || [], views = s.open_views || [];
  add(noRls.length
    ? { key: "security.rls", area: AREA_SEC, status: "fail", title: `${plural(noRls.length, "table")} without row-level security: ${noRls.slice(0, 6).join(", ")}${noRls.length > 6 ? "…" : ""}`,
        detail: "Anyone with the public key could read or change them.", fix: "Send it to Claude Code: it adds a migration that turns row-level security on with the right rules." }
    : { key: "security.rls", area: AREA_SEC, status: "ok", title: "Every table has row-level security" });
  add(views.length
    ? { key: "security.views", area: AREA_SEC, status: "fail", title: `${plural(views.length, "database view")} readable by anyone: ${views.slice(0, 6).join(", ")}`,
        detail: "Views skip row-level security unless they're made with security_invoker.", fix: "Send it to Claude Code to make them security_invoker or move them out of the public schema." }
    : { key: "security.views", area: AREA_SEC, status: "ok", title: "No database views open to the public" });
  const openFns = s.open_functions || [];
  add(openFns.length
    ? { key: "security.functions", area: AREA_SEC, status: "fail", title: `${plural(openFns.length, "privileged database function")} anyone can run: ${openFns.slice(0, 6).join(", ")}${openFns.length > 6 ? "…" : ""}`,
        detail: "They run with full rights, so a signed-out visitor could call them through the public API.", fix: "Send it to Claude Code: it adds a migration that revokes them from anon (or adds a reviewed one to the public list)." }
    : { key: "security.functions", area: AREA_SEC, status: "ok", title: "Privileged database functions are closed to the public" });
  if (s.admin_mfa !== undefined) {
    const without = s.admins_no_two_step || 0;
    add(!s.admin_mfa
      ? { key: "security.mfa", area: AREA_SEC, status: "warn", title: "Admins can sign in without two-step", detail: "A stolen or guessed admin password would be enough to get into Admin.", fix: "Turn it on in Admin → Security." }
      : without
        ? { key: "security.mfa", area: AREA_SEC, status: "ok", title: `Two-step sign-in is on (${plural(without, "admin")} still to set it up)`, detail: "They'll be asked the first time they open Admin; until then they have no admin rights.", value: without }
        : { key: "security.mfa", area: AREA_SEC, status: "ok", title: "Two-step sign-in is on for every admin" });
    const added = s.admins_added_day || 0, refused = s.admin_refused_hour || 0;
    add(added
      ? { key: "security.admins", area: AREA_SEC, status: "warn", title: `${plural(added, "new admin")} in the last day (${plural(s.admins || 0, "admin")} now)`, detail: "Every admin was told when it happened.", fix: "If you didn't expect it, take their access away on Admin → Staff and change your password. The log is in Admin → Security.", value: added }
      : refused >= 20
        ? { key: "security.admins", area: AREA_SEC, status: "warn", title: `${plural(refused, "refused admin request")} in the last hour`, detail: "Someone is trying admin actions without the rights or without two-step.", fix: w.blockNetwork, value: refused }
        : { key: "security.admins", area: AREA_SEC, status: "ok", title: `${plural(s.admins || 0, "admin")}, none added in the last day` });
  }
  // staff roles (migration 128): someone who can give and take away access, and access that pauses unused or unchecked
  // (the Essential Eight's rule for privileged access); an owner's never pauses, so an unused one is worth a look
  if (s.staff !== undefined) {
    const staff = s.staff || 0, owners = s.staff_owners || 0, paused = s.staff_paused || 0, pausing = s.staff_pausing || 0, idle = s.staff_owners_idle || 0;
    const people = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
    add(staff && !owners
      ? { key: "security.staff", area: AREA_SEC, status: "warn", title: "Nobody on the team is an owner", detail: "Only an owner can give staff access, change someone's roles or take access away.",
          fix: "Make someone an admin straight in the database: they become an owner." }
      : paused
        ? { key: "security.staff", area: AREA_SEC, status: "warn", title: `${people(paused, "1 person's", "people's")} staff access is paused`,
            detail: "Access pauses after 45 days without opening Admin, or a year since an owner last confirmed it's needed, as the Essential Eight asks of privileged access.",
            fix: "Confirm the ones who still need it on Admin → Staff (Still needs it), and take away the rest.", value: paused }
        : idle
          ? { key: "security.staff", area: AREA_SEC, status: "warn", title: `${people(idle, "An owner hasn't", "owners haven't")} opened Admin in 45 days`,
              detail: "An owner's access never pauses, so the business always keeps its keys: one that isn't used is still an open door.",
              fix: "If they don't need it any more, another owner changes their roles or takes it away on Admin → Staff.", value: idle }
          : pausing
            ? { key: "security.staff", area: AREA_SEC, status: "ok", title: `${people(pausing, "1 person's", "people's")} staff access pauses within 14 days`,
                detail: "Unless they open Admin, or an owner confirms it on Admin → Staff.", value: pausing }
            : { key: "security.staff", area: AREA_SEC, status: "ok", title: `${people(staff, "1 person", "people")} on the team, ${people(owners, "1 owner", "owners")}` });
  }

  // ---- Errors
  const AREA_ERR = "Errors";
  const recent = s.errors_recent || 0, hours = s.errors_recent_hours || 1, base = s.errors_base_hourly || 0;
  const rate = recent / hours;
  const server = (s.errors_by_source?.server || 0) + (s.errors_by_source?.clock || 0);
  const spike = recent >= 20 && rate > 5 * Math.max(base, 1);
  add(spike && server >= 20
    ? { key: "errors.spike", area: AREA_ERR, status: "fail", title: `Errors jumped: ${plural(recent, "error")} in the last ${hours > 1.5 ? "2 hours" : "hour"}`, detail: `About ${Math.round(rate)} an hour, against ${Math.round(base)} an hour normally. Often a deploy that broke something.`,
        fix: w.rollBack, value: rate }
    : spike || (recent >= 10 && rate > 3 * Math.max(base, 1))
      ? { key: "errors.spike", area: AREA_ERR, status: "warn", title: `More errors than usual (${recent} recently, about ${Math.round(base)} an hour normally)`,
          detail: server ? undefined : "All from browsers or the app. Often one visitor's device, but look in case a page broke.", fix: "Look at the newest errors below.", value: rate }
      : { key: "errors.spike", area: AREA_ERR, status: "ok", title: recent ? `${plural(recent, "error")} recently (normal)` : "No errors recently", value: rate });
  add(server >= 25
    ? { key: "errors.server", area: AREA_ERR, status: "fail", title: `${plural(server, "server error")} recently`, detail: "People are seeing \"Something went wrong\" pages or failed actions.", fix: "Open the errors below (source: Server or Clock) and ask Claude, or send one to Claude Code.", value: server }
    : server > 0
      ? { key: "errors.server", area: AREA_ERR, status: "warn", title: `${plural(server, "server error")} recently`, fix: "Open the errors below (source: Server or Clock).", value: server }
      : { key: "errors.server", area: AREA_ERR, status: "ok", title: "No server errors recently", value: 0 });
  const fresh = s.errors_new_hour || 0, back = s.errors_regressed || 0;
  add(fresh || back
    ? { key: "errors.new", area: AREA_ERR, status: "warn", title: [fresh ? `${plural(fresh, "new kind")} of error in the last hour` : "", back ? `${plural(back, "error")} came back after being fixed` : ""].filter(Boolean).join("; "),
        fix: "They're at the top of the errors list.", value: fresh + back }
    : { key: "errors.new", area: AREA_ERR, status: "ok", title: "No new kinds of error in the last hour", value: 0 });

  // ---- The website, tested from the outside every 5 minutes
  const AREA_WEB = "Website";
  if (probe?.results?.length) {
    const bad = probe.results.filter((r) => r.error || r.status >= 500 || r.status === 0);
    const slow = probe.results.filter((r) => !r.error && r.status < 500 && r.ms > 4000);
    const age = since(probe.at, now) || 0;
    add(bad.length
      ? { key: "website.up", area: AREA_WEB, status: "fail", title: `${bad.map((r) => r.path).join(" and ")} didn't load (${bad.map((r) => r.error || `error ${r.status}`).join(", ")})`,
          detail: `Tested ${ago(age)} ago.`, fix: w.siteDown }
      : slow.length
        ? { key: "website.up", area: AREA_WEB, status: "warn", title: `Pages are slow: ${slow.map((r) => `${r.path} ${(r.ms / 1000).toFixed(1)} s`).join(", ")}`, detail: `Tested ${ago(age)} ago.`, fix: "Usually the database or a slow outside service. Check the database checks above." }
        : { key: "website.up", area: AREA_WEB, status: "ok", title: `The site loads (${probe.results.map((r) => `${r.path} ${Math.round(r.ms)} ms`).join(", ")})`, detail: `Tested ${ago(age)} ago.` });
  }

  // live prices (migration 177): the live service says each minute whether it's hearing of changes; nothing until it first has. Every
  // screen looks for itself when it isn't, so nobody's paged for it
  const toldAt = since(s.marks?.live?.at, now), deafAt = since(s.marks?.live_deaf?.at, now);
  if (toldAt != null || deafAt != null) {
    const heardAt = Math.min(toldAt ?? Infinity, deafAt ?? Infinity), round = whole(s.marks?.live?.value?.ms);
    const meanwhile = "Prices still change on every screen, a few seconds late: each one looks for itself.";
    add(heardAt > 5 * MIN
      ? { key: "website.live", area: AREA_WEB, status: "warn", title: `Live prices have stopped (the live service last said so ${ago(heardAt)} ago)`, detail: meanwhile,
          fix: "In Google Cloud → Cloud Run, look at the live service and its logs. If the database's in trouble, that's why: see the checks above.", value: Math.round(heardAt / 1000) }
      : deafAt != null && deafAt < 2 * MIN
        ? { key: "website.live", area: AREA_WEB, status: "warn", title: "A live server isn't hearing of new prices", detail: "It's asking the database for them instead, so they're about a second late on the screens that follow it.",
            fix: "It opens its line to the database again by itself. If this stays, ask Claude to look at the live service's logs.", value: whole(s.marks?.live_deaf?.value?.seconds) }
        : round > 2000
          ? { key: "website.live", area: AREA_WEB, status: "warn", title: `Live prices are slow (${(round / 1000).toFixed(1)} s to get round)`, detail: "That's from a bid being in to every screen hearing of it.",
              fix: "Usually the database is busy: see the checks above.", value: round }
          : { key: "website.live", area: AREA_WEB, status: "ok", title: `Live prices are working (${round} ms to get round)`, value: round });
  }

  // a new version going up (migration 178): nothing until the first has. One nobody's looking after, or that's slow to be put back, leaves
  // people on a version that may be worse, so whoever's on call hears; anything else about it can wait for the morning
  const part = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const past = (v: unknown) => { const t = typeof v === "string" ? since(v, now) : null; return t != null && Number.isFinite(t) ? t : null; };
  const updates = part(s.marks?.updates?.value), going = part(updates?.going), undoing = part(updates?.undoing), waiting = part(updates?.waiting), lastOne = part(updates?.last);
  if (going || undoing || waiting || lastOne) {
    const name = (x: Record<string, unknown> | null) => `version ${typeof x?.release === "string" ? x.release : "(which, it doesn't say)"}`;
    const backFor = past(undoing?.since), quiet = past(going?.seen) ?? past(going?.since), goingFor = past(going?.since), waited = past(waiting?.since), ended = past(lastOne?.at), held = past(updates?.hold), share = whole(going?.share);
    const by = "In GitHub, Actions → Put it live → Run workflow → Put the version before back does it from outside. In Google Cloud → Cloud Run → Jobs, the log of \"update\" says what's stopping it.";
    const on = share > 0 ? `${share >= 100 ? "Everyone's" : `${share} in a hundred people are`} on it.` : "Nobody's been sent to it.";
    add(undoing && backFor != null && backFor > 10 * MIN
      ? { key: "website.updates", area: AREA_WEB, status: "fail", title: `Putting ${name(undoing)} back has taken ${ago(backFor)}`, detail: "It should take a minute or two. Until it's done, people are still on it.", fix: by, value: Math.round(backFor / 1000) }
      : going && quiet != null && quiet > 10 * MIN
        ? { key: "website.updates", area: AREA_WEB, status: "fail", title: `Nobody's looking after the update to ${name(going)} (the updater last said so ${ago(quiet)} ago)`, detail: `${on} The clock starts another updater when one stops, so something's keeping it from starting.`, fix: by, value: Math.round(quiet / 1000) }
        : going && goingFor != null && goingFor > UPDATE_LIMITS.stuck * MIN
          ? { key: "website.updates", area: AREA_WEB, status: "warn", title: `The update to ${name(going)} has taken ${ago(goingFor)}`, detail: on, fix: "Admin → Updates says what it's waiting for. It can be put back from there.", value: Math.round(goingFor / 1000) }
          : !going && lastOne && (lastOne.status === "undone" || lastOne.status === "stopped") && ended != null && ended < 24 * 60 * MIN
            ? { key: "website.updates", area: AREA_WEB, status: "warn", title: lastOne.status === "undone" ? `An update was put back ${ago(ended)} ago (${name(lastOne)})` : `An update couldn't go up ${ago(ended)} ago (${name(lastOne)})`, detail: "Everyone's on the version before it.", fix: "Admin → Updates says why. Once it's fixed, the next version goes up by itself.", value: Math.round(ended / 1000) }
            : held != null && held > 48 * 60 * MIN
              ? { key: "website.updates", area: AREA_WEB, status: "warn", title: `Updates have been on hold for ${ago(held)}`, detail: "Nothing new goes up until they're let go, fixes included.", fix: "Admin → Updates says who held them, and why. Let them go there.", value: Math.round(held / 1000) }
              : waiting && waited != null && waited > 5 * 24 * 60 * MIN
                ? { key: "website.updates", area: AREA_WEB, status: "warn", title: `${name(waiting).replace("v", "V")} has been waiting ${ago(waited)} to go up`, detail: `Updates go up on working days, ${UPDATE_LIMITS.from} am to ${UPDATE_LIMITS.to - 12} pm in Brisbane, when nothing's wrong and few auctions are closing.`, fix: "Admin → Updates says what it's waiting for, and can send it up now.", value: Math.round(waited / 1000) }
                : { key: "website.updates", area: AREA_WEB, status: "ok", title: going ? `The update to ${name(going)} is on its way (${share} in a hundred people are on it)` : undoing ? `The update to ${name(undoing)} is being put back` : waiting ? `The update to ${name(waiting)} is waiting for its time`
                    : lastOne?.status === "done" ? `The last update went well (${name(lastOne)}${ended != null ? `, ${ago(ended)} ago` : ""})` : `No update since ${name(lastOne)} was ${lastOne?.status === "stopped" ? "stopped" : "put back"}${ended != null ? ` ${ago(ended)} ago` : ""}` });
  }

  // ---- The backup city and the backups (migration 179): only what's set up. Nobody using the site is touched by any of it today, so only what
  // could leave us with nothing to go back to, or everyone half way, pages whoever's on call
  const AREA_BACK = "Backups";
  const has = setup.cities;
  if (has) {
    const told = part(s.marks?.city?.value), runs = part(told?.backups);
    if (has.two) {
      const said = (v: unknown) => (typeof v === "string" ? v : "");
      const look = part(s.marks?.city_check?.value), looked = past(s.marks?.city_check?.at), m = part(told?.move);
      const here = said(look?.city) || said(part(told?.city)?.city) || "sydney", there = cityName(said(look?.other) || (here === "sydney" ? "melbourne" : "sydney"));
      const problems = (Array.isArray(look?.problems) ? look.problems : []).filter((x) => typeof x === "string") as string[];
      const moving = m && (m.status === "asked" || m.status === "going") ? past(m.asked_at) : null, weren = m?.status === "stopped" && past(m.began_at) != null ? past(m.ended_at) : null;
      const github = "In GitHub, Actions → Backup city → Run workflow → check does it now.";
      const from = past(look?.backup), behind = typeof look?.behind === "number" ? look.behind : null;
      add(moving != null && moving > CITY_LIMITS.asked * MIN
        ? { key: "backups.city", area: AREA_BACK, status: "fail", title: `Moving everyone to ${cityName(said(m?.to_city))} has taken ${ago(moving)}`, detail: "It should take a few minutes.",
            fix: "Admin → Backup city says where it's up to. In GitHub, Actions → Backup city → Run workflow → over carries on from there.", value: Math.round(moving / 1000) }
        : weren != null && weren < 24 * 60 * MIN
          ? { key: "backups.city", area: AREA_BACK, status: "warn", title: `Everyone was to be moved to ${cityName(said(m?.to_city))} ${ago(weren)} ago, and weren't`, detail: "They're where they were, and nothing was lost.",
              fix: "Admin → Backup city says why. Once that's put right, ask for it again.", value: Math.round(weren / 1000) }
          : looked == null
            ? { key: "backups.city", area: AREA_BACK, status: "warn", title: "Nobody's looked at the backup city yet", detail: "It's looked at once a day, between 10 am and 4 pm in Brisbane. Until it has been, nobody can be moved to it.", fix: github }
            : looked > CITY_LIMITS.check * 60 * MIN
              ? { key: "backups.city", area: AREA_BACK, status: "warn", title: `The backup city hasn't been looked at for ${ago(looked)}`, detail: "It's looked at once a day, so something's keeping that from happening.", fix: `${github} In Google Cloud → Cloud Run → Jobs, the log of \"city\" says what it found.`, value: Math.round(looked / 1000) }
              : problems.length
                ? { key: "backups.city", area: AREA_BACK, status: "warn", title: `${there} isn't ready to take over`, detail: `${problems.join(". ")}.`, fix: `infra/README.md, "The backup city", says what to do about each. ${github}`, value: problems.length }
                : { key: "backups.city", area: AREA_BACK, status: "ok", title: `${here === "sydney" ? "" : `Everyone's in ${cityName(here)}, and `}${there}'s ready to take ${here === "sydney" ? "over" : "them back"}${behind != null ? ` (its copy is ${behindBy(behind)} behind)` : from != null ? `, from a backup taken ${ago(from)} ago` : ""}`, value: Math.round(looked / 1000) });
    }
    for (const [kind, on, limit] of [
      ["copied", has.copies, CITY_LIMITS.copy * 60 * MIN], ["sealed", has.sealed, CITY_LIMITS.sealed * 60 * MIN],
      ["restored", has.restores, CITY_LIMITS.restored * 24 * 60 * MIN], ["opened", has.sealed && has.restores, CITY_LIMITS.restored * 24 * 60 * MIN],
    ] as [BackupKind, boolean | undefined, number][]) {
      if (!on) continue;
      const w = BACKUP_HEALTH[kind], nightly = kind === "copied" || kind === "sealed";
      const jobs = `In Google Cloud → Cloud Run → Jobs, the log of "backup" says why. The clock tries again the next ${nightly ? "night" : "Tuesday, Wednesday or Thursday"}.`;
      const good = past(part(part(runs?.[kind])?.good)?.ended_at), last = part(part(runs?.[kind])?.last), bad = last?.ok === false ? past(last.ended_at) : null;
      const key = `backups.${kind}`, words = typeof last?.words === "string" ? scrub(last.words, 300) : undefined, t = (title: string, ms: number) => title.replace("{t}", ago(ms));
      add(bad != null && (!nightly || (good ?? Infinity) > 3 * limit)
        ? { key, area: AREA_BACK, status: "fail", title: t(w.wrong, bad), detail: words, fix: jobs, value: Math.round(bad / 1000) }
        : good != null && nightly && good > 3 * limit
          ? { key, area: AREA_BACK, status: "fail", title: t(w.late, good), detail: "If the database were lost now, that's how much would go with it.", fix: jobs, value: Math.round(good / 1000) }
          : bad != null
            ? { key, area: AREA_BACK, status: "warn", title: t(w.wrong, bad), detail: words, fix: jobs, value: Math.round(bad / 1000) }
            : good == null
              ? { key, area: AREA_BACK, status: "warn", title: w.never, detail: nightly ? "It's done every night." : "It's done once a month, on a Tuesday, Wednesday or Thursday.", fix: "If it stays like this for a week, look in Google Cloud → Cloud Run → Jobs at the log of \"backup\"." }
              : good > limit
                ? { key, area: AREA_BACK, status: "warn", title: t(w.late, good), fix: jobs, value: Math.round(good / 1000) }
                : { key, area: AREA_BACK, status: "ok", title: t(w.good, good), value: Math.round(good / 1000) });
    }
  }

  // ---- Setup (the live site only)
  const AREA_SET = "Setup";
  const AREA_MONEY = "Money";
  if (!setup.production) {
    add({ key: "setup.mode", area: AREA_SET, status: "off", title: "Setup is checked on the live site only", detail: setup.testMode ? "This copy is in test mode (no real payments, SMS or ID checks)." : undefined });
  } else {
    const mode: string[] = [];
    if (setup.testMode) mode.push(w.testMode);
    if (setup.stripe === "test") mode.push(w.stripeTest);
    if (/localhost|127\.0\.0\.1/.test(setup.siteUrl)) mode.push(w.localSite);
    add(mode.length
      ? { key: "setup.mode", area: AREA_SET, status: "fail", title: mode[0].split(":")[0], detail: mode.join(". ") + ".", fix: w.changeSetting }
      : { key: "setup.mode", area: AREA_SET, status: "ok", title: "Live mode, with live payments" });
    const missing: string[] = [];
    if (setup.stripe === "missing") missing.push(w.noStripe);
    if (setup.stripe !== "missing" && !setup.stripeWebhook) missing.push(w.noWebhook);
    if (!setup.email) missing.push(w.noEmail);
    if (!setup.smsVerify) missing.push(w.noVerify);
    if (!setup.sms) missing.push(w.noSms);
    if (!setup.cronSecret) missing.push(w.noClock);
    add(missing.length
      ? { key: "setup.keys", area: AREA_SET, status: "fail", title: `${plural(missing.length, "service")} not connected`, detail: missing.join(". ") + ".", fix: w.addKeys }
      : { key: "setup.keys", area: AREA_SET, status: "ok", title: "Payments, email and SMS are all connected" });
    const good = s.marks?.stripe_webhook?.at, bad = s.marks?.stripe_webhook_bad?.at;
    const badAge = since(bad, now);
    const rejected = badAge != null && badAge < 24 * 60 * MIN && (!good || new Date(good).getTime() < now - 24 * 60 * MIN);
    if (setup.stripe !== "missing" && setup.stripeWebhook) add(rejected
      ? { key: "setup.stripe_webhook", area: AREA_SET, status: "warn", title: "Stripe's messages are being turned away",
          detail: `The last one was ${ago(badAge || 0)} ago and none has been accepted in the last day, so ID checks and some payments won't update.`,
          fix: w.webhookSecret }
      : { key: "setup.stripe_webhook", area: AREA_SET, status: "ok", title: good ? `Stripe's messages arrive (last ${ago(now - new Date(good).getTime())} ago)` : "No Stripe messages turned away" });
    // The Terms, every invoice and the footer print these. An invoice without the real legal name and ABN isn't a valid
    // tax invoice, and "[1300 XXX XXX]" on the scam warning tells people to call nobody.
    const placeholders = setup.business || [];
    add(placeholders.length
      ? { key: "setup.business", area: AREA_SET, status: "fail", title: "Business details still show placeholders",
          detail: `${placeholders.join(", ")} ${placeholders.length === 1 ? "still shows its" : "still show their"} placeholder in the Terms, invoices, emails and the footer.`,
          fix: w.business }
      : { key: "setup.business", area: AREA_SET, status: "ok", title: "Business details are filled in" });
    // A sender name is at most 11 characters, and since 1 July 2026 it must be on the ACMA's SMS Sender ID Register or
    // phones show "Unverified" (a scam signal, on the very messages that carry release codes).
    const sender = String(setup.smsSender || "");
    if (sender && /[A-Za-z]/.test(sender)) add(sender.length > 11 || !/^[A-Za-z0-9 ]+$/.test(sender)
      ? { key: "setup.sms_sender", area: AREA_SET, status: "warn", title: "The SMS sender name won't work",
          detail: `"${sender}" is ${sender.length} characters; a sender name can have at most 11 letters, numbers and spaces.`,
          fix: `Register a name of 11 characters or fewer (for example Tyrebiter) on the ACMA's SMS Sender ID Register through Twilio, then set it as ${w.smsFrom}, or send from a number.` }
      : { key: "setup.sms_sender", area: AREA_SET, status: "ok", title: `Texts come from "${sender}"`, detail: "Check it's on the ACMA's SMS Sender ID Register, or phones show \"Unverified\"." });
    // The website falls back to the clock's secret; the API has no fallback on the live site, so without its own
    // secret an email with an unsubscribe link can't be sent at all.
    add(setup.linkSecret
      ? { key: "setup.secrets", area: AREA_SET, status: "ok", title: "Email links have their own secret" }
      : cloud
        ? { key: "setup.secrets", area: AREA_SET, status: "fail", title: "Email links can't be signed", detail: "Without the link secret, emails that carry an unsubscribe or alert-settings link can't be sent.",
            fix: "Terraform makes it (link-secret in Secret Manager): run terraform apply in infra/ again, then deploy." }
        : { key: "setup.secrets", area: AREA_SET, status: "warn", title: "Email links are signed with the clock's secret", fix: "Add a separate LINK_SECRET (any long random text) in Vercel. Existing unsubscribe links will stop working, so do it before launch." });
    // Signing in through the API: Supabase limits sign-ins, codes and refreshes per address. With a secret key and IP
    // forwarding on, that's each member's own; with any other key every member counts as the API's one address, and a
    // busy evening turns people away. Our own sign-in (from the data move) keeps its limits itself, per person.
    if (setup.signIn) add(setup.signIn === "own"
      ? { key: "setup.signin", area: AREA_SET, status: "ok", title: "Members log in through our own sign-in", detail: "Passwords, second steps and sessions are kept in our own database, and logging in is limited per person." }
      : setup.signIn === "missing"
      ? { key: "setup.signin", area: AREA_SET, status: "fail", title: "Members can't sign in", detail: "The API has no sign-in service, so joining, signing in and resetting a password through it don't work.",
          fix: "Add Supabase's secret key (sb_secret_…) as supabase-secret-key in Secret Manager and supabase_url in terraform.tfvars (infra/README.md, step 4), then run terraform apply." }
      : setup.signIn === "shared"
        ? { key: "setup.signin", area: AREA_SET, status: "warn", title: "Every sign-in counts as one address", detail: "Supabase limits sign-ins per address. With this key they all come from the API's address, so at busy times members are turned away.",
            fix: "Put a secret key (sb_secret_…) in supabase-secret-key, then turn on Authentication → Rate Limits → Enable IP address forwarding in Supabase." }
        : { key: "setup.signin", area: AREA_SET, status: "ok", title: "Sign-ins count each member's own address", detail: "Check that Authentication → Rate Limits → Enable IP address forwarding is on in Supabase." });
  }

  // ---- Public holidays (business days: a sale's pay-by date, the 2 business days before a seller can say their buyer hasn't answered
  // and, in the agent model, a buyer's cooling-off period after an auction)
  // The table has to be topped up each year, and running out is silent: business days simply stop skipping
  // holidays, so a cooling-off period ends a day or two early and a sale could be made before the buyer's right to
  // cancel has run out. So it's a check, not a note in a document.
  const hol = s.holidays;
  if (hol) {
    const until = hol.until ? new Date(hol.until + "T00:00:00+10:00").getTime() : null;
    const daysLeft = until == null ? -1 : Math.round((until - now) / (24 * 60 * MIN));
    add(daysLeft < 0
      ? { key: "setup.holidays", area: AREA_SET, status: "fail", title: "No public holidays are listed",
          detail: market
            ? "The date a buyer pays the seller by, and the 2 business days before a seller can tell us their buyer hasn't answered, count business days. With nothing listed, both count public holidays as ordinary working days."
            : "Payment due dates and the cooling-off period after an auction count business days. With nothing listed, both count public holidays as ordinary working days, so a cooling-off period can end before the buyer's right to cancel does.",
          fix: "Add next year's dates to the public_holidays table, with the state each one applies in ('' means every state). Fair Work publishes them per state." }
      : daysLeft < 90
      ? { key: "setup.holidays", area: AREA_SET, status: "warn", title: `Public holidays run out in ${plural(daysLeft, "day")}`,
          detail: `The last one listed is ${hol.until}. After that, business days${market ? "" : " and cooling-off periods"} stop skipping holidays.`,
          fix: "Add next year's dates to the public_holidays table, with the state each one applies in. Fair Work publishes them per state." }
      : { key: "setup.holidays", area: AREA_SET, status: "ok", title: `Public holidays listed to ${hol.until}`,
          detail: !market && hol.states < 5 ? `Only ${plural(hol.states, "state")} has its own dates; the cooling-off period after an auction is counted in the buyer's state.` : undefined });
  }

  // ---- The money ledger (migration 71): every dollar posted twice. The clock checks it once a day (staff can, on Admin →
  // Money) and keeps what it found; nothing shows here until it has been checked once, so a clock that doesn't run the
  // check (the first website's) never warns about it.
  const ledger = s.marks?.ledger;
  if (ledger?.at) {
    const wrong = ledgerProblems(ledger.value || {});
    const age = now - new Date(ledger.at).getTime();
    add(wrong.length
      ? { key: "money.ledger", area: AREA_MONEY, status: "fail", title: "The money ledger doesn't add up", detail: wrong.join(" "),
          fix: "Open Admin → Money to see the books, and ask Claude about it. Something moved money without the ledger knowing." }
      : !(age <= 50 * 3600_000)
      ? { key: "money.ledger", area: AREA_MONEY, status: "warn", title: `The money ledger hasn't been checked for ${ago(age)}`,
          detail: "The clock checks it once a day, after 2 am.", fix: "Press Check now on Admin → Money. If the clock is running, look for its errors below." }
      : { key: "money.ledger", area: AREA_MONEY, status: "ok", title: "The money ledger adds up",
          detail: `Checked ${ago(age)} ago: every journal balances, every money row is posted, and each member's ledger is their balance.` });
  }

  // ---- Matching with Stripe (migration 72): the API's clock reads Stripe's own record every hour (staff can, on Admin →
  // Money), records a card payment whose webhook never came, posts Stripe's fees and payouts, and leaves the rest for a
  // person; nothing shows until it has run once (a Stripe key, and the API's clock).
  const matched = s.marks?.stripe;
  if (matched?.at) {
    const v = matched.value || {};
    const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const open = n("problems"), healed = n("healed");
    const age = now - new Date(matched.at).getTime();
    add(open
      ? { key: "money.stripe", area: AREA_MONEY, status: "fail", title: `${plural(open, "line")} from Stripe ${open === 1 ? "needs" : "need"} a person`,
          detail: "Each one says what it is: a card payment we haven't recorded or that doesn't match, a card refund, a dispute, or something else Stripe did that isn't in the books.",
          fix: "Open Admin → Money. Put each one right (on Stripe or here), then mark it dealt with and say how." }
      : !(age <= 3 * 3600_000)
      ? { key: "money.stripe", area: AREA_MONEY, status: "warn", title: `We haven't matched with Stripe for ${ago(age)}`,
          detail: "The clock matches with Stripe every hour.",
          fix: "Press Match with Stripe now on Admin → Money. If Stripe doesn't answer, check its key; if the clock is running, look for its errors below." }
      : healed
      ? { key: "money.stripe", area: AREA_MONEY, status: "warn", title: `Stripe's webhook missed ${plural(healed, "card payment")}`,
          detail: `We recorded ${healed === 1 ? "it" : "them"} from Stripe's own record when we matched ${ago(age)} ago, so nobody is out of pocket, but they waited up to an hour.`,
          fix: w.webhookSecret }
      : { key: "money.stripe", area: AREA_MONEY, status: "ok", title: "Stripe matches our books",
          detail: `Matched ${ago(age)} ago: every card payment Stripe took is recorded, and its fees and payouts are in the books.` });
  }

  // ---- Matching the bank statement (migration 73): staff upload the statement on Admin → Money; each line is matched to
  // a top-up, a cash-out or one of Stripe's payouts, or left for a person. Nothing shows until the first upload.
  const banked = s.marks?.bank;
  if (banked?.at) {
    const v = banked.value || {};
    const open = Math.max(0, Math.round(Number(v.problems) || 0));
    const age = now - new Date(banked.at).getTime();
    add(open
      ? { key: "money.bank", area: AREA_MONEY, status: "fail", title: `${plural(open, "line")} on the bank statement ${open === 1 ? "needs" : "need"} a person`,
          detail: "Each one says what it is: money in that names no top-up or doesn't fit one, a payment out we can't match to a cash-out, or something else the bank did.",
          fix: "Open Admin → Money. Put each one right (a top-up recorded on Balances, a word with the member), then mark it dealt with and say how." }
      : !(age <= 4 * 24 * 3600_000)
      ? { key: "money.bank", area: AREA_MONEY, status: "warn", title: `The bank statement hasn't been uploaded for ${ago(age)}`,
          detail: "PayID and bank top-ups wait for the statement, unless someone records them by hand on Balances.",
          fix: "Download the latest statement from internet banking as a CSV file and upload it on Admin → Money." }
      : { key: "money.bank", area: AREA_MONEY, status: "ok", title: "The bank statement matches our books",
          detail: `Uploaded ${ago(age)} ago: every line is matched to a top-up, a cash-out or one of Stripe's payouts, or dealt with.` });
  }

  // ---- The prices (migration 74): the clock writes a planned change into the settings just after midnight and checks the
  // settings hold the catalogue's prices (staff can, on Admin → Prices); nothing shows until it has run once.
  const priced = s.marks?.catalogue;
  if (priced?.at) {
    const wrong = pricesProblems(priced.value || {});
    const age = now - new Date(priced.at).getTime();
    add(wrong.length
      ? { key: "money.prices", area: AREA_MONEY, status: "fail", title: `${plural(wrong.length, "price")} changed outside Prices`,
          detail: wrong.slice(0, 3).join(" ") + (wrong.length > 3 ? ` And ${wrong.length - 3} more.` : ""),
          fix: "Members weren't told as the Terms promise. Open Admin → Prices and put the catalogue's prices back, then plan the change there." }
      : !(age <= 50 * 3600_000)
      ? { key: "money.prices", area: AREA_MONEY, status: "warn", title: `The prices haven't been checked for ${ago(age)}`,
          detail: "The clock checks them just after midnight, when it starts any planned change.", fix: "Press Check now on Admin → Prices. If the clock is running, look for its errors below." }
      : { key: "money.prices", area: AREA_MONEY, status: "ok", title: "Every price is what Prices says",
          detail: `Checked ${ago(age)} ago: members are charged the catalogue's prices, and every change was planned with its notice.` });
  }

  // ---- What's on show (migration 83): each night the clock checks that no live listing shows more than was paid for or
  // given, and no store is on show past what's been paid for; nothing shows until it has run once.
  const entitled = s.marks?.entitlements;
  if (entitled?.at) {
    const v = entitled.value || {};
    const count = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const listings = count("listings"), stores = count("stores");
    const shown = entitlementProblems(v).slice(0, 3), more = listings + stores - shown.length;
    const age = now - new Date(entitled.at).getTime();
    add(listings || stores
      ? { key: "money.entitlements", area: AREA_MONEY, status: "fail",
          title: `${[listings ? plural(listings, "listing") : "", stores ? plural(stores, "store") : ""].filter(Boolean).join(" and ")} on show beyond what was paid for or given`,
          detail: shown.join(" ") + (more > 0 ? ` And ${more} more.` : ""),
          fix: "Open each listing on Admin → Listings and give it what it shows (saying why), or put it back. For a store, check its payments on Admin → Stores." }
      : !(age <= 50 * 3600_000)
      ? { key: "money.entitlements", area: AREA_MONEY, status: "warn", title: `What's on show hasn't been checked for ${ago(age)}`,
          detail: "The clock checks every live listing and every store on show each night.", fix: "If the clock is running, look for its errors below." }
      : { key: "money.entitlements", area: AREA_MONEY, status: "ok", title: "Everything on show was paid for or given",
          detail: `Checked ${ago(age)} ago: every live listing's package and extras, and every store on show, has a payment or a free promotion behind it.` });
  }

  // ---- Month-end (migration 172): each night the clock looks for a month that's been over for a while and isn't closed,
  // and holds every closed month to the books as they are now (nothing we have can change one, so a difference is a fault).
  // Nothing shows until the first month's been closed.
  const books = s.marks?.month_end;
  if (books?.at && books.value?.used === true) {
    const v = books.value;
    const name = (m: unknown) => { const x = /^(\d{4})-(\d{2})$/.exec(String(m ?? "")); return x && MONTHS[Number(x[2]) - 1] ? `${MONTHS[Number(x[2]) - 1]} ${x[1]}` : "A month"; };
    const changed = Array.isArray(v.changed) ? v.changed : [];
    const days = Math.max(0, Math.round(Number(v.days) || 0));
    const age = now - new Date(books.at).getTime();
    add(changed.length
      ? { key: "money.month_end", area: AREA_MONEY, status: "fail", title: `${name(changed[0])} has changed since it was closed`,
          detail: `${changed.length > 1 ? `So have ${changed.length - 1} more. ` : ""}What's in the books now isn't what was closed, and what your accountant was given.`,
          fix: "Ask Claude about it. Nothing on the site can change a closed month, so something reached the books another way." }
      : !(age <= 50 * 3600_000)
      ? { key: "money.month_end", area: AREA_MONEY, status: "warn", title: `Month-end hasn't been checked for ${ago(age)}`,
          detail: "The clock checks the closed months each night.", fix: "If the clock is running, look for its errors below." }
      : v.open && days >= 15
      ? { key: "money.month_end", area: AREA_MONEY, status: "warn", title: `${name(v.open)} hasn't been closed`,
          detail: `It ended ${plural(days, "day")} ago.`, fix: "Open Admin → Month-end: it says what's left to do." }
      : { key: "money.month_end", area: AREA_MONEY, status: "ok", title: "Month-end is up to date",
          detail: `Checked ${ago(age)} ago: every closed month is as it was closed${v.open ? `, and ${name(v.open)} is next` : ""}.` });
  }

  // ---- AutoPay (migration 133): every five minutes the clock emails Wednesday's charges and takes Thursday's. One not
  // taken on time is a failure (its member was told what we'd charge), one too late to take a warning; nothing shows until
  // it has run once.
  const billed = s.marks?.autopay;
  if (billed?.at) {
    const v = billed.value || {};
    const count = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const overdue = count("overdue"), late = count("late"), on = count("on"), paid = count("paid"), failed = count("failed");
    const age = now - new Date(billed.at).getTime();
    add(overdue
      ? { key: "money.autopay", area: AREA_MONEY, status: "fail", title: `${plural(overdue, "AutoPay charge")} not taken on time`,
          detail: "Their members were emailed the day before with what we'd charge on Thursday from 9 am Brisbane, and it hasn't been taken.",
          fix: "If the clock is running, look for its errors below. A charge more than two days late is never taken, and its member is told again before the next one." }
      : late
      ? { key: "money.autopay", area: AREA_MONEY, status: "warn", title: `${plural(late, "AutoPay charge")} too late to take this week`,
          detail: "The clock wasn't running when they were due, so they weren't taken. Their members still owe it, and they're told again before next week's charge.",
          fix: "Look at the clock's last hour below to see when it stopped." }
      : !(age <= 30 * MIN)
      ? { key: "money.autopay", area: AREA_MONEY, status: "warn", title: `AutoPay hasn't run for ${ago(age)}`,
          detail: "The clock runs it every five minutes: the emails on Wednesday and the charges on Thursday.", fix: "If the clock is running, look for its errors below." }
      : { key: "money.autopay", area: AREA_MONEY, status: "ok", title: "AutoPay is up to date",
          detail: `${plural(on, "member")} with it on. In the last week, ${plural(paid, "charge")} paid and ${plural(failed, "charge")} didn't go through.` });
  }

  // ---- Card payments Stripe never told us the end of (migration 176): asked about each minute. Shown once there's been one.
  const waits = s.marks?.payment_waits;
  if (waits?.at) {
    const open = Math.max(0, Math.round(Number(waits.value?.open) || 0));
    const oldest = Math.max(0, Math.round(Number(waits.value?.oldest) || 0)) * 1000;
    add(open && oldest > 15 * MIN
      ? { key: "money.payment_waits", area: AREA_MONEY, status: oldest > 60 * MIN ? "fail" : "warn", title: `${plural(open, "card payment")} we don't know the end of, the oldest for ${ago(oldest)}`,
          detail: "Stripe didn't answer when they were made. Whoever made them was told we'd let them know within a few minutes whether their card was charged.",
          fix: "We ask Stripe again by ourselves. If Stripe's answering and they're still here, look each one up on Stripe's own site by the member's email.", value: open }
      : { key: "money.payment_waits", area: AREA_MONEY, status: "ok", title: "Every card payment's accounted for",
          detail: open ? `${plural(open, "payment")} Stripe didn't answer about ${open === 1 ? "is" : "are"} being checked with them now.` : "None are waiting for Stripe to say how they went.", value: open });
  }

  // ---- Sellers' appointment form (Queensland Form 9): Part 2 prints our motor dealer licence number and its expiry.
  // Without them no seller can sign (and nothing can be listed); an expired licence means we can't act at all.
  const f9 = s.form9;
  if (f9) {
    const exp = /^\d{4}-\d{2}-\d{2}$/.test(f9.expiry) ? new Date(f9.expiry + "T23:59:59+10:00").getTime() : null;
    const days = exp == null ? null : Math.floor((exp - now) / (24 * 60 * MIN));
    add(!f9.no.trim() || days == null
      ? { key: "setup.form9", area: AREA_SET, status: setup.production ? "fail" : "warn", title: "Sellers can't sign their appointment yet",
          detail: "Queensland's appointment form (Form 9) prints our motor dealer licence number and its expiry date, and they aren't set. Until they are, sellers can't sign and nothing can be listed.",
          fix: "Add them in Admin → Settings, under Sellers' appointment form." }
      : days < 0
      ? { key: "setup.form9", area: AREA_SET, status: "fail", title: "Our motor dealer licence has expired",
          detail: `The expiry date in Settings is ${f9.expiry}. We can't take appointments or sell for anyone without a current licence.`,
          fix: "Renew the licence with the Office of Fair Trading, then update the expiry date in Admin → Settings." }
      : days <= 60
      ? { key: "setup.form9", area: AREA_SET, status: "warn", title: `Our motor dealer licence expires in ${plural(days, "day")}`,
          detail: `The expiry date in Settings is ${f9.expiry}, and every new seller's appointment form prints it.`,
          fix: "Renew it with the Office of Fair Trading, then update the expiry date in Admin → Settings." }
      : { key: "setup.form9", area: AREA_SET, status: "ok", title: "Sellers' appointment forms carry our licence details" });
  }

  // ---- Nightly jobs (each one is due at a Brisbane time and records the day it ran)
  const AREA_JOBS = "Background jobs";
  const JOBS: [string, string, number, number][] = [["metrics_backfill", "Overnight numbers", 0, 20], ["seo_audit", "SEO audit", 3, 10], ["insights", "Morning insights", 6, 30]];
  const lateJobs = JOBS.filter(([k, , h, m]) => (s.jobs?.[k] || "") !== clock.day && clock.hour * 60 + clock.minute >= (h + 2) * 60 + m);
  add(lateJobs.length
    ? { key: "jobs.daily", area: AREA_JOBS, status: "warn", title: `${lateJobs.map(([, n]) => n).join(", ")} didn't run today`,
        detail: "They run from the clock after their time each night; if the clock is fine, one of them is failing.", fix: "Look for clock errors below, or press the job's button on Insights or SEO." }
    : { key: "jobs.daily", area: AREA_JOBS, status: "ok", title: "Last night's jobs all ran" });

  // ---- The automatic checks (migration 98): the API's clock says how they're going every minute; nothing shows until
  // it has said once. Off (no key, or switched off), stopped, falling behind, or failing, our team is told.
  const screened = s.marks?.screening;
  if (screened?.at) {
    const v = screened.value || {};
    const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const age = now - new Date(screened.at).getTime();
    const oldest = n("oldest"), failed = n("failed");
    add(v.ready !== true
      ? { key: "jobs.screening", area: AREA_JOBS, status: "warn", title: "The automatic checks are off",
          detail: "Claude isn't looking over new listings, photos, questions and answers, so only what members report comes to the queue.",
          fix: `Set ${w.askKey}, or switch the checks back on (the screening setting).` }
      : !(age <= 15 * MIN)
      ? { key: "jobs.screening", area: AREA_JOBS, status: "warn", title: `The automatic checks haven't run for ${ago(age)}`,
          detail: "The clock runs them every minute.", fix: "If the clock is running, look for its errors below." }
      : oldest > 3600
      ? { key: "jobs.screening", area: AREA_JOBS, status: "warn", title: `The automatic checks are behind: ${plural(n("waiting"), "listing or question", "listings or questions")} waiting`,
          detail: `The oldest has waited ${ago(oldest * 1000)}. New listings, photos and questions go unchecked until they catch up.`,
          fix: "Look for the clock's errors below. If Claude is answering slowly, they catch up by themselves." }
      : failed
      ? { key: "jobs.screening", area: AREA_JOBS, status: "warn", title: `Claude couldn't do ${plural(failed, "check")}`,
          detail: "Each is in the queue for one of us to look at instead.",
          fix: "Open them from Admin → Queue, under Automatic checks: say it looks fine, or check it again. If many fail, look at the clock's errors below." }
      : { key: "jobs.screening", area: AREA_JOBS, status: "ok", title: "Claude is checking new listings, photos and questions",
          detail: `${plural(n("checked"), "check")} in the last day, ${n("flagged").toLocaleString("en-AU")} flagged for the team.` });
  }

  // ---- Background checks on vehicles (migrations 157 and 159): the API's clock says every minute whether a supplier's
  // connected, why they're off (what they cost us isn't filled in, or a price doesn't cover it) and what's waiting; nothing
  // shows until it has said once.
  const looked = s.marks?.background;
  if (looked?.at) {
    const v = looked.value || {};
    const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const age = now - new Date(looked.at).getTime();
    const oldest = n("oldest"), failed = n("failed");
    const said = typeof v.problem === "string" && v.problem ? ` The last one said: “${scrub(v.problem, 160)}”.` : "";
    add(v.ready !== true
      ? { key: "jobs.background", area: AREA_JOBS, status: "warn", title: "Background checks on vehicles are off",
          detail: "No supplier is connected, so listings don't say whether a vehicle is recorded as stolen or written off, or has money owing.",
          fix: "Choose a supplier and connect it (infra/README.md, step 21)." }
      : v.off === true
      ? { key: "jobs.background", area: AREA_JOBS, status: "warn", title: "Background checks on vehicles are switched off",
          detail: "A supplier is connected, but our team turned the checks off.", fix: "Switch them back on in Admin → Vehicle checks." }
      : notCovered(v.why_off)
      ? { key: "jobs.background", area: AREA_JOBS, status: "warn", title: "Background checks on vehicles are off", ...notCovered(v.why_off)! }
      : !(age <= 15 * MIN)
      ? { key: "jobs.background", area: AREA_JOBS, status: "warn", title: `Background checks haven't run for ${ago(age)}`,
          detail: "The clock runs them every minute.", fix: "If the clock is running, look for its errors below." }
      : oldest > 3600
      ? { key: "jobs.background", area: AREA_JOBS, status: "warn", title: `Background checks are behind: ${plural(n("waiting"), "vehicle")} waiting`,
          detail: `The oldest has waited ${ago(oldest * 1000)}.${said}`, fix: "They catch up by themselves once the supplier answers. If it goes on, look at the supplier's own status page." }
      : failed
      ? { key: "jobs.background", area: AREA_JOBS, status: "warn", title: `${plural(failed, "background check")} couldn't be done`,
          detail: `Each was tried 5 times in the last day, so its listing says the records couldn't be read.${said}`,
          fix: "Check the supplier's own status page and its key, then check each one again from its listing's staff page." }
      : { key: "jobs.background", area: AREA_JOBS, status: "ok", title: "Background checks on vehicles are running",
          detail: `${plural(n("done"), "check")} in the last day${v.owing === true ? "" : ", without money owing: the supplier isn't set up for it"}.` });
  }

  // ---- Vehicle history reports (migration 160): bought ones, read as they're paid for. Off without a supplier is said
  // above already, so this shows once there's one, or once somebody has bought one.
  const sold = s.marks?.vehicle_reports;
  if (sold?.at && (sold.value?.ready === true || Number(sold.value?.waiting) > 0)) {
    const v = sold.value || {};
    const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const age = now - new Date(sold.at).getTime();
    const oldest = n("oldest"), failed = n("failed");
    const said = typeof v.problem === "string" && v.problem ? ` The last one said: “${scrub(v.problem, 160)}”.` : "";
    add(!(age <= 15 * MIN)
      ? { key: "jobs.reports", area: AREA_JOBS, status: "warn", title: `History reports haven't run for ${ago(age)}`,
          detail: "The clock looks for paid ones every minute.", fix: "If the clock is running, look for its errors below." }
      : oldest > 900
      ? { key: "jobs.reports", area: AREA_JOBS, status: "fail", title: `${plural(n("waiting"), "history report")} paid for and not delivered`,
          detail: `The oldest has waited ${ago(oldest * 1000)}. Each is given back by itself after 5 tries.${said}`, fix: "Check the supplier's own status page and its key." }
      : v.ready !== true || notCovered(v.why_off) || (v.why_off as { why?: unknown } | null)?.why === "team"
      ? { key: "jobs.reports", area: AREA_JOBS, status: "warn", title: "History reports are off",
          ...(notCovered(v.why_off) ?? { detail: v.ready !== true ? "No supplier is connected, so nobody can buy one." : "Our team turned them off, so nobody can buy one.", fix: v.ready !== true ? "Connect one (infra/README.md, step 21)." : "Switch them back on in Admin → Vehicle checks." }) }
      : failed
      ? { key: "jobs.reports", area: AREA_JOBS, status: "warn", title: `${plural(failed, "history report")} couldn't be done`,
          detail: `Each was tried 5 times in the last day, and its buyer has their money back.${said}`, fix: "Check the supplier's own status page and its key." }
      : { key: "jobs.reports", area: AREA_JOBS, status: "ok", title: "History reports are being delivered",
          detail: `${plural(n("done"), "report")} in the last day.` });
  }

  // ---- Value my car by number plate (migration 161): shown once a valuer's connected (by make and model it needs nobody).
  // Its money for the month being spent isn't a problem: that's what the most to spend is for.
  const valuer = s.marks?.car_valuer;
  if (valuer?.at && valuer.value?.ready === true) {
    const v = valuer.value;
    const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const failed = n("failed"), done = n("done");
    const said = typeof v.problem === "string" && v.problem ? ` The last one said: “${scrub(v.problem, 160)}”.` : "";
    add(v.why_off === "costs" || v.why_off === "budget"
      ? { key: "jobs.valuer", area: AREA_JOBS, status: "warn", title: "Number plates can't be valued yet",
          detail: v.why_off === "costs" ? "A valuer is connected, but what each one costs us isn't filled in." : "A valuer is connected, but the most to spend on it in a month isn't filled in.",
          fix: "Fill it in on Admin → Vehicle checks." }
      : failed && failed >= done
      ? { key: "jobs.valuer", area: AREA_JOBS, status: "warn", title: `${plural(failed, "number plate")} couldn't be valued`,
          detail: `${done ? done.toLocaleString("en-AU") : "None"} could be, in the last day.${said}`, fix: "Check the valuer's own status page and its key." }
      : { key: "jobs.valuer", area: AREA_JOBS, status: "ok",
          title: v.why_off === "spent" ? "This month's money for valuing number plates is spent" : v.why_off === "team" || v.why_off === "page" ? "Valuing number plates is switched off" : "Number plates can be valued",
          detail: `${plural(done, "number plate")} in the last day.${v.why_off === "spent" ? " It's back on the 1st, and by make and model it carries on." : ""}` });
  }

  // ---- Couriers (migration 162): shown once a courier company's connected, while one's only practising on a site that takes real
  // money (it sends nobody, so none is booked), or while a booking someone's paid for waits for one.
  const couriers = s.marks?.courier;
  const practising = couriers?.value?.ready !== true && (couriers?.value?.why_off as { why?: unknown } | null)?.why === "practice";
  if (couriers?.at && (couriers.value?.ready === true || practising || Number(couriers.value?.waiting) > 0)) {
    const v = couriers.value || {};
    const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
    const age = now - new Date(couriers.at).getTime();
    const oldest = n("oldest"), failed = n("failed"), done = n("done"), late = n("late");
    const why = (v.why_off as { why?: unknown } | null)?.why;
    const said = typeof v.problem === "string" && v.problem ? ` The last one said: “${scrub(v.problem, 160)}”.` : "";
    const look = "Check the courier company's own status page, our credit account with it, and its key.";
    add(!(age <= 15 * MIN)
      ? { key: "jobs.courier", area: AREA_JOBS, status: "warn", title: `Courier bookings haven't run for ${ago(age)}`,
          detail: "The clock looks at them every minute.", fix: "If the clock is running, look for its errors below." }
      : practising && !n("waiting")
      ? { key: "jobs.courier", area: AREA_JOBS, status: "warn", title: "Couriers are off: the courier company's in its practice mode",
          detail: "It sends nobody, so none is booked while members pay with real money.", fix: "Take it out of its practice mode once you've tried it (infra/README.md, step 26)." }
      : v.ready !== true || oldest > 900
      ? { key: "jobs.courier", area: AREA_JOBS, status: "fail", title: `${plural(n("waiting"), "courier")} paid for and not booked`,
          detail: practising ? "The courier company's in its practice mode, which sends nobody. Each is given back by itself after a day."
            : v.ready !== true ? "No courier company is connected any more. Each is given back by itself after a day." : `The oldest has waited ${ago(oldest * 1000)}. Each is given back by itself after 5 tries.${said}`,
          fix: practising ? "Take it out of its practice mode (infra/README.md, step 26)." : v.ready !== true ? "Connect one (infra/README.md, step 26)." : look }
      : why === "team" || why === "price"
      ? { key: "jobs.courier", area: AREA_JOBS, status: "warn", title: "Couriers can't be booked",
          detail: why === "team" ? "Our team turned them off." : "What goes on top of the courier's price isn't filled in, or is too little to cover a card payment.", fix: "Put it right on Admin → Couriers." }
      : failed && failed >= done
      ? { key: "jobs.courier", area: AREA_JOBS, status: "warn", title: `${plural(failed, "courier")} couldn't be booked`,
          detail: `${done ? done.toLocaleString("en-AU") : "None"} could be, in the last day. Whoever paid has their money back.${said}`, fix: look }
      : late
      ? { key: "jobs.courier", area: AREA_JOBS, status: "warn", title: `${plural(late, "courier booking")} not looked at for 3 hours`,
          detail: "Each is asked about every hour or two once it's due to be picked up, so its sender and its buyer can be told where it is.", fix: "It catches up by itself once the courier company answers. If it goes on, look at its status page." }
      : { key: "jobs.courier", area: AREA_JOBS, status: "ok", title: "Couriers are being booked", detail: `${plural(done, "booking")} in the last day.` });
  }

  // ---- Our own map (build 16, migration 166), drawn on businesses' pages and listings: shown once there's somewhere to keep
  // one. Without it their addresses and directions still show, so nobody's paged.
  const atlas = s.marks?.maps;
  if (atlas?.at) {
    const v = atlas.value || {};
    const age = now - new Date(atlas.at).getTime();
    const day = typeof v.day === "string" && /^20\d\d-\d\d-\d\d$/.test(v.day) ? v.day : null;
    const old = day ? now - Date.parse(`${day}T00:00:00Z`) : NaN;
    const from = day ? ` of ${Number(day.slice(8))} ${MAP_MONTHS[Number(day.slice(5, 7)) - 1] ?? ""} ${day.slice(0, 4)}` : "";
    const said = typeof v.problem === "string" && v.problem ? ` It said: “${scrub(v.problem, 160)}”.` : "";
    const again = "Run the workflow “Map data” on GitHub, which makes a new map and puts it in place (infra/README.md, step 27).";
    add(!(age <= 120 * MIN)
      ? { key: "jobs.maps", area: AREA_JOBS, status: "warn", title: `The map hasn't been looked at for ${ago(age)}`,
          detail: "The clock looks every 15 minutes.", fix: "If the clock is running, look for its errors below, and check the API still has the map's bucket (infra/README.md, step 27)." }
      : v.ready !== true
      ? { key: "jobs.maps", area: AREA_JOBS, status: "warn", title: "Businesses' maps can't be drawn",
          detail: `Their addresses and directions still show.${said}`, fix: again }
      : said
      ? { key: "jobs.maps", area: AREA_JOBS, status: "warn", title: "The newest map can't be opened",
          detail: `The one before it, from OpenStreetMap's data${from}, is still drawn.${said}`, fix: again }
      : old > 400 * 24 * 60 * MIN
      ? { key: "jobs.maps", area: AREA_JOBS, status: "warn", title: "The map's over a year old",
          detail: `It's from OpenStreetMap's data${from}, so new streets are missing.`, fix: again }
      : { key: "jobs.maps", area: AREA_JOBS, status: "ok", title: "Businesses' maps are being drawn", detail: `From OpenStreetMap's data${from}.` });
  }

  // ---- Publishers' articles (migration 168): shown while we read any of their feeds, each once an hour. One that hasn't come
  // through for six hours says whose it is and why.
  const feeds = s.marks?.article_feeds;
  if (feeds?.at && Number(feeds.value?.running) > 0) {
    const v = feeds.value || {};
    const age = now - new Date(feeds.at).getTime();
    const waiting = Math.max(0, Math.round(Number(v.waiting) || 0));
    const failing = (Array.isArray(v.failing) ? v.failing : []).flatMap((f: { name?: unknown; problem?: unknown } | null) =>
      typeof f?.name === "string" && f.name ? [{ name: scrub(f.name, 60), problem: typeof f.problem === "string" ? scrub(f.problem, 160) : "" }] : []);
    add(!(age <= 180 * MIN)
      ? { key: "jobs.feeds", area: AREA_JOBS, status: "warn", title: `Publishers' articles haven't been read for ${ago(age)}`,
          detail: "Each feed is read every hour.", fix: "If the clock is running, look for its errors below." }
      : failing.length
      ? { key: "jobs.feeds", area: AREA_JOBS, status: "warn",
          title: failing.length === 1 ? `Articles from ${failing[0].name} aren't coming through` : `Articles from ${failing.length} publishers aren't coming through`,
          detail: failing.slice(0, 3).map((f) => (f.problem ? `${f.name}: ${f.problem}` : `${f.name}.`)).join(" "), fix: "Ring them, or turn theirs off on Admin → Articles." }
      : { key: "jobs.feeds", area: AREA_JOBS, status: "ok", title: "Publishers' articles are coming through",
          detail: waiting ? `${plural(waiting, "article")} waiting for one of you to read and put up.` : "None are waiting for one of you." });
  }

  // ---- New cars' versions and prices (migration 168), from whoever gives them to us: read each day, and gone from the showroom
  // once they're a week old. Shown until a month after the last time they came.
  const newCars = s.marks?.new_cars;
  if (newCars?.at) {
    const v = newCars.value || {};
    const age = now - new Date(newCars.at).getTime();
    const source = typeof v.source === "string" && v.source ? scrub(v.source, 60) : "whoever sends them";
    if (age <= 30 * 24 * 60 * MIN) add(age > 48 * 60 * MIN
      ? { key: "jobs.new_cars", area: AREA_JOBS, status: "warn", title: `New cars' prices haven't been updated for ${ago(age)}`,
          detail: "A price a week old comes off the New Car Showroom by itself. What businesses list here still shows.", fix: `Check with ${source}, and our key with them.` }
      : { key: "jobs.new_cars", area: AREA_JOBS, status: "ok", title: "New cars' prices are up to date", detail: `${plural(Math.max(0, Math.round(Number(v.models) || 0)), "model")} from ${source}.` });
  }

  // ---- The companies we ask things of (migration 176; src/lib/outside.ts): one that isn't answering is left alone, so nothing else
  // waits on it, and tried again by itself. It can be us (a key, an account), so somebody's told once it's gone on for half an
  // hour, when it stops something members do. Shown once any of them ever has.
  const away = s.marks?.outside;
  if (away?.at) {
    const AREA_OUT = "Other companies";
    const gone = (Array.isArray(away.value?.down) ? away.value.down : []).flatMap((x: { company?: unknown; from?: unknown; why?: unknown } | null) => {
      const c = OUTSIDE.find((o) => o.key === x?.company);
      return c ? [{ c, ms: Math.max(0, now - new Date(String(x?.from)).getTime()) || 0, why: typeof x?.why === "string" ? scrub(x.why, 160) : "" }] : [];
    });
    add(gone.length
      ? { key: "outside.companies", area: AREA_OUT, status: gone.some((x) => x.c.members && x.ms > 30 * MIN) ? "fail" : "warn",
          title: gone.length === 1 ? `${gone[0].c.name} isn't answering` : `${gone.length} companies we use aren't answering`,
          detail: gone.slice(0, 4).map((x) => `${x.c.name}, for ${ago(x.ms)}${x.why ? ` (${x.why})` : ""}. What stops: ${x.c.stops}.`).join(" "),
          fix: "We've stopped asking, so nothing else waits on it, and look every minute for it to come back. Check its own status page. If it says it's fine, it's us: check our account with it, and its key.", value: gone.length }
      : { key: "outside.companies", area: AREA_OUT, status: "ok", title: "Every company we use is answering", value: 0 });
  }

  // ---- On call (migration 101): each Site health run says who's on call (oncall_tick()); nothing shows until the rota
  // has been used. Nobody on call means everyone on the team is texted, and someone without a checked mobile only emailed.
  const rota = s.marks?.oncall;
  if (rota?.at && rota.value?.used === true) {
    const AREA_ONCALL = "On call";
    const v = rota.value;
    add(v.primary !== true
      ? { key: "oncall.cover", area: AREA_ONCALL, status: "warn", title: "Nobody's on call right now",
          detail: "If something breaks, everyone on the team is texted instead.", fix: "Add someone to the rota in Admin → On call." }
      : v.texts !== true
      ? { key: "oncall.cover", area: AREA_ONCALL, status: "warn", title: "The person on call can't get texts",
          detail: "Their mobile isn't checked, so a problem only reaches them by email.",
          fix: "They check their mobile in My Tyrebiter, or someone else goes on call in Admin → On call." }
      : v.backup === true
      ? { key: "oncall.cover", area: AREA_ONCALL, status: "ok", title: "Someone's on call, with a backup" }
      : { key: "oncall.cover", area: AREA_ONCALL, status: "ok", title: "Someone's on call",
          detail: "There's no backup, so if they don't say they're on it, it goes to everyone on the team." });
  }

  // ---- The status page kept apart from the site (status.<domain>; docs/legal-basis.md section 56): the API's clock says
  // every minute how keeping it up to date went ('status_site', or 'status_site_error' when it couldn't); nothing shows
  // until it has said once. A quarter of an hour without it and the page tells members Tyrebiter may not be working, so
  // that's a failure (someone on call is texted); a notice put up from GitHub that's still up once all's well, a warning.
  const apart = s.marks?.status_site, apartFailed = s.marks?.status_site_error;
  const keptAt = apart?.at ? new Date(apart.at).getTime() : NaN;
  const failedAt = apartFailed?.at ? new Date(apartFailed.at).getTime() : NaN;
  if (!Number.isNaN(keptAt) || !Number.isNaN(failedAt)) {
    const AREA_APART = "On call";
    const v = apart?.value || {};
    const url = typeof v.url === "string" && v.url ? v.url : typeof apartFailed?.value?.url === "string" ? apartFailed.value.url : "";
    const name = url ? statusHost(url) : "The status page kept apart from the site";
    const failing = !Number.isNaN(failedAt) && !(failedAt <= keptAt);
    const age = now - keptAt;
    const stale = STATUS_SITE_TIMES.staleMinutes * MIN;
    const said = typeof apartFailed?.value?.error === "string" && apartFailed.value.error ? `The last try said: “${scrub(apartFailed.value.error, 240)}”.` : "";
    add(!failing && v.ready === false
      ? { key: "oncall.status_site", area: AREA_APART, status: "warn", title: "The status page isn't kept apart from the site yet",
          detail: "Members can only see it on the site itself, so they can't when Tyrebiter is down.",
          fix: "Set it up (infra/README.md, step 13), then point its address at it." }
      : failing && !(age <= stale)
      ? { key: "oncall.status_site", area: AREA_APART, status: "fail", title: Number.isNaN(keptAt) ? `${name} can't be updated` : `${name} hasn't been updated for ${ago(age)}`,
          detail: said ? `So it tells members Tyrebiter may not be working properly. ${said}` : "So it tells members Tyrebiter may not be working properly.",
          fix: "The API's service account needs to be able to write to the status page's bucket (Terraform gives it that): look at the API's logs for the status page." }
      : failing
      ? { key: "oncall.status_site", area: AREA_APART, status: "warn", title: `${name} couldn't be updated just now`,
          detail: said ? `${said} The clock tries again every minute.` : "The clock tries again every minute." }
      : !(age <= stale)
      ? { key: "oncall.status_site", area: AREA_APART, status: "warn", title: `${name} hasn't been updated for ${ago(age)}`,
          detail: "The clock updates it every minute, so members are being told Tyrebiter may not be working properly.",
          fix: "If the clock is running, look for its errors below." }
      : typeof v.notice === "string" && v.notice
      ? { key: "oncall.status_site", area: AREA_APART, status: "warn", title: `A notice is still up on ${name}`,
          detail: `“${v.notice}”, put up from GitHub while the site couldn't be used.`, fix: "Once everything's working again, take it down in Admin → Site status." }
      : { key: "oncall.status_site", area: AREA_APART, status: "ok", title: `${name} is up to date`,
          detail: "Members can see what's happening there even when the site is down." });
  }

  // ---- The outside watchers (docs/legal-basis.md sections 57 and 133): GitHub's looks at the site every 5 minutes at best, and Cloudflare's
  // every minute, each checking in as it does (the mark 'watcher', watch_check_in(); what each said last is its 'seen'). When nothing inside can
  // text anyone, they text whoever's on call themselves. Nothing shows until one has checked in, unless the live API is waiting for it. The
  // website failing from outside while the API answers is a failure here, so On call pages about it (they leave that to us): Cloudflare's says so
  // while it's looking. One of them having stopped, or having nothing to text with or nobody to text, is a warning.
  const watcher = s.marks?.watcher;
  const watchedAt = watcher?.at ? new Date(watcher.at).getTime() : NaN;
  if (!Number.isNaN(watchedAt)) {
    const v = watcher?.value || {};
    const age = now - watchedAt;
    const people = typeof v.people === "number" && Number.isFinite(v.people) ? v.people : 0;
    const seen: Record<string, { at?: string; key?: boolean; down?: number; met?: boolean | null }> = v.seen && typeof v.seen === "object" && !Array.isArray(v.seen)
      ? v.seen as Record<string, { at?: string; key?: boolean; down?: number; met?: boolean | null }> : { github: { at: watcher?.at, key: v.key === true, down: Array.isArray(v.failing) && v.failing.includes("web") ? 1 : 0 } };
    const look = (who: string) => {
      const x = seen[who], at = typeof x?.at === "string" ? new Date(x.at).getTime() : NaN;
      return Number.isNaN(at) ? null : { age: now - at, key: x!.key === true, down: typeof x!.down === "number" ? x!.down : 0, met: x!.met !== false };
    };
    const hub = look("github"), minute = look("cloudflare");
    const hubOn = hub !== null && hub.age <= WATCH_LIMITS.silent * MIN, minuteOn = minute !== null && minute.age <= WATCH_MINUTE.silent * MIN;
    const looking = minute !== null && minute.age <= WATCH_MINUTE.fresh * MIN;
    const failing = looking ? minute.down >= 2 : hub !== null && hub.age <= WATCH_LIMITS.fresh * MIN && hub.down >= 1;
    const watch = (status: Status, title: string, detail: string, fix?: string) => add({ key: "oncall.watcher", area: "On call", status, title, detail, ...(fix ? { fix } : {}) });
    if (!hubOn && !minuteOn)
      watch("warn", `Nothing has watched the site from outside for ${ago(age)}`,
        minute ? "Cloudflare's looks every minute and GitHub's every 5, and each checks in here as it does, so they've both stopped, or they can't get in."
          : "GitHub checks it every 5 minutes and checks in here each time, so it has stopped, or it can't get in.",
        "In GitHub: Actions → Watch from outside. If it's switched off, switch it on (GitHub switches off scheduled jobs in a public repository after 60 days without changes). If its runs fail, their logs say why.");
    else if (failing)
      watch("fail", "The website can't be reached from outside",
        `${looking ? "Cloudflare" : "GitHub"} couldn't load it through Fastly, though the API answered.`,
        "Look at the website's service in Cloud Run (tyrebiter-web), and at Fastly's status for it.");
    else if (!(hubOn && hub.key) && !(minuteOn && minute.key))
      watch("warn", "The outside watcher can't text anyone",
        `${hub?.key ? "Cloudflare's has no Twilio key, and GitHub's has stopped" : "The Twilio key isn't in GitHub's secrets"}, so if the whole site goes down, nobody is texted.`, "Add it (infra/README.md, step 14).");
    else if (!(people > 0))
      watch("warn", "The outside watcher has nobody to text", "Nobody on the team has a checked mobile.", "Check your mobile in My Tyrebiter, then go on call in Admin → On call.");
    else if (minute && !minuteOn)
      watch("warn", `Cloudflare's watcher hasn't looked for ${ago(minute.age)}`, "GitHub's is still watching, every 5 minutes at best, so a text about the whole site being down would take longer to come.",
        "In Cloudflare: Workers → tyrebiter-watcher, whose logs say why. Or put it up again: in GitHub, Actions → Watcher at Cloudflare (infra/README.md, step 31).");
    else if (minute && !minute.key)
      watch("warn", "Cloudflare's watcher can't text anyone", "It has no Twilio key of its own, so GitHub's does the texting, which takes longer.", "Add it (infra/README.md, step 31).");
    else if (minute && !hubOn)
      watch("warn", hub ? `GitHub's watcher hasn't run for ${ago(hub.age)}` : "GitHub's watcher hasn't checked in yet",
        "Cloudflare's is still watching, every minute. GitHub's keeps the record of what happened, and does the texting if Cloudflare's stops.",
        "In GitHub: Actions → Watch from outside. If it's switched off, switch it on (GitHub switches off scheduled jobs in a public repository after 60 days without changes). If its runs fail, their logs say why.");
    else if (minute && !hub!.met)
      watch("warn", "The two watchers outside can't find each other", "GitHub's doesn't know where Cloudflare's is, so if the whole site went down they'd each text, and neither would know who's on it.",
        "Put its address in the repository's Actions variable WATCH_WORKER (infra/README.md, step 31).");
    else if (minute)
      watch("ok", "The site's watched from outside, every minute",
        `Cloudflare last checked ${ago(minute.age)} ago, and GitHub, its backup, ${ago(hub!.age)} ago. If nothing inside the site can text anyone, they text whoever's on call.`);
    else
      watch("ok", "GitHub watches the site from outside", `It last checked ${ago(age)} ago. If nothing inside the site can text anyone, it texts whoever's on call.`);
  } else if (setup.watch === true && setup.production) {
    add({ key: "oncall.watcher", area: "On call", status: "warn", title: "Nothing's watching the site from outside yet",
      detail: "If the whole site goes down, nothing inside it can text anyone.", fix: "Switch on GitHub's watcher (infra/README.md, step 14)." });
  }

  // ---- Replying to say you're on it (migration 103; docs/legal-basis.md section 58): on-call texts come from a number
  // of their own, so whoever's texted can reply with the problem's code (Twilio hands each reply to the API, which checks
  // its signature: the mark 'oncall_reply'). Only the API knows (setup.replies); nothing shows until the rota has been
  // used, or on the live site. Texts that can't be replied to, or a reply turned away in the last day with none getting
  // through since (Twilio's signature didn't match), a warning.
  if (typeof setup.replies === "boolean" && ((rota?.at && rota.value?.used === true) || setup.production)) {
    const AREA_REPLY = "On call";
    const v = s.marks?.oncall_reply?.value || {};
    const last = typeof v.last === "string" ? new Date(v.last).getTime() : NaN;
    const refused = typeof v.refused === "string" ? new Date(v.refused).getTime() : NaN;
    add(!setup.replies
      ? { key: "oncall.replies", area: AREA_REPLY, status: "warn", title: "Whoever's texted can't reply to say they're on it",
          detail: "On-call texts don't come from a number of their own, so they have to open On call and press “I'm on it”.",
          fix: "Give on-call texts a number (infra/README.md, step 15)." }
      : !Number.isNaN(refused) && now - refused <= 24 * 60 * MIN && !(last > refused)
      ? { key: "oncall.replies", area: AREA_REPLY, status: "warn", title: "Replies to on-call texts are being turned away",
          detail: "A reply came in, but Twilio's signature didn't match, so it wasn't read.",
          fix: `Check that the Twilio auth token in Secret Manager (twilio-auth-token) is the account's current one, and that the on-call number's incoming messages go to ${setup.siteUrl}/api/oncall/reply (infra/README.md, step 15).` }
      : { key: "oncall.replies", area: AREA_REPLY, status: "ok", title: "Whoever's texted can reply to say they're on it",
          detail: Number.isNaN(last) ? "Nobody has replied yet: text TEST to the on-call number to try it." : `The last reply came in ${ago(now - last)} ago.` });
  }

  return out;
}

export const RANK: Record<Status, number> = { fail: 0, warn: 1, ok: 2, off: 3 };

/** What doesn't add up in the money ledger's check (ledger_check()), a sentence each; none when it all does. Admin →
 *  Money says the same. */
export function ledgerProblems(v: Record<string, unknown>): string[] {
  const n = (k: string) => Math.max(0, Math.round(Number(v[k]) || 0));
  const out: string[] = [];
  const unbalanced = n("unbalanced"), unposted = n("unposted"), members = n("members_off");
  if (unbalanced) out.push(`${plural(unbalanced, "journal")} ${unbalanced === 1 ? "doesn't" : "don't"} balance.`);
  else if (Number(v.total)) out.push("The books don't add up to nothing.");
  if (unposted) out.push(`${plural(unposted, "money row")} ${unposted === 1 ? "isn't" : "aren't"} posted.`);
  if (members) out.push(members === 1 ? "1 member's ledger isn't their balance." : `${plural(members, "member")}' ledgers aren't their balance.`);
  return out;
}

/** The prices the settings hold that aren't the catalogue's (catalogue_check(), kept by the clock), a sentence each:
 *  "Highlight: $12 in the settings, $9 on Prices." Admin → Prices puts them back. */
export function pricesProblems(v: Record<string, unknown>): string[] {
  const list: unknown[] = Array.isArray(v.products) ? v.products : [];
  return list.filter((p): p is Record<string, unknown> => p !== null && typeof p === "object" && !Array.isArray(p)).map((x) =>
    `${x.name == null ? "A price" : String(x.name)}: ${x.settings == null ? "nothing" : String(x.settings)} in the settings, ${x.catalogue == null ? "nothing" : String(x.catalogue)} on Prices.`);
}

/** What's on show beyond what was paid for or given (entitlement_check(), kept by the clock), a sentence each: "Listing
 *  10842 (2019 Toyota Corolla) shows Premium, but Standard was paid for or given." Admin → Listings puts a listing right. */
export function entitlementProblems(v: Record<string, unknown>): string[] {
  const list: unknown[] = Array.isArray(v.examples) ? v.examples : [];
  const words = (x: unknown, none: string) => (x == null ? none : String(x));
  return list.filter((x): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x)).map((x) => x.kind === "store"
    ? `The store ${x.name == null ? `#${words(x.id, "?")}` : String(x.name)} is on show past what's been paid for.`
    : `Listing ${words(x.id, "?")}${x.title == null ? "" : ` (${String(x.title)})`} shows ${words(x.shows, "a promotion")}, but ${words(x.has, "nothing")} was paid for or given.`);
}

/** One line for the top of the page. */
export function overall(checks: { status: Status }[]): { status: Status; title: string } {
  const fail = checks.filter((c) => c.status === "fail").length, warn = checks.filter((c) => c.status === "warn").length;
  if (fail) return { status: "fail", title: `${plural(fail, "problem")} ${fail === 1 ? "needs" : "need"} you now` };
  if (warn) return { status: "warn", title: `Running, with ${plural(warn, "thing")} to keep an eye on` };
  return { status: "ok", title: "Everything's running normally" };
}

/** The one email sent straight out when the database itself can't be reached (then nothing can be queued). */
export function directAlert(reason: string, siteUrl: string, host?: Host): { subject: string; text: string; html: string } {
  const w = whereFor({ host });
  return {
    subject: "Tyrebiter problem: the database isn't answering",
    text: `The site's health check couldn't reach the database: ${reason}\n\n${w.database} Site health: ${siteUrl}/admin/health`,
    html: `<p>The site's health check couldn't reach the database: ${reason.replace(/[<>&]/g, "")}</p><p>${w.database} <a href="${siteUrl}/admin/health">Site health</a></p>`,
  };
}
