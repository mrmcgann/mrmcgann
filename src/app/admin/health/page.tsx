import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { runHealth, QUICK_FIXES } from "@/lib/health";
import { ago, overall, RANK, type QuickFix, type Status } from "@/lib/healthChecks";
import { agoFrom, areaOrder, clockBeat, hourPoints } from "@/lib/staffViews";
import { HEALTH_PAGE } from "@/lib/staffWords";
import { claudeConfigured } from "@/lib/claude";
import { githubConfigured, repo, repoIsPublic } from "@/lib/github";
import { SOURCE_LABELS, type ErrorSource } from "@/lib/errorTrack";
import { TrendChart } from "@/components/admin/Charts";
import { AskClaudeButton, FixCard, HealthButton, HealthChat, HealthToast, HealthSettings, type Fix } from "@/components/admin/Health";
import { env } from "@/lib/env";
import { dateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const W = HEALTH_PAGE;
const PILL = W.pill as Record<Status, [string, string]>;
type CheckRow = { key: string; area: string; status: Status; title: string; detail: string | null; fix: string | null; action: QuickFix | null; value: number | null; since: string; checked_at: string };
type ErrRow = { id: number; source: ErrorSource; name: string | null; message: string; route: string | null; path: string | null; count: number; first_seen: string; last_seen: string; status: string; regressed: boolean };
type Run = { started_at: string; ms: number | null; ok: boolean };


// Admin → Site health: is everything running, what's broken, the errors people hit, and Claude to explain
// and fix them. The checks run every minute from the clock; this page runs them too if they're out of date.
export default async function Health({ searchParams }: { searchParams: Promise<{ errors?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = supabaseAdmin();
  const { data: latest } = await db.from("health_checks").select("checked_at").order("checked_at", { ascending: false }).limit(1).maybeSingle();
  if (!latest || Date.now() - new Date(latest.checked_at).getTime() > 90_000) await runHealth({ db, skipProbe: !!latest }).catch(() => null);

  const tab = ["open", "fixed", "ignored"].includes(sp.errors || "") ? (sp.errors as string) : "open";
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  const [{ data: checks }, { data: events }, { data: errors }, open, fixed, ignored, { data: hours }, { data: runs }, { data: fixes }, { data: cfg }] = await Promise.all([
    db.from("health_checks").select("key, area, status, title, detail, fix, action, value, since, checked_at"),
    db.from("health_events").select("id, at, key, area, from_status, to_status, title").order("at", { ascending: false }).limit(40),
    db.from("app_errors").select("id, source, name, message, route, path, count, first_seen, last_seen, status, regressed").eq("status", tab).order("last_seen", { ascending: false }).limit(100),
    db.from("app_errors").select("id", { count: "exact", head: true }).eq("status", "open"),
    db.from("app_errors").select("id", { count: "exact", head: true }).eq("status", "fixed"),
    db.from("app_errors").select("id", { count: "exact", head: true }).eq("status", "ignored"),
    db.rpc("error_hours", { p_hours: 48 }),
    db.from("clock_runs").select("started_at, ms, ok").eq("job", "process").gte("started_at", hourAgo).order("started_at", { ascending: true }).limit(400),
    db.from("fix_requests").select("id, title, status, issue_number, issue_url, branch, pr_number, pr_url, last_update, last_update_at, created_at, updated_at, error_id").order("created_at", { ascending: false }).limit(15),
    db.from("settings").select("value").eq("key", "health").maybeSingle(),
  ]);

  const list = ((checks || []) as CheckRow[]).sort((a, b) => RANK[a.status] - RANK[b.status] || a.key.localeCompare(b.key));
  const head = overall(list);
  const lastChecked = list.reduce((m, c) => (c.checked_at > m ? c.checked_at : m), "");
  const byKey = new Map(list.map((c) => [c.key, c]));
  const claudeReady = claudeConfigured(), githubReady = githubConfigured();
  const publicRepo = githubReady ? await repoIsPublic().catch(() => null) : null;

  // errors per hour, last 48 hours (Brisbane)
  const pts = hourPoints((hours || {}) as Record<string, number>);
  const last24 = pts.slice(24).reduce((a, p) => a + p.value, 0);

  // the clock, minute by minute (most recent on the right)
  const r = (runs || []) as Run[];
  const ever = r.length > 0 || byKey.get("clock.running")?.status === "ok";
  const beat = clockBeat(r, ever);

  const fixList = (fixes || []) as Fix[];
  const openFixes = fixList.filter((f) => !["merged", "closed"].includes(f.status)).length;
  const val = (k: string) => byKey.get(k)?.value;
  const clockSecs = val("clock.running");
  const settings = (cfg?.value || {}) as { alerts?: boolean; sms?: boolean; db_limit_gb?: number };

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h1 className="d2">{W.heading}</h1>
          <p className="muted" style={{ margin: 0 }}>{W.lede}</p>
        </div>
        <div className="pill-row">
          <HealthButton action="run" label={W.run} tone="soft" testId="health-run" />
          <AskClaudeButton label={W.ask} tone="blue" />
        </div>
      </div>

      <div className={`hbanner ${head.status === "off" ? "ok" : head.status}`} data-testid="health-banner" role="status">
        <span className="dot" aria-hidden="true" />
        <b>{head.title}</b>
        <span className="muted" style={{ fontSize: 14 }}>{lastChecked ? W.lastChecked(agoFrom(lastChecked)) : W.notChecked}</span>
        {head.status === "fail" && <span style={{ marginLeft: "auto" }}><AskClaudeButton label={W.whatsWrong} tone="dark" question={W.whatsWrongQ} /></span>}
      </div>

      <div className="kpis">
        <div className="kpi"><span className="l">{W.kpis.clock}</span><span className="v" style={{ fontSize: 22 }}>{clockSecs != null ? W.ago(ago(Number(clockSecs) * 1000)) : W.kpis.notRunning}</span></div>
        <div className="kpi" data-testid="kpi-errors"><span className="l">{W.kpis.errors24}</span><span className="v">{last24.toLocaleString("en-AU")}</span></div>
        <div className="kpi"><span className="l">{W.kpis.openErrors}</span><span className="v">{(open.count || 0).toLocaleString("en-AU")}</span></div>
        <div className="kpi"><span className="l">{W.kpis.queue}</span><span className="v">{Number(val("messages.queue") || 0).toLocaleString("en-AU")}</span></div>
        <div className="kpi"><span className="l">{W.kpis.db}</span><span className="v" style={{ fontSize: 22 }}>{val("db.speed") != null ? W.ms(Number(val("db.speed"))) : "–"}</span></div>
        <div className="kpi"><span className="l">{W.kpis.fixes}</span><span className="v">{openFixes}</span></div>
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="heartbeat">
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
          <b style={{ fontSize: 15 }}>{W.beat.title}</b>
          <div className="beat-legend"><span style={{ ["--c" as string]: "#0ca30c" }}>{W.beat.ran}</span><span style={{ ["--c" as string]: "#fab219" }}>{W.beat.part}</span><span style={{ ["--c" as string]: "#d03b3b" }}>{W.beat.missed}</span></div>
        </div>
        <div className="beat" role="img" aria-label={W.beat.label(beat.filter((b) => b === "ok").length, beat.filter((b) => b === "part").length, beat.filter((b) => b === "miss").length)}>
          {beat.map((b, i) => <i key={i} className={b} title={W.beat.minute(60 - i, b)} />)}
        </div>
        {!ever && <span className="hint">{W.beat.none.vercel}</span>}
      </div>

      <div className="admin-card" data-testid="health-checks">
        <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{W.checks}</h2>
        {list.length === 0 && <p className="muted" style={{ margin: 0 }}>{W.noChecks}</p>}
        {areaOrder(W.areas, list.map((c) => c.area)).map((area) => {
          const rows = list.filter((c) => c.area === area);
          if (!rows.length) return null;
          return (
            <div className="harea" key={area}>
              <h3>{area}</h3>
              {rows.map((c) => {
                const bad = c.status === "fail" || c.status === "warn";
                return (
                  <div className={`hrow${bad ? "" : " quiet"}`} key={c.key} data-testid={`check-${c.key}`}>
                    <span className={`sev ${PILL[c.status][0]}`}><i aria-hidden="true" />{PILL[c.status][1]}</span>
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                      <span className="t">{c.title}</span>
                      {bad && c.detail && <span style={{ fontSize: 14 }}>{c.detail}</span>}
                      {!bad && c.detail && <span className="muted" style={{ fontSize: 13 }}>{c.detail}</span>}
                      {bad && c.fix && <span className="muted" style={{ fontSize: 14 }}><b>{W.whatToDo}</b> {c.fix}</span>}
                      {bad && <span className="muted" style={{ fontSize: 12 }}>{W.since(dateTime(c.since))}</span>}
                    </div>
                    {bad ? (
                      <div className="pill-row" style={{ justifyContent: "flex-end" }}>
                        {c.action && QUICK_FIXES[c.action] && <HealthButton action="quick-fix" payload={{ fix: c.action }} label={QUICK_FIXES[c.action].label} tone="blue" confirmText={W.goAhead(QUICK_FIXES[c.action].does)} />}
                        <AskClaudeButton checkKey={c.key} question={W.aboutCheck(c.title)} />
                      </div>
                    ) : <span />}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="health-errors">
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{W.errors}</h2>
          <nav className="htabs" aria-label={W.errors}>
            {W.tabs.map(([k, label]) => <Link key={k} className={tab === k ? "on" : ""} href={k === "open" ? "/admin/health" : `/admin/health?errors=${k}`}>{W.tab(label, (k === "open" ? open : k === "fixed" ? fixed : ignored).count || 0)}</Link>)}
          </nav>
        </div>
        <TrendChart title={W.errorsChart} points={pts} fmt="count" unit="hours" testId="chart-errors" />
        <p className="hint" style={{ margin: 0 }}>{W.errorsNote}</p>
        <div>
          {((errors || []) as ErrRow[]).length === 0 && <p className="muted" style={{ margin: 0 }}>{W.noErrors(tab)}</p>}
          {((errors || []) as ErrRow[]).map((e) => {
            const fresh = Date.now() - new Date(e.first_seen).getTime() < 86400000;
            return (
              <div className="hrow" key={e.id} data-testid="error-row">
                <span className="hsrc">{SOURCE_LABELS[e.source] || e.source}</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  <Link href={`/admin/health/errors/${e.id}`} className="hmsg">{e.name && e.name !== "Error" ? `${e.name}: ` : ""}{e.message}</Link>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {e.route || e.path || W.unknownPlace} · {W.times(e.count)} · {W.lastSeen(agoFrom(e.last_seen))} · {W.firstSeen(agoFrom(e.first_seen))}
                    {fresh && <span className="hbadge">{W.fresh}</span>}{e.regressed && e.status === "open" && <span className="hbadge back">{W.back}</span>}
                  </span>
                </div>
                <div className="pill-row" style={{ justifyContent: "flex-end" }}>
                  <Link className="btn btn-soft" style={{ height: 38, fontSize: 13, padding: "0 14px" }} href={`/admin/health/errors/${e.id}`}>{W.details}</Link>
                  {e.status === "open" && <AskClaudeButton errorId={e.id} question={W.aboutError(e.id)} />}
                  {e.status === "open" ? <HealthButton action="error-status" payload={{ id: e.id, status: "fixed" }} label={W.markFixed} /> : <HealthButton action="error-status" payload={{ id: e.id, status: "open" }} label={W.reopen} />}
                  {e.status === "open" && <HealthButton action="error-status" payload={{ id: e.id, status: "ignored" }} label={W.ignore} />}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="health-fixes">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{W.fixes}</h2>
        <p className="muted" style={{ margin: 0 }}>{W.fixesNote}</p>
        {fixList.length === 0 ? <p className="muted" style={{ margin: "8px 0 0" }}>{W.noFixes}</p>
          : <div style={{ marginTop: 6 }}>{fixList.map((f) => <FixCard key={f.id} initial={f} githubReady={githubReady} />)}</div>}
      </div>

      <div className="admin-card" style={{ overflowX: "auto" }} data-testid="health-log">
        <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{W.log}</h2>
        <table className="table"><thead><tr>{W.logColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{(events || []).length ? (events as { id: number; at: string; area: string; from_status: Status | null; to_status: Status; title: string }[]).map((e) => (
            <tr key={e.id}><td style={{ whiteSpace: "nowrap" }}>{dateTime(e.at)}</td><td>{e.area}: {e.title}</td>
              <td style={{ whiteSpace: "nowrap" }}>{e.from_status ? PILL[e.from_status][1] : W.newCheck} → <b>{PILL[e.to_status][1]}</b></td></tr>
          )) : <tr><td colSpan={3} className="muted">{W.noLog}</td></tr>}</tbody></table>
      </div>

      <div className="dash2">
        <div className="admin-card setup" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="health-setup">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{W.setup.title}</h2>
          <span><b>{W.setup.ask}</b> {claudeReady ? W.setup.connected : W.setup.askKey.vercel}</span>
          <span><b>{W.setup.code}</b> {githubReady ? W.setup.connectedTo(repo()) : W.setup.notYet}</span>
          {publicRepo && <p className="errmsg" style={{ margin: 0, fontSize: 14 }} data-testid="public-repo">{W.setup.publicRepo}</p>}
          <details open={!githubReady}>
            <summary className="blue" style={{ cursor: "pointer", fontWeight: 700, fontSize: 14 }}>{githubReady ? W.setup.how : W.setup.show}</summary>
            <ol style={{ marginTop: 10 }}>{W.setup.steps("vercel").map((step) => <li key={step}>{step}</li>)}</ol>
          </details>
          <p className="hint" style={{ margin: 0 }}>{W.setup.only}</p>
        </div>
        <div className="admin-card setup" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{W.alerts.title}</h2>
          <HealthSettings value={settings} />
          <p className="hint" style={{ margin: 0 }}>{W.alerts.monitor("vercel", env.siteUrl)}</p>
        </div>
      </div>

      <HealthChat claudeReady={claudeReady} githubReady={githubReady} />
      <HealthToast />
    </>
  );
}
