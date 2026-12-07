"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CHANGE_DAYS, COMMENT_MAX, FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, RATINGS, RATING_KEYS, REPORT_PROMISE, commentProblem, type FeedbackRow, type Rating } from "@/lib/feedback";
import { dateLong } from "@/lib/format";
import { MemberNameForm } from "./MemberNameForm";

export type SaleFeedbackView = { role: "buyer" | "seller" | null; open_until: string; has_name: boolean; mine: FeedbackRow | null; theirs: FeedbackRow | null };

async function post(body: Record<string, unknown>) {
  const res = await fetch("/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return res.ok ? null : (data.error as string) || "That didn't work. Try again.";
}

function Rated({ f }: { f: FeedbackRow }) {
  return <span className="tag" style={{ background: RATINGS[f.rating].colour, color: f.rating === "negative" ? "#FFFFFF" : "var(--ink)" }}>{RATINGS[f.rating].label}</span>;
}

/** After a marketplace sale (migration 48): the feedback you leave the other person, and what they left you, with a
 *  reply and a report to our team. */
export function FeedbackBox({ invoiceId, view, other }: { invoiceId: string; view: SaleFeedbackView; other: "the seller" | "the buyer" }) {
  const router = useRouter();
  const mine = view.mine, theirs = view.theirs;
  const canChange = !!mine && !mine.removed_at && Date.now() - new Date(mine.created_at).getTime() < CHANGE_DAYS * 86400000;
  const open = !mine && Date.now() < new Date(view.open_until).getTime();
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState<Rating | "">(mine?.rating || "");
  const [comment, setComment] = useState(mine?.comment || "");
  const [reply, setReply] = useState("");
  const [report, setReport] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function go(body: Record<string, unknown>, problem: string | null) {
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr("");
    const e = await post(body);
    setBusy(false);
    if (e) { setErr(e); return; }
    setEditing(false); setReply(""); setReport("");
    router.refresh();
  }

  const form = (
    <form onSubmit={(e) => { e.preventDefault(); void go({ invoiceId, rating, comment }, !rating ? "Choose positive, neutral or negative." : commentProblem(comment)); }} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="chipset" role="radiogroup" aria-label="Your rating">
        {RATING_KEYS.map((k) => <button key={k} type="button" role="radio" aria-checked={rating === k} className={rating === k ? "on" : ""} onClick={() => setRating(k)} data-testid={`rate-${k}`}>{RATINGS[k].label}</button>)}
      </div>
      <label className="field"><span>A few words about the trade</span>
        <textarea className="input" rows={3} maxLength={COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={other === "the seller" ? "As described, easy to deal with" : "Paid quickly, picked up on time"} data-testid="feedback-comment" />
        <span className="hint">{COMMENT_MAX - comment.length} characters left. Anyone can read it on {other === "the seller" ? "their" : "the buyer's"} profile. You can change it for {CHANGE_DAYS} days.</span>
      </label>
      <details><summary className="blue" style={{ cursor: "pointer", fontSize: 14, fontWeight: 700 }}>The feedback rules</summary><ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 14 }}>{FEEDBACK_RULES.map((r) => <li key={r}>{r}</li>)}</ul></details>
      <button className="btn btn-blue" disabled={busy} data-testid="feedback-send">{busy ? "Sending…" : mine ? "Save my feedback" : "Leave feedback"}</button>
    </form>
  );

  return (
    <div className="soft" style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="feedback-box">
      <b style={{ fontSize: 18 }}>Feedback</b>
      {!view.has_name && (mine == null) && open && <MemberNameForm current={null} label="First, choose your member name (it goes with your feedback)" />}
      {mine && !editing && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="feedback-mine">
          <span className="muted">Your feedback for {other}:</span>
          <span><Rated f={mine} /> {mine.comment}</span>
          {mine.removed_at ? <span className="muted">We took it down: {mine.removed_reason}</span>
            : canChange && <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setEditing(true)}>Change it</button>}
        </div>
      )}
      {((!mine && open && view.has_name) || editing) && form}
      {!mine && !open && <span className="muted">Feedback for this sale has closed.</span>}
      {theirs && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 12 }} data-testid="feedback-theirs">
          <span className="muted">{other === "the seller" ? "The seller's" : "The buyer's"} feedback for you ({dateLong(theirs.created_at)}):</span>
          {theirs.removed_at ? <span className="muted">We took it down: {theirs.removed_reason}</span> : <>
            <span><Rated f={theirs} /> {theirs.comment}</span>
            {theirs.reply ? <span className="muted">Your reply: {theirs.reply}</span> : (
              <form onSubmit={(e) => { e.preventDefault(); void go({ id: theirs.id, reply }, reply.trim() ? commentProblem(reply) : "Write a short reply."); }} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input className="input" style={{ flex: "1 1 240px", minWidth: 0 }} maxLength={COMMENT_MAX} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply (once, and anyone can read it)" data-testid="feedback-reply" />
                <button className="btn btn-soft" disabled={busy}>Reply</button>
              </form>
            )}
            {theirs.reported_at ? <span className="hint">You reported it on {dateLong(theirs.reported_at)}. {REPORT_PROMISE}</span> : (
              <details>
                <summary className="blue" style={{ cursor: "pointer", fontSize: 14, fontWeight: 700 }}>Report it to our team</summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                  <span className="hint" style={{ margin: 0 }}>{FEEDBACK_NOT_REMOVED} {REPORT_PROMISE}</span>
                  <textarea className="input" rows={3} maxLength={1000} value={report} onChange={(e) => setReport(e.target.value)} placeholder="Which rule it breaks, and why" data-testid="feedback-report" />
                  <button type="button" className="btn btn-soft" disabled={busy} onClick={() => void go({ id: theirs.id, report }, report.trim().length < 10 ? "Tell us which rule it breaks, and why." : null)}>Send the report</button>
                </div>
              </details>
            )}
          </>}
        </div>
      )}
      {err && <div className="notice bad" role="alert">{err}</div>}
      <Link className="blue" href="/help#h-feedback" style={{ fontSize: 14, fontWeight: 700 }}>How feedback works ›</Link>
    </div>
  );
}
