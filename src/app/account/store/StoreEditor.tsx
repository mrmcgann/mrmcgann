"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { STORE_COLOURS, STORE_PAGE_BODY_MAX, STORE_PAGE_IDEAS, STORE_PAGE_TITLE_MAX, STORE_PAGES_MAX, STORE_PROMO_ALT_MAX, STORE_PROMO_Q_MAX, STORE_PROMOS_MAX,
  STORE_STATES, STORE_WORDS as W, storeProblem, textOn, type StoreForm, type StoreInfoPage, type StorePromo } from "@/lib/stores";
import { DISCOVER_ORDER } from "@/lib/marketplace";
import { CAT } from "@/lib/vehicles";
import { storeImageUrl } from "@/lib/photos";

/** The business sets up its store page (migration 49): name, web address, branding, contact details, its own pages
 *  (migration 65), its banners (migration 66), licence. Saving asks our team to approve it, the first time. */
export function StoreEditor({ initial, live, approval, session }: { initial: StoreForm | null; live: boolean; approval?: "asked" | "approved" | "declined" | null; session?: string | null }) {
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
  const pages = f.pages || [];
  const setPages = (next: StoreInfoPage[]) => setF((x) => ({ ...x, pages: next }));
  const ideas = STORE_PAGE_IDEAS.filter((t) => !pages.some((p) => p.title.trim().toLowerCase() === t.toLowerCase()));
  // the banners (migration 66): each one's picture, what it says, and where it takes buyers (a category, a search, or nowhere)
  const promos = f.promos || [];
  const setPromos = (next: StorePromo[]) => setF((x) => ({ ...x, promos: next }));
  const setPromo = (i: number, patch: Partial<StorePromo>) => setPromos(promos.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const linkOf = (p: StorePromo) => (p.cat ? "cat" : p.q != null ? "q" : "");
  const [uploading, setUploading] = useState<"logo" | "banner" | "promo" | null>(null);

  async function upload(kind: "logo" | "banner" | "promo", file: File | undefined) {
    if (!file) return;
    setBusy(true); setUploading(kind); setMsg(null);
    const body = new FormData(); body.set("kind", kind); body.set("file", file);
    const res = await fetch("/api/stores/image", { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    setBusy(false); setUploading(null);
    if (!res.ok) { setMsg({ kind: "bad", text: data.error || W.imageFailed }); return; }
    if (kind === "promo") setF((x) => ({ ...x, promos: [...(x.promos || []), { path: data.path, alt: "" }] }));
    else setF((x) => ({ ...x, [kind === "logo" ? "logo_path" : "banner_path"]: data.path }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = storeProblem(f);
    if (problem) { setMsg({ kind: "bad", text: problem }); return; }
    setBusy(true); setMsg(null);
    const res = await fetch("/api/stores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ kind: "bad", text: data.error || W.saveFailed }); return; }
    setMsg({ kind: "ok", text: W.saved(live ? "live" : approval === "approved" ? "approved" : "asked") });
    router.refresh();
  }

  const ink = textOn(f.colour);
  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 16 }} data-testid="store-editor">
      <div style={{ borderRadius: 24, overflow: "hidden", border: "1px solid var(--line)" }} aria-label={W.preview}>
        <div style={{ height: 120, background: f.banner_path ? `center/cover url(${storeImageUrl(f.banner_path)})` : f.colour || "#1D1D1F" }} />
        <div style={{ display: "flex", gap: 14, alignItems: "center", padding: 16, background: f.colour || "#1D1D1F", color: ink }}>
          {f.logo_path ? <img src={storeImageUrl(f.logo_path)} alt="" style={{ width: 56, height: 56, borderRadius: 14, objectFit: "cover", background: "#FFFFFF" }} /> : <span style={{ width: 56, height: 56, borderRadius: 14, background: "rgba(255,255,255,.2)" }} />}
          <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><b style={{ fontSize: 22 }}>{f.name || W.previewName}</b><span style={{ opacity: 0.85 }}>{f.tagline || W.previewTagline}</span></span>
        </div>
      </div>
      <div className="grid2">
        <label className="field"><span>{W.name}</span><input className="input" value={f.name} maxLength={60} onChange={set("name")} data-testid="store-name" /></label>
        <label className="field"><span>{W.slug}</span><input className="input" value={f.slug} maxLength={40} disabled={live} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })} data-testid="store-slug" />
          <span className="hint">{W.slugHint(f.slug, live)}</span></label>
      </div>
      <label className="field"><span>{W.tagline}</span><input className="input" value={f.tagline || ""} maxLength={90} onChange={set("tagline")} placeholder={W.taglinePlaceholder} /></label>
      <label className="field"><span>{W.about}</span><textarea className="input" rows={5} value={f.about || ""} maxLength={2000} onChange={set("about")} /></label>
      <div className="field" data-testid="store-pages-editor">
        <span>{W.pages}</span>
        <span className="hint" style={{ margin: 0 }}>{W.pagesHint}</span>
        {pages.map((pg, i) => (
          <div key={i} className="soft" style={{ gap: 8, padding: 16 }}>
            <input className="input" value={pg.title} maxLength={STORE_PAGE_TITLE_MAX} placeholder={W.pageTitle} aria-label={W.pageTitle}
              onChange={(e) => setPages(pages.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
            <textarea className="input" rows={4} value={pg.body} maxLength={STORE_PAGE_BODY_MAX} placeholder={W.pageBody} aria-label={W.pageBody}
              onChange={(e) => setPages(pages.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
            <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setPages(pages.filter((_, j) => j !== i))}>{W.pageRemove}</button>
          </div>
        ))}
        {pages.length < STORE_PAGES_MAX ? (
          <div className="pill-row">
            {ideas.map((t) => <button key={t} type="button" className="chip" onClick={() => setPages([...pages, { title: t, body: "" }])}>{W.pageIdea(t)}</button>)}
            <button type="button" className="chip" onClick={() => setPages([...pages, { title: "", body: "" }])}>{W.pageOwn}</button>
          </div>
        ) : <span className="hint" style={{ margin: 0 }}>{W.pagesFull}</span>}
      </div>
      <div className="field" data-testid="store-promos-editor">
        <span>{W.promos}</span>
        <span className="hint" style={{ margin: 0 }}>{W.promosHint}</span>
        {promos.map((pr, i) => (
          <div key={pr.path} className="soft ystore-promo" style={{ gap: 10, padding: 16 }}>
            <img src={pr.url || storeImageUrl(pr.path)} alt="" />
            <label className="field"><span>{W.promoAlt}</span>
              <input className="input" value={pr.alt} maxLength={STORE_PROMO_ALT_MAX} onChange={(e) => setPromo(i, { alt: e.target.value })} data-testid={`store-promo-alt-${i}`} />
              <span className="hint">{W.promoAltHint}</span></label>
            <div className="grid2">
              <label className="field"><span>{W.promoTo}</span>
                <select className="input" value={linkOf(pr)} data-testid={`store-promo-to-${i}`}
                  onChange={(e) => setPromo(i, e.target.value === "cat" ? { cat: DISCOVER_ORDER[0], q: undefined } : e.target.value === "q" ? { cat: undefined, q: "" } : { cat: undefined, q: undefined })}>
                  <option value="">{W.promoNowhere}</option><option value="cat">{W.promoCategory}</option><option value="q">{W.promoSearch}</option>
                </select></label>
              {linkOf(pr) === "cat" && (
                <label className="field"><span>{W.promoCategory}</span>
                  <select className="input" value={pr.cat || ""} onChange={(e) => setPromo(i, { cat: e.target.value })}>{DISCOVER_ORDER.map((k) => <option key={k} value={k}>{CAT[k]?.label || k}</option>)}</select></label>
              )}
              {linkOf(pr) === "q" && (
                <label className="field"><span>{W.promoSearchWords}</span>
                  <input className="input" value={pr.q || ""} maxLength={STORE_PROMO_Q_MAX} onChange={(e) => setPromo(i, { q: e.target.value })} data-testid={`store-promo-q-${i}`} /></label>
              )}
            </div>
            <span className="pill-row">
              {i > 0 && <button type="button" className="linkbtn" onClick={() => setPromos(promos.map((x, j) => (j === i - 1 ? promos[i] : j === i ? promos[i - 1] : x)))}>{W.promoUp}</button>}
              <button type="button" className="linkbtn" onClick={() => setPromos(promos.filter((_, j) => j !== i))}>{W.promoRemove}</button>
            </span>
          </div>
        ))}
        {promos.length < STORE_PROMOS_MAX ? (
          <label className="drop"><b>{uploading === "promo" ? W.uploading : W.promoAdd(promos.length > 0)}</b>
            <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { void upload("promo", e.target.files?.[0]); e.target.value = ""; }} data-testid="store-promo-file" /></label>
        ) : <span className="hint" style={{ margin: 0 }}>{W.promosFull}</span>}
      </div>
      <div className="field"><span>{W.colour}</span>
        <div className="pill-row" role="radiogroup" aria-label={W.colour}>
          {STORE_COLOURS.map(([c, n]) => <button key={c} type="button" role="radio" aria-checked={f.colour === c} aria-label={n} title={n} onClick={() => setF({ ...f, colour: c })}
            style={{ width: 36, height: 36, borderRadius: 18, background: c, border: f.colour === c ? "3px solid var(--blue)" : "2px solid var(--line)" }} />)}
        </div>
      </div>
      <div className="grid2">
        <label className="drop"><b>{uploading === "logo" ? W.uploading : W.logo(!!f.logo_path)}</b><span className="hint">{W.logoHint}</span><input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload("logo", e.target.files?.[0])} /></label>
        <label className="drop"><b>{uploading === "banner" ? W.uploading : W.banner(!!f.banner_path)}</b><span className="hint">{W.bannerHint}</span><input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload("banner", e.target.files?.[0])} /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>{W.phone}</span><input className="input" inputMode="tel" value={f.phone || ""} onChange={set("phone")} /></label>
        <label className="field"><span>{W.website}</span><input className="input" inputMode="url" value={f.website || ""} onChange={set("website")} placeholder="https://" /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>{W.suburb}</span><input className="input" value={f.suburb || ""} maxLength={60} onChange={set("suburb")} /></label>
        <label className="field"><span>{W.state}</span><select className="input" value={f.state || ""} onChange={set("state")}><option value="">{W.choose}</option>{STORE_STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
      </div>
      <div className="grid2">
        <label className="field"><span>{W.licence}</span><input className="input" value={f.dealer_licence || ""} maxLength={40} onChange={set("dealer_licence")} /></label>
        <label className="field"><span>{W.licenceState}</span><select className="input" value={f.dealer_licence_state || ""} onChange={set("dealer_licence_state")}><option value="">{W.choose}</option>{STORE_STATES.map((s) => <option key={s}>{s}</option>)}</select>
          <span className="hint">{W.licenceHint}</span></label>
      </div>
      <div className="field">
        <label className="checkrow"><input type="checkbox" checked={f.stats_email !== false} onChange={(e) => setF({ ...f, stats_email: e.target.checked })} data-testid="store-stats-email" /> {W.statsEmail}</label>
        <span className="hint">{W.statsEmailHint}</span>
      </div>
      <button className="btn btn-blue" disabled={busy} data-testid="store-save">{busy ? W.saving : W.save}</button>
      {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}
    </form>
  );
}
