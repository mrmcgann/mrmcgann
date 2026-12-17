import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { formatAbn } from "@/lib/abn";
import { dateLong } from "@/lib/format";
import { STORES_ADMIN as w } from "@/lib/staffWords";

export const dynamic = "force-dynamic";


type S = { id: number; slug: string; name: string; status: string; paid_until: string | null; abn: string | null; licence: string | null; owner_id: string; created_at: string;
  store_private: { dealer_licence: string | null; dealer_licence_state: string | null; licence_checked_at: string | null; cancel_at: string | null; note: string | null } | null };

// Stores (migration 49): every store, the dealer licences waiting to be checked, suspend and reinstate.
export default async function StoresAdmin() {
  await requireAdmin();
  const { data } = await supabaseAdmin().from("stores").select("id, slug, name, status, paid_until, abn, licence, owner_id, created_at, store_private(dealer_licence, dealer_licence_state, licence_checked_at, cancel_at, note)").order("created_at", { ascending: false }).limit(500);
  const rows = (data || []) as unknown as S[];
  const toCheck = rows.filter((s) => s.store_private?.dealer_licence && !s.store_private.licence_checked_at);
  const live = (s: S) => s.status === "active" && !!s.paid_until && new Date(s.paid_until).getTime() > Date.now();
  const row = (s: S) => (
    <div key={s.id} className="vw-row" data-testid={`store-${s.id}`}>
      <span>
        <b>{s.name}</b> · <a className="blue" href={`/stores/${s.slug}`}>/stores/{s.slug}</a> · {w.abn(formatAbn(s.abn))}
        <br /><span className="muted">{live(s) ? w.live(dateLong(s.paid_until)) : s.status === "suspended" ? w.suspended : s.paid_until ? w.lapsed : w.unpaid}{s.store_private?.cancel_at ? w.stopping(dateLong(s.store_private.cancel_at)) : ""}</span>
        {s.store_private?.dealer_licence && <><br /><span>{w.licence(s.store_private.dealer_licence_state || "", s.store_private.dealer_licence)} {s.licence ? w.shown : w.notChecked(s.store_private.dealer_licence_state || "")}</span></>}
        {s.store_private?.note && <><br /><span className="muted">{s.store_private.note}</span></>}
      </span>
      <span className="pill-row">
        {s.store_private?.dealer_licence && !s.licence && <AdminAction action="store" payload={{ id: s.id, decision: "licence_ok" }} label={w.licenceOk} tone="blue" confirmText={w.licenceOkConfirm} />}
        {s.licence && <AdminAction action="store" payload={{ id: s.id, decision: "licence_clear" }} label={w.licenceClear} />}
        {s.status !== "suspended" ? <AdminAction action="store" payload={{ id: s.id, decision: "suspend" }} label={w.suspend} tone="bad" input={{ name: "note", placeholder: w.suspendWhy }} />
          : <AdminAction action="store" payload={{ id: s.id, decision: "reinstate" }} label={w.reinstate} />}
      </span>
    </div>
  );
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>{w.lede}</p>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.toCheck(toCheck.length)}</h2>
        {toCheck.map(row)}
        {!toCheck.length && <span className="muted">{w.noneWaiting}</span>}
      </div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.every(rows.length)}</h2>
        {rows.map(row)}
      </div>
    </>
  );
}
