"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { STORE_COLOURS, STORE_STATES, storeProblem, textOn, type StoreForm } from "@/lib/stores";
import { storeImageUrl } from "@/lib/photos";

/** The business sets up its store page (migration 49): name, web address, branding, contact details, licence. */
export function StoreEditor({ initial, live, session }: { initial: StoreForm | null; live: boolean; session?: string | null }) {
  const router = useRouter();
  const [f, setF] = useState<StoreForm>(initial || { slug: "", name: "", colour: STORE_COLOURS[0][0] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  useEffect(() => {
    if (!session) return;
    fetch("/api/stores/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session }) })
      .then(() => router.replace("/account/store")).catch(() => undefined);
  }, [session, router]);
  const set = (k: keyof StoreForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function upload(kind: "logo" | "banner", file: File | undefined) {
    if (!file) return;
    setBusy(true); setMsg(null);
    const body = new FormData(); body.set("kind", kind); body.set("file", file);
    const res = await fetch("/api/stores/image", { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ kind: "bad", text: data.error || "That image didn't upload." }); return; }
    setF((x) => ({ ...x, [kind === "logo" ? "logo_path" : "banner_path"]: data.path }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = storeProblem(f);
    if (problem) { setMsg({ kind: "bad", text: problem }); return; }
    setBusy(true); setMsg(null);
    const res = await fetch("/api/stores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ kind: "bad", text: data.error || "That didn't save." }); return; }
    setMsg({ kind: "ok", text: live ? "Saved. Your store page shows the changes in a minute." : "Saved. Pay for your first month to put it live." });
    router.refresh();
  }

  const ink = textOn(f.colour);
  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 16 }} data-testid="store-editor">
      <div style={{ borderRadius: 24, overflow: "hidden", border: "1px solid var(--line)" }} aria-label="Preview">
        <div style={{ height: 120, background: f.banner_path ? `center/cover url(${storeImageUrl(f.banner_path)})` : f.colour || "#1D1D1F" }} />
        <div style={{ display: "flex", gap: 14, alignItems: "center", padding: 16, background: f.colour || "#1D1D1F", color: ink }}>
          {f.logo_path ? <img src={storeImageUrl(f.logo_path)} alt="" style={{ width: 56, height: 56, borderRadius: 14, objectFit: "cover", background: "#FFFFFF" }} /> : <span style={{ width: 56, height: 56, borderRadius: 14, background: "rgba(255,255,255,.2)" }} />}
          <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><b style={{ fontSize: 22 }}>{f.name || "Your business"}</b><span style={{ opacity: 0.85 }}>{f.tagline || "A line about what you sell"}</span></span>
        </div>
      </div>
      <div className="grid2">
        <label className="field"><span>Store name</span><input className="input" value={f.name} maxLength={60} onChange={set("name")} data-testid="store-name" /></label>
        <label className="field"><span>Web address</span><input className="input" value={f.slug} maxLength={40} disabled={live} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })} data-testid="store-slug" />
          <span className="hint">tyrebiter.com.au/stores/{f.slug || "your-name"}{live ? " (fixed once it's live)" : ""}</span></label>
      </div>
      <label className="field"><span>Tagline</span><input className="input" value={f.tagline || ""} maxLength={90} onChange={set("tagline")} placeholder="Ex-fleet trucks, serviced and ready to work" /></label>
      <label className="field"><span>About your business</span><textarea className="input" rows={5} value={f.about || ""} maxLength={2000} onChange={set("about")} /></label>
      <div className="field"><span>Colour</span>
        <div className="pill-row" role="radiogroup" aria-label="Colour">
          {STORE_COLOURS.map(([c, n]) => <button key={c} type="button" role="radio" aria-checked={f.colour === c} aria-label={n} title={n} onClick={() => setF({ ...f, colour: c })}
            style={{ width: 36, height: 36, borderRadius: 18, background: c, border: f.colour === c ? "3px solid var(--blue)" : "2px solid var(--line)" }} />)}
        </div>
      </div>
      <div className="grid2">
        <label className="drop"><b>{f.logo_path ? "Change the logo" : "Add your logo"}</b><span className="hint">Square, at least 120 × 120, up to 1 MB.</span><input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload("logo", e.target.files?.[0])} /></label>
        <label className="drop"><b>{f.banner_path ? "Change the banner" : "Add a banner"}</b><span className="hint">Wide (at least 960 across, twice as wide as tall), up to 1 MB.</span><input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload("banner", e.target.files?.[0])} /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>Phone (shown on your store)</span><input className="input" inputMode="tel" value={f.phone || ""} onChange={set("phone")} /></label>
        <label className="field"><span>Website</span><input className="input" inputMode="url" value={f.website || ""} onChange={set("website")} placeholder="https://" /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>Suburb</span><input className="input" value={f.suburb || ""} maxLength={60} onChange={set("suburb")} /></label>
        <label className="field"><span>State</span><select className="input" value={f.state || ""} onChange={set("state")}><option value="">Choose…</option>{STORE_STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
      </div>
      <div className="grid2">
        <label className="field"><span>Motor dealer licence number (if you hold one)</span><input className="input" value={f.dealer_licence || ""} maxLength={40} onChange={set("dealer_licence")} /></label>
        <label className="field"><span>Licensed in</span><select className="input" value={f.dealer_licence_state || ""} onChange={set("dealer_licence_state")}><option value="">Choose…</option>{STORE_STATES.map((s) => <option key={s}>{s}</option>)}</select>
          <span className="hint">We show it once we&apos;ve checked it on your state&apos;s public register.</span></label>
      </div>
      <button className="btn btn-blue" disabled={busy} data-testid="store-save">{busy ? "Saving…" : "Save my store"}</button>
      {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}
    </form>
  );
}
