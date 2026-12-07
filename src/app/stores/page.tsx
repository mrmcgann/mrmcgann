import type { Metadata } from "next";
import Link from "next/link";
import { getStoresCached } from "@/lib/cache";
import { storeImageUrl } from "@/lib/photos";
import { textOn } from "@/lib/stores";

export const revalidate = 60;
export const metadata: Metadata = { title: "Stores", description: "Businesses selling on Tyrebiter, each with its own page and every listing it has live.", alternates: { canonical: "/stores" } };

// Every store on show (migration 49), newest first.
export default async function Stores() {
  const stores = await getStoresCached();
  return (
    <div className="wrap" style={{ padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <div className="center" style={{ gap: 10 }}>
        <h1 className="d2">Stores.</h1>
        <p className="lede">Businesses selling on Tyrebiter, each with its own page. <Link className="blue" href="/account/store">Open a store for your business ›</Link></p>
      </div>
      <div className="grid">
        {stores.map((s) => (
          <Link key={s.slug} href={`/stores/${s.slug}`} className="soft" style={{ background: s.colour, color: textOn(s.colour), gap: 12, minWidth: 0 }} data-testid={`store-${s.slug}`}>
            {s.logo_path ? <img src={storeImageUrl(s.logo_path)} alt="" style={{ width: 64, height: 64, borderRadius: 16, objectFit: "cover", background: "#FFFFFF" }} /> : null}
            <b style={{ fontSize: 22 }}>{s.name}</b>
            {s.tagline && <span style={{ opacity: 0.9 }}>{s.tagline}</span>}
            <span style={{ opacity: 0.8, fontSize: 14 }}>{[s.suburb, s.state].filter(Boolean).join(" ")}{s.licence ? ` · ${s.licence}` : ""}</span>
          </Link>
        ))}
        {!stores.length && <div className="empty"><b>No stores yet.</b><Link className="btn btn-blue" href="/account/store">Open the first one</Link></div>}
      </div>
    </div>
  );
}
