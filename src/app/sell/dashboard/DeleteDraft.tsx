"use client";
import { useState } from "react";
import { MY_WORDS } from "@/lib/sellWords";
import { useRouter } from "next/navigation";

// Delete a listing that isn't finished (List an item, migration 52). Asked twice, on the page itself.
export function DeleteDraft({ lotId }: { lotId: number }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function go() {
    setBusy(true); setErr("");
    const res = await fetch("/api/listings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "delete", id: lotId }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error || "That didn't work."); return; }
    router.refresh();
  }
  if (!sure) return <button type="button" className="btn btn-soft" style={{ height: 44 }} onClick={() => setSure(true)}>{MY_WORDS.deleteDraft}</button>;
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span className="muted">{MY_WORDS.deleteAsk}</span>
      <button type="button" className="btn btn-dark" style={{ height: 44 }} disabled={busy} onClick={go}>{busy ? MY_WORDS.deleting : MY_WORDS.deleteYes}</button>
      <button type="button" className="linkbtn" onClick={() => setSure(false)}>{MY_WORDS.keep}</button>
      {err && <span className="errmsg">{err}</span>}
    </span>
  );
}
