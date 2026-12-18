"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AD_SPOTS, AD_SPOT_KEYS, sizeText, sizesFor, type AdSettings, type AdSpot } from "@/lib/ads";
import { ADS_PAGE } from "@/lib/staffWords";

const w = ADS_PAGE.spots;

// Which spots are on, and which show the "Ad space" card while nothing's booked in them (settings key 'ads').
export function SpotsForm({ value, running }: { value: AdSettings; running: Record<AdSpot, number> }) {
  const router = useRouter();
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const flip = (key: "spots" | "placeholder", spot: AdSpot) => setV({ ...v, [key]: { ...v[key], [spot]: !v[key][spot] } });

  async function save() {
    setBusy(true); setMsg(null);
    const res = await fetch("/api/admin/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "ads", value: v }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: w.saved } : { ok: false, text: data.error || w.failed });
    if (res.ok) router.refresh();
  }

  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="ad-spots">
      <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.title}</h2>
      <p className="hint" style={{ margin: 0 }}>{w.note}</p>
      <div style={{ overflowX: "auto" }}>
        <table className="table">
          <thead><tr>{w.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{AD_SPOT_KEYS.map((s) => (
            <tr key={s}>
              <td style={{ minWidth: 240 }}><b>{AD_SPOTS[s].label}</b><br /><span className="muted" style={{ fontSize: 13 }}>{AD_SPOTS[s].where}</span></td>
              <td style={{ whiteSpace: "nowrap" }}>{sizesFor([s]).map(sizeText).join(", ")}</td>
              <td><input type="checkbox" checked={v.spots[s]} onChange={() => flip("spots", s)} aria-label={w.on(AD_SPOTS[s].label)} data-testid={`spot-${s}`} /></td>
              <td><input type="checkbox" checked={v.placeholder[s]} disabled={!v.spots[s]} onChange={() => flip("placeholder", s)} aria-label={w.card(AD_SPOTS[s].label)} /></td>
              <td>{running[s] || w.none}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <label className="field" style={{ maxWidth: 420 }}>
        <span>{w.contact}</span>
        <input className="input" type="email" value={v.contact} placeholder={w.contactHint} onChange={(e) => setV({ ...v, contact: e.target.value })} />
      </label>
      <span className="pill-row" style={{ alignItems: "center" }}>
        <button className="btn btn-dark" style={{ height: 44 }} disabled={busy} onClick={save}>{busy ? w.saving : w.save}</button>
        {msg && <span className={msg.ok ? "hint" : "errmsg"}>{msg.text}</span>}
      </span>
    </div>
  );
}
