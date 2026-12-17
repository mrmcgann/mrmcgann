"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { INSURANCE_FEATURES, WARRANTY_FEATURES } from "@/lib/finance";
import { PARTNER_BASIS, PARTNER_LABELS as LABEL, PARTNER_NUMBERS as NUM, PARTNER_TEXTS as TXT } from "@/lib/adminActions";
import type { Partner } from "@/lib/types";

type Priv = { lead_email: string | null; contact_name: string | null; notes: string | null } | null;

// Add or edit a partner. Saved by the server (/api/admin/partner-save), which checks it the same way the API does
// (partnerInput in src/lib/adminActions.ts): the credit and insurance rules, numbers, secure links.
export function PartnerEditor({ partner, priv }: { partner: Partner | null; priv: Priv }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = { kind: partner?.kind || "finance" };
    const p = partner as unknown as Record<string, unknown> | null;
    for (const k of [...NUM, ...TXT]) o[k] = p?.[k] != null ? String(p[k]) : k === "comparison_basis" ? PARTNER_BASIS : "";
    for (const [k] of [...INSURANCE_FEATURES, ...WARRANTY_FEATURES]) o[`f_${k}`] = partner?.features?.[k] != null ? String(partner.features[k]) : "";
    o.lead_email = priv?.lead_email || ""; o.contact_name = priv?.contact_name || ""; o.notes = priv?.notes || "";
    return o;
  });
  const [flags, setFlags] = useState({ active: partner?.active ?? false, sponsored: partner?.sponsored ?? false, accepts_leads: partner?.accepts_leads ?? true, sample: partner?.sample ?? false });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const kind = f.kind;

  async function save() {
    setMsg(""); setBusy(true);
    const features = Object.fromEntries((kind === "insurance" ? INSURANCE_FEATURES : kind === "warranty" ? WARRANTY_FEATURES : []).map(([k]) => [k, f[`f_${k}`]]));
    const fields = Object.fromEntries([...NUM, ...TXT, "lead_email", "contact_name", "notes"].map((k) => [k, f[k]]));
    const res = await fetch("/api/admin/partner-save", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ partnerId: partner?.id ?? null, kind, ...fields, features, ...flags }) }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setMsg(data.error || "Couldn't save. Please try again.");
    setMsg("Saved."); setOpen(false); router.refresh();
  }

  if (!open) return <button className={partner ? "btn btn-soft" : "btn btn-dark"} style={{ height: 38, fontSize: 13, padding: "0 14px", alignSelf: "flex-start" }} onClick={() => setOpen(true)}>{partner ? "Edit" : "Add a partner"}</button>;
  const input = (k: string) => <label className="field" key={k}><span>{LABEL[k] || k}</span><input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 320 }}>
      <label className="field"><span>Type</span><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} disabled={!!partner}><option value="finance">Finance (lender or broker)</option><option value="insurance">Insurance</option><option value="inspection">Mobile inspection</option><option value="transport">Transport (car carrier)</option><option value="warranty">Warranty / roadside assistance</option></select></label>
      <div className="grid2">{["name", "slug", "licence", "sort"].map(input)}</div>
      {input("blurb")}
      {kind === "finance" && <div className="grid3">{["rate_from", "comparison_rate", "comparison_basis", "establishment_fee", "monthly_fee", "min_amount", "max_amount", "min_term_months", "max_term_months"].map(input)}</div>}
      {kind === "inspection" && <div className="grid2">{["price_from", "turnaround"].map(input)}</div>}
      {kind === "transport" && <div className="grid2">{["turnaround"].map(input)}</div>}
      {kind === "warranty" && <><div className="grid3">{WARRANTY_FEATURES.map(([k, l]) => <label className="field" key={k}><span>{l}</span><input className="input" value={f[`f_${k}`]} onChange={(e) => setF({ ...f, [`f_${k}`]: e.target.value })} /></label>)}</div><div className="grid2">{["pds_url", "tmd_url"].map(input)}</div></>}
      {kind === "insurance" && <><div className="grid3">{INSURANCE_FEATURES.map(([k, l]) => <label className="field" key={k}><span>{l}</span><input className="input" value={f[`f_${k}`]} onChange={(e) => setF({ ...f, [`f_${k}`]: e.target.value })} /></label>)}</div><div className="grid2">{["pds_url", "tmd_url"].map(input)}</div></>}
      <div className="grid2">{["referral_url", "privacy_url"].map(input)}</div>
      {input("commission_note")}
      <div className="grid3">
        <label className="field"><span>Leads go to (email)</span><input className="input" type="email" value={f.lead_email} onChange={(e) => setF({ ...f, lead_email: e.target.value })} /></label>
        <label className="field"><span>Contact name</span><input className="input" value={f.contact_name} onChange={(e) => setF({ ...f, contact_name: e.target.value })} /></label>
        <label className="field"><span>Private notes (agreement, fee)</span><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      </div>
      <div className="pill-row">{(Object.keys(flags) as (keyof typeof flags)[]).map((k) => <label key={k} style={{ display: "flex", gap: 6, alignItems: "center", fontWeight: 600 }}><input type="checkbox" checked={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.target.checked })} /> {k === "active" ? "Show on the site" : k === "accepts_leads" ? "Takes call-back requests" : k === "sponsored" ? "Sponsored (labelled)" : "Sample data"}</label>)}</div>
      {msg && <span className={msg === "Saved." ? "notice ok" : "notice bad"}>{msg}</span>}
      <span style={{ display: "flex", gap: 8 }}><button className="btn btn-blue" style={{ height: 42, fontSize: 14 }} onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button><button className="btn btn-soft" style={{ height: 42, fontSize: 14 }} onClick={() => setOpen(false)}>Cancel</button></span>
    </div>
  );
}
