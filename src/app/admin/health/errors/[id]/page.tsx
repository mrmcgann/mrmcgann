import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { agoFrom, hourPoints } from "@/lib/staffViews";
import { HEALTH_PAGE } from "@/lib/staffWords";
import { SOURCE_LABELS, type ErrorSource } from "@/lib/errorTrack";
import { claudeConfigured } from "@/lib/claude";
import { githubConfigured } from "@/lib/github";
import { TrendChart } from "@/components/admin/Charts";
import { AskClaudeButton, FixCard, HealthButton, HealthChat, HealthToast, Md, SendToClaudeCode, type Fix } from "@/components/admin/Health";
import { dateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

type Err = { id: number; source: ErrorSource; name: string | null; message: string; stack: string | null; path: string | null; route: string | null; release: string | null;
  first_release: string | null; context: Record<string, unknown> | null; count: number; first_seen: string; last_seen: string; status: string; status_at: string | null;
  regressed: boolean; diagnosis: string | null; diagnosed_at: string | null };

const W = HEALTH_PAGE;
const E = HEALTH_PAGE.error;

// One error in full: what, where, how often, Claude's explanation, and the fixes sent to Claude Code.
export default async function ErrorDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = supabaseAdmin();
  const [{ data: e }, { data: hours }, { data: fixes }] = await Promise.all([
    db.from("app_errors").select("id, source, name, message, stack, path, route, release, first_release, context, count, first_seen, last_seen, status, status_at, regressed, diagnosis, diagnosed_at").eq("id", id).maybeSingle(),
    db.rpc("error_hours", { p_hours: 48, p_error: id }),
    db.from("fix_requests").select("id, title, status, issue_number, issue_url, branch, pr_number, pr_url, last_update, last_update_at, created_at, updated_at, error_id").eq("error_id", id).order("created_at", { ascending: false }).limit(10),
  ]);
  if (!e) notFound();
  const err = e as Err;
  const pts = hourPoints((hours || {}) as Record<string, number>);
  const ctx = Object.entries(err.context || {}).filter(([, v]) => v != null && v !== "");
  const claudeReady = claudeConfigured(), githubReady = githubConfigured();
  const task = W.send.task(err.source);

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Link className="blue" href="/admin/health" style={{ fontSize: 14, fontWeight: 700 }}>{E.back}</Link>
        <h1 className="d3" style={{ overflowWrap: "anywhere", fontSize: "clamp(24px,3vw,34px)", letterSpacing: "-0.02em", lineHeight: 1.15 }}>{err.name && err.name !== "Error" ? `${err.name}: ` : ""}{err.message}</h1>
        <div className="pill-row">
          <span className={`sev ${err.status === "open" ? "act" : err.status === "fixed" ? "good" : "off"}`}><i aria-hidden="true" />{E.status(err.status, err.regressed)}</span>
          {err.status === "open" && <AskClaudeButton errorId={err.id} tone="blue" question={W.aboutError(err.id)} />}
          {err.status === "open" ? <HealthButton action="error-status" payload={{ id: err.id, status: "fixed" }} label={W.markFixed} /> : <HealthButton action="error-status" payload={{ id: err.id, status: "open" }} label={W.reopen} />}
          {err.status === "open" && <HealthButton action="error-status" payload={{ id: err.id, status: "ignored" }} label={W.ignore} />}
        </div>
      </div>

      <div className="admin-card">
        <dl className="facts" data-testid="error-facts">
          <dt>{E.facts.where}</dt><dd>{E.where(SOURCE_LABELS[err.source] || err.source, err.route, err.path)}</dd>
          <dt>{E.facts.often}</dt><dd>{W.times(err.count)}</dd>
          <dt>{E.facts.first}</dt><dd>{E.seen(dateTime(err.first_seen), agoFrom(err.first_seen), err.first_release)}</dd>
          <dt>{E.facts.last}</dt><dd>{E.seen(dateTime(err.last_seen), agoFrom(err.last_seen), err.release)}</dd>
          {ctx.map(([k, v]) => <Fragment key={k}><dt>{E.context[k] || k}</dt><dd>{String(v)}</dd></Fragment>)}
        </dl>
      </div>

      <div className="admin-card"><TrendChart title={E.chart} points={pts} fmt="count" unit="hours" testId="chart-error" /></div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="diagnosis">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{E.explanation}</h2>
        {err.diagnosis ? <><Md text={err.diagnosis} /><span className="hint">{E.from(dateTime(err.diagnosed_at || err.last_seen))}</span></>
          : <p className="muted" style={{ margin: 0 }}>{claudeReady ? E.askFor : E.noClaude}</p>}
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{E.fixIt}</h2>
        <SendToClaudeCode errorId={err.id} defaultTask={task} githubReady={githubReady} startOpen={(fixes || []).length === 0} label={W.send.another} />
        {(fixes || []).length > 0 && <div>{((fixes || []) as Fix[]).map((f) => <FixCard key={f.id} initial={f} githubReady={githubReady} />)}</div>}
      </div>

      {err.stack && (
        <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{E.stack}</h2>
          <p className="hint" style={{ margin: 0 }}>{E.stackNote}</p>
          <pre className="stack" data-testid="error-stack">{err.stack}</pre>
        </div>
      )}

      <HealthChat claudeReady={claudeReady} githubReady={githubReady} />
      <HealthToast />
    </>
  );
}
