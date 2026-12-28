"use client";
import { useState } from "react";
import { Modal } from "@/components/Modal";
import { useViewer } from "@/components/Viewer";
import { LEAD_WORDS as W, consentText, isPostcode, REFERRER_NOTE } from "@/lib/partners";
import { money } from "@/lib/format";
import type { Partner } from "@/lib/types";
import type { LeadKind } from "@/lib/partners";

// "Have them contact me": a signed-in member with a verified mobile agrees, in so many words, to
// us passing their verified details to one named partner. Sent through /api/leads. Used for
// finance, insurance and mechanical inspections (inspections also need a fully verified account).
export function LeadForm({ partner, kind, lotId, details, needPostcode, vehicle, onClose }: {
  partner: Partner; kind: LeadKind; lotId?: number; details?: Record<string, string | number>; needPostcode?: boolean; vehicle?: string; onClose: () => void;
}) {
  const v = useViewer();
  const p = v.profile;
  const [postcode, setPostcode] = useState(p?.postcode || "");
  const [notes, setNotes] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ref, setRef] = useState<string | null>(null);
  const here = typeof window !== "undefined" ? window.location.pathname + window.location.search : "/";
  const need = !v.user ? "signin" : v.missing.includes(2) || v.missing.includes(3) ? "mobile" : kind === "inspection" && v.missing.length ? "verify" : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if ((needPostcode || postcode) && !isPostcode(postcode.trim())) return setErr(W.badPostcode);
    if (!agree) return setErr(W.tick);
    setBusy(true); setErr("");
    const res = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      partnerId: partner.id, kind, lotId, postcode: postcode.trim(), consent: true,
      details: { ...(details || {}), ...(vehicle && !lotId ? { vehicle } : {}), ...(notes ? { notes } : {}) },
    }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || W.failed);
    setRef(data.ref);
  }

  const title = W.title(kind, partner.name);
  if (need) {
    return (
      <Modal title={title} onClose={onClose}>
        <p style={{ fontSize: 17, lineHeight: 1.5, margin: 0 }}>
          {need === "signin" ? W.signIn : need === "mobile" ? W.mobile(partner.name) : W.verify}
        </p>
        {need === "signin" ? (<>
          <a className="btn btn-blue" href={`/signin?next=${encodeURIComponent(here)}`}>{W.signInButton}</a>
          <a className="btn btn-soft" href={`/join?next=${encodeURIComponent(here)}`}>{W.joinButton}</a>
        </>) : <a className="btn btn-blue" href={`/join?step=${v.missing[0] || 2}&next=${encodeURIComponent(here)}`}>{W.continueButton}</a>}
        {kind !== "inspection" && partner.referral_url && <p className="hint" style={{ margin: 0 }}>{W.direct(partner.name)}</p>}
      </Modal>
    );
  }
  return (
    <Modal title={ref ? W.sentTitle : title} onClose={onClose}>
      {ref ? (
        <>
          <p style={{ fontSize: 17, lineHeight: 1.5 }}>{W.sent(partner.name, kind)} {W.reference} <b>{ref}</b>. {W.emailed}</p>
          <button className="btn btn-blue" onClick={onClose}>{W.done}</button>
        </>
      ) : (
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }} noValidate>
          {kind === "inspection" && (
            <p className="muted" style={{ margin: 0 }}>{partner.blurb} {partner.price_from ? <>From <b>{money(partner.price_from)}</b>, paid to {partner.name}.</> : null} {partner.turnaround}.</p>
          )}
          {vehicle && <div className="notice" style={{ fontSize: 14 }}><b>{W.about}</b> {vehicle}</div>}
          <div className="rows" style={{ fontSize: 15 }}>
            <div><span className="muted">{W.name}</span><b>{[p?.first_name, p?.last_name].filter(Boolean).join(" ")}</b></div>
            <div><span className="muted">{W.mobileLabel}</span><b>{p?.mobile}</b></div>
            <div><span className="muted">{W.email}</span><b>{v.user?.email}</b></div>
          </div>
          <label className="field"><span>{W.postcode(kind, !!needPostcode)}</span><input className="input" inputMode="numeric" maxLength={4} autoComplete="postal-code" value={postcode} onChange={(e) => setPostcode(e.target.value.replace(/\D/g, ""))} /></label>
          {kind === "inspection" && <label className="field"><span>{W.notes(kind)}</span><textarea className="input" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>}
          {(kind === "transport" || kind === "warranty") && <label className="field"><span>{W.notes(kind)}</span><textarea className="input" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={W.notesHint(kind)} /></label>}
          <label className="consent"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> <span>{consentText(partner, !!vehicle || !!lotId)}</span></label>
          <span className="hint" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <a className="blue" href="/privacy" target="_blank" rel="noopener">{W.ourPrivacy}</a>
            {partner.privacy_url && <a className="blue" href={partner.privacy_url} target="_blank" rel="noopener noreferrer">{W.theirPrivacy(partner.name)}</a>}
          </span>
          {err && <div className="notice bad" role="alert">{err}</div>}
          <button className="btn btn-blue" disabled={busy}>{busy ? W.sending : W.send(kind)}</button>
          <p className="hint" style={{ margin: 0 }}>{REFERRER_NOTE[kind]}</p>
        </form>
      )}
    </Modal>
  );
}

