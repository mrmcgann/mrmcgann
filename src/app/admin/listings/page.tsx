import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { money, dateTime } from "@/lib/format";
import { CAT } from "@/lib/vehicles";
import { listingStatus } from "@/lib/adminActions";

const STATUSES: [string, string][] = [["", "Every status"], ["live", "Live"], ["referred", "With the seller"], ["offers", "Taking offers"], ["sold", "Sold"], ["passed", "Didn't sell"], ["cancelled", "Taken down or cancelled"], ["draft", "Drafts"]];
type Row = { id: number; title: string; category: string; status: string; state: string | null; suburb: string | null; start_price: number | null; buy_now_price: number | null; current_bid: number; bid_count: number;
  has_reserve: boolean; reserve_met: boolean; ends_at: string | null; package: string | null; sold_price: number | null; withdrawn_at: string | null; seller_name: string | null; seller_email: string | null; reports_open: number };

// The marketplace's listings, for staff: find one by its number, its title, or its seller's member name or email
// (admin_listings, migration 58; the API's GET /api/admin/listings answers the same).
export default async function AdminListings({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const { supabase } = await requireAdmin(); // checked on every page, not just the layout
  const { q = "", status = "" } = await searchParams;
  const { data } = await supabase.rpc("admin_listings", { p_q: q, p_status: STATUSES.some(([k]) => k === status) ? status : "" });
  const rows = ((data as { rows?: Row[] } | null)?.rows || []) as Row[];
  return (
    <>
      <h1 className="d2">Listings.</h1>
      <p className="muted">Sellers list their own items and they go live straight away. Take one down when it breaks the terms (the seller is told why, and its bidders that nothing was sold), correct one on the seller&apos;s word once it has bids, and refund a fee to the seller&apos;s balance where we owe it.</p>
      <form className="pill-row" action="/admin/listings">
        <input className="input" name="q" defaultValue={q} placeholder="Listing number, title, member name or email" style={{ width: 340 }} />
        <select className="input" name="status" defaultValue={status} style={{ width: 220 }}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn btn-dark" style={{ height: 54 }}>Find</button>
      </form>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>No listings match.</p> : (
          <table className="table"><thead><tr><th>Listing</th><th>Seller</th><th>Status</th><th>Price</th><th>Closes</th><th /></tr></thead>
            <tbody>{rows.map((l) => (
              <tr key={l.id}>
                <td><b>#{l.id}</b> {l.title}<br /><span className="muted">{CAT[l.category]?.label || l.category}{l.suburb ? ` · ${l.suburb} ${l.state || ""}` : ""}{l.package && l.package !== "basic" ? ` · ${l.package}` : ""}</span></td>
                <td>{l.seller_name || "No member name"}<br /><span className="muted">{l.seller_email || ""}</span></td>
                <td>{listingStatus(l.status, l.withdrawn_at)}{l.reports_open > 0 && <><br /><span className="status-pill" style={{ background: "var(--coral)" }}>{l.reports_open} report{l.reports_open === 1 ? "" : "s"}</span></>}</td>
                <td>{l.status === "sold" ? `Sold ${money(l.sold_price)}` : l.bid_count ? `${money(l.current_bid)} · ${l.bid_count} bid${l.bid_count === 1 ? "" : "s"}` : `Starts ${money(l.start_price)}`}
                  <br /><span className="muted">{l.has_reserve ? (l.reserve_met ? "Reserve met" : "Reserve not met") : "No reserve"}{l.buy_now_price ? ` · Buy Now ${money(l.buy_now_price)}` : ""}</span></td>
                <td>{dateTime(l.ends_at)}</td>
                <td><Link className="blue" href={`/admin/listings/${l.id}`} style={{ fontWeight: 700 }}>Open</Link> · <Link className="blue" href={`/lot/${l.id}`}>View</Link></td>
              </tr>
            ))}</tbody></table>
        )}
      </div>
    </>
  );
}
