"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Paying for the store by the month, or stopping (migration 49). */
export function StorePay({ live, cancelled, price }: { live: boolean; cancelled: boolean; price: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sure, setSure] = useState(false);
  async function go(path: string) {
    setBusy(true); setErr("");
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(false); setErr(data.error || "That didn't work. Try again."); return; }
    if (data.url) { window.location.href = data.url; return; }
    setBusy(false); setSure(false);
    router.refresh();
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {(!live || cancelled) && <button type="button" className="btn btn-blue" disabled={busy} onClick={() => go("/api/stores/subscribe")} data-testid="store-subscribe">{busy ? "Opening the payment page…" : `${cancelled ? "Keep my store" : "Put my store live"}: $${price.toLocaleString("en-AU")} a month`}</button>}
      {live && !cancelled && (sure
        ? <span className="pill-row"><button type="button" className="btn btn-soft" disabled={busy} onClick={() => go("/api/stores/cancel")} data-testid="store-cancel-yes">Yes, stop at the end of this month</button><button type="button" className="linkbtn" onClick={() => setSure(false)}>Keep it</button></span>
        : <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setSure(true)} data-testid="store-cancel">Stop paying for my store</button>)}
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
