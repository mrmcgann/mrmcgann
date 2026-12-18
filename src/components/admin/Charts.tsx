"use client";
import { useEffect, useRef, useState } from "react";
import { fmtValue, type Fmt } from "@/lib/metrics";
import { CHART_COLOURS as C, CHART_WORDS, barWidths, sparkLayout, trendCaption, trendLayout, type TrendPoint } from "@/lib/charts";

// Small, quiet charts for the staff pages: one series each (the title names it, so no legend), brand blue for the
// data, hairline grid, a crosshair and tooltip on hover or keyboard focus, and the numbers always available without
// hovering (the end value is labelled; every value is in the table below). What they draw is worked out by
// src/lib/charts.ts, the same for both websites.

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function TrendChart({ title, points, fmt, kind = "column", testId, unit = "days", empty }: { title: string; points: TrendPoint[]; fmt: Fmt; kind?: "column" | "line"; testId?: string;
  unit?: "days" | "hours"; empty?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const L = trendLayout(points, w, fmt, kind, unit);
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => setHover(L.at(e.clientX - e.currentTarget.getBoundingClientRect().left));
  const tip = hover != null ? points[hover] : null;
  return (
    <figure className="viz" ref={ref} data-testid={testId}>
      <figcaption><b>{title}</b><span className="muted">{trendCaption(points, fmt)}</span></figcaption>
      {L.n === 0 ? <div className="viz-empty muted">{empty || CHART_WORDS.empty}</div> : (
        <div style={{ position: "relative" }}>
          <svg width={w} height={L.h} role="img" aria-label={`${title}, ${L.n} ${unit}`} tabIndex={0}
            onPointerMove={onMove} onPointerLeave={() => setHover(null)}
            onKeyDown={(e) => { if (e.key === "ArrowRight") setHover((v) => Math.min(L.n - 1, (v ?? -1) + 1)); if (e.key === "ArrowLeft") setHover((v) => Math.max(0, (v ?? L.n) - 1)); }}
            onBlur={() => setHover(null)}>
            {L.grid.map((g) => <g key={g.v}><line x1={L.padL} x2={w - L.padR} y1={g.y} y2={g.y} stroke={C.grid} strokeWidth="1" /><text x={L.padL - 8} y={g.y + 4} textAnchor="end" fontSize="11" fill={C.muted} style={{ fontVariantNumeric: "tabular-nums" }}>{g.label}</text></g>)}
            {L.bars.map((b) => <path key={b.key} d={b.d} fill={C.series} opacity={hover == null || hover === b.i ? 1 : 0.55} />)}
            {L.line && <path d={L.line} fill="none" stroke={C.series} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
            {L.lastDot && <circle cx={L.lastDot.x} cy={L.lastDot.y} r="4" fill={C.series} stroke="#FFFFFF" strokeWidth="2" />}
            {L.axis.map((a) => <text key={a.i} x={a.x} y={L.h - 8} textAnchor={a.anchor} fontSize="11" fill={C.muted}>{a.label}</text>)}
            {hover != null && <line x1={L.x(hover)} x2={L.x(hover)} y1={L.padT} y2={L.padT + L.ih} stroke={C.muted} strokeWidth="1" />}
            {hover != null && kind === "line" && <circle cx={L.x(hover)} cy={L.y(points[hover].value)} r="4" fill={C.series} stroke="#FFFFFF" strokeWidth="2" />}
          </svg>
          {tip && hover != null && (
            <div className="viz-tip" style={{ left: L.tipLeft(hover), top: 4 }} role="status">
              <b>{fmtValue(tip.value, fmt)}</b><span className="muted">{L.label(tip.day)}</span>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}

/** Horizontal bars for a breakdown (one hue, biggest first, value at the tip). */
export function BarList({ title, rows, fmt, testId, note }: { title: string; rows: { label: string; value: number; sub?: string }[]; fmt: Fmt; testId?: string; note?: string }) {
  const widths = barWidths(rows);
  return (
    <figure className="viz" data-testid={testId}>
      <figcaption><b>{title}</b>{note && <span className="muted">{note}</span>}</figcaption>
      {rows.length === 0 ? <div className="viz-empty muted">{CHART_WORDS.nothing}</div> : (
        <div className="barlist">
          {rows.map((r, i) => (
            <div key={r.label} className="barrow" title={`${r.label}: ${fmtValue(r.value, fmt)}${r.sub ? ` · ${r.sub}` : ""}`} tabIndex={0}>
              <span className="bl">{r.label}</span>
              <span className="bt"><span className="bf" style={{ width: `${widths[i]}%` }} /></span>
              <span className="bv">{fmtValue(r.value, fmt)}{r.sub ? <span className="muted"> · {r.sub}</span> : null}</span>
            </div>
          ))}
        </div>
      )}
    </figure>
  );
}

/** A 30-point sparkline for a stat tile: context in grey, the latest point in blue. */
export function Spark({ values }: { values: number[] }) {
  const s = sparkLayout(values);
  if (!s) return null;
  return (
    <svg width={s.w} height={s.h} aria-hidden="true">
      <path d={s.d} fill="none" stroke={C.spark} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={s.cx} cy={s.cy} r="3" fill={C.series} />
    </svg>
  );
}
