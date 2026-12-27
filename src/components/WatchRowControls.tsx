"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { isRemindHours, REMIND_CHOICES, REMIND_WORDS, remindOption, type RemindHours } from "@/lib/reminders";
import { NOTE_ADD, NOTE_HINT, NOTE_PLACEHOLDER } from "@/lib/buyWords";

/** A watched listing's reminder (migration 54): 1, 12 or 24 hours before it closes, or none, and "Always use this" to
 *  keep the choice for the next listing they watch, as the reference site does. */
export function RemindPicker({ lotId, initial }: { lotId: number; initial: number | null }) {
  const [hours, setHours] = useState<RemindHours | null>(isRemindHours(initial) ? initial : null);
  const [state, setState] = useState<"" | "changed" | "always" | "error">("");
  async function send(body: Record<string, unknown>) {
    const res = await fetch("/api/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, ...body }) }).catch(() => null);
    return !!res?.ok;
  }
  async function pick(v: string) {
    const next = v ? (Number(v) as RemindHours) : null;
    setHours(next);
    setState((await send({ remindHours: next })) ? "changed" : "error");
  }
  return (
    <span className="remind-pick">
      <label>
        <span className="sr-only">Reminder</span>
        <select className="input" value={hours ?? ""} onChange={(e) => pick(e.target.value)} aria-label="Reminder before it closes" data-testid={`remind-${lotId}`}>
          {REMIND_CHOICES.map(([k, label]) => <option key={label} value={k ?? ""}>{remindOption(k, label)}</option>)}
        </select>
      </label>
      {state === "changed" && <button className="linkbtn" onClick={async () => setState((await send({ remindHours: hours, always: true })) ? "always" : "error")} data-testid={`remind-always-${lotId}`}>{REMIND_WORDS.always}</button>}
      {state === "always" && <span className="hint" style={{ margin: 0 }}>{REMIND_WORDS.alwaysSaved}</span>}
      {state === "error" && <span className="hint" style={{ margin: 0, color: "var(--berry)" }}>{REMIND_WORDS.failed}</span>}
    </span>
  );
}

export function RemoveWatch({ lotId, title }: { lotId: number; title: string }) {
  const router = useRouter();
  return (
    <button className="linkbtn" style={{ color: "var(--muted)", fontWeight: 600 }} aria-label={`Remove ${title} from watchlist`}
      onClick={async () => { await fetch("/api/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, on: false }) }); router.refresh(); }}>Remove</button>
  );
}

export function RemoveFavourite({ name }: { name: string }) {
  const router = useRouter();
  return (
    <button className="linkbtn" style={{ color: "var(--ink)" }} aria-label={`Remove ${name} from your favourite sellers`} data-testid={`fav-remove-${name}`}
      onClick={async () => { await fetch("/api/favourites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, on: false }) }); router.refresh(); }}>Remove</button>
  );
}

export function DeleteSearch({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  return (
    <button className="linkbtn" style={{ color: "var(--ink)" }} aria-label={`Delete saved search ${label}`}
      onClick={async () => { await fetch("/api/saved-searches", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }); router.refresh(); }}>Delete</button>
  );
}

// A private note on a watched listing (only you see it).
export function WatchNote({ lotId, initial }: { lotId: number; initial: string }) {
  const [open, setOpen] = useState(!!initial);
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [state, setState] = useState<"" | "saving" | "saved" | "error">("");
  async function save() {
    if (text === saved) return;
    setState("saving");
    // through the server, as every write is (the new website's API takes the same request)
    const res = await fetch("/api/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, note: text }) }).catch(() => null);
    if (!res?.ok) return setState("error");
    setSaved(text); setState("saved");
  }
  if (!open) return <button className="linkbtn" style={{ alignSelf: "flex-start", fontSize: 14 }} onClick={() => setOpen(true)} data-testid={`note-add-${lotId}`}>{NOTE_ADD}</button>;
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 4, maxWidth: 420 }}>
      <textarea className="input" style={{ minHeight: 56, fontSize: 14 }} maxLength={500} value={text} onChange={(e) => { setText(e.target.value); setState(""); }} onBlur={save} placeholder={NOTE_PLACEHOLDER} aria-label="Private note" data-testid={`note-${lotId}`} />
      <span className="hint">{NOTE_HINT[state || "idle"]}</span>
    </span>
  );
}
