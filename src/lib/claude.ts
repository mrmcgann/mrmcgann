import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { githubConfigured, listFiles, readFile, recentCommits } from "@/lib/github";
import { scrub } from "@/lib/errorTrack";
import { HOST_WORDS, QUICK_FIXES, type QuickFix } from "@/lib/healthChecks";
import { ASK_WORDS, askMessages, askSystem, askTools, capText, cutText, stepText } from "@/lib/askWords";
import { fillWords } from "@/lib/claudeBrief";

// "Ask Claude" in Admin → Site health. Claude looks at the site through read-only tools (checks, errors, the
// clock, messages, the database, and the code on GitHub when it's connected), explains what's wrong in plain
// English, and can *suggest* a one-press fix or *draft* a job for Claude Code. It can't change anything itself:
// every action is a button the admin presses.

export const claudeConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);
const MODEL = () => process.env.HEALTH_AI_MODEL || "claude-sonnet-5-6";
const API = () => (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");

export type AskEvent =
  | { type: "step"; text: string }
  | { type: "text"; text: string }
  | { type: "action"; fix: QuickFix; label: string; why: string }
  | { type: "draft"; task: string; errorId: number | null; checkKey: string | null }
  | { type: "error"; text: string }
  | { type: "done" };

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
type Msg = { role: "user" | "assistant"; content: string | Block[] };

const cap = (v: unknown, n = 16000) => capText(typeof v === "string" ? v : JSON.stringify(v), n);

async function runTool(name: string, input: Record<string, unknown>): Promise<string> {
  const db = supabaseAdmin();
  switch (name) {
    case "site_health": {
      const { data } = await db.from("health_checks").select("key, area, status, title, detail, fix, since, checked_at").order("key");
      const rank: Record<string, number> = { fail: 0, warn: 1, ok: 2, off: 3 };
      return cap(((data || []) as { status: string }[]).sort((a, b) => rank[a.status] - rank[b.status]));
    }
    case "recent_errors": {
      let q = db.from("app_errors").select("id, source, name, message, route, path, count, first_seen, last_seen, release, status, regressed").order("last_seen", { ascending: false })
        .limit(Math.min(30, Number(input.limit) || 15));
      const status = String(input.status || "open"), source = String(input.source || "all");
      if (status !== "all") q = q.eq("status", status);
      if (source !== "all") q = q.eq("source", source);
      const { data } = await q;
      return cap(data || []);
    }
    case "error_detail": {
      const id = Number(input.id);
      const [{ data: e }, { data: hours }, { data: fixes }] = await Promise.all([
        db.from("app_errors").select("*").eq("id", id).maybeSingle(),
        db.rpc("error_hours", { p_hours: 48, p_error: id }),
        db.from("fix_requests").select("id, status, title, created_at, pr_url, last_update").eq("error_id", id).order("created_at", { ascending: false }).limit(5),
      ]);
      if (!e) return ASK_WORDS.noSuchError;
      return cap({ ...e, diagnosis: undefined, hourly: hours, fixes });
    }
    case "clock_runs": {
      const { data } = await db.from("clock_runs").select("started_at, ms, ok, failed, stats").eq("job", String(input.job || "process"))
        .order("started_at", { ascending: false }).limit(Math.min(30, Number(input.limit) || 10));
      return cap(data || []);
    }
    case "message_failures": {
      const { data } = await db.from("outbox").select("channel, kind, status, attempts, last_error, created_at")
        .in("status", ["failed", "queued"]).gt("attempts", 0).gte("created_at", new Date(Date.now() - 86400000).toISOString())
        .order("id", { ascending: false }).limit(25);
      return cap(((data || []) as { last_error: string | null }[]).map((r) => ({ ...r, last_error: r.last_error ? scrub(r.last_error, 300) : null })));
    }
    case "database_activity": {
      const { data } = await db.rpc("db_activity");
      return cap(((data || []) as { query?: string }[]).map((r) => ({ ...r, query: r.query ? scrub(r.query.replace(/'[^']*'/g, "'…'"), 300) : r.query })));
    }
    case "health_history": {
      const { data } = await db.from("health_events").select("at, key, from_status, to_status, title").gte("at", new Date(Date.now() - 7 * 86400000).toISOString())
        .order("at", { ascending: false }).limit(60);
      return cap(data || []);
    }
    case "recent_changes": return cap(await recentCommits(12));
    case "list_files": {
      const files = await listFiles(String(input.folder || "").replace(/^\/+/, ""));
      return cap(files.slice(0, 400).join("\n") + (files.length > 400 ? `\n… and ${files.length - 400} more` : ""));
    }
    case "read_file": {
      const text = await readFile(String(input.path || "").replace(/^\/+/, ""));
      const lines = text.split("\n");
      const start = Math.max(1, Number(input.start_line) || 1);
      const slice = lines.slice(start - 1, start - 1 + 250).map((l, i) => `${start + i}\t${l}`).join("\n");
      return cap(`${input.path} (lines ${start}-${Math.min(lines.length, start + 249)} of ${lines.length})\n${slice}`, 30000);
    }
  }
  return ASK_WORDS.unknownTool;
}

async function callClaude(system: string, messages: Msg[]): Promise<{ content: Block[]; stop_reason: string }> {
  const list = askTools(githubConfigured());
  const r = await fetch(`${API()}/v1/messages`, {
    method: "POST",
    signal: AbortSignal.timeout(60_000),
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY || "", "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      // (it thinks first, and that's part of this)
      model: MODEL(), max_tokens: 8000,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools: list.map((t, i) => (i === list.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t)),
      messages,
    }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    let m = t;
    try { m = JSON.parse(t).error?.message || t; } catch { /* plain */ }
    throw new Error(r.status === 401 ? fillWords(ASK_WORDS.badKey, { key: HOST_WORDS.vercel.askKey }) : r.status === 429 ? ASK_WORDS.busy
      : fillWords(ASK_WORDS.noAnswer, { status: String(r.status), said: cutText(String(m), 160) }));
  }
  return r.json();
}

/** One conversation turn, as a stream of events for the panel. */
export async function* ask(history: unknown, ctx: { errorId?: number | null; checkKey?: string | null }): AsyncGenerator<AskEvent> {
  if (!claudeConfigured()) { yield { type: "error", text: fillWords(ASK_WORDS.needsKey, { key: HOST_WORDS.vercel.askKey }) }; return; }
  const now = new Date().toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "full", timeStyle: "short" });
  const system = askSystem("vercel", { now, github: githubConfigured(), errorId: ctx.errorId, checkKey: ctx.checkKey });
  const asked = askMessages(history);
  if (!asked) { yield { type: "error", text: ASK_WORDS.askFirst }; return; }
  const messages: Msg[] = asked;
  let answer = "";
  try {
    for (let round = 0; round < 12; round++) {
      const res = await callClaude(system, messages);
      const blocks = res.content || [];
      const uses = blocks.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
      const text = blocks.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n").trim();
      if (!uses.length || res.stop_reason !== "tool_use") { answer = text; break; }
      messages.push({ role: "assistant", content: blocks });
      const results: Block[] = [];
      for (const u of uses) {
        yield { type: "step", text: stepText(u.name, u.input) };
        let out = "";
        let isError = false;
        try {
          if (u.name === "suggest_quick_fix") {
            const fix = String(u.input.fix) as QuickFix;
            if (!Object.hasOwn(QUICK_FIXES, fix)) throw new Error(ASK_WORDS.unknownFix);
            yield { type: "action", fix, label: QUICK_FIXES[fix].label, why: cutText(String(u.input.why || ""), 400) };
            out = ASK_WORDS.shownButton;
          } else if (u.name === "draft_claude_code_task") {
            yield { type: "draft", task: cutText(String(u.input.task || ""), 6000), errorId: Number(u.input.error_id) || ctx.errorId || null,
              checkKey: u.input.check_key ? String(u.input.check_key) : ctx.checkKey || null };
            out = ASK_WORDS.shownDraft;
          } else out = await runTool(u.name, u.input || {});
        } catch (e) { out = fillWords(ASK_WORDS.toolFailed, { reason: (e as Error).message }); isError = true; }
        results.push({ type: "tool_result", tool_use_id: u.id, content: out, ...(isError ? { is_error: true } : {}) });
      }
      messages.push({ role: "user", content: results });
      if (round === 11) answer = ASK_WORDS.tooLong;
    }
  } catch (e) {
    yield { type: "error", text: (e as Error).message };
    return;
  }
  if (answer) {
    yield { type: "text", text: answer };
    if (ctx.errorId) await supabaseAdmin().from("app_errors").update({ diagnosis: cutText(answer, 6000), diagnosed_at: new Date().toISOString() }).eq("id", ctx.errorId);
  }
  yield { type: "done" };
}
