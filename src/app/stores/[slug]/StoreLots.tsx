"use client";
import { useMemo, useState } from "react";
import { LotCard } from "@/components/LotCard";
import { STORE_PAGE } from "@/lib/pageWords";
import { STORE_SEARCH_FROM, storeCategories, storeSearch } from "@/lib/stores";
import { CAT } from "@/lib/vehicles";
import type { Fees, Lot } from "@/lib/types";

/**
 * What a store has live (migration 65; Trade Me Stores' "search this store"): with more than 6 listings, a search box and
 * the store's categories to narrow them, all on the page, nothing sent anywhere.
 */
export function StoreLots({ lots, fees }: { lots: Lot[]; fees: Fees }) {
  const [text, setText] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const cats = useMemo(() => storeCategories(lots), [lots]);
  const shown = useMemo(() => storeSearch(lots, text, cat), [lots, text, cat]);
  const searching = lots.length >= STORE_SEARCH_FROM;
  return (
    <>
      <h2 className="d3">{STORE_PAGE.selling(lots.length)}</h2>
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
