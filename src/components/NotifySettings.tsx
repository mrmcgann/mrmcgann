"use client";
import { useState } from "react";

const ROWS: [string, string][] = [["outbid", "You've been outbid"], ["ending", "Watched vehicle ending in 1 hour"], ["won", "You've won, or payment is due"], ["searches", "New match for a saved search"], ["price_drop", "Price drop on a watched Buy Now vehicle"], ["marketing", "News and featured vehicles"]];
// With every vehicle in a live auction, "ending" is the hour-before reminder and there are no Buy Now prices to drop.
const LIVE_ROWS: [string, string][] = ROWS.filter(([k]) => k !== "price_drop").map(([k, l]) => [k, k === "ending" ? "Watched vehicle due in the live auction within the hour" : l]);

// The marketplace (migrations 44 to 52): listings of every kind, questions to and from sellers (migration 51).
const MARKET_ROWS: [string, string][] = [["outbid", "You've been outbid"], ["ending", "Watched listing closing soon"], ["won", "You've won or bought something"],
  ["question", "Questions: a new one on your listing, or an answer to yours"], ["searches", "New match for a saved search"], ["price_drop", "Price drop on a watched listing"],
  ["marketing", "News and featured listings"]];

// The weekly auction (migration 40): no Buy Now prices to drop, and "ending" is a watched truck's close.
const WEEKLY_ROWS: [string, string][] = ROWS.filter(([k]) => k !== "price_drop");

export function NotifySettings({ initial, token, liveOnly, weekly, market = false }: { initial: Record<string, { sms: boolean; email: boolean }>; token?: string; liveOnly?: boolean; weekly?: boolean; market?: boolean }) {
  const [n, setN] = useState(initial);
  const [saved, setSaved] = useState(false);
  async function flip(k: string, ch: "sms" | "email") {
    const next = { ...n, [k]: { ...n[k], [ch]: !n[k]?.[ch] } };
    setN(next);
    await fetch(`/api/notify-settings${token ? `?t=${encodeURIComponent(token)}` : ""}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notify: next }) });
    setSaved(true);
  }
  return (
    <div id="notifications">
      <h2 className="d3" style={{ fontSize: 36, marginBottom: 8 }}>Notifications.</h2>
      {(market ? MARKET_ROWS : liveOnly && weekly ? WEEKLY_ROWS : liveOnly ? LIVE_ROWS : ROWS).map(([k, label]) => (
        <div className="check" key={k} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <b>{label}</b>
          <span style={{ display: "flex", gap: 18 }}>
            {(["sms", "email"] as const).map((ch) => (
              <button key={ch} className="switch" role="switch" aria-checked={!!n[k]?.[ch]} onClick={() => flip(k, ch)} aria-label={`${ch} for ${label}`}><span className="track"><span className="knob" /></span>{ch === "sms" ? "SMS" : "Email"}</button>
            ))}
          </span>
        </div>
      ))}
      <p className="hint" style={{ marginTop: 12 }}>{saved ? "Saved. " : ""}Payment and account messages always go out by SMS and email. We send alerts as fast as we can, but delivery isn&apos;t guaranteed, so keep an eye on auctions you care about.</p>
    </div>
  );
}
