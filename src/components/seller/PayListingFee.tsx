"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/** The seller pays their listing fee (migration 44): Stripe's checkout page, or straight away in test mode. Back from
 *  Stripe, the page carries ?session=…, which this confirms (the webhook records it too; it counts once). */
export function PayListingFee({ lotId, fee, session }: { lotId: number; fee: number; session?: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!session) return;
    fetch("/api/listing-fee", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session }) })
      .then(() => router.replace("/sell/dashboard")).catch(() => undefined);
  }, [session, router]);
  async function pay() {
    setBusy(true); setErr("");
    const res = await fetch("/api/listing-fee", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(false); setErr(data.error || "That didn't work. Try again."); return; }
    if (data.url) { window.location.href = data.url; return; }
    setBusy(false);
    router.refresh();
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <button type="button" className="btn btn-blue" onClick={pay} disabled={busy} data-testid={`pay-listing-${lotId}`}>
        {busy ? "Opening the payment page…" : `Pay the $${fee.toLocaleString("en-AU")} listing fee`}
      </button>
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
