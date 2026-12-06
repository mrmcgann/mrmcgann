"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { SignaturePad } from "@/components/SignaturePad";
import { useSellCategories } from "@/components/SiteSettings";
import { QUESTIONS, needsDetails, type Signature } from "@/lib/sellForm";
import { MARKET_SELLER_ACKS, listingFeeLine, privateLimitLine } from "@/lib/marketplace";
import { sellNoun } from "@/lib/vehicles";

type Clause = [string, string, string[]];

/** The marketplace (migration 44): the owner confirms their listing and accepts the seller terms. No agency, no
 *  appointment form: they sell it themselves, and pay the listing fee next. */
export function ListingConfirmForm({ invite, userId, reserve, legalName, clauses, prefill, ownerType, pickupDefault = "", fee, limit }: {
  invite: string; userId: string; reserve: number | null; legalName: string; clauses: Clause[];
  prefill?: Record<string, string>; ownerType?: string; pickupDefault?: string; fee: number; limit: number;
}) {
  const router = useRouter();
  const noun = sellNoun(useSellCategories());
  const [reserveIn, setReserveIn] = useState(reserve != null ? String(reserve) : "");
  const [buyNow, setBuyNow] = useState("");
  const [owner, setOwner] = useState(ownerType || "individual");
  const [d, setD] = useState<Record<string, string>>({ write_off: "none", keys: "2", service_books: "no", ...(prefill || {}) });
  const [sig, setSig] = useState<Signature | null>(null);
  const [noDraw, setNoDraw] = useState(false);
  const [gst, setGst] = useState(false);
  const [pickup, setPickup] = useState(pickupDefault);
  const [pickupNotes, setPickupNotes] = useState("");
  const [acks, setAcks] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setD((x) => ({ ...x, [k]: v }));

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (pickup.trim().length < 8) { setErr(`Add the address where the ${noun} is kept (section 2).`); return; }
    if (acks.length < MARKET_SELLER_ACKS.length) { setErr("Tick each box in section 5 to agree to it."); return; }
    if (!sig && !noDraw) { setErr("Sign in the box (with your finger, a pen or the mouse)."); return; }
    setBusy(true); setErr("");
    const docs: string[] = [];
    const db = supabaseBrowser();
    for (const file of files.slice(0, 10)) {
      const path = `${userId}/${invite}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.]/g, "_")}`;
      const { error } = await db.storage.from("seller-docs").upload(path, file);
      if (!error) docs.push(path);
    }
    const res = await fetch("/api/seller/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      invite, reserve: reserveIn, buyNow, disclosures: d, gst, abn: f.get("abn"), ownerType: owner, docs, pickupAddress: pickup, pickupNotes, acknowledgements: acks,
      bank: { name: f.get("bankName"), bsb: f.get("bsb"), account: f.get("account"), payid: f.get("payid") },
      signedName: f.get("signedName"), agree: f.get("agree") === "on", signature: noDraw ? null : sig, noDraw,
    }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error || "That didn't work. Try again."); window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }); return; }
    router.refresh();
  }

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 22 }} data-testid="listing-confirm">
      <section className="formcard">
        <h2 className="d3" style={{ fontSize: 30 }}>1. Your price.</h2>
        <label className="field"><span>Reserve: the lowest price you&apos;ll accept (optional)</span><span className="moneyin"><span className="muted">$</span><input name="reserve" inputMode="numeric" value={reserveIn} onChange={(e) => setReserveIn(e.target.value)} data-testid="agreement-reserve" /></span>
          <span className="hint">Kept secret from bidders. If bidding ends below it, the highest bid comes to you to accept or decline. You can lower or remove it any time, but not raise it once bidding starts. Leave it blank to sell to the highest bidder.</span></label>
        <label className="field"><span>Buy Now price (optional)</span><span className="moneyin"><span className="muted">$</span><input name="buyNow" inputMode="numeric" value={buyNow} onChange={(e) => setBuyNow(e.target.value)} data-testid="agreement-buynow" /></span>
          <span className="hint">A price someone can pay to buy it straight away. Leave it blank for auction only.</span></label>
        <p className="muted" style={{ margin: 0 }}>{listingFeeLine(fee)} Buyers pay no fees, so your price is what they pay.</p>
      </section>

      <section className="formcard" data-testid="agreement-pickup">
        <h2 className="d3" style={{ fontSize: 30 }}>2. Where it&apos;s kept.</h2>
        <p className="muted" style={{ margin: 0 }}>It stays with you. The listing shows your suburb, never your street or your name.</p>
        <label className="field"><span>Where it&apos;s kept</span><input className="input" value={pickup} onChange={(e) => setPickup(e.target.value)} autoComplete="street-address" placeholder="Street address, suburb, state and postcode" data-testid="agreement-pickup-address" />
          <span className="hint">Given only to a member whose viewing you&apos;ve agreed, our mechanic for an inspection you&apos;ve agreed, and your buyer once you&apos;ve confirmed their payment.</span></label>
        <label className="field"><span>Directions for visitors (optional)</span><input className="input" value={pickupNotes} onChange={(e) => setPickupNotes(e.target.value)} placeholder="e.g. ring on arrival; park outside the gate" /></label>
      </section>

      <section className="formcard">
        <h2 className="d3" style={{ fontSize: 30 }}>3. About the {noun}.</h2>
        <p className="muted" style={{ margin: 0 }}>Answer honestly. Your answers are shown to buyers, and you&apos;re responsible for them. Buyers bid more when there are no surprises.</p>
        {QUESTIONS.map(([k, q, det]) => (
          <div key={k} style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 10, borderBottom: "1px solid var(--line)" }}>
            <b style={{ fontSize: 16 }}>{q}</b>
            <div className="pill-row">{["no", "yes"].map((v) => <button type="button" key={v} className={`pill ${d[k] === v ? "pill-dark" : "pill-soft"}`} onClick={() => set(k, v)}>{v === "yes" ? "Yes" : "No"}</button>)}</div>
            {k === "finance" && d.finance === "yes" && (
              <div className="row2">
                <input className="input" placeholder="Roughly how much owing ($)" inputMode="numeric" value={d.finance_amount || ""} onChange={(e) => set("finance_amount", e.target.value)} />
                <input className="input" placeholder="Lender (e.g. bank name)" value={d.lender_name || ""} onChange={(e) => set("lender_name", e.target.value)} />
                <span className="hint">Pay it out when you&apos;re paid, so your buyer gets it free of it. Your lender can tell you the payout figure.</span>
              </div>
            )}
            {det && needsDetails(k, d[k] || "") && <textarea className="input" placeholder="Tell buyers what happened and what was fixed" value={d[det] || ""} onChange={(e) => set(det, e.target.value)} />}
          </div>
        ))}
        <label className="field"><span>Write-off status</span><select className="input" value={d.write_off} onChange={(e) => set("write_off", e.target.value)}><option value="none">Never written off</option><option value="repairable">Repairable write-off</option><option value="inspected">Inspected write-off (VIC)</option><option value="statutory">Statutory write-off</option></select></label>
        <div className="row2">
          <label className="field"><span>Number of keys</span><input className="input" inputMode="numeric" value={d.keys} onChange={(e) => set("keys", e.target.value)} /></label>
          <label className="field"><span>Service books?</span><select className="input" value={d.service_books} onChange={(e) => set("service_books", e.target.value)}><option value="yes">Yes</option><option value="no">No</option></select></label>
          <label className="field"><span>Rego expires</span><input className="input" type="date" value={d.rego_expiry || ""} onChange={(e) => set("rego_expiry", e.target.value)} /></label>
        </div>
        <label className="field"><span>Known faults or anything a buyer should know</span><textarea className="input" value={d.known_faults || ""} onChange={(e) => set("known_faults", e.target.value)} placeholder="e.g. air-con needs a regas, small oil leak, rear left tyre worn" /></label>
      </section>

      <section className="formcard">
        <h2 className="d3" style={{ fontSize: 30 }}>4. Ownership, and how your buyer pays you.</h2>
        <label className="field"><span>The {noun} is owned by</span><select className="input" name="ownerType" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="individual">Me</option><option value="joint">Me and someone else</option><option value="company">A company</option><option value="trust">A trust</option></select></label>
        <label className="field"><span>Photo of the registration papers (or other proof of ownership)</span><input type="file" accept="image/*,application/pdf" multiple onChange={(e) => setFiles(Array.from(e.target.files || []))} required />
          <span className="hint">The name must match your verified ID (or the company you act for). Stored privately; only our team sees it.</span></label>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><input type="checkbox" checked={d.business === "yes"} onChange={(e) => set("business", e.target.checked ? "yes" : "no")} style={{ width: 20, height: 20, flexShrink: 0 }} data-testid="seller-business" /><span>I&apos;m selling it from a business (for example a fleet, company or work vehicle)<br /><span className="hint">Buyers are told whether you&apos;re private or a business: a business gives consumer buyers the consumer guarantees. {privateLimitLine(limit)}</span></span></label>
        <label style={{ display: "flex", gap: 10, alignItems: "center" }}><input type="checkbox" checked={gst} onChange={(e) => setGst(e.target.checked)} style={{ width: 20, height: 20 }} /><span>I&apos;m selling as a GST-registered business</span></label>
        {gst && <label className="field"><span>ABN</span><input className="input" name="abn" inputMode="numeric" required /><span className="hint">Your price then includes GST, and you give your buyer your tax invoice.</span></label>}
        <div className="row2">
          <label className="field"><span>Account name</span><input className="input" name="bankName" required defaultValue={legalName} /></label>
          <label className="field"><span>BSB</span><input className="input" name="bsb" inputMode="numeric" required placeholder="000-000" /></label>
          <label className="field"><span>Account number</span><input className="input" name="account" inputMode="numeric" required /></label>
        </div>
        <label className="field"><span>PayID (optional)</span><input className="input" name="payid" placeholder="Email, mobile or ABN" /></label>
        <span className="hint">Shown only to your buyer, in their Tyrebiter account, so they pay you directly. The account must be in your name (or your business&apos;s).</span>
      </section>

      <section className="formcard" data-testid="agreement-terms">
        <h2 className="d3" style={{ fontSize: 30 }}>5. Read and accept the seller terms.</h2>
        <details className="f9-form" open><summary>The Tyrebiter seller terms</summary>
          <div style={{ maxHeight: 420, overflowY: "auto", padding: "4px 0 16px" }}>
            {clauses.map(([id, title, paras]) => (
              <div key={id} style={{ marginBottom: 16 }}><b>{title}</b>{paras.map((p, i) => <p key={i} style={{ fontSize: 14, lineHeight: 1.6, margin: "6px 0" }} dangerouslySetInnerHTML={{ __html: p }} />)}</div>
            ))}
          </div>
        </details>
        {MARKET_SELLER_ACKS.map(([k, t]) => (
          <label key={k} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><input type="checkbox" checked={acks.includes(k)} onChange={(e) => setAcks(e.target.checked ? [...new Set([...acks, k])] : acks.filter((x) => x !== k))} style={{ width: 20, height: 20, flexShrink: 0 }} data-testid={`ack-${k}`} /><span>{t}</span></label>
        ))}
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><input type="checkbox" name="agree" style={{ width: 20, height: 20, flexShrink: 0 }} /><span>I&apos;ve read and accept the seller terms and the Tyrebiter marketplace terms, and my answers above are true.</span></label>
        {!noDraw ? (
          <div className="sf-block"><span className="sf-label">Your signature</span><SignaturePad onChange={setSig} testId="agreement-signature" />
            <span className="hint">Use your finger, a stylus or the mouse. <button type="button" className="linkbtn" style={{ fontSize: 14 }} onClick={() => { setNoDraw(true); setSig(null); }}>Can&apos;t sign in the box?</button></span></div>
        ) : <div className="notice">You&apos;ll sign with your typed name below. <button type="button" className="linkbtn" onClick={() => setNoDraw(false)}>Draw my signature instead</button></div>}
        <label className="field"><span>Type your full legal name</span><input className="input" name="signedName" required placeholder={legalName} autoComplete="off" /><span className="hint">With your signature, this is how you sign. We record the date, time and device.</span></label>
        {err && <div className="notice bad">{err}</div>}
        <button className="btn btn-blue" disabled={busy}>{busy ? "Saving…" : "Confirm my listing"}</button>
      </section>
    </form>
  );
}
