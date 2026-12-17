"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { STORE_WORDS as W } from "@/lib/stores";

/** Paying for the store by the month, or stopping (migration 49). */
export function StorePay({ live, cancelled, price, setup = 0 }: { live: boolean; cancelled: boolean; price: number; setup?: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sure, setSure] = useState(false);
  async function go(path: string) {
    setBusy(true); setErr("");
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(false); setErr(data.error || W.failed); return; }
    if (data.url) { window.location.href = data.url; return; }
    setBusy(false); setSure(false);
    router.refresh();
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {(!live || cancelled) && <button type="button" className="btn btn-blue" disabled={busy} onClick={() => go("/api/stores/subscribe")} data-testid="store-subscribe">{busy ? W.opening : cancelled ? W.keep(price) : W.start(price, setup)}</button>}
      {live && !cancelled && (sure
        ? <span className="pill-row"><button type="button" className="btn btn-soft" disabled={busy} onClick={() => go("/api/stores/cancel")} data-testid="store-cancel-yes">{W.stopYes}</button><button type="button" className="linkbtn" onClick={() => setSure(false)}>{W.stopNo}</button></span>
        : <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setSure(true)} data-testid="store-cancel">{W.stop}</button>)}
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
