"use client";
import { useState } from "react";
import { INSIGHTS_PAGE, NEWSLETTER_PAGE } from "@/lib/staffWords";

const b = INSIGHTS_PAGE.briefing;
const DAYS = NEWSLETTER_PAGE.days;

// When the briefing email goes to admins (Brisbane time).
export function BriefingSettings({ value }: { value: { daily?: boolean; weekly?: boolean; hour?: number; weekday?: number } }) {
  const [v, setV] = useState({ daily: !!value.daily, weekly: value.weekly !== false, hour: value.hour ?? 7, weekday: value.weekday ?? 1 });
  const [msg, setMsg] = useState("");
  async function save() {
    setMsg("");
    const res = await fetch("/api/admin/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "insights", value: { ...value, ...v } }) });
    setMsg(res.ok ? b.saved : b.failed);
  }
  async function sendNow() {
    setMsg(b.sending);
    const res = await fetch("/api/admin/briefing-send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "weekly" }) });
    const d = await res.json().catch(() => ({}));
    setMsg(res.ok ? b.sent(Number(d.queued) || 0) : d.error || b.sendFailed);
  }
  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="briefing-settings">
      <h2 style={{ fontSize: 22, fontWeight: 800 }}>{b.title}</h2>
      <p className="muted" style={{ margin: 0 }}>{b.note}</p>
      <label className="check" style={{ border: 0, padding: 0 }}><input type="checkbox" checked={v.weekly} onChange={(e) => setV({ ...v, weekly: e.target.checked })} /> {b.weekly} <select className="input" style={{ width: 150, height: 38, marginLeft: 6 }} value={v.weekday} onChange={(e) => setV({ ...v, weekday: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
      <label className="check" style={{ border: 0, padding: 0 }}><input type="checkbox" checked={v.daily} onChange={(e) => setV({ ...v, daily: e.target.checked })} /> {b.daily}</label>
      <label className="field" style={{ maxWidth: 220 }}><span>{b.at}</span><select className="input" value={v.hour} onChange={(e) => setV({ ...v, hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{NEWSLETTER_PAGE.hourLabel(h)}</option>)}</select></label>
      <div className="pill-row"><button className="btn btn-dark" onClick={save}>{b.save}</button><button className="btn btn-soft" onClick={sendNow} data-testid="briefing-send">{b.send}</button></div>
      {msg && <span className="hint" role="status">{msg}</span>}
    </div>
  );
}
