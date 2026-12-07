import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { formatAbn } from "@/lib/abn";
import { dateLong } from "@/lib/format";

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
        <b>{s.name}</b> · <a className="blue" href={`/stores/${s.slug}`}>/stores/{s.slug}</a> · ABN {formatAbn(s.abn)}
        <br /><span className="muted">{live(s) ? `Live, paid to ${dateLong(s.paid_until)}` : s.status === "suspended" ? "Suspended" : s.paid_until ? "Lapsed" : "Not paid for yet"}{s.store_private?.cancel_at ? ` · stopped paying, ends ${dateLong(s.store_private.cancel_at)}` : ""}</span>
        {s.store_private?.dealer_licence && <><br /><span>Licence {s.store_private.dealer_licence_state} {s.store_private.dealer_licence} {s.licence ? "(checked, shown)" : <>(not checked yet: look it up on the {s.store_private.dealer_licence_state} government&apos;s public licence register)</>}</span></>}
        {s.store_private?.note && <><br /><span className="muted">{s.store_private.note}</span></>}
      </span>
      <span className="pill-row">
        {s.store_private?.dealer_licence && !s.licence && <AdminAction action="store" payload={{ id: s.id, decision: "licence_ok" }} label="Licence checked" tone="blue" confirmText="Is it current on the state's register, in this business's name?" />}
        {s.licence && <AdminAction action="store" payload={{ id: s.id, decision: "licence_clear" }} label="Stop showing the licence" />}
        {s.status !== "suspended" ? <AdminAction action="store" payload={{ id: s.id, decision: "suspend" }} label="Suspend" tone="bad" input={{ name: "note", placeholder: "Why (they see this)" }} />
          : <AdminAction action="store" payload={{ id: s.id, decision: "reinstate" }} label="Reinstate" />}
      </span>
    </div>
  );
  return (
    <>
      <h1 className="d2">Stores.</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>Business store pages, paid by the month. Show a dealer&apos;s licence only once you&apos;ve found it current on the state&apos;s public register, in the business&apos;s name.</p>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Licences to check ({toCheck.length})</h2>
        {toCheck.map(row)}
        {!toCheck.length && <span className="muted">None waiting.</span>}
      </div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Every store ({rows.length})</h2>
        {rows.map(row)}
      </div>
    </>
  );
}
