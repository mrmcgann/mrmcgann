import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { money, dateTime } from "@/lib/format";
import { CAT } from "@/lib/vehicles";
import { listingStatus } from "@/lib/adminActions";
import { LISTING_FILTERS, LISTINGS_PAGE } from "@/lib/staffWords";

const STATUSES = LISTING_FILTERS;
const w = LISTINGS_PAGE;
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
      <h1 className="d2">{w.heading}</h1>
      <p className="muted">{w.lede}</p>
      <form className="pill-row" action="/admin/listings">
        <input className="input" name="q" defaultValue={q} placeholder={w.search} style={{ width: 340 }} />
        <select className="input" name="status" defaultValue={status} style={{ width: 220 }}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn btn-dark" style={{ height: 54 }}>{w.find}</button>
      </form>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>{w.none}</p> : (
          <table className="table"><thead><tr>{w.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{rows.map((l) => (
              <tr key={l.id}>
                <td><b>#{l.id}</b> {l.title}<br /><span className="muted">{CAT[l.category]?.label || l.category}{l.suburb ? ` · ${l.suburb} ${l.state || ""}` : ""}{l.package && l.package !== "basic" ? ` · ${l.package}` : ""}</span></td>
                <td>{l.seller_name || w.noMemberName}<br /><span className="muted">{l.seller_email || ""}</span></td>
                <td>{listingStatus(l.status, l.withdrawn_at)}{l.reports_open > 0 && <><br /><span className="status-pill" style={{ background: "var(--coral)" }}>{w.reports(l.reports_open)}</span></>}</td>
                <td>{l.status === "sold" ? (l.sold_price ? w.sold(money(l.sold_price)) : w.soldByOffer) : l.bid_count ? w.bids(money(l.current_bid), l.bid_count) : w.starts(money(l.start_price))}
                  <br /><span className="muted">{l.has_reserve ? (l.reserve_met ? w.reserveMet : w.reserveNotMet) : w.noReserve}{l.buy_now_price ? ` · ${w.buyNow(money(l.buy_now_price))}` : ""}</span></td>
                <td>{dateTime(l.ends_at)}</td>
                <td><Link className="blue" href={`/admin/listings/${l.id}`} style={{ fontWeight: 700 }}>{w.open}</Link> · <Link className="blue" href={`/lot/${l.id}`}>{w.view}</Link></td>
              </tr>
            ))}</tbody></table>
        )}
      </div>
    </>
  );
}
