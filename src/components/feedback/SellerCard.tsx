import Link from "next/link";
import { sinceLine, summaryLine, type SellerCard as Card } from "@/lib/feedback";

/** Beside a marketplace listing (migration 48): who's selling, by member name, and their feedback. */
export function SellerCard({ card }: { card: Card }) {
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
