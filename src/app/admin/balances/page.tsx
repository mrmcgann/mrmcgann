import { requireAdmin } from "@/lib/admin";
import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { money } from "@/lib/format";
import { ENTRY_LABEL, METHOD_LABEL } from "@/lib/balance";
import { RecordTopup, AdjustBalance } from "./BalanceForms";
import { BALANCES_PAGE as w, bsbText } from "@/lib/staffWords";

export const dynamic = "force-dynamic";

type Totals = {
  held: number; members: number; in_debt: number; topup_fees_30d: number; withdrawal_fees_30d: number;
  withdrawals_open: { id: number; user_id: string; amount: number; payout: number; name: string; bsb: string; account: string; at: string }[];
  topups_waiting: { id: number; user_id: string; reference: string; total: number; method: string; at: string }[];
};
type Entry = { id: number; user_id: string; kind: string; amount: number; note: string | null; lot_id: number | null; created_at: string;
  profiles: { first_name: string | null; last_name: string | null; email: string | null } | null };

const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const bsb = bsbText;

// Members' Tyrebiter balances (migration 50; register section 27): bank and PayID top-ups to match, withdrawals to pay,
// corrections, and what's held. Card top-ups record themselves.
export default async function Balances() {
  await requireAdmin();
  const { supabase } = await getSession();
  const db = supabaseAdmin();
  const [{ data: totals }, { data: recent }] = await Promise.all([
    supabase.rpc("balance_totals"),
    db.from("balance_entries").select("*, profiles!balance_entries_user_id_fkey(first_name, last_name, email)").order("created_at", { ascending: false }).limit(60),
  ]);
  const t = (totals || { held: 0, members: 0, in_debt: 0, topup_fees_30d: 0, withdrawal_fees_30d: 0, withdrawals_open: [], topups_waiting: [] }) as Totals;
  const ids = [...new Set([...t.withdrawals_open.map((x) => x.user_id), ...t.topups_waiting.map((x) => x.user_id)])];
  const { data: people } = ids.length ? await db.from("profiles").select("id, first_name, last_name, email").in("id", ids) : { data: [] };
  const who = (id: string) => { const p = ((people || []) as { id: string; first_name: string | null; last_name: string | null; email: string | null }[]).find((x) => x.id === id);
    return p ? `${p.first_name || ""} ${p.last_name || ""}`.trim() || p.email || id.slice(0, 8) : id.slice(0, 8); };
  const name = (e: Entry) => `${e.profiles?.first_name || ""} ${e.profiles?.last_name || ""}`.trim() || e.profiles?.email || e.user_id.slice(0, 8);
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>{w.lede}</p>
      <div className="kpis" data-testid="balance-totals">
        <div className="kpi"><span className="l">{w.held}</span><span className="v">{money(t.held, true)}</span><small className="muted" style={{ fontSize: 13 }}>{w.members(t.members)}</small></div>
        <div className="kpi"><span className="l">{w.toPay}</span><span className="v">{t.withdrawals_open.length}</span><small className="muted" style={{ fontSize: 13 }}>{money(t.withdrawals_open.reduce((s, x) => s + Number(x.payout), 0), true)}</small></div>
        <div className="kpi"><span className="l">{w.fees}</span><span className="v">{money(t.topup_fees_30d, true)}</span><small className="muted" style={{ fontSize: 13 }}>{w.withdrawalFees(money(t.withdrawal_fees_30d, true))}</small></div>
        <div className="kpi"><span className="l">{w.inDebt}</span><span className="v">{t.in_debt}</span><small className="muted" style={{ fontSize: 13 }}>{w.owing}</small></div>
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.match}</h2>
        <RecordTopup />
        {t.topups_waiting.length > 0 && (
          <table className="table"><thead><tr>{w.waitingColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{t.topups_waiting.map((x) => (
              <tr key={x.id}><td><b>{x.reference}</b></td><td>{who(x.user_id)}</td><td>{money(x.total, true)}</td><td>{METHOD_LABEL[x.method] || x.method}</td><td>{when(x.at)}</td></tr>
            ))}</tbody></table>
        )}
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, overflowX: "auto" }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.withdrawals(t.withdrawals_open.length)}</h2>
        {t.withdrawals_open.length ? (
          <table className="table"><thead><tr>{w.withdrawalColumns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{t.withdrawals_open.map((x) => (
              <tr key={x.id} data-testid={`withdrawal-${x.id}`}>
                <td><b>{who(x.user_id)}</b></td>
                <td><b>{money(x.payout, true)}</b><br /><span className="muted">{w.lessFee(money(x.amount, true))}</span></td>
                <td>{x.name}<br />{w.account(bsb(x.bsb), x.account)}</td>
                <td><span style={{ whiteSpace: "nowrap" }}>{when(x.at)}</span></td>
                <td><span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <AdminAction action="balance-withdrawal" payload={{ id: x.id, decision: "paid" }} label={w.paid} input={{ name: "note", placeholder: w.paidRef }} tone="blue" />
                  <AdminAction action="balance-withdrawal" payload={{ id: x.id, decision: "cancel" }} label={w.cantPay} input={{ name: "note", placeholder: w.cantPayWhy }} tone="bad" />
                </span></td>
              </tr>
            ))}</tbody></table>
        ) : <p className="muted" style={{ margin: 0 }}>{w.nothing}</p>}
      </div>

      <details className="admin-card">
        <summary style={{ fontSize: 18, fontWeight: 800, cursor: "pointer" }}>{w.correct}</summary>
        <div style={{ marginTop: 14 }}><AdjustBalance /></div>
      </details>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, overflowX: "auto" }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.recent}</h2>
        <table className="table"><thead><tr>{w.recentColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{((recent || []) as Entry[]).map((e) => (
            <tr key={e.id}>
              <td><span style={{ whiteSpace: "nowrap" }}>{when(e.created_at)}</span></td>
              <td>{name(e)}</td>
              <td>{ENTRY_LABEL[e.kind] || e.kind}{e.lot_id ? ` · ${w.onListing(e.lot_id)}` : ""}</td>
              <td style={{ fontVariantNumeric: "tabular-nums", fontWeight: 700, color: e.amount > 0 ? "#0B7A47" : undefined }}>{e.amount > 0 ? "+" : "−"}{money(Math.abs(e.amount), true)}</td>
              <td>{e.note}</td>
            </tr>
          ))}</tbody></table>
      </div>
    </>
  );
}
