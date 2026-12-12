"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useViewer } from "@/components/Viewer";
import { FAVOURITE_HINT } from "@/lib/reminders";

/** "Add to favourite sellers" (migration 54), in About the seller and on a member's page: the member hears when this
 *  seller lists something new. Not on your own listings or page. */
export function FavouriteSeller({ name, hint = false }: { name: string; hint?: boolean }) {
  const v = useViewer();
  const path = usePathname();
  const signedIn = !!v.user;
  const [state, setState] = useState<{ on: boolean; self: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    fetch(`/api/favourites?name=${encodeURIComponent(name)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live) setState(j.state || { on: false, self: false }); }).catch(() => undefined);
    return () => { live = false; };
  }, [name, signedIn]);
  if (!v.ready) return null;
  if (!signedIn) return <Link className="fav-btn" href={`/signin?next=${encodeURIComponent(path || "/")}`} data-testid="fav-signin"><Heart />Add to favourite sellers</Link>;
  if (!state || state.self) return null;
  async function flip() {
    setBusy(true); setErr("");
    const res = await fetch("/api/favourites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, on: !state!.on }) }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    if (res?.ok) setState({ ...state!, on: !state!.on }); else setErr(j.error || "That didn't work. Try again.");
    setBusy(false);
  }
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
      <button className="fav-btn" aria-pressed={state.on} onClick={flip} disabled={busy} data-testid="fav-seller">
        <Heart filled={state.on} />{state.on ? "In your favourite sellers" : "Add to favourite sellers"}
      </button>
      {err ? <span className="hint" style={{ margin: 0, color: "var(--berry)" }}>{err}</span>
        : state.on ? <span className="hint" style={{ margin: 0 }}>We&apos;ll tell you when {name} lists something new. Tap again to remove them.</span>
        : hint ? <span className="hint" style={{ margin: 0 }}>{FAVOURITE_HINT}</span> : null}
    </span>
  );
}

function Heart({ filled = false }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
  );
}
