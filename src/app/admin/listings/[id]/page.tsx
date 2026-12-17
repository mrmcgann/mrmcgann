import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { AdminAction } from "@/components/AdminAction";
import { money, dateTime } from "@/lib/format";
import { CAT } from "@/lib/vehicles";
import { photoUrl } from "@/lib/photos";
import { whenLabel } from "@/lib/viewings";
import { formFromRow } from "@/lib/listItem";
import { listingStatus, saleState } from "@/lib/adminActions";
import { ListingCorrect } from "./ListingCorrect";

type Person = { first_name: string | null; last_name: string | null };
type Data = {
  lot: Record<string, unknown> & { id: number; title: string; status: string; category: string; state: string | null; seller_id: string | null; withdrawn_at: string | null; fees: { pay_mode?: string } | null };
  private: { reserve_price: number | null; withdrawn_reason: string | null; withdrawn_by: Person | null };
  seller: (Person & { id: string; email: string | null; mobile: string | null; member_name: string | null; authenticated_at: string | null; suspended: boolean; balance: number; listed_year: number;
    store: { slug: string; name: string; status: string } | null }) | null;
  photos: { id: number; path: string }[];
  fees: { id: number; kind: string; amount: number; gst: number; status: string; reason: string | null; paid_at: string; refunded_at: string | null; paid_by: string | null; plan: { raised?: boolean; package?: string } | null }[];
  balance: { id: number; kind: string; amount: number; note: string | null; created_at: string }[];
  bidders: (Person & { user_id: string; max: number; mobile: string | null; email: string | null; member_name: string | null; leading: boolean; first_set_at: string })[];
  removed: (Person & { bidder: string | null; max: number | null; reason: string; created_at: string })[];
  watchers: number;
  questions: { id: number; question: string; answer: string | null; status: string; created_at: string; asker: string | null }[];
  reports: { id: number; type: string; details: string | null; status: string; created_at: string; email: string | null }[];
  corrections: { label: string; before: string; after: string; created_at: string }[];
  sale: { id: string; ref: string; status: string; price: number; sold_via: string; created_at: string; buyer_says_paid_at: string | null; seller_paid_at: string | null;
    buyer: (Person & { email: string | null; mobile: string | null; member_name: string | null }) | null } | null;
  problems: { id: number; reason: string; note: string | null; status: string; created_at: string; decision_note: string | null }[];
};
const nameOf = (p: Person | null | undefined) => (p ? `${p.first_name || ""} ${p.last_name || ""}`.trim() || "Member" : "Member");
const card = { display: "flex", flexDirection: "column", gap: 10 } as const;
const h2 = { fontSize: 22, fontWeight: 800 } as const;

