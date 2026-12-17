"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CORRECTABLE } from "@/lib/adminActions";
import { detailFields, type ListingForm } from "@/lib/listItem";
import { CORRECT_WORDS } from "@/lib/staffWords";

const w = CORRECT_WORDS;
const LABELS = w.labels;
const CHOICES = w.choices;

// Correct an open listing on the seller's word (the seller terms: once there's a bid, "tell us straight away and we
// correct the listing"). Only its details: List an item's own checks run on the server, a change to a key fact is shown
// on the listing and sent to its bidders and watchers, and bidding stays open at least 24 hours after it.
export function ListingCorrect({ lotId, category, form }: { lotId: number; category: string; form: ListingForm }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(Object.keys(CORRECTABLE).map((k) => [k, String(form[k as keyof ListingForm] ?? "")])));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = new Set<string>(["title", "subtitle", "description", ...detailFields(category), "suburb", "postcode"]);
  if (f.registration === "registered" || form.registration === "registered") { shown.add("rego_plate"); shown.add("rego_expiry"); }

  async function save() {
    setBusy(true); setMsg(null);
    const changes = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== String(form[k as keyof ListingForm] ?? "")));
    const res = await fetch("/api/admin/listing-correct", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, changes, note }) }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) { setMsg({ ok: false, text: data.error || w.failed }); return; }
    setMsg({ ok: true, text: data.note || w.done }); setOpen(false); setNote(""); router.refresh();
  }

  if (!open) return (
    <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <button className="btn btn-soft" style={{ height: 38, fontSize: 13, padding: "0 14px" }} onClick={() => setOpen(true)}>{w.open}</button>
      {msg && <span className={msg.ok ? "notice ok" : "notice bad"} style={{ fontSize: 13 }}>{msg.text}</span>}
    </span>
  );
  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="listing-correct">
      <h3 style={{ fontSize: 19, fontWeight: 800 }}>{w.heading}</h3>
      <p className="hint" style={{ margin: 0 }}>{w.note}</p>
      <div className="grid2">
        {Object.keys(CORRECTABLE).filter((k) => shown.has(k)).map((k) => (
          <label className="field" key={k} style={k === "description" ? { gridColumn: "1 / -1" } : undefined}><span>{LABELS[k] || k}</span>
            {CHOICES[k] ? <select className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>{CHOICES[k].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              : k === "description" ? <textarea className="input" rows={6} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              : <input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
          </label>
        ))}
      </div>
      <label className="field"><span>{w.asked}</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={w.askedExample} /></label>
      {msg && <span className={msg.ok ? "notice ok" : "notice bad"}>{msg.text}</span>}
      <span style={{ display: "flex", gap: 8 }}><button className="btn btn-blue" style={{ height: 42, fontSize: 14 }} onClick={save} disabled={busy}>{busy ? w.saving : w.save}</button>
        <button className="btn btn-soft" style={{ height: 42, fontSize: 14 }} onClick={() => setOpen(false)}>{w.cancel}</button></span>
    </div>
  );
}
