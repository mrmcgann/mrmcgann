import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { dateTime, money } from "@/lib/format";
import { FAILED_SALE_REASONS } from "@/lib/marketplace";

export const dynamic = "force-dynamic";

type P = { id: number; invoice_id: string; lot_id: number; reported_by: string; reason: string; note: string | null; status: string; created_at: string; decision_note: string | null; banned: boolean; relist_lot_id: number | null;
  invoices: { ref: string; price: number; due_at: string | null; buyer_id: string; buyer_says_paid_at: string | null; status: string } | null; lots: { title: string } | null };

// Marketplace sales that fell through (migration 44; terms s 7): the seller reported it, the buyer has 2 business
// days to give their side; then cancel it (a free relist for the seller, and a ban for a buyer who didn't pay or pulled
// out) or reject the report. It decides Tyrebiter's record only, never their rights against each other.
export default async function SalesProblems() {
  await requireAdmin();
  const db = supabaseAdmin();
  const { data } = await db.from("sale_problems").select("*, invoices(ref, price, due_at, buyer_id, buyer_says_paid_at, status), lots(title)").order("created_at", { ascending: false }).limit(200);
  const rows = (data || []) as unknown as P[];
  const ids = [...new Set(rows.flatMap((p) => [p.reported_by, p.invoices?.buyer_id].filter(Boolean) as string[]))];
  const { data: people } = ids.length ? await db.from("profiles").select("id, first_name, last_name, mobile").in("id", ids) : { data: [] };
  const who = (u?: string | null) => { const p = ((people || []) as { id: string; first_name: string | null; last_name: string | null; mobile: string | null }[]).find((x) => x.id === u); return p ? `${p.first_name || ""} ${p.last_name || ""} (${p.mobile || "no mobile"})`.trim() : "—"; };
  const reason = (r: string) => (FAILED_SALE_REASONS as unknown as [string, string][]).find(([k]) => k === r)?.[1] || r;
  const row = (p: P) => (
    <div key={p.id} className="vw-row" data-testid={`problem-${p.id}`}>
      <span>
        <b>{p.lots?.title}</b> · <Link className="blue" href={`/admin/lots/${p.lot_id}`}>lot {p.lot_id}</Link> · {p.invoices?.ref} · {money(p.invoices?.price || 0)}
        <br /><span>{reason(p.reason)}{p.note ? `: ${p.note}` : ""}</span>
        <br /><span className="muted">Seller {who(p.reported_by)} · buyer {who(p.invoices?.buyer_id)} · reported {dateTime(p.created_at)}{p.invoices?.due_at ? ` · payment was due ${dateTime(p.invoices.due_at)}` : ""}</span>
        {p.invoices?.buyer_says_paid_at && <><br /><b>The buyer says they paid on {dateTime(p.invoices.buyer_says_paid_at)}: ask for their bank&apos;s receipt.</b></>}
        {p.status !== "open" && <><br /><span className="muted">{p.status === "approved" ? `Cancelled${p.banned ? ", buyer banned" : ""}${p.relist_lot_id ? `, relisted as lot ${p.relist_lot_id}` : ""}` : "Report rejected"}{p.decision_note ? `: ${p.decision_note}` : ""}</span></>}
      </span>
      {p.status === "open" && (
        <span className="pill-row">
          <AdminAction action="failed-sale" payload={{ id: p.id, approve: true, ban: p.reason === "no_pay" || p.reason === "pulled_out" }} label={p.reason === "no_pay" || p.reason === "pulled_out" ? "Cancel and ban the buyer" : "Cancel the sale"} tone="bad"
            input={{ name: "note", placeholder: "What you saw (both are told)" }} confirmText="Has the buyer had 2 business days to give their side?" />
          {(p.reason === "no_pay" || p.reason === "pulled_out") && <AdminAction action="failed-sale" payload={{ id: p.id, approve: true, ban: false }} label="Cancel, no ban" input={{ name: "note", placeholder: "Why no ban" }} />}
          <AdminAction action="failed-sale" payload={{ id: p.id, approve: false, ban: false }} label="Reject the report" input={{ name: "note", placeholder: "Why (the seller is told)" }} />
        </span>
      )}
    </div>
  );
  const open = rows.filter((p) => p.status === "open");
  return (
    <>
      <h1 className="d2">Sales that fell through.</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>A seller reports a buyer who didn&apos;t pay, pulled out or can&apos;t be reached. Give the buyer 2 business days to answer (for a payment, their bank&apos;s receipt), then decide. Cancelling relists it free for the seller; it doesn&apos;t decide their rights against each other.</p>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>To decide ({open.length})</h2>
        {open.map(row)}
        {!open.length && <span className="muted">Nothing waiting.</span>}
      </div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Decided</h2>
        {rows.filter((p) => p.status !== "open").map(row)}
      </div>
    </>
  );
}
