"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AD_CHECKS, AD_SIZES, AD_SPOTS, AD_SPOT_KEYS, NEVER_RUN, bannerProblem, brisbaneDate, sizeText, sizesFor, type AdSize, type AdSpot } from "@/lib/ads";
import { adImageUrl } from "@/lib/photos";
import { ADS_PAGE } from "@/lib/staffWords";

const w = ADS_PAGE.form;

export type BannerRow = {
  id: number; kind: "paid" | "ours"; alt: string; spots: string[]; images: Record<string, string>; external: boolean;
  starts_at: string; ends_at: string | null; active: boolean;
  priv: { name: string; advertiser: string | null; link: string; deal: string | null; note: string | null; checks: string[]; checked_at: string | null } | null;
};

// A banner: a paid ad (an advertiser who pays us) or one of our own. An image for every size its spots need (exactly
// that size, or twice it for sharper screens), the link, what it says (for screen readers), its dates, and the checks
// staff make before it runs. Saved through the server (ad-save); the database checks it all again.
export function BannerForm({ banner }: { banner: BannerRow | null }) {
  const router = useRouter();
  const today = brisbaneDate(new Date().toISOString());
  const [f, setF] = useState({
    kind: banner?.kind || "paid", name: banner?.priv?.name || "", advertiser: banner?.priv?.advertiser || "", link: banner?.priv?.link || "",
    alt: banner?.alt || "", spots: (banner?.spots || []) as string[], images: (banner?.images || {}) as Record<string, string>,
    starts: banner ? brisbaneDate(banner.starts_at) : today, ends: banner?.ends_at ? brisbaneDate(banner.ends_at) : "",
    deal: banner?.priv?.deal || "", note: banner?.priv?.note || "", checks: banner?.priv?.checks || [], active: banner ? banner.active : true,
  });
  const [uploading, setUploading] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const need = sizesFor(f.spots.filter((s): s is AdSpot => s in AD_SPOTS));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k: "spots" | "checks", v: string) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  async function upload(size: AdSize, file: File | undefined) {
    if (!file) return;
    setUploading(size); setMsg(null);
    const fd = new FormData();
    fd.set("size", size); fd.set("file", file);
    const res = await fetch("/api/admin/ad-image", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    setUploading(null);
    if (!res.ok) { setMsg({ ok: false, text: data.error || w.uploadFailed }); return; }
    // a new picture is a new ad: the checks are made again
    setF((x) => ({ ...x, images: { ...x.images, [size]: data.path }, checks: [] }));
  }

  async function save() {
    const problem = bannerProblem({ ...f, native: null, video: null });
    if (problem) { setMsg({ ok: false, text: problem }); return; }
    setBusy(true); setMsg(null);
    const res = await fetch("/api/admin/ad-save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bannerId: banner?.id, ...f }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: data.error || w.failed }); return; }
    setMsg({ ok: true, text: banner ? w.saved : f.active ? w.added : w.addedOff });
    if (banner) router.push("/admin/ads");
    else setF({ ...f, name: "", advertiser: "", link: "", alt: "", spots: [], images: {}, deal: "", note: "", checks: [] });
    router.refresh();
  }

  return (
    <div className="admin-card" id="banner" style={{ display: "flex", flexDirection: "column", gap: 16 }} data-testid="banner-form">
      <h2 style={{ fontSize: 22, fontWeight: 800 }}>{banner ? w.edit(banner.priv?.name || `banner ${banner.id}`) : w.add}</h2>
      <div className="segfull" role="group" aria-label={w.kindLabel}>
        <button type="button" className={f.kind === "paid" ? "on" : ""} onClick={() => set("kind", "paid")}>{w.kinds[0][1]}</button>
        <button type="button" className={f.kind === "ours" ? "on" : ""} onClick={() => set("kind", "ours")}>{w.kinds[1][1]}</button>
      </div>
      <p className="hint" style={{ margin: 0 }}>{f.kind === "paid" ? w.paidHint : w.oursHint}</p>
      <div className="grid2">
        <label className="field"><span>{w.name}</span><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={w.namePlaceholder} /></label>
        {f.kind === "paid" ? <label className="field"><span>{w.advertiser}</span><input className="input" value={f.advertiser} onChange={(e) => set("advertiser", e.target.value)} placeholder={w.advertiserPlaceholder} /></label> : <span />}
        <label className="field"><span>{w.link}</span><input className="input" value={f.link} onChange={(e) => set("link", e.target.value)} placeholder={w.linkPlaceholder} /></label>
        <label className="field"><span>{w.alt}</span><input className="input" maxLength={140} value={f.alt} onChange={(e) => set("alt", e.target.value)} placeholder={w.altPlaceholder} /></label>
      </div>

      <div className="field"><span>{w.spots}</span>
        {/* a native ad among the listings (migration 120) is made on the new website, which has its words and preview */}
        <div className="ad-pick">{AD_SPOT_KEYS.filter((s) => s !== "native" && s !== "large").map((s) => (
          <label key={s} className={f.spots.includes(s) ? "on" : ""}>
            <input type="checkbox" checked={f.spots.includes(s)} onChange={() => toggle("spots", s)} />
            <span><b>{AD_SPOTS[s].label}</b><span className="muted">{sizesFor([s]).map(sizeText).join(", ")}</span></span>
          </label>
        ))}</div>
      </div>

      {need.length > 0 && (
        <div className="field"><span>{w.images}</span>
          <p className="hint" style={{ margin: 0 }}>{w.imagesHint}</p>
          <div className="ad-imgs">{need.map((size) => (
            <div key={size} className="ad-img">
              <div className="ad-img-pre" style={{ aspectRatio: `${AD_SIZES[size].w} / ${AD_SIZES[size].h}`, maxWidth: Math.min(AD_SIZES[size].w, 420) }}>
                {f.images[size] ? <img src={adImageUrl(f.images[size])} alt="" /> : <span>{sizeText(size)}</span>}
              </div>
              <label className="btn btn-soft" style={{ height: 40, fontSize: 14, padding: "0 16px", cursor: "pointer" }}>
                {uploading === size ? w.uploading : f.images[size] ? w.replace(sizeText(size)) : w.upload(sizeText(size))}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => { upload(size, e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <span className="muted" style={{ fontSize: 13 }}>{AD_SIZES[size].name}</span>
            </div>
          ))}</div>
        </div>
      )}

      <div className="grid2">
        <label className="field"><span>{w.starts}</span><input className="input" type="date" value={f.starts} onChange={(e) => set("starts", e.target.value)} /></label>
        <label className="field"><span>{w.ends}</span><input className="input" type="date" value={f.ends} min={f.starts || undefined} onChange={(e) => set("ends", e.target.value)} /></label>
        <label className="field"><span>{w.deal}</span><input className="input" value={f.deal} onChange={(e) => set("deal", e.target.value)} placeholder={w.dealPlaceholder} /></label>
        <label className="field"><span>{w.note}</span><input className="input" value={f.note} onChange={(e) => set("note", e.target.value)} /></label>
      </div>

      <div className="field"><span>{w.checks}</span>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>{AD_CHECKS.map(([k, text]) => (
          <label key={k} className="checkrow" style={{ alignItems: "flex-start", fontWeight: 500, fontSize: 14, lineHeight: 1.45 }}>
            <input type="checkbox" checked={f.checks.includes(k)} onChange={() => toggle("checks", k)} style={{ marginTop: 1, flex: "none" }} /><span>{text}</span>
          </label>
        ))}</div>
        <p className="hint" style={{ margin: 0 }}>{w.never(NEVER_RUN)}</p>
      </div>

      <label className="checkrow"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />{w.run}</label>
      <span className="pill-row" style={{ alignItems: "center" }}>
        <button className="btn btn-dark" style={{ height: 46 }} disabled={busy || !!uploading} onClick={save}>{busy ? w.saving : banner ? w.save : w.addIt}</button>
        {banner && <a className="linkbtn" href="/admin/ads">{w.cancel}</a>}
        {msg && <span className={msg.ok ? "hint" : "errmsg"} role="status">{msg.text}</span>}
      </span>
    </div>
  );
}
