import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { maskMobile, dateTime, money } from "@/lib/format";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { MEMBERS_PAGE as w } from "@/lib/staffWords";

// Members. The marketplace knows them by their member name, whether a top-up has authenticated them and their balance,
// in both websites' words (MEMBERS_PAGE; the API's GET /api/admin/members answers the same); the agent model's bidding
// deposit, BID reference and photo ID stay with it.
export default async function Users({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireAdmin(); // checked on every page, not just the layout
  const { q = "" } = await searchParams;
  const market = isMarketplace((await getSettingsCached()).selling as SellingSettings);
  let query = supabaseAdmin().from("profiles").select("*").order("created_at", { ascending: false }).limit(200);
  const safe = q.replace(/[^\p{L}\p{N}@.+' -]/gu, "").trim();
  if (safe) query = query.or(`email.ilike.%${safe}%,last_name.ilike.%${safe}%,mobile.ilike.%${safe}%,deposit_ref.eq.${safe.toUpperCase().replace(/[^A-Z0-9]/g, "")}`);
  const { data } = await query;
  const ids = (data || []).map((p) => p.id);
  const db = supabaseAdmin();
  // each member's bidding deposit (the agent model's) or balance (the marketplace's): the ledger's sum
  const { data: dep } = !ids.length ? { data: [] } : market ? await db.from("balance_entries").select("user_id, amount").in("user_id", ids)
    : await db.from("bidder_deposits").select("user_id, amount").in("user_id", ids).neq("status", "cancelled");
  const { data: bans } = ids.length ? await db.from("banned_identities").select("user_id").in("user_id", ids) : { data: [] };
  const { data: names } = ids.length && market ? await db.from("member_names").select("user_id, name").in("user_id", ids) : { data: [] };
  const banned = new Set((bans || []).map((x: { user_id: string }) => x.user_id));
  const nameOf = new Map(((names || []) as { user_id: string; name: string }[]).map((n) => [n.user_id, n.name]));
  const bal = new Map<string, number>();
  for (const r of (dep || []) as { user_id: string; amount: number }[]) bal.set(r.user_id, (bal.get(r.user_id) || 0) + Number(r.amount));
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <form action="/admin/users" className="pill-row"><input className="input" name="q" defaultValue={q} placeholder={market ? w.search : "Email, surname, mobile or BID reference"} style={{ width: 320 }} /><button className="btn btn-dark" style={{ height: 54 }}>{w.go}</button></form>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        <table className="table"><thead><tr>{(market ? w.columns : ["Member", "Verification", "Deposit", "Joined", ""]).map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{(data || []).map((p) => (
            <tr key={p.id}>
              <td><b>{p.first_name} {p.last_name}</b>{p.role === "admin" && <span className="tag" style={{ background: "var(--sky)", height: 22, marginLeft: 6 }}>{w.admin}</span>}{p.suspended && <span className="tag" style={{ background: "var(--berry)", height: 22, marginLeft: 6 }}>{banned.has(p.id) ? w.banned : w.suspended}</span>}{p.suspended && p.suspended_reason && <><br /><span className="errmsg" style={{ fontSize: 13 }}>{p.suspended_reason}</span></>}<br /><span className="muted">{p.email}<br />{maskMobile(p.mobile)}{market ? "" : ` · ${p.suburb} ${p.state}`}</span></td>
              {market ? (
                <td>{w.memberName(nameOf.get(p.id) ?? null)}<br /><span className="muted">{w.mobile(!!p.mobile_verified)} · {p.authenticated_at ? w.authenticated(dateTime(p.authenticated_at)) : w.notAuthenticated}</span></td>
              ) : (
                <td>Details {p.details_done ? "✓" : "–"} · Mobile {p.mobile_verified ? "✓" : "–"} · {p.card_last4 ? `Card ${p.card_brand} ${p.card_last4} · ` : ""}ID {p.id_status}</td>
              )}
              <td><b>{money(bal.get(p.id) || 0, market)}</b>{!market && <><br /><span className="muted">{p.deposit_ref}</span></>}</td>
              <td>{dateTime(p.created_at)}</td>
              <td><span className="pill-row">
                {!p.suspended && <AdminAction action="ban" payload={{ userId: p.id }} label={w.ban} input={{ name: "reason", placeholder: w.banWhy }} tone="bad" />}
                <AdminAction action="member" payload={{ userId: p.id, suspended: !p.suspended }} label={p.suspended ? w.unsuspend : w.suspend} confirmText={market ? (p.suspended ? w.unsuspendConfirm : w.suspendConfirm) : p.suspended ? "Restore bidding (and lift any ban)?" : "Stop this member bidding for now?"} tone={p.suspended ? "soft" : "bad"} />
                {!market && p.id_status !== "verified" && <AdminAction action="member" payload={{ userId: p.id, idStatus: "verified" }} label="Mark ID verified" confirmText="You've checked their ID in person?" tone="soft" />}
                <AdminAction action="member" payload={{ userId: p.id, role: p.role === "admin" ? "buyer" : "admin" }} label={p.role === "admin" ? w.removeAdmin : w.makeAdmin} confirmText={w.adminConfirm} tone="soft" />
              </span></td>
            </tr>
          ))}</tbody></table>
      </div>
    </>
  );
}
