"use client";
import { useState } from "react";
import { ALERT_KINDS, alertOn, type AlertPrefs } from "@/lib/alerts";
import { isRemindHours, REMIND_CHOICES, REMIND_HINT } from "@/lib/reminders";

const ROWS: [string, string][] = [["outbid", "You've been outbid"], ["ending", "Watched vehicle ending in 1 hour"], ["won", "You've won, or payment is due"], ["searches", "New match for a saved search"], ["price_drop", "Price drop on a watched Buy Now vehicle"], ["marketing", "News and featured vehicles"]];
// With every vehicle in a live auction, "ending" is the hour-before reminder and there are no Buy Now prices to drop.
const LIVE_ROWS: [string, string][] = ROWS.filter(([k]) => k !== "price_drop").map(([k, l]) => [k, k === "ending" ? "Watched vehicle due in the live auction within the hour" : l]);

// The marketplace (migrations 44 to 52): listings of every kind, questions to and from sellers (migration 51).
const MARKET_ROWS: [string, string][] = [["outbid", "You've been outbid"], ["ending", "Watchlist reminders: something you're watching closes soon"], ["won", "You've won or bought something"],
  ["question", "Questions: a new one on your listing, or an answer to yours"], ["searches", "New match for a saved search"],
  ["favourites", "A favourite seller lists something new"], ["price_drop", "Price drop on a watched listing"], ["marketing", "News and featured listings"]];

// The weekly auction (migration 40): no Buy Now prices to drop, and "ending" is a watched truck's close.
const WEEKLY_ROWS: [string, string][] = ROWS.filter(([k]) => k !== "price_drop");

export function NotifySettings({ initial, token, liveOnly, weekly, market = false, remindDefault }: { initial: AlertPrefs | null; token?: string; liveOnly?: boolean; weekly?: boolean; market?: boolean; remindDefault?: number | null }) {
  // every kind with what the member gets now (a kind they haven't set does what the database does: src/lib/alerts.ts)
  const [n, setN] = useState<Record<string, { sms: boolean; email: boolean }>>(() => Object.fromEntries(ALERT_KINDS.map((k) => [k, { sms: alertOn(initial, k, "sms", market), email: alertOn(initial, k, "email", market) }])));
  // the marketplace sends email and push, never a text (push is chosen in the app)
  const channels = market ? (["email"] as const) : (["sms", "email"] as const);
  const [remind, setRemind] = useState<number | null>(isRemindHours(remindDefault) ? remindDefault : remindDefault === null ? null : 1);
  const [saved, setSaved] = useState(false);
  const post = (body: Record<string, unknown>) => fetch(`/api/notify-settings${token ? `?t=${encodeURIComponent(token)}` : ""}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  async function flip(k: string, ch: "sms" | "email") {
    const next = { ...n, [k]: { ...n[k], [ch]: !n[k]?.[ch] } };
    setN(next);
    await post({ notify: next });
    setSaved(true);
  }
  async function pickRemind(v: string) {
    const h = v ? Number(v) : null;
    setRemind(h);
    await post({ remindDefault: h });
    setSaved(true);
  }
  return (
    <div id="notifications">
      <h2 className="d3" style={{ fontSize: 36, marginBottom: 8 }}>Notifications.</h2>
      {(market ? MARKET_ROWS : liveOnly && weekly ? WEEKLY_ROWS : liveOnly ? LIVE_ROWS : ROWS).map(([k, label]) => (
        <div className="check" key={k} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <b>{label}</b>
          <span style={{ display: "flex", gap: 18 }}>
            {channels.map((ch) => (
              <button key={ch} className="switch" role="switch" aria-checked={!!n[k]?.[ch]} onClick={() => flip(k, ch)} aria-label={`${ch} for ${label}`}><span className="track"><span className="knob" /></span>{ch === "sms" ? "SMS" : "Email"}</button>
            ))}
          </span>
        </div>
      ))}
      {market && (
        <label className="check" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}><b>Reminder for things you watch</b><span className="muted" style={{ fontSize: 14 }}>{REMIND_HINT}</span></span>
          <select className="input" style={{ width: "auto", height: 44, fontSize: 15, fontWeight: 700 }} value={remind ?? ""} onChange={(e) => pickRemind(e.target.value)} data-testid="remind-default">
            {REMIND_CHOICES.map(([k, label]) => <option key={label} value={k ?? ""}>{label}</option>)}
          </select>
        </label>
      )}
      <p className="hint" style={{ marginTop: 12 }}>{saved ? "Saved. " : ""}{market
        ? "Messages about what you buy and sell always go out, by email and on the Tyrebiter app. Choose push alerts in the app. We send alerts as fast as we can, but delivery isn't guaranteed, so keep an eye on anything you really want."
        : "Payment and account messages always go out by SMS and email. We send alerts as fast as we can, but delivery isn't guaranteed, so keep an eye on auctions you care about."}</p>
    </div>
  );
}
