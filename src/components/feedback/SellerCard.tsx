import Link from "next/link";
import { sinceLine, summaryLine, type SellerCard as Card } from "@/lib/feedback";
import { storeImageUrl } from "@/lib/photos";
import { textOn } from "@/lib/stores";

/** Beside a marketplace listing (migrations 48 and 49): who's selling, by member name or their store, and their feedback. */
export function SellerCard({ card }: { card: Card }) {
  const st = card.store;
  if (st) {
    const ink = textOn(st.colour);
    return (
      <Link href={`/stores/${st.slug}`} className="stat-row" data-testid="seller-store"
        style={{ background: st.colour, color: ink, borderRadius: 22, padding: "10px 16px", flexWrap: "wrap", justifyContent: "center", gap: 12 }}>
        {st.logo_path && <img src={storeImageUrl(st.logo_path)} alt="" style={{ width: 32, height: 32, borderRadius: 8, objectFit: "cover", background: "#FFFFFF" }} />}
        <span>Sold by <b>{st.name}</b></span>
        <span>{summaryLine(card.summary)}</span>
        {st.licence && <span>{st.licence}</span>}
        <span style={{ fontWeight: 700 }}>See their store ›</span>
      </Link>
    );
  }
  const who = card.name ? <Link className="blue" href={`/members/${encodeURIComponent(card.name)}`} style={{ fontWeight: 800 }} data-testid="seller-name">{card.name}</Link> : <b>{card.business ? "A business seller" : "A private seller"}</b>;
  return (
    <div className="stat-row" data-testid="seller-card" style={{ flexWrap: "wrap", justifyContent: "center" }}>
      <span>Sold by {who}{card.name ? <span className="muted"> ({card.business ? "business" : "private seller"})</span> : null}</span>
      <span>{summaryLine(card.summary)}</span>
      {card.id_verified && <span>ID verified</span>}
      <span className="muted">{sinceLine(card.since)}</span>
    </div>
  );
}
