import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { kickOutbox } from "@/lib/notify";
import { env } from "@/lib/env";
import { brisbaneDay, type Totals } from "@/lib/metrics";
import { briefingBody, briefingTitle, bySeverity, growthWords, headlineLines, marketOpsWords, moverInsights, opsWords, seoWords, summaryPrompt, type Insight, type MarketOpsFacts } from "@/lib/insightWords";

// The insights engine. Every morning (and whenever an admin presses Refresh) it compares the last 7 days
// with the 4 weeks before, checks what's waiting on the team, and writes what it noticed, each with what
// to do about it. A briefing email goes to admins on the days set in Admin → Insights. The rules and their words
// are in insightWords.ts (pure, shared with the API's clock); this loads what they need and keeps what they say.

export type { Insight };
type Db = SupabaseClient;

// Totals and series come back as one JSON value each, so the API's row limit can never cut them short.
export async function loadTotals(db: Db, from: string, to: string): Promise<Totals> {
  const { data } = await db.rpc("metrics_totals", { p_from: from, p_to: to });
  const t = (data || { sum: {}, latest: {} }) as { sum: Record<string, number | string>; latest: Record<string, number | string> };
  const num = (o: Record<string, number | string>) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Number(v) || 0]));
  return { sum: num(t.sum), latest: num(t.latest) };
}

export async function loadSeries(db: Db, from: string, to: string, metrics: string[], dim = "") {
  const { data } = await db.rpc("metrics_series", { p_from: from, p_to: to, p_metrics: metrics, p_dim: dim });
  const raw = (data || {}) as Record<string, Record<string, number | string>>;
  const out: Record<string, Record<string, number>> = {};
  for (const m of metrics) out[m] = Object.fromEntries(Object.entries(raw[m] || {}).map(([d, v]) => [d, Number(v) || 0]));
  return out;
}

/** The most searched filter descriptions (or those that found nothing) over a range. */
export async function topSearches(db: Db, from: string, to: string, zero: boolean, limit = 15): Promise<[string, number][]> {
  const { data } = await db.rpc("search_terms_top", { p_from: from, p_to: to, p_metric: zero ? "search_terms_zero" : "search_terms", p_limit: limit });
  return ((data || []) as [string, number | string][]).map(([q, n]) => [q, Number(n) || 0]);
}

async function count(db: Db, q: PromiseLike<{ count: number | null }>) { return (await q).count || 0; }

async function opsInsights(db: Db): Promise<Insight[]> {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const H = 3600_000;
  const [overdue, failed, appraisals, questions, transfers, payouts, claims, referrals] = await Promise.all([
    db.from("invoices").select("balance_due").eq("status", "deposit_paid").lt("due_at", new Date().toISOString()).limit(1000),
    count(db, db.from("invoices").select("id", { count: "exact", head: true }).eq("status", "payment_failed")),
    count(db, db.from("appraisals").select("id", { count: "exact", head: true }).eq("status", "new").lt("created_at", iso(24 * H))),
    count(db, db.from("lot_questions").select("id", { count: "exact", head: true }).eq("status", "open").lt("created_at", iso(12 * H))),
    count(db, db.from("ownership_transfers").select("id", { count: "exact", head: true }).eq("status", "submitted").lt("submitted_at", iso(24 * H))),
    db.from("seller_payouts").select("net_amount, created_at").eq("status", "ready").limit(1000),
    count(db, db.from("claims").select("id", { count: "exact", head: true }).eq("status", "open")),
    count(db, db.from("lots").select("id", { count: "exact", head: true }).in("status", ["referred", "offers"]).lt("decision_by", new Date(now + 12 * H).toISOString())),
  ]);
  // Messages failing to send
  const [sent, bad] = await Promise.all([
    count(db, db.from("outbox").select("id", { count: "exact", head: true }).eq("status", "sent").gte("created_at", iso(24 * H))),
    count(db, db.from("outbox").select("id", { count: "exact", head: true }).eq("status", "failed").gte("created_at", iso(24 * H))),
  ]);
  // Ending soon with no bids
  const { data: ending } = await db.from("lots").select("id, title, ends_at").eq("status", "live").eq("bid_count", 0).lt("ends_at", new Date(now + 48 * H).toISOString()).order("ends_at").limit(50);
  const e = (ending || []) as { id: number; title: string; ends_at: string }[];
  const views: Record<string, number> = {};
  if (e.length) {
    const { data: v } = await db.rpc("lot_recent_views", { p_ids: e.map((x) => x.id), p_days: 7 });
    for (const r of (v || []) as { lot_id: number; views: number }[]) views[String(Number(r.lot_id))] = Number(r.views);
  }
  // Didn't sell and not relisted
  const { data: passed } = await db.from("lots").select("id").eq("status", "passed").gte("ends_at", iso(14 * 24 * H)).limit(200);
  const p = ((passed || []) as { id: number }[]).map((x) => x.id);
  let passedLeft = 0;
  if (p.length) {
    const { data: rel } = await db.from("lots").select("relisted_from").in("relisted_from", p);
    const done = new Set(((rel || []) as { relisted_from: number }[]).map((r) => Number(r.relisted_from)));
    passedLeft = p.filter((id) => !done.has(id)).length;
  }
  return opsWords({
    overdue: ((overdue.data || []) as { balance_due: number }[]).map((r) => Number(r.balance_due)),
    failed, appraisals, questions, transfers,
    payouts: ((payouts.data || []) as { net_amount: number }[]).map((r) => Number(r.net_amount)),
    claims, referrals, sent, bad, ending: e.map((x) => ({ id: x.id, title: x.title })), views, passedLeft,
  });
}

