"use client";
import { useState } from "react";
import { SELLER_Q } from "@/lib/sellWords";
import Link from "next/link";
import { useRouter } from "next/navigation";

export type SellerQuestion = { id: string; lot_id: number; title: string; question: string; answer: string | null; status: string; at: string; answered_at: string | null };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Brisbane" });

// Questions buyers asked on the seller's listings (migration 51), answered here for everyone to see, the Trade Me way.
export function SellerQuestions({ questions }: { questions: SellerQuestion[] }) {
  const open = questions.filter((q) => q.status === "open");
  const done = questions.filter((q) => q.status === "answered");
  return (
    <div className="soft" id="questions" style={{ gap: 14 }} data-testid="seller-questions">
      <b style={{ fontSize: 18 }}>{SELLER_Q.title(open.length)}</b>
      {questions.length === 0 && <span className="muted">{SELLER_Q.none}</span>}
      {open.map((q) => <Answer key={q.id} q={q} />)}
      {done.length > 0 && (
        <details>
          <summary className="muted" style={{ cursor: "pointer" }}>{SELLER_Q.answered(done.length)}</summary>
          {done.map((q) => (
            <div key={q.id} className="qa"><span><Link className="blue" href={`/lot/${q.lot_id}#questions`}>{q.title}</Link>: {q.question}</span><span className="muted">{q.answer}</span></div>
          ))}
        </details>
      )}
    </div>
  );
}

function Answer({ q }: { q: SellerQuestion }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const res = await fetch("/api/seller/questions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: q.id, answer: text }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error || "That didn't work. Try again."); return; }
    router.refresh();
  }
  return (
    <form onSubmit={send} className="qanswer" data-testid={`question-${q.id}`}>
      <span className="muted" style={{ fontSize: 13 }}><Link className="blue" href={`/lot/${q.lot_id}`}>{q.title}</Link> · {SELLER_Q.asked(day(q.at))}</span>
      <b>{q.question}</b>
      <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={SELLER_Q.placeholder} style={{ minHeight: 70 }} />
      {err && <span className="errmsg">{err}</span>}
      <button className="btn btn-dark" style={{ alignSelf: "flex-start", height: 44 }} disabled={busy || text.trim().length < 2}>{busy ? SELLER_Q.sending : SELLER_Q.answer}</button>
    </form>
  );
}
