"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { codeFromHandle, cleanCode, isCode } from "@/lib/creators";
import { CREATORS_PAGE } from "@/lib/staffWords";

const w = CREATORS_PAGE.form;

export type CreatorRow = {
  id: string; code: string; name: string; handle: string | null; email: string | null; user_id: string | null; status: string;
  commission_rate: number; abn: string | null; business_name: string | null; gst_registered: boolean; no_abn_statement: boolean;
  signed_on: string | null; agreement_version: string | null; note: string | null; ended_at: string | null; ended_reason: string | null; created_at: string;
};

// A creator's details from their signed agreement (Schedule 1), or a new one. Saved through the server (creator-save),
// which records who changed what. The code is what goes on their posts: choose it with them.
// In the marketplace what creators earn isn't set yet, so their share isn't asked for (it's kept as it is).
export function CreatorForm({ creator, market = false }: { creator: CreatorRow | null; market?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(!!creator);
  const [f, setF] = useState({
    name: creator?.name || "", business: creator?.business_name || "", handle: creator?.handle || "", code: creator?.code || "",
    email: creator?.email || "", abn: creator?.abn || "", gst: !!creator?.gst_registered, noAbnStatement: !!creator?.no_abn_statement,
    rate: String(creator?.commission_rate ?? 0.5), signedOn: creator?.signed_on || "", version: creator?.agreement_version || "", note: creator?.note || "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });

  async function save() {
    const code = cleanCode(f.code || codeFromHandle(f.handle));
    if (!isCode(code)) { setMsg({ ok: false, text: w.badCode }); return; }
    setBusy(true); setMsg(null);
    const res = await fetch("/api/admin/creator-save", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ creatorId: creator?.id, ...f, code, rate: market ? creator?.commission_rate ?? null : f.rate.trim() ? Number(f.rate) : null }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: data.error || w.failed }); return; }
    setMsg({ ok: true, text: creator ? w.saved : w.added(code) });
    if (!creator) setF({ ...f, name: "", business: "", handle: "", code: "", email: "", abn: "", gst: false, noAbnStatement: false, signedOn: "", version: "", note: "" });
    router.refresh();
  }

  if (!open) return <button className="btn btn-dark" style={{ alignSelf: "flex-start", height: 46 }} onClick={() => setOpen(true)} data-testid="creator-add">{w.add}</button>;
  const inp = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field"><span>{label}</span><input className="input" value={String(f[k])} onChange={set(k)} {...props} /></label>
  );
  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="creator-form">
      <h2 style={{ fontSize: 20, fontWeight: 800 }}>{creator ? w.title : w.newTitle}</h2>
      <p className="hint" style={{ margin: 0 }}>{w.hint}</p>
      <div className="grid2">{inp("name", market ? w.name : "Name we pay (the person)", { placeholder: w.namePlaceholder })}{inp("business", w.business, { placeholder: w.businessPlaceholder })}</div>
      <div className="grid2">
        {inp("handle", w.handle, { placeholder: w.handlePlaceholder, onBlur: () => { if (!f.code && f.handle) setF((x) => ({ ...x, code: codeFromHandle(x.handle) })); } })}
        {inp("code", w.code, { placeholder: w.codePlaceholder, autoCapitalize: "none", spellCheck: false })}
      </div>
      <div className="grid2">{inp("email", w.email, { type: "email", placeholder: w.emailPlaceholder })}{inp("abn", w.abn, { placeholder: w.abnPlaceholder, inputMode: "numeric" })}</div>
      <div className="grid3">
        <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><input type="checkbox" checked={f.gst} onChange={set("gst")} /> <span>{market ? w.gst : "Registered for GST (we issue a recipient-created tax invoice)"}</span></label>
        {!f.abn.trim() && <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><input type="checkbox" checked={f.noAbnStatement} onChange={set("noAbnStatement")} /> <span>{w.noAbn}</span></label>}
        {!market && inp("rate", "Share of our premium (0.5 = 50%)", { inputMode: "decimal" })}
      </div>
      <div className="grid2">{inp("signedOn", w.signedOn, { type: "date" })}{inp("version", w.version, { placeholder: w.versionPlaceholder })}</div>
      <label className="field"><span>{w.note}</span><textarea className="input" rows={2} value={f.note} onChange={set("note")} /></label>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-blue" style={{ height: 46 }} disabled={busy} onClick={save} data-testid="creator-save">{busy ? w.saving : creator ? w.save : w.addIt}</button>
        {!creator && <button className="linkbtn" onClick={() => setOpen(false)}>{w.cancel}</button>}
        {msg && <span className={msg.ok ? "hint" : "errmsg"}>{msg.text}</span>}
      </div>
    </div>
  );
}
