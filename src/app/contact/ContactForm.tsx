"use client";
import { useState } from "react";
import { CONTACT_PAGE as W } from "@/lib/pageWords";

export function ContactForm({ topics }: { topics: string[] }) {
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setErr("");
    const res = await fetch("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setErr(data.error); return; }
    setDone(true);
  }
  if (done) return <div className="notice ok">{W.sent}</div>;
  return (
    <form className="formcard" onSubmit={submit}>
      <div className="row2"><label className="field"><span>{W.name}</span><input className="input" name="name" required /></label><label className="field"><span>{W.email}</span><input className="input" name="email" type="email" required /></label></div>
      <label className="field"><span>{W.topic}</span><select className="input" name="topic">{topics.map((t) => <option key={t}>{t}</option>)}</select></label>
      <label className="field"><span>{W.message}</span><textarea className="input" name="message" required minLength={10} /></label>
      {err && <div className="notice bad">{err}</div>}
      <button className="btn btn-blue" disabled={busy}>{busy ? W.sending : W.send}</button>
    </form>
  );
}
