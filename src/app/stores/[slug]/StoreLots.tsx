"use client";
import { useEffect, useMemo, useState } from "react";
import { LotCard } from "@/components/LotCard";
import { STORE_PAGE } from "@/lib/pageWords";
import { STORE_SEARCH_FROM, storeCategories, storePromoHref, storeSearch, storeStart, type StorePromo } from "@/lib/stores";
import { CAT } from "@/lib/vehicles";
import type { Fees, Lot } from "@/lib/types";
import { StorePromos } from "./StorePromos";

/**
 * What a store has live (migration 65; the reference site's "search this store"): with more than 6 listings, a search box and
 * the store's categories to narrow them, all on the page, nothing sent anywhere. Above them, the store's banners
 * (migration 66): one with a link narrows the listings to its category or search, as its address (?cat= or ?q=) does.
 */
export function StoreLots({ lots, fees, slug, promos = [] }: { lots: Lot[]; fees: Fees; slug: string; promos?: StorePromo[] }) {
  const [text, setText] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  // a banner's address, opened on its own: start where it points
  useEffect(() => {
    const start = storeStart(new URLSearchParams(window.location.search));
    if (start.cat) setCat(start.cat);
    if (start.q) setText(start.q);
  }, []);
  const cats = useMemo(() => storeCategories(lots), [lots]);
  const shown = useMemo(() => storeSearch(lots, text, cat), [lots, text, cat]);
  const searching = lots.length >= STORE_SEARCH_FROM || !!text || !!cat;
  function pick(p: StorePromo) {
    const href = storePromoHref(slug, p);
    if (!href) return;
    setCat(p.cat || null);
    setText(p.q || "");
    window.history.replaceState(null, "", href);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("listings")?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  }
  return (
    <>
      {promos.length > 0 && <StorePromos promos={promos} slug={slug} onPick={pick} />}
      <h2 className="d3" id="listings">{STORE_PAGE.selling(lots.length)}</h2>
      {searching && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="store-search">
          <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={STORE_PAGE.search} aria-label={STORE_PAGE.search} />
          {cats.length > 1 && (
            <div className="pill-row" role="group" aria-label={STORE_PAGE.search}>
              <button type="button" className={`pill ${cat ? "pill-soft" : "pill-dark"}`} aria-pressed={!cat} onClick={() => setCat(null)}>{STORE_PAGE.all(lots.length)}</button>
              {cats.map(([k, n]) => (
                <button key={k} type="button" className={`pill ${cat === k ? "pill-dark" : "pill-soft"}`} aria-pressed={cat === k} onClick={() => setCat(cat === k ? null : k)}>
                  {STORE_PAGE.category(CAT[k]?.short || k, n)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="grid" data-testid="store-lots">
        {shown.map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />)}
        {!lots.length && <div className="empty"><b>{STORE_PAGE.nothing}</b><span className="muted">{STORE_PAGE.later}</span></div>}
        {lots.length > 0 && !shown.length && (
          <div className="empty"><b>{STORE_PAGE.noMatch}</b>
            <button type="button" className="btn btn-soft" onClick={() => { setText(""); setCat(null); }}>{STORE_PAGE.showAll}</button></div>
        )}
      </div>
    </>
  );
}
