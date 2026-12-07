"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { MEMBER_NAME_HINT, memberNameProblem } from "@/lib/feedback";

/** A member chooses (or changes) their member name (migration 48). */
export function MemberNameForm({ current, label = "Your member name" }: { current: string | null; label?: string }) {
  const router = useRouter();
  const [name, setName] = useState(current || "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = memberNameProblem(name);
    if (problem) { setMsg({ kind: "bad", text: problem }); return; }
    if (name.trim() === current) { setMsg(null); return; }
    setBusy(true); setMsg(null);
    const res = await fetch("/api/member-name", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ kind: "bad", text: data.error || "That didn't work. Try again." }); return; }
    setMsg({ kind: "ok", text: `You're ${data.name} on Tyrebiter.` });
    router.refresh();
  }
  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="member-name-form">
      <label className="field"><span>{label}</span>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input className="input" style={{ flex: "1 1 220px", minWidth: 0 }} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} autoComplete="nickname" placeholder="e.g. hilux_dave" data-testid="member-name" />
          <button className="btn btn-dark" disabled={busy} style={{ height: 52 }}>{busy ? "Saving…" : current ? "Change" : "Save"}</button>
        </span>
        <span className="hint">{MEMBER_NAME_HINT}</span>
      </label>
      {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}
    </form>
  );
}