// Listing page: our mechanical inspection service. A mechanic from our inspection partner inspects the vehicle where
// it is and sends the buyer a written report; or the vehicle's consultant organises one.
export function MechanicalInspection({ lotId, partner, vehicle, consultantPhone, consultantName, open }: { lotId: number; partner: Partner | null; vehicle: string; consultantPhone: string | null; consultantName?: string | null; open: boolean }) {
  const [form, setForm] = useState(false);
  const who = consultantName ? consultantName.split(" ")[0] : "your consultant";
  return (
    <div className="vw-opt" data-testid="mechanical-inspection">
      <b style={{ fontSize: 17 }}>Mechanical inspection.</b>
      <span className="muted" style={{ fontSize: 15, lineHeight: 1.5 }}>
        {partner ? <>Our partner mechanic from {partner.name} goes to where it&apos;s kept and checks it over: engine, gearbox, brakes, suspension, underneath where they safely can, and the body. They email you a written report with photos{partner.price_from ? <>, from <b style={{ color: "var(--ink)" }}>{money(partner.price_from)}</b> paid to them</> : null}. You don&apos;t need to be there: we arrange it with the owner, whose details stay private.</> : <>Our partner mechanic inspects it where it&apos;s kept and emails you a written report with photos. You don&apos;t need to be there: we arrange it with the owner.</>}
      </span>
      {partner && open && <button className="btn btn-dark" style={{ height: 46, fontSize: 15, alignSelf: "flex-start", marginTop: 4 }} onClick={() => setForm(true)}>Order a mechanical inspection</button>}
      {partner?.turnaround && open && <span className="hint">{partner.turnaround}. Allow time before bidding closes.</span>}
      {consultantPhone && <span style={{ fontSize: 15 }}>Or call {who} on <a className="blue" href={`tel:${consultantPhone.replace(/[^\d+]/g, "")}`} style={{ fontWeight: 700 }}>{consultantPhone}</a> and we&apos;ll organise it.</span>}
      {form && partner && <LeadForm partner={partner} kind="inspection" lotId={lotId} vehicle={vehicle} onClose={() => setForm(false)} />}
    </div>
  );
}

// A "Have them contact me" button for one partner (finance and insurance pages).
export function LeadButton({ partner, kind, lotId, details, vehicle, label, needPostcode, className = "btn btn-soft" }: {
  partner: Partner; kind: LeadKind; lotId?: number; details?: Record<string, string | number>; vehicle?: string; label: string; needPostcode?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
      {open && <LeadForm partner={partner} kind={kind} lotId={lotId} details={details} vehicle={vehicle} needPostcode={needPostcode} onClose={() => setOpen(false)} />}
    </>
  );
}
