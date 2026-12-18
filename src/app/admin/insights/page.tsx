import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { BarList, Spark, TrendChart } from "@/components/admin/Charts";
import { INSIGHT_PERIODS, INSIGHT_SERIES, brisbaneDay } from "@/lib/metrics";
import { loadSeries, loadTotals, topSearches } from "@/lib/insights";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { insightsView } from "@/lib/staffViews";
import { INSIGHTS_PAGE as w } from "@/lib/staffWords";
import { BriefingSettings } from "./BriefingSettings";

export const dynamic = "force-dynamic";

const ORDER: Record<string, number> = { act: 0, watch: 1, good: 2, info: 3 };
type Row = { id: number; key: string; day: string; severity: string; area: string; title: string; body: string; action: string | null; link: string | null };

// Every number about the business in one place, filled by the clock every 15 minutes, with what the insights engine
// noticed at the top. Admin only. What it shows is worked out by insightsView (src/lib/staffViews.ts), the same on
// both websites: the marketplace's own KPIs, money and categories in the marketplace, the agent model's otherwise.
export default async function Insights({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireAdmin();
  const db = supabaseAdmin();
  const asked = (await searchParams).days;
  const days = INSIGHT_PERIODS.find((d) => String(d) === asked) || 30;
  const from = brisbaneDay(-(days - 1)), to = brisbaneDay(0);
  const pFrom = brisbaneDay(-(2 * days - 1)), pTo = brisbaneDay(-days);
  const [cur, prev, series, searches, zero, { data: ins }, { data: cfg }, { data: sell }] = await Promise.all([
    loadTotals(db, from, to), loadTotals(db, pFrom, pTo), loadSeries(db, from, to, INSIGHT_SERIES), topSearches(db, from, to, false), topSearches(db, from, to, true),
    db.from("insights").select("id, key, day, severity, area, title, body, action, link").eq("status", "open").gte("day", brisbaneDay(-3)).order("day", { ascending: false }).limit(200),
    db.from("settings").select("value").eq("key", "insights").maybeSingle(),
    db.from("settings").select("value").eq("key", "selling").maybeSingle(),
  ]);
  const seen = new Set<string>();
  const insights = ((ins || []) as Row[]).filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
  const summary = insights.find((r) => r.key === "summary");
  const feed = insights.filter((r) => r.key !== "summary").sort((a, b) => (ORDER[a.severity] ?? 9) - (ORDER[b.severity] ?? 9));
  const v = insightsView({ cur, prev, series, from, to, market: isMarketplace(sell?.value as SellingSettings) });
  const arrow = (dir: string) => (dir === "up" ? "▲" : dir === "down" ? "▼" : "■");

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}><h1 className="d2">{w.heading}</h1><p className="muted" style={{ margin: 0 }}>{w.updated(days)}</p></div>
        <div className="pill-row">
          {INSIGHT_PERIODS.map((d) => <Link key={d} className="pill pill-soft" href={`/admin/insights?days=${d}`} style={d === days ? { background: "var(--ink)", color: "#FFFFFF" } : undefined}>{w.period(d)}</Link>)}
          <AdminAction action="insights-refresh" payload={{ days: 35 }} label={w.refresh} tone="blue" />
        </div>
      </div>
      {v.nothingYet && <div className="notice">{w.nothingYet}</div>}

      {summary && <div className="admin-card" data-testid="ai-summary"><span className="eyebrow" style={{ color: "var(--grape)" }}>{w.summary}</span><p style={{ fontSize: 17, lineHeight: 1.6, margin: "8px 0 0" }}>{summary.body}</p></div>}

      <div className="admin-card" data-testid="insight-feed">
        <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>{w.feed}</h2>
        {feed.length === 0 ? <p className="muted" style={{ margin: 0 }}>{w.feedNone}</p> : feed.map((r) => (
          <div className="ins" key={r.id} data-testid="insight">
            <span className={`sev ${r.severity}`}><i aria-hidden="true" />{w.severity[r.severity] || r.severity}</span>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <b style={{ fontSize: 16 }}>{r.title}</b>
              <span className="muted" style={{ fontSize: 14 }}>{r.body}</span>
              {r.action && <span style={{ fontSize: 14 }}><b>{w.whatToDo}</b> {r.action}</span>}
              {r.link && <Link className="blue" href={r.link} style={{ fontSize: 14, fontWeight: 700 }}>{w.open}</Link>}
            </div>
            <span className="pill-row" style={{ flexWrap: "nowrap" }}>
              <AdminAction action="insight" payload={{ id: r.id, status: "done" }} label={w.done} tone="soft" />
              <AdminAction action="insight" payload={{ id: r.id, status: "dismissed" }} label={w.dismiss} tone="soft" />
            </span>
          </div>
        ))}
      </div>

      {v.groups.map((g) => (
        <div key={g.name} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{g.name}</h2>
          <div className="kpis">
            {g.kpis.map((k) => (
              <div className="kpi" key={k.key} title={k.hint} data-testid={`kpi-${k.key}`}>
                <span className="l">{k.label}</span>
                <span className="v">{k.value}</span>
                <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  {k.delta ? <span className={`d ${k.delta.good}`}>{arrow(k.delta.dir)} {k.delta.dir === "flat" ? w.noChange : k.delta.text}</span> : <span className="d flat">–</span>}
                  {k.spark && <Spark values={k.spark} />}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="dash2">
        {v.charts.map((c) => <div className="admin-card" key={c.key}><TrendChart title={c.title} points={c.points} fmt={c.fmt} kind={c.kind} testId={`chart-${c.key}`} /></div>)}
      </div>

      <div className="dash2">
        <div className="admin-card"><BarList title={w.funnel} rows={v.funnel} fmt="count" testId="funnel" note={w.funnelNote} /></div>
        <div className="admin-card" id="sources"><BarList title={w.sources} rows={v.sources} fmt="count" testId="sources" note={w.sourcesNote} /></div>
        <div className="admin-card"><BarList title={w.salesSources} rows={v.salesSources} fmt="money" testId="sales-sources" /></div>
        <div className="admin-card"><BarList title={w.devices} rows={v.devices} fmt="count" /></div>
        <div className="admin-card"><BarList title={w.pages} rows={v.pages} fmt="count" note={w.pagesNote} /></div>
        <div className="admin-card"><BarList title={w.states} rows={v.states} fmt="count" note={w.statesNote} /></div>
        <div className="admin-card"><BarList title={w.via} rows={v.via} fmt="count" testId="via" /></div>
        <div className="admin-card"><BarList title={w.leads} rows={v.leads} fmt="count" note={w.leadsNote} /></div>
      </div>

      <div className="admin-card" style={{ overflowX: "auto" }}>
        <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{w.byCategory}</h2>
        <table className="table" data-testid="cat-table"><thead><tr>{w.categoryColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{v.categories.length ? v.categories.map((r) => <tr key={r.c}><td><Link className="blue" href={`/for-sale/${r.c}`}>{r.label}</Link></td><td>{r.live}</td><td>{r.listed}</td><td>{r.sold}</td><td>{r.gmv}</td><td>{r.st}</td><td>{r.bpl}</td></tr>)
            : <tr><td colSpan={7} className="muted">{w.nothing}</td></tr>}</tbody></table>
      </div>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{w.byState}</h2>
        <table className="table" data-testid="state-table"><thead><tr>{w.stateColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{v.stateRows.length ? v.stateRows.map((r) => <tr key={r.s}><td>{r.label}</td><td>{r.listed}</td><td>{r.sold}</td><td>{r.gmv}</td><td>{r.visitors}</td></tr>)
            : <tr><td colSpan={5} className="muted">{w.nothing}</td></tr>}</tbody></table>
      </div>

      <div className="dash2" id="searches">
        <div className="admin-card"><BarList title={w.searches} rows={searches.map(([q, n]) => ({ label: q, value: n }))} fmt="count" testId="top-searches" note={w.searchesNote} /></div>
        <div className="admin-card"><BarList title={w.zero} rows={zero.map(([q, n]) => ({ label: q, value: n }))} fmt="count" testId="zero-searches" note={w.zeroNote} /></div>
      </div>

      <BriefingSettings value={(cfg?.value || {}) as Record<string, never>} />
      <p className="hint">{w.footnote[0]}<Link className="blue" href="/admin/seo">{w.footnote[1]}</Link>{w.footnote[2]}</p>
    </>
  );
}
