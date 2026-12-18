import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { TrendChart } from "@/components/admin/Charts";
import { brisbaneDay, fmtValue } from "@/lib/metrics";
import { expectedCtr } from "@/lib/seo";
import { gscConfigured } from "@/lib/seoEngine";
import { loadSeries } from "@/lib/insights";
import { env } from "@/lib/env";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { SEO_PAGE } from "@/lib/staffWords";
import { dateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

const ORDER: Record<string, number> = { act: 0, watch: 1, info: 2 };
type Issue = { id: number; kind: string; target: string; lot_id: number | null; severity: string; message: string; fix: string | null; first_seen: string };
type Top = { key: string; clicks: number; impressions: number; ctr: number; position: number };

// Search engines: what the nightly audit found, what Google says about how people find us (once Search
// Console is connected), and the automatic pings. Admin only. Words: SEO_PAGE (both websites; this one's on Vercel).
export default async function Seo() {
  await requireAdmin();
  const db = supabaseAdmin();
  const days = 28;
  const from = brisbaneDay(-(days - 1)), to = brisbaneDay(0);
  const [{ data: issues }, { data: google }, { data: queries }, { data: pages }, { data: opp }, { data: seo }, { data: sell }] = await Promise.all([
    db.from("seo_issues").select("id, kind, target, lot_id, severity, message, fix, first_seen").is("resolved_at", null).order("last_seen", { ascending: false }).limit(500),
    loadSeries(db, from, to, ["visitors"], "src:google").then((r) => ({ data: r.visitors })),
    db.rpc("seo_top", { p_days: days, p_by: "query", p_limit: 25 }),
    db.rpc("seo_top", { p_days: days, p_by: "page", p_limit: 15 }),
    db.rpc("seo_opportunities", { p_days: days, p_limit: 15 }),
    db.from("settings").select("value").eq("key", "seo").maybeSingle(),
    db.from("settings").select("value").eq("key", "selling").maybeSingle(),
  ]);
  const w = SEO_PAGE;
  const market = isMarketplace(sell?.value as SellingSettings);
  const list = ((issues || []) as Issue[]).sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const bySev = (s: string) => list.filter((i) => i.severity === s).length;
  const g = new Map(Object.entries((google || {}) as Record<string, number>));
  const pts = Array.from({ length: days }, (_, i) => brisbaneDay(-(days - 1 - i))).map((d) => ({ day: d, value: g.get(d) || 0 }));
  const connected = gscConfigured();
  const cfg = (seo?.value || {}) as { indexnow?: boolean; indexnow_last?: string };
  const q = (queries || []) as Top[], p = (pages || []) as Top[];
  const o = (opp || []) as { query: string; page: string; impressions: number; clicks: number; position: number; ctr: number }[];

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}><h1 className="d2">{w.heading}</h1><p className="muted" style={{ margin: 0 }}>{w.lede}</p></div>
        <div className="pill-row">
          <AdminAction action="seo-audit" payload={{}} label={w.audit} tone="blue" />
          <AdminAction action="indexnow" payload={{}} label={w.ping} tone="soft" />
          {connected && <AdminAction action="gsc-sync" payload={{}} label={w.google} tone="soft" />}
        </div>
      </div>

      <div className="kpis">
        <div className="kpi"><span className="l">{w.kpis.visitors}</span><span className="v">{fmtValue(pts.reduce((a, b) => a + b.value, 0), "count")}</span></div>
        <div className="kpi" data-testid="seo-act"><span className="l">{w.kpis.act}</span><span className="v">{bySev("act")}</span></div>
        <div className="kpi"><span className="l">{w.kpis.improve}</span><span className="v">{bySev("watch") + bySev("info")}</span></div>
        <div className="kpi"><span className="l">{w.kpis.console}</span><span className="v" style={{ fontSize: 20 }}>{connected ? w.connected : w.notConnected}</span></div>
        <div className="kpi"><span className="l">{w.kpis.ping}</span><span className="v" style={{ fontSize: 20 }}>{cfg.indexnow === false ? w.off : cfg.indexnow_last ? dateTime(cfg.indexnow_last) : w.notYet}</span></div>
      </div>

      <div className="admin-card"><TrendChart title={w.chart} points={pts} fmt="count" kind="line" testId="chart-google" /></div>

      <div className="admin-card" data-testid="seo-issues">
        <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>{w.issues}</h2>
        {list.length === 0 ? <p className="muted" style={{ margin: 0 }}>{w.noIssues}</p> : list.slice(0, 200).map((i) => (
          <div className="ins" key={i.id}>
            <span className={`sev ${i.severity}`}><i aria-hidden="true" />{w.severity[i.severity] || i.severity}</span>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <b style={{ fontSize: 15 }}>{i.lot_id ? <Link className="blue" href={market ? `/admin/listings/${i.lot_id}` : `/admin/lots/${i.lot_id}`}>{market ? w.listing(i.lot_id) : `Lot ${i.lot_id}`}</Link> : <a className="blue" href={`${env.siteUrl}${i.target}`} target="_blank" rel="noreferrer">{i.target}</a>}: {i.message}</b>
              {i.fix && <span className="muted" style={{ fontSize: 14 }}><b>{w.fix}</b> {i.fix}</span>}
            </div>
            <span className="muted" style={{ fontSize: 13, whiteSpace: "nowrap" }}>{w.since(dateTime(i.first_seen))}</span>
          </div>
        ))}
        {list.length > 200 && <p className="hint">{w.more(list.length - 200)}</p>}
      </div>

      {!connected ? (
        <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="gsc-setup">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.setup.title}</h2>
          <p className="muted" style={{ margin: 0 }}>{w.setup.lede}</p>
          <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6, fontSize: 15 }}>{w.setup.steps.vercel.map((step) => <li key={step}>{step}</li>)}</ol>
          <p className="hint" style={{ margin: 0 }}>{w.setup.sitemap(env.siteUrl)}</p>
        </div>
      ) : (
        <>
          <div className="admin-card" style={{ overflowX: "auto" }} data-testid="gsc-opportunities">
            <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>{w.win}</h2>
            <p className="muted" style={{ margin: "0 0 8px" }}>{w.winNote}</p>
            <table className="table"><thead><tr>{w.winColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{o.length ? o.map((r) => {
                const low = Number(r.impressions) >= 100 && Number(r.ctr) < expectedCtr(Number(r.position)) / 2;
                return <tr key={r.query}><td>{r.query}</td><td><a className="blue" href={`${env.siteUrl}${r.page}`} target="_blank" rel="noreferrer">{r.page}</a></td><td>{fmtValue(Number(r.impressions), "count")}</td><td>{fmtValue(Number(r.clicks), "count")}</td><td>{Number(r.position).toFixed(1)}</td><td>{low ? w.rewrite : w.fine}</td></tr>;
              }) : <tr><td colSpan={6} className="muted">{w.lateData}</td></tr>}</tbody></table>
          </div>
          <div className="dash2">
            <div className="admin-card" style={{ overflowX: "auto" }}>
              <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{w.topSearches}</h2>
              <table className="table"><thead><tr>{w.topSearchColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>{q.length ? q.map((r) => <tr key={r.key}><td>{r.key}</td><td>{fmtValue(Number(r.clicks), "count")}</td><td>{fmtValue(Number(r.impressions), "count")}</td><td>{Number(r.position).toFixed(1)}</td></tr>) : <tr><td colSpan={4} className="muted">{w.noData}</td></tr>}</tbody></table>
            </div>
            <div className="admin-card" style={{ overflowX: "auto" }}>
              <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{w.topPages}</h2>
              <table className="table"><thead><tr>{w.topPageColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>{p.length ? p.map((r) => <tr key={r.key}><td><a className="blue" href={`${env.siteUrl}${r.key}`} target="_blank" rel="noreferrer">{r.key}</a></td><td>{fmtValue(Number(r.clicks), "count")}</td><td>{fmtValue(Number(r.ctr), "pct")}</td></tr>) : <tr><td colSpan={3} className="muted">{w.noData}</td></tr>}</tbody></table>
            </div>
          </div>
        </>
      )}

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.automatic}</h2>
        <ul style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6, fontSize: 15 }}>
          {market ? w.does.map((d) => <li key={d}>{d}</li>) : <>
            <li>Every vehicle page has a search title and description built from its facts (year, make, model, kilometres, place, price with the all-in amount), structured data Google can show as a rich result, breadcrumbs, and its photos in the sitemap.</li>
            {w.does.slice(1).map((d) => <li key={d}>{d}</li>)}
          </>}
        </ul>
      </div>
    </>
  );
}