// One marketplace listing, for staff (admin_listing, migration 58; the API's GET /api/admin/listings/{id} answers the
// same): its seller, fees, bidders, questions, reports and sale, and the staff's tools for it.
export default async function AdminListing({ params }: { params: Promise<{ id: string }> }) {
  const { supabase } = await requireAdmin(); // checked on every page, not just the layout
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const { data } = await supabase.rpc("admin_listing", { p_lot: id });
  const d = data as Data | null;
  if (!d) notFound();
  const l = d.lot;
  const open = ["live", "referred", "offers"].includes(l.status);
  const market = l.fees?.pay_mode === "direct";
  const paidFees = d.fees.filter((f) => f.kind === "fee" && f.status === "paid" && Number(f.amount) > 0);
  const n = (k: string) => (l[k] == null ? null : Number(l[k]));
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div style={card}>
          <span className="muted"><Link className="blue" href="/admin/listings">Listings</Link> · #{l.id}</span>
          <h1 className="d2" style={{ fontSize: 40 }}>{l.title}</h1>
          <span className="pill-row"><span className="status-pill" data-testid="admin-listing-status">{listingStatus(l.status, l.withdrawn_at)}</span>
            <span className="muted">{CAT[l.category]?.label || l.category} · {String(l.suburb || "")} {l.state || ""} · {d.watchers} watching · {String(l.views ?? 0)} views</span></span>
        </div>
        <Link className="btn btn-soft" href={`/lot/${l.id}`}>View the listing</Link>
      </div>

      {l.withdrawn_at && (
        <div className="notice bad" data-testid="admin-listing-withdrawn">Taken down by {nameOf(d.private.withdrawn_by)} on {dateTime(l.withdrawn_at)}. Why (the seller was told): {d.private.withdrawn_reason}</div>
      )}

      <div className="admin-card" style={card}>
        <h2 style={h2}>The listing</h2>
        <div className="rows">
          <div><span>Starting price</span><b>{money(n("start_price"))}</b></div>
          <div><span>Reserve (private)</span><b>{d.private.reserve_price != null ? money(d.private.reserve_price) : "None"}</b></div>
          {n("buy_now_price") ? <div><span>Buy Now</span><b>{money(n("buy_now_price"))}</b></div> : null}
          <div><span>{l.status === "sold" ? "Sold for" : "Current bid"}</span><b>{money(l.status === "sold" ? n("sold_price") : n("current_bid"))} ({String(l.bid_count ?? 0)} bids)</b></div>
          <div><span>{open ? "Closes" : "Closed"}</span><b>{l.ends_at ? whenLabel(String(l.ends_at), l.state) : "Not set"}</b></div>
          <div><span>Package</span><b>{String(l.package || "basic")}{Array.isArray(l.extras) && l.extras.length ? ` + ${(l.extras as string[]).join(", ")}` : ""}</b></div>
          <div><span>Listed</span><b>{l.published_at ? dateTime(String(l.published_at)) : "Not yet"}</b></div>
        </div>
        {d.photos.length > 0 && <div className="pill-row">{d.photos.slice(0, 12).map((p) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={p.id} src={photoUrl(p.path)} alt="" style={{ width: 96, height: 72, objectFit: "cover", borderRadius: 8 }} />))}</div>}
        <details><summary style={{ cursor: "pointer", fontWeight: 700 }}>Its description</summary><p style={{ whiteSpace: "pre-wrap" }}>{String(l.take || "")}</p></details>
      </div>

      <div className="admin-card" style={card} data-testid="admin-listing-tools">
        <h2 style={h2}>What staff can do</h2>
        <span className="pill-row">
          {!["sold", "cancelled"].includes(l.status) && <AdminAction action="listing-withdraw" payload={{ lotId: l.id }} label="Take it down" tone="bad"
            input={{ name: "reason", placeholder: "Why (the seller is told)" }} confirmText="The seller is told why, and its bidders that nothing was sold." />}
          {open && market && <ListingCorrect lotId={l.id} category={l.category} form={formFromRow(l, d.private.reserve_price)} />}
          {["draft", "scheduled", "cancelled"].includes(l.status) && paidFees.length > 0 && <AdminAction action="listing-fee-refund" payload={{ lotId: l.id }} label="Refund its fees to the seller's balance" tone="soft"
            input={{ name: "reason", placeholder: "Why (the seller is told)" }} confirmText={`${money(paidFees.reduce((a, f) => a + Number(f.amount), 0), true)} goes back on their balance.`} />}
        </span>
        <span className="hint" style={{ margin: 0 }}>We take down a listing that breaks the terms, or when its seller tells us it was sold elsewhere or damaged. Once there&apos;s a bid, its details change only when the seller asks us to correct them. A listing that went live keeps its fee unless we took it down.</span>
      </div>

      {d.seller && (
        <div className="admin-card" style={card}>
          <h2 style={h2}>The seller</h2>
          <span><b>{nameOf(d.seller)}</b>{d.seller.member_name ? <> · <Link className="blue" href={`/members/${encodeURIComponent(d.seller.member_name)}`}>{d.seller.member_name}</Link></> : " · no member name"}{d.seller.suspended ? <b style={{ color: "var(--urgent)" }}> · suspended</b> : null}</span>
          <span className="muted">{d.seller.email} · {d.seller.mobile || "no mobile"} · {d.seller.authenticated_at ? "authenticated" : "not authenticated"} · balance {money(d.seller.balance, true)} · {d.seller.listed_year} listed in 12 months
            {d.seller.store ? <> · store <Link className="blue" href={`/stores/${d.seller.store.slug}`}>{d.seller.store.name}</Link> ({d.seller.store.status})</> : null}</span>
        </div>
      )}

      {(d.bidders.length > 0 || d.removed.length > 0) && (
        <div className="admin-card" style={card} data-testid="admin-listing-bidders">
          <h2 style={h2}>Bidders</h2>
          <p className="hint" style={{ margin: 0 }}>Remove a bidder&apos;s bids only for a good reason, such as bidding for the seller. The price is worked out again from the other bids, and the bidder is told why.</p>
          {d.bidders.map((m) => (
            <div key={m.user_id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
              <span><b>{nameOf(m)}</b> {m.member_name ? `(${m.member_name}) ` : ""}<span className="muted">{m.mobile || m.email} · max {money(m.max)}{m.leading ? " · leading" : ""}</span></span>
              {l.status === "live" && <AdminAction action="remove-bidder" payload={{ lotId: l.id, userId: m.user_id }} label="Remove their bids" input={{ name: "reason", placeholder: "Reason (sent to the bidder)" }} tone="bad" />}
            </div>
          ))}
          {d.removed.map((r, i) => <span key={i} className="muted" style={{ fontSize: 14 }}>Removed: {nameOf(r)} (max {money(r.max)}) on {dateTime(r.created_at)}: {r.reason}</span>)}
        </div>
      )}

      <div className="admin-card" style={{ ...card, overflowX: "auto" }}>
        <h2 style={h2}>Fees</h2>
        {d.fees.length === 0 && d.balance.length === 0 ? <span className="muted">No fees: it hasn&apos;t been paid for.</span> : (
          <table className="table"><thead><tr><th>What</th><th>Amount</th><th>Paid by</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {d.fees.map((f) => <tr key={`f${f.id}`}><td>{f.kind === "credit" ? "Free relist" : f.plan?.raised ? "Higher price band" : "Listing fee or upgrade"}{f.plan?.package ? ` (${f.plan.package})` : ""}</td>
                <td>{money(f.amount, true)} <span className="muted">GST {money(f.gst, true)}</span></td><td>{f.paid_by === "balance" ? "Balance" : f.paid_by === "card" ? "Card" : ""}</td><td>{dateTime(f.paid_at)}</td>
                <td>{f.status === "refunded" ? `Refunded ${dateTime(f.refunded_at)}: ${f.reason || ""}` : "Paid"}</td></tr>)}
              {d.balance.filter((e) => e.kind !== "listing_fee").map((e) => <tr key={`b${e.id}`}><td>{e.note || e.kind}</td><td>{money(e.amount, true)}</td><td>Balance</td><td>{dateTime(e.created_at)}</td><td /></tr>)}
            </tbody></table>
        )}
      </div>

      {d.sale && (
        <div className="admin-card" style={card} data-testid="admin-listing-sale">
          <h2 style={h2}>The sale</h2>
          <span><b>{d.sale.ref}</b>: {money(d.sale.price)} ({d.sale.sold_via === "buy_now" ? "Buy Now" : d.sale.sold_via === "offer" ? "an offer" : "the auction"}) on {dateTime(d.sale.created_at)}. <b>{saleState(d.sale)}</b>.</span>
          {d.sale.buyer && <span className="muted">Buyer: {nameOf(d.sale.buyer)}{d.sale.buyer.member_name ? ` (${d.sale.buyer.member_name})` : ""} · {d.sale.buyer.email} · {d.sale.buyer.mobile || "no mobile"}</span>}
          {d.problems.map((p) => <span key={p.id} className="notice">Reported as fallen through ({p.reason}) on {dateTime(p.created_at)}: {p.status}{p.decision_note ? `, ${p.decision_note}` : ""}. <Link className="blue" href="/admin/sales-problems">Sales that fell through</Link></span>)}
        </div>
      )}

      {d.reports.length > 0 && (
        <div className="admin-card" style={card} data-testid="admin-listing-reports">
          <h2 style={h2}>Reports</h2>
          {d.reports.map((r) => (
            <span key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span><b>{r.type}</b> from {r.email || "a member"} on {dateTime(r.created_at)}{r.details ? `: ${r.details}` : ""} <span className="muted">({r.status})</span></span>
              {r.status === "open" && <AdminAction action="report" payload={{ reportId: r.id }} label="Mark reviewed" tone="soft" />}
            </span>
          ))}
        </div>
      )}

      {d.questions.length > 0 && (
        <div className="admin-card" style={card}>
          <h2 style={h2}>Questions</h2>
          {d.questions.map((q) => (
            <span key={q.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span><b>{q.question}</b> <span className="muted">({q.asker || "a member"}, {dateTime(q.created_at)}{q.status === "hidden" ? ", hidden" : ""})</span>{q.answer ? <><br />{q.answer}</> : null}</span>
              {q.status !== "hidden" && <AdminAction action="hide-question" payload={{ questionId: q.id }} label="Hide" tone="soft" confirmText="Hide this question and its answer?" />}
            </span>
          ))}
        </div>
      )}

      {d.corrections.length > 0 && (
        <div className="admin-card" style={card}>
          <h2 style={h2}>Changes shown on the listing</h2>
          {d.corrections.map((c, i) => <span key={i} style={{ fontSize: 14 }}><b>{c.label}</b>: {c.before} → {c.after} <span className="muted">{dateTime(c.created_at)}</span></span>)}
        </div>
      )}
    </>
  );
}
