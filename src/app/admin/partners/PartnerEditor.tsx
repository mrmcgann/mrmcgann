"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { INSURANCE_FEATURES, WARRANTY_FEATURES } from "@/lib/finance";
import { PARTNER_BASIS, PARTNER_LABELS as LABEL, PARTNER_NUMBERS as NUM, PARTNER_TEXTS as TXT } from "@/lib/adminActions";
import type { Partner } from "@/lib/types";
import { MARKET_PARTNER_KINDS, PARTNER_KIND_LABELS, PARTNERS_PAGE as w } from "@/lib/staffWords";

type Priv = { lead_email: string | null; contact_name: string | null; notes: string | null } | null;

// Add or edit a partner. Saved by the server (/api/admin/partner-save), which checks it the same way the API does
// (partnerInput in src/lib/adminActions.ts): the credit and insurance rules, numbers, secure links.
export function PartnerEditor({ partner, priv, market = false }: { partner: Partner | null; priv: Priv; market?: boolean }) {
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
    if (!res?.ok) return setMsg(data.error || w.failed);
    setMsg(w.saved); setOpen(false); router.refresh();
  }

  if (!open) return <button className={partner ? "btn btn-soft" : "btn btn-dark"} style={{ height: 38, fontSize: 13, padding: "0 14px", alignSelf: "flex-start" }} onClick={() => setOpen(true)}>{partner ? w.edit : w.add}</button>;
  const input = (k: string) => <label className="field" key={k}><span>{LABEL[k] || k}</span><input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 320 }}>
      <label className="field"><span>{w.type}</span><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} disabled={!!partner}>{(partner ? [[partner.kind, PARTNER_KIND_LABELS[partner.kind] ?? partner.kind] as [string, string]] : market ? MARKET_PARTNER_KINDS : Object.entries(PARTNER_KIND_LABELS)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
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
        <label className="field"><span>{w.leadEmail}</span><input className="input" type="email" value={f.lead_email} onChange={(e) => setF({ ...f, lead_email: e.target.value })} /></label>
        <label className="field"><span>{w.contact}</span><input className="input" value={f.contact_name} onChange={(e) => setF({ ...f, contact_name: e.target.value })} /></label>
        <label className="field"><span>{w.notes}</span><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      </div>
      <div className="pill-row">{(Object.keys(flags) as (keyof typeof flags)[]).map((k) => <label key={k} style={{ display: "flex", gap: 6, alignItems: "center", fontWeight: 600 }}><input type="checkbox" checked={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.target.checked })} /> {w.flags[k]}</label>)}</div>
      {msg && <span className={msg === w.saved ? "notice ok" : "notice bad"}>{msg}</span>}
      <span style={{ display: "flex", gap: 8 }}><button className="btn btn-blue" style={{ height: 42, fontSize: 14 }} onClick={save} disabled={busy}>{busy ? w.saving : w.save}</button><button className="btn btn-soft" style={{ height: 42, fontSize: 14 }} onClick={() => setOpen(false)}>{w.cancel}</button></span>
    </div>
  );
}
