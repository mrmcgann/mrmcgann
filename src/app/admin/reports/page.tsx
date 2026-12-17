import { requireAdmin } from "@/lib/admin";
import Link from "next/link";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { dateTime } from "@/lib/format";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { REPORTS_PAGE as w } from "@/lib/staffWords";

// What members report about listings, in both websites' words (the API's GET /api/admin/reports answers the same).
export default async function Reports() {
  await requireAdmin(); // checked on every page, not just the layout
  const [{ data }, settings] = await Promise.all([
    supabaseAdmin().from("reports").select("*, profiles(first_name, last_name, email)").order("created_at", { ascending: false }).limit(200),
    getSettingsCached(),
  ]);
  // a marketplace listing's staff page, or the agent model's
  const staffPage = isMarketplace(settings.selling as SellingSettings) ? "/admin/listings" : "/admin/lots";
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="muted">{w.lede}</p>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        {(data || []).length === 0 ? <p className="muted" style={{ margin: 0 }}>{w.none}</p> : (
          <table className="table"><thead><tr>{w.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{(data || []).map((r) => {
              const p = (Array.isArray(r.profiles) ? r.profiles[0] : r.profiles) as { first_name: string; last_name: string; email: string } | null;
              return (
                <tr key={r.id}><td><b>{r.type}</b><br />{r.details}<br /><span className="muted">{dateTime(r.created_at)}</span></td><td>{p?.first_name} {p?.last_name}<br /><span className="muted">{p?.email}</span></td>
                  <td>{r.lot_id && <Link className="blue" href={`${staffPage}/${r.lot_id}`}>#{r.lot_id}</Link>}</td><td>{w.status[r.status] || r.status}</td>
                  <td>{r.status === "open" && <AdminAction action="report" payload={{ reportId: r.id }} label={w.reviewed} tone="soft" />}</td></tr>
              );
            })}</tbody></table>
        )}
      </div>
    </>
  );
}
