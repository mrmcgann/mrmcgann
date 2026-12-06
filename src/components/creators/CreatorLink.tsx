"use client";
import { useState } from "react";
import { creatorLink, sitePath } from "@/lib/creators";

// A creator's link, ready to copy, and the same link for one truck: paste the listing's address and it lands there
// (the first creator link someone uses still counts the same way).
export function CreatorLink({ site, code, title = "Your link" }: { site: string; code: string; title?: string }) {
  const [page, setPage] = useState("");
  const [copied, setCopied] = useState("");
  const main = creatorLink(site, code);
  const path = page.trim() ? sitePath(page, site) : null;
  const truck = path ? creatorLink(site, code, path) : "";
  async function copy(text: string, el: HTMLElement | null) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      // the clipboard isn't available: select the link so it can be copied by hand
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r); }
    }
  }
  const row = (text: string, id: string) => (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", minWidth: 0 }}>
      <code id={id} style={{ fontSize: 15, fontWeight: 700, background: "var(--panel)", padding: "8px 10px", borderRadius: 10, overflowWrap: "anywhere", minWidth: 0 }} data-testid={id}>{text}</code>
      <button type="button" className="btn btn-soft" style={{ height: 38, fontSize: 13, padding: "0 14px" }} onClick={() => copy(text, document.getElementById(id))}>{copied === text ? "Copied" : "Copy"}</button>
    </div>
  );
  return (
    <div className="soft" style={{ gap: 12, minWidth: 0 }}>
      <b style={{ fontSize: 18 }}>{title}</b>
      {row(main, "creator-link")}
      <label className="field"><span>Link to one truck</span>
        <input className="input" value={page} onChange={(e) => setPage(e.target.value)} placeholder={`Paste the truck's address, like ${site.replace(/^https?:\/\//, "").replace(/\/$/, "")}/lot/1234`} />
      </label>
      {page.trim() ? (path ? row(truck, "creator-truck-link") : <span className="errmsg">That isn&apos;t a Super Trucker address.</span>) : null}
    </div>
  );
}