/** The marketplace's waiting work, as the database counts it (market_ops_facts(), migration 62). */
async function marketOpsInsights(db: Db): Promise<Insight[]> {
  const { data, error } = await db.rpc("market_ops_facts", { p_now: new Date().toISOString() });
  if (error) throw error;
  const o = (data || {}) as Record<string, unknown>;
  const num = (v: unknown) => Number(v) || 0;
  const ending = ((o.ending || []) as { id: number; title: string }[]).map((x) => ({ id: Number(x.id), title: String(x.title) }));
  const views: Record<string, number> = {};
  if (ending.length) {
    const { data: v } = await db.rpc("lot_recent_views", { p_ids: ending.map((x) => x.id), p_days: 7 });
    for (const r of (v || []) as { lot_id: number; views: number }[]) views[String(Number(r.lot_id))] = Number(r.views);
  }
  const facts: MarketOpsFacts = {
    cashouts: ((o.cashouts || []) as unknown[]).map(num), topups: num(o.topups), problems: num(o.problems), problemsWaiting: num(o.problemsWaiting),
    reports: num(o.reports), feedback: num(o.feedback), feedbackDue: num(o.feedbackDue), stores: num(o.stores), licences: num(o.licences), messages: num(o.messages),
    sent: num(o.sent), bad: num(o.bad), ending, views,
  };
  return marketOpsWords(facts);
}

async function growthInsights(db: Db, month: Totals, week: Totals, market: boolean): Promise<Insight[]> {
  const zero = await topSearches(db, brisbaneDay(-30), brisbaneDay(0), true, 10);
  const { data: gap } = await db.rpc("reserve_gap", { p_days: 30 });
  return growthWords({ month, week, zero, gap: ((gap || []) as { lots: number; avg_gap: number; category: string }[]).map((r) => ({ lots: Number(r.lots), avg_gap: Number(r.avg_gap), category: r.category })) }, market);
}

/** Whether the site runs as the marketplace (the insights speak its words). */
async function isMarketplaceDb(db: Db): Promise<boolean> {
  const { data } = await db.rpc("platform_mode");
  return data === true;
}

async function seoInsights(db: Db): Promise<Insight[]> {
  const [act, watch] = await Promise.all([
    count(db, db.from("seo_issues").select("id", { count: "exact", head: true }).is("resolved_at", null).eq("severity", "act")),
    count(db, db.from("seo_issues").select("id", { count: "exact", head: true }).is("resolved_at", null).eq("severity", "watch")),
  ]);
  const { data } = await db.rpc("seo_opportunities", { p_days: 28, p_limit: 20 });
  const opp = ((data || []) as { query: string; page: string; impressions: number; clicks: number; position: number; ctr: number }[])
    .map((o) => ({ query: o.query, page: o.page, impressions: Number(o.impressions), clicks: Number(o.clicks), position: Number(o.position), ctr: Number(o.ctr) }));
  return seoWords({ act, watch, opp });
}

