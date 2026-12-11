"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export type SellerQuestion = { id: string; lot_id: number; title: string; question: string; answer: string | null; status: string; at: string; answered_at: string | null };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Brisbane" });

// Questions buyers asked on the seller's listings (migration 51), answered here for everyone to see, the Trade Me way.
export function SellerQuestions({ questions }: { questions: SellerQuestion[] }) {
  const open = questions.filter((q) => q.status === "open");
  const done = questions.filter((q) => q.status === "answered");
  return (
    <section className="soft" id="questions" style={{ gap: 14 }} data-testid="seller-questions">
      <b style={{ fontSize: 18 }}>Questions from buyers{open.length ? ` (${open.length} to answer)` : ""}</b>
      {questions.length === 0 && <span className="muted">No questions yet. When a buyer asks one, we&apos;ll tell you, and you answer it here.</span>}
      {open.map((q) => <Answer key={q.id} q={q} />)}
      {done.length > 0 && (
        <details>
          <summary className="muted" style={{ cursor: "pointer" }}>Answered in the last 30 days ({done.length})</summary>
          {done.map((q) => (
            <div key={q.id} className="qa"><span><Link className="blue" href={`/lot/${q.lot_id}#questions`}>{q.title}</Link>: {q.question}</span><span className="muted">{q.answer}</span></div>
          ))}
        </details>
      )}
    </section>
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
      <span className="muted" style={{ fontSize: 13 }}><Link className="blue" href={`/lot/${q.lot_id}`}>{q.title}</Link> · asked {day(q.at)}</span>
      <b>{q.question}</b>
      <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Your answer. Everyone sees it on the listing." style={{ minHeight: 70 }} />
      {err && <span className="errmsg">{err}</span>}
      <button className="btn btn-dark" style={{ alignSelf: "flex-start", height: 44 }} disabled={busy || text.trim().length < 2}>{busy ? "Sending…" : "Answer"}</button>
    </form>
  );
}
