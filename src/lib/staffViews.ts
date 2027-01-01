// What the information machine's staff pages work out to show, the same on both websites: Insights' tiles, charts and
// breakdowns from the database's totals, Site health's hours and the clock's minutes, and Claude's answers as a little
// Markdown (paragraphs, lists, bold, code and web links), never as HTML. Pure.
import { CAT, STATE_NAMES } from "./vehicles.ts";
import { DISCOVER_ORDER } from "./marketplace.ts";
import { ago } from "./healthChecks.ts";
import { asAddress } from "./safePath.ts";
import { DEVICE_LABELS, FUNNEL, KPIS, MARKET_FUNNEL, MARKET_KPIS, MARKET_PAGE_LABELS, MARKET_VIA_LABELS, PAGE_LABELS, SOURCE_LABELS, VIA_LABELS,
  breakdown, fmtValue, kpiDelta, kpiValue, type Fmt, type Totals } from "./metrics.ts";
import { INSIGHTS_PAGE } from "./staffWords.ts";

// ----- Insights -----

/** The daily lines a page charts, as they come from the database: metric → day → value. */
export type Series = Record<string, Record<string, number>>;
export interface BarRow { label: string; value: number; sub?: string }

/** Every day from the first to the last, as "YYYY-MM-DD". */
export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`) && out.length < 400; t += 86400e3) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/**
 * Admin → Insights, worked out: the tiles by group (each against the period before, with a sparkline), the charts,
 * the funnel and the breakdowns, and the tables by category and state. The marketplace's own KPIs, labels and
 * categories in the marketplace; the agent model's otherwise.
 */
export function insightsView(input: { cur: Totals; prev: Totals; series: Series; from: string; to: string; market: boolean }) {
  const { cur, prev, series, market } = input;
  const w = INSIGHTS_PAGE;
  const days = dayList(input.from, input.to);
  const pts = (m: string) => days.map((d) => ({ day: d, value: Number(series[m]?.[d] || 0) }));
  const kpis = market ? MARKET_KPIS : KPIS;
  const groups = [...new Set(kpis.map((k) => k.group))].map((name) => ({
    name,
    kpis: kpis.filter((k) => k.group === name).map((k) => ({
      key: k.key, label: k.label, hint: k.hint, value: fmtValue(kpiValue(k.key, cur), k.fmt), delta: kpiDelta(k, cur, prev),
      spark: series[k.key] ? pts(k.key).map((p) => p.value) : null,
    })),
  }));
  const count = (n: number) => fmtValue(n, "count");
  const funnelSteps = (market ? MARKET_FUNNEL : FUNNEL).map(([m, label]) => ({ label, value: cur.sum[m] || 0 }));
  const funnel: BarRow[] = funnelSteps.map((f, i) => ({
    label: f.label, value: f.value,
    sub: i && funnelSteps[i - 1].value && f.value <= funnelSteps[i - 1].value ? `${Math.round((f.value / funnelSteps[i - 1].value) * 100)}%` : undefined,
  }));
  const pageLabels = market ? MARKET_PAGE_LABELS : PAGE_LABELS;
  const viaLabels = market ? MARKET_VIA_LABELS : VIA_LABELS;
  const cats = market ? DISCOVER_ORDER : Object.keys(CAT);
  return {
    nothingYet: !Object.keys(cur.sum).length,
    groups,
    charts: w.charts.map(([key, title, fmt, kind]) => ({ key, title: !market && key === "gmv" ? "Vehicle sales per day" : title, fmt: fmt as Fmt, kind, points: pts(key) })),
    funnel,
    sources: breakdown(cur, "visitors", "src").map(([s, v]): BarRow => ({ label: SOURCE_LABELS[s] || s, value: v, sub: (cur.sum[`signups|src:${s}`] || 0) ? w.joined(count(cur.sum[`signups|src:${s}`])) : undefined })),
    salesSources: breakdown(cur, "gmv", "src").map(([s, v]): BarRow => ({ label: SOURCE_LABELS[s] || s, value: v, sub: w.sold(count(cur.sum[`sales|src:${s}`] || 0)) })),
    devices: breakdown(cur, "visitors", "dev").map(([s, v]): BarRow => ({ label: DEVICE_LABELS[s] || s, value: v })),
    pages: breakdown(cur, "views", "page").map(([s, v]): BarRow => ({ label: pageLabels[s] || s, value: v })),
    states: breakdown(cur, "visitors", "region").filter(([s]) => s !== "?").map(([s, v]): BarRow => ({ label: STATE_NAMES[s] || (s === "overseas" ? w.overseas : s), value: v })),
    via: breakdown(cur, "sales", "via").map(([s, v]): BarRow => ({ label: viaLabels[s] || s, value: v })),
    leads: breakdown(cur, "partner_leads", "kind").map(([s, v]): BarRow => ({ label: s[0].toUpperCase() + s.slice(1), value: v, sub: w.clicks(count(cur.sum[`partner_clicks|kind:${s}`] || 0)) })),
    categories: cats.map((c) => {
      const closed = cur.sum[`lots_closed|cat:${c}`] || 0, sold = cur.sum[`sales|cat:${c}`] || 0;
      return { c, label: CAT[c]?.label || c, live: cur.latest[`live_lots|cat:${c}`] || 0, listed: cur.sum[`lots_published|cat:${c}`] || 0, sold,
        gmv: fmtValue(cur.sum[`gmv|cat:${c}`] || 0, "money"), st: fmtValue(closed ? Math.min(1, sold / closed) : null, "pct"),
        bpl: fmtValue(closed ? (cur.sum[`bids_on_closed|cat:${c}`] || 0) / closed : null, "ratio") };
    }).filter((r) => r.live || r.listed || r.sold),
    stateRows: Object.keys(STATE_NAMES).filter((s) => cur.sum[`lots_published|state:${s}`] || cur.sum[`sales|state:${s}`] || cur.sum[`visitors|region:${s}`])
      .map((s) => ({ s, label: STATE_NAMES[s], listed: cur.sum[`lots_published|state:${s}`] || 0, sold: cur.sum[`sales|state:${s}`] || 0,
        gmv: fmtValue(cur.sum[`gmv|state:${s}`] || 0, "money"), visitors: fmtValue(cur.sum[`visitors|region:${s}`] || 0, "count") })),
  };
}

// ----- Site health -----

/** An hour on Brisbane's clock (always UTC+10): "2026-12-18T13", as error_hours() keys them. */
export const brisbaneHour = (t: number) => new Date(t + 10 * 3600e3).toISOString().slice(0, 13);

/** The last n hours, oldest first, with the count for each. */
export function hourPoints(hours: Record<string, number> | null | undefined, now = Date.now(), n = 48) {
  return Array.from({ length: n }, (_, i) => brisbaneHour(now - (n - 1 - i) * 3600e3)).map((k) => ({ day: k, value: Number(hours?.[k] || 0) }));
}

/** The clock's last hour, a minute at a time (most recent last): ran, part of it failed, didn't run, or no runs ever. */
export type Beat = "ok" | "part" | "miss" | "none";
export function clockBeat(runs: { started_at: string; ms: number | null; ok: boolean }[], ever: boolean, now = Date.now()): Beat[] {
  return Array.from({ length: 60 }, (_, i) => {
    const from = now - (60 - i) * 60_000, to = from + 60_000;
    const inMin = runs.filter((x) => { const t = new Date(x.started_at).getTime(); return t >= from && t < to; });
    if (!inMin.length) return ever ? "miss" : "none";
    return inMin.every((x) => x.ok && x.ms != null) ? "ok" : inMin.some((x) => x.ms == null && now - new Date(x.started_at).getTime() < 6 * 60_000) ? "ok" : "part";
  });
}

/** How long ago, in words ("3 minutes"), from a time. */
export const agoFrom = (iso: string | null | undefined, now = Date.now()) => (iso ? ago(Math.max(0, now - new Date(iso).getTime())) : "");

/** The areas in the page's order, then any others the checks have. */
export function areaOrder(order: string[], present: string[]): string[] {
  return order.concat([...new Set(present)].filter((a) => !order.includes(a))).filter((a) => present.includes(a));
}

// ----- Claude's answers, as a little Markdown -----

export type MdInline = { kind: "text" | "b" | "code"; text: string } | { kind: "a"; text: string; href: string };
export type MdBlock = { kind: "p"; lines: MdInline[][] } | { kind: "ul" | "ol"; items: MdInline[][] } | { kind: "pre"; text: string };

/** A line's bold, code and web links (only https and http links; anything else stays text). */
export function mdInline(text: string): MdInline[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g).filter((p) => p !== "").map((p): MdInline => {
    if (/^\*\*[^*]+\*\*$/.test(p)) return { kind: "b", text: p.slice(2, -2) };
    if (/^`[^`]+`$/.test(p)) return { kind: "code", text: p.slice(1, -1) };
    const l = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(p), href = l && asAddress(l[2]);
    return l && href ? { kind: "a", text: l[1], href } : { kind: "text", text: p };
  });
}

/** Paragraphs (a heading's #s dropped), bulleted and numbered lists, and code blocks. */
export function mdBlocks(text: string): MdBlock[] {
  return text.replace(/\r/g, "").split(/\n{2,}/).map((b): MdBlock => {
    const lines = b.split("\n").filter((l) => l.trim());
    if (lines.length && lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l))) {
      return { kind: /^\s*\d/.test(lines[0]) ? "ol" : "ul", items: lines.map((l) => mdInline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""))) };
    }
    if (/^```/.test(b)) return { kind: "pre", text: b.replace(/^```\w*\n?|```$/g, "") };
    return { kind: "p", lines: lines.map((l) => mdInline(l.replace(/^#+\s*/, ""))) };
  });
}
