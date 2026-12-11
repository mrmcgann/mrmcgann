"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

async function post(action: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/admin/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  return res.ok ? { ok: true as const, note: d.note as string | undefined } : { ok: false as const, error: (d.error as string) || "That didn't work." };
}

// A PayID or bank top-up, matched by its TU reference: what arrived and the bank's own reference.
export function RecordTopup() {
  const router = useRouter();
  const [f, setF] = useState({ reference: "", received: "", bankRef: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await post("topup-record", f);
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg({ ok: true, text: r.note || "Recorded. They've been told." }); setF({ reference: "", received: "", bankRef: "" });
    router.refresh();
  }
  return (
    <form onSubmit={go} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }} data-testid="record-topup">
      <label className="field" style={{ width: 160 }}><span>Reference</span><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value.toUpperCase() })} placeholder="TU0000123" /></label>
      <label className="field" style={{ width: 140 }}><span>Amount arrived</span><input className="input" inputMode="decimal" value={f.received} onChange={(e) => setF({ ...f, received: e.target.value })} placeholder="51.25" /></label>
      <label className="field" style={{ width: 200 }}><span>Bank&apos;s reference</span><input className="input" value={f.bankRef} onChange={(e) => setF({ ...f, bankRef: e.target.value })} placeholder="From the statement" /></label>
      <button className="btn btn-blue" style={{ height: 48 }} disabled={busy}>{busy ? "…" : "Record it"}</button>
      {msg && <span className={msg.ok ? "muted" : "errmsg"} style={{ width: "100%" }}>{msg.text}</span>}
    </form>
  );
}

// A correction, with its reason (the member sees the reason on their balance).
export function AdjustBalance() {
  const router = useRouter();
  const [f, setF] = useState({ member: "", amount: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await post("balance-adjust", f);
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg({ ok: true, text: "Done." }); setF({ member: "", amount: "", reason: "" });
    router.refresh();
  }
  return (
    <form onSubmit={go} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
      <label className="field" style={{ width: 240 }}><span>Member&apos;s email</span><input className="input" type="email" value={f.member} onChange={(e) => setF({ ...f, member: e.target.value })} /></label>
      <label className="field" style={{ width: 140 }}><span>Amount (+ or −)</span><input className="input" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="-10 or 25" /></label>
      <label className="field" style={{ minWidth: 240, flexGrow: 1 }}><span>Reason (they see it)</span><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
      <button className="btn btn-dark" style={{ height: 48 }} disabled={busy}>{busy ? "…" : "Correct it"}</button>
      {msg && <span className={msg.ok ? "muted" : "errmsg"} style={{ width: "100%" }}>{msg.text}</span>}
    </form>
  );
}
