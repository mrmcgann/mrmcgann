"use client";
import { useEffect, useState } from "react";
import { STORE_PAGE } from "@/lib/pageWords";
import { STORE_PROMO_SECONDS, storePromoHref, type StorePromo } from "@/lib/stores";
import { storeImageUrl } from "@/lib/photos";

/**
 * A store's banners (migration 66; the reference site's carousel of up to five): one at a time, each taking its turn for
 * STORE_PROMO_SECONDS, held while the pointer or keyboard is on it, stopped by the pause button and never moving for
 * anyone whose device asks for less motion. A banner with a link narrows the store's listings to its category or search
 * (onPick), and its address works on its own too.
 */
export function StorePromos({ promos, slug, onPick }: { promos: StorePromo[]; slug: string; onPick: (p: StorePromo) => void }) {
  const n = promos.length;
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  // still until the browser says otherwise, so the page the server sends never moves
  const [still, setStill] = useState(true);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => setStill(m.matches);
    read();
    m.addEventListener("change", read);
    return () => m.removeEventListener("change", read);
  }, []);
  const moving = n > 1 && !paused && !held && !still;
  useEffect(() => {
    if (!moving) return;
    const t = setInterval(() => setAt((x) => (x + 1) % n), STORE_PROMO_SECONDS * 1000);
    return () => clearInterval(t);
  }, [moving, n]);
  if (!n) return null;
  const shown = Math.min(at, n - 1);
  return (
    <section className="store-promos" aria-roledescription="carousel" aria-label={STORE_PAGE.banners} data-testid="store-promos"
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false); }}>
      <div className="store-promo-slides" aria-live={moving ? "off" : "polite"}>
        {promos.map((p, i) => {
          const href = storePromoHref(slug, p);
          const img = <img src={p.url || storeImageUrl(p.path)} alt={p.alt} loading={i ? "lazy" : "eager"} />;
          return (
            <div key={p.path} className="store-promo" role="group" aria-roledescription="slide" aria-label={STORE_PAGE.bannerOf(i + 1, n)} hidden={i !== shown}>
              {href ? <a href={href} onClick={(e) => { e.preventDefault(); onPick(p); }}>{img}</a> : img}
            </div>
          );
        })}
      </div>
      {n > 1 && (
        <div className="store-promo-controls">
          {!still && (
            <button type="button" className="store-promo-pause" onClick={() => setPaused(!paused)} aria-label={paused ? STORE_PAGE.play : STORE_PAGE.pause} data-testid="store-promo-pause">
              <span aria-hidden="true">{paused ? "▶" : "❚❚"}</span>
            </button>
          )}
          {promos.map((p, i) => (
            <button key={p.path} type="button" className="store-promo-dot" aria-label={STORE_PAGE.showBanner(i + 1, n)} aria-current={i === shown ? "true" : undefined} onClick={() => setAt(i)} />
          ))}
        </div>
      )}
    </section>
  );
}
