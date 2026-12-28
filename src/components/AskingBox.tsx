"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Lot } from "@/lib/types";
import { useViewer } from "@/components/Viewer";
import { WatchButton } from "@/components/WatchButton";
import { ReportButton } from "@/components/LotExtras";
import { useLotMe } from "@/components/LotInteractive";
import { ASKING_WORDS as A, saleLines } from "@/lib/buyWords";
import { PRICE_WAYS, askingView } from "@/lib/priceWays";

// An asking-price listing (migration 64), the reference site's way: its price, and the seller's contact instead of a bid
// box. Their number shows only to a signed-in member who asks for it (never in the page, which is cached for everyone),
// and "Email the seller" sends the message, the member's name and email to the seller, who replies direct.
export function AskingBox({ lot, listed }: { lot: Lot; listed: string }) {
  const v = useViewer();
  const userId = v.user?.id || null;
  const { state: me } = useLotMe(lot.id, userId);
  const open = lot.status === "live";
  // a store's sale (migration 67): the price it was for the 28 days before, how much off, and when the sale ends
  const sale = open ? saleLines(lot) : null;
  const ask = askingView(lot);   // in full, plus GST with the full price too, or on application (migration 164)
  const signIn = `/signin?next=/lot/${lot.id}%23bid`;
  return (
    <>
      <div className="bidbox" data-testid="asking-box">
        <div className="big2">
          <div>
            {!ask.poa && <div className="k">{A.label}</div>}
            <div className="v" data-testid="asking-price">{ask.price}</div>
            {ask.full && <><div className="k">{PRICE_WAYS.includingLabel}</div><div className="v" data-testid="asking-full">{ask.full}</div></>}
            {ask.poa && <div className="muted">{PRICE_WAYS.poaLead}</div>}
            {lot.near_offer && !ask.poa && <div className="muted" style={{ fontSize: 15, fontWeight: 600 }} data-testid="asking-near">{A.nearOffer}</div>}
            {sale && <div className="sale-line" suppressHydrationWarning data-testid="asking-was"><span className="was-price">{sale.was}</span>{sale.off && <span className="tag" style={{ background: "var(--sun)" }}>{sale.off}</span>}</div>}
          </div>
        </div>
        {(listed || sale) && <div className="timeline">{listed && <span>{listed}</span>}{sale && <span suppressHydrationWarning data-testid="asking-sale-ends">{sale.ends}</span>}</div>}
        {!open ? (
          <div className="soft" style={{ background: "var(--panel)" }}><b>{A.closed}</b></div>
        ) : me?.is_seller ? (
          <div className="notice ok" data-testid="asking-own">{A.own}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="asking-contact">
            <b style={{ fontSize: 17 }}>{A.contact}</b>
            {lot.show_phone !== false
              ? <ShowPhone lotId={lot.id} signedIn={!!userId} signIn={signIn} />
              : <span className="muted" style={{ fontSize: 15 }}>{A.emailOnly}</span>}
            <EmailSeller lotId={lot.id} signedIn={!!userId} signIn={signIn} />
          </div>
        )}
        <WatchButton lotId={lot.id} initial={me?.watched} title={lot.title} variant="button" />
      </div>
      <div className="soft" style={{ gap: 6 }} data-testid="asking-safe">
        <b style={{ fontSize: 17 }}>{A.safeTitle}</b>
        <span className="muted" style={{ fontSize: 14 }}>{A.buying}</span>
        <ul className="mlot-list" style={{ fontSize: 14, margin: "4px 0 0" }}>{A.safety.map((s) => <li key={s}>{s}</li>)}</ul>
        <ReportButton lotId={lot.id} signedIn={!!userId} market />
      </div>
    </>
  );
}

function ShowPhone({ lotId, signedIn, signIn }: { lotId: number; signedIn: boolean; signIn: string }) {
  const router = useRouter();
  const [shown, setShown] = useState<{ phone: string; tel: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!signedIn) return <Link className="btn btn-blue" href={signIn} data-testid="asking-phone-signin">{A.phoneSignIn}</Link>;
  async function show() {
    setBusy(true); setErr("");
    const res = await fetch(`/api/lots/${lotId}/phone`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.status === 401) { router.push(signIn); return; }
    if (!res.ok || !data.phone) { setErr(data.error || "That didn't work. Try again."); return; }
    setShown({ phone: String(data.phone), tel: String(data.tel || "") });
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {shown
        ? <a className="btn btn-blue" href={`tel:${shown.tel}`} data-testid="asking-phone">{shown.phone}</a>
        : <button type="button" className="btn btn-blue" onClick={show} disabled={busy} data-testid="asking-show-phone">{busy ? "…" : A.phone}</button>}
      <span className="hint" style={{ margin: 0 }}>{A.phoneNote}</span>
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}

function EmailSeller({ lotId, signedIn, signIn }: { lotId: number; signedIn: boolean; signIn: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!signedIn) { router.push(signIn); return; }
    setBusy(true); setMsg(null);
    const res = await fetch(`/api/lots/${lotId}/enquiry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: text }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.status === 401) { router.push(signIn); return; }
    if (!res.ok) { setMsg({ ok: false, text: data.error || "That didn't send. Try again." }); return; }
    setMsg({ ok: true, text: A.sent });
    setText("");
  }
  return (
    <form onSubmit={send} style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="asking-email">
      <label className="field"><span>{A.email}</span>
        <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={A.emailHint} style={{ minHeight: 110 }} data-testid="asking-message" />
        <span className="hint">{A.emailLead}</span>
      </label>
      {msg && <div className={`notice ${msg.ok ? "ok" : "bad"}`} role={msg.ok ? "status" : "alert"} data-testid="asking-sent">{msg.text}</div>}
      <button className="btn btn-dark" style={{ height: 48 }} disabled={busy || (signedIn && text.trim().length < 10)} data-testid="asking-send">
        {busy ? "Sending…" : signedIn ? A.send : A.emailSignIn}
      </button>
    </form>
  );
}
