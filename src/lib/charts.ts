// The staff pages' small charts (Insights, SEO, Site health), worked out the same way on both websites: one series
// each (the title names it, so no legend), brand blue for the data, a hairline grid, and the numbers always there
// without hovering (the end value or total in the caption). Pure: each website draws what this works out.
import { fmtValue, type Fmt } from "./metrics.ts";

export const CHART_COLOURS = { series: "#2F5BFF", grid: "#E3E3E8", muted: "#6E6E73", spark: "#A1A1A6" };
export const CHART_WORDS = {
  empty: "No data yet. Numbers fill in as the clock runs (every 15 minutes).",
  nothing: "Nothing yet.",
};

/** Clean axis ticks: 0, then round steps up to just above the max. */
export function chartTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(Math.round(v * 100) / 100);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

/** An axis label: "$12K", "40%", "1.5M". */
export function chartShort(v: number, fmt: Fmt): string {
  const k = (x: number) => String(Math.round(x * 10) / 10);
  if (fmt === "money") return v >= 1e6 ? `$${k(v / 1e6)}M` : v >= 1e3 ? `$${k(v / 1e3)}K` : `$${Math.round(v)}`;
  if (fmt === "pct") return `${Math.round(v * 100)}%`;
  return v >= 1e6 ? `${k(v / 1e6)}M` : v >= 1e4 ? `${k(v / 1e3)}K` : v.toLocaleString("en-AU");
}

/** A day ("2026-12-18"): "18 Dec". */
export const chartDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
/** A month ("2026-11-01"): "Nov 2026" (the dealer dashboard's market insights, migration 141). */
export function chartMonth(d: string): string {
  const [y, m] = d.slice(0, 7).split("-").map(Number);
  return y && m ? `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}` : d;
}
/** An hour ("2026-12-18T15", Brisbane time): "Fri 3 pm". */
export function chartHour(k: string): string {
  const h = Number(k.slice(11, 13));
  const d = new Date(`${k.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short" });
  return `${d} ${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
}

export interface TrendPoint { day: string; value: number }
export type TrendKind = "column" | "line";
export type TrendUnit = "days" | "hours" | "weeks" | "months";

/** What the chart's caption says without hovering: the total for money and counts (unless they're levels, as a month's
 *  stock or average price is: then the latest), else the latest value. */
export function trendCaption(points: TrendPoint[], fmt: Fmt, total?: boolean): string {
  const sum = points.reduce((a, p) => a + p.value, 0);
  const last = points[points.length - 1];
  return (total ?? (fmt === "money" || fmt === "count")) ? `${fmtValue(sum, fmt)} in total` : last ? `Latest ${fmtValue(last.value, fmt)}` : "";
}

/** Everything a trend chart draws at a width: the grid with its labels, the columns or the line, and the dates. */
export function trendLayout(points: TrendPoint[], w: number, fmt: Fmt, kind: TrendKind = "column", unit: TrendUnit = "days") {
  const h = 190, padL = 46, padR = 12, padT = 12, padB = 26;
  const label = unit === "hours" ? chartHour : unit === "months" ? chartMonth : chartDay;
  const n = points.length;
  const ticks = chartTicks(Math.max(0, ...points.map((p) => p.value)));
  const top = ticks[ticks.length - 1] || 1;
  const iw = w - padL - padR, ih = h - padT - padB;
  const x = (i: number) => padL + (n <= 1 ? iw / 2 : (iw * (i + 0.5)) / n);
  const y = (v: number) => padT + ih - (v / top) * ih;
  const bw = Math.max(2, Math.min(24, iw / Math.max(1, n) - 2));
  const bars = kind !== "column" ? [] : points.flatMap((p, i) => {
    const bh = Math.max(0, y(0) - y(p.value));
    const r = Math.min(4, bw / 2, bh);
    const x0 = x(i) - bw / 2, y0 = y(p.value);
    return bh > 0 ? [{ i, key: p.day, d: `M${x0},${y(0)} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + bw - r} Q${x0 + bw},${y0} ${x0 + bw},${y0 + r} V${y(0)} Z` }] : [];
  });
  const line = kind === "line" && n ? points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join(" ") : null;
  const lastDot = kind === "line" && n ? { x: x(n - 1), y: y(points[n - 1].value) } : null;
  const axis = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i && n > 0)
    .map((i) => ({ i, x: x(i), label: label(points[i].day), anchor: (i === 0 && n > 1 ? "start" : i === n - 1 && n > 1 ? "end" : "middle") as "start" | "end" | "middle" }));
  return {
    w, h, n, padL, padR, padT, ih, iw, bars, line, lastDot, axis,
    grid: ticks.map((v) => ({ v, y: y(v), label: chartShort(v, fmt) })),
    x, y, label,
    /** the point under a pointer this far from the chart's left edge, or null */
    at: (px: number) => { const i = Math.floor(((px - padL) / iw) * n); return i >= 0 && i < n ? i : null; },
    /** where the tooltip goes for a point */
    tipLeft: (i: number) => Math.min(w - 150, Math.max(0, x(i) - 70)),
  };
}

/** Horizontal bars for a breakdown: each row's share of the biggest (at least a sliver when there's anything). */
export function barWidths(rows: { value: number }[]): number[] {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return rows.map((r) => (max ? Math.max(1.5, (r.value / max) * 100) : 0));
}

/** A 30-point sparkline for a stat tile: the path, and the latest point. */
export function sparkLayout(values: number[]) {
  if (values.length < 2) return null;
  const w = 96, h = 26, max = Math.max(...values, 0), min = Math.min(...values, 0);
  const x = (i: number) => (i / (values.length - 1)) * (w - 6) + 3;
  const y = (v: number) => h - 3 - ((v - min) / (max - min || 1)) * (h - 6);
  return { w, h, d: values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" "), cx: x(values.length - 1), cy: y(values[values.length - 1]) };
}
