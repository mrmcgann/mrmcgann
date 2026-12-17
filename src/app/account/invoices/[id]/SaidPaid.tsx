"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PURCHASE } from "@/lib/buyWords";

/** The buyer tells the seller they've paid (the seller still confirms it's arrived). */
export function SaidPaid({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function go() {
    setBusy(true); setErr("");
    const res = await fetch("/api/purchase", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invoiceId }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setErr(data.error || "That didn't work. Try again."); else router.refresh();
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <button type="button" className="btn btn-blue" style={{ alignSelf: "flex-start" }} onClick={go} disabled={busy} data-testid="said-paid">{PURCHASE.iPaid}</button>
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
