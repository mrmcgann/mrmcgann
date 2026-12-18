"use client";
import { CREATORS_PAGE } from "@/lib/staffWords";
import { useState } from "react";
import { useRouter } from "next/navigation";

function usePost(action: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function post(body: Record<string, unknown>, okText: string) {
    setBusy(true); setMsg(null);
    const res = await fetch(`/api/admin/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: data.error || "That didn't work." }); return false; }
    setMsg({ ok: true, text: okText });
    router.refresh();
    return true;
  }
  return { busy, msg, post };
}

// Count a member for this creator (clause 6.2: "our records decide"): someone who used their link or code but whose
// sign-up didn't record it (another device, the app before the code was typed). Never someone who was a member before
// the creator's link existed, and never the creator themselves.
export function MemberForm({ creatorId, market = false }: { creatorId: string; market?: boolean }) {
  const w = CREATORS_PAGE;
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const { busy, msg, post } = usePost("creator-attach");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="creator-attach">
      <b>{w.attach}</b>
      <div className="grid2">
        <label className="field"><span>{w.attachEmail}</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span>{w.attachWhy}</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={w.attachWhyPlaceholder} /></label>
      </div>
      <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-soft" style={{ height: 40 }} disabled={busy} onClick={async () => { if (await post({ creatorId, email, reason }, market ? w.attachDone : "Counted for them. Anything they've already paid for is added.")) { setEmail(""); setReason(""); } }}>{busy ? "…" : w.attachGo}</button>
        {msg && <span className={msg.ok ? "hint" : "errmsg"}>{msg.text}</span>}
      </span>
    </div>
  );
}

// A correction on their next statement, before GST (GST is added if they're registered): money they repaid after a
// sale was cancelled, or a mistake. The reason is printed on their statement.
export function AdjustForm({ creatorId, gst }: { creatorId: string; gst: boolean }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { busy, msg, post } = usePost("creator-adjust");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="creator-adjust">
      <b>Adjust their next statement</b>
      <div className="grid2">
        <label className="field"><span>Amount before GST{gst ? " (GST is added)" : ""}; minus to take off</span><input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="-250" /></label>
        <label className="field"><span>Reason (printed on their statement)</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Repaid commission on a cancelled sale" /></label>
      </div>
      <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-soft" style={{ height: 40 }} disabled={busy || !Number(amount)} onClick={async () => { if (await post({ creatorId, amount: Number(amount), reason }, "Added to this month's statement.")) { setAmount(""); setReason(""); } }}>{busy ? "…" : "Add adjustment"}</button>
        {msg && <span className={msg.ok ? "hint" : "errmsg"}>{msg.text}</span>}
      </span>
    </div>
  );
}