/** Runs every rule and stores today's insights. Keys dismissed or done in the last 7 days stay quiet. */
export async function runInsights(): Promise<{ insights: Insight[] }> {
  const db = supabaseAdmin();
  await db.rpc("refresh_metrics", { p_days: 0 });
  const today = brisbaneDay(0);
  const [week, base, month, market] = await Promise.all([
    loadTotals(db, brisbaneDay(-7), brisbaneDay(-1)), loadTotals(db, brisbaneDay(-35), brisbaneDay(-8)), loadTotals(db, brisbaneDay(-30), today), isMarketplaceDb(db),
  ]);
  const settled = await Promise.allSettled([market ? marketOpsInsights(db) : opsInsights(db), Promise.resolve(moverInsights(week, base, market)), growthInsights(db, month, week, market), seoInsights(db)]);
  const all = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const { data: quiet } = await db.from("insights").select("key").in("status", ["done", "dismissed"]).gte("day", brisbaneDay(-7));
  const skip = new Set(((quiet || []) as { key: string }[]).map((r) => r.key));
  const fresh = all.filter((i) => !skip.has(i.key));
  await db.from("insights").delete().eq("day", today).eq("status", "open").neq("area", "Summary");
  if (fresh.length) await db.from("insights").upsert(fresh.map((i) => ({ ...i, day: today, data: i.data || {}, action: i.action || null, link: i.link || null })), { onConflict: "key,day", ignoreDuplicates: true });
  return { insights: fresh };
}

// ---------------------------------------------------------------------------
// The briefing email (and the optional plain-English summary written by Claude)
// ---------------------------------------------------------------------------

/** A short plain-English summary of the numbers, if ANTHROPIC_API_KEY is set (summaryPrompt() says what's sent). */
export async function aiSummary(lines: string[], insights: Insight[], market = false): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(25000),
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.INSIGHTS_AI_MODEL || "claude-haiku-4-5-20251001", max_tokens: 400, messages: [{ role: "user", content: summaryPrompt(lines, insights, market) }] }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const text = ((j.content || []) as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return text || null;
  } catch { return null; }
}

export async function sendBriefing(kind: "daily" | "weekly", opts: { force?: boolean; now?: Date } = {}) {
  const db = supabaseAdmin();
  const now = opts.now || new Date();
  const { data: row } = await db.from("settings").select("value").eq("key", "insights").maybeSingle();
  const s = (row?.value || {}) as { daily?: boolean; weekly?: boolean; hour?: number; weekday?: number };
  const b = new Date(now.toLocaleString("en-US", { timeZone: "Australia/Brisbane" }));
  if (!opts.force) {
    if (!(kind === "daily" ? s.daily : s.weekly !== false)) return { queued: 0, reason: `The ${kind} briefing is off.` };
    if (b.getHours() !== (s.hour ?? 7)) return { queued: 0, reason: "Not due yet." };
    if (kind === "weekly" && b.getDay() !== (s.weekday ?? 1)) return { queued: 0, reason: "Not due yet." };
  }
  const { insights } = await runInsights();
  const days = kind === "daily" ? 1 : 7;
  const [cur, base, market] = await Promise.all([
    loadTotals(db, brisbaneDay(-days, now), brisbaneDay(-1, now)), loadTotals(db, brisbaneDay(-35, now), brisbaneDay(-8, now)), isMarketplaceDb(db),
  ]);
  const lines = headlineLines(cur, base, days, 4, market);
  const sorted = bySeverity(insights);
  const ai = kind === "weekly" ? await aiSummary(lines, sorted, market) : null;
  if (ai) await db.from("insights").upsert({ key: "summary", day: brisbaneDay(0, now), severity: "info", area: "Summary", title: "This week in a paragraph", body: ai, data: {} }, { onConflict: "key,day" });
  const body = briefingBody(kind, lines, sorted, ai);
  const { data: admins } = await db.from("profiles").select("id").eq("role", "admin").order("id").limit(50);
  const tag = `briefing:${kind}:${brisbaneDay(0, now)}${opts.force ? `:${now.getTime()}` : ""}`;
  const title = briefingTitle(kind, lines);
  for (const a of (admins || []) as { id: string }[]) {
    await db.rpc("queue_notice", { p_user: a.id, p_kind: "insights", p_title: title, p_body: body, p_link: "/admin/insights", p_dedupe: `${tag}:${a.id}`, p_meta: {}, p_expires: null });
  }
  kickOutbox();
  return { queued: (admins || []).length, insights: insights.length, siteUrl: env.siteUrl };
}
