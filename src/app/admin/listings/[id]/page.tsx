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
import { FAILED_SALE_REASONS } from "@/lib/marketplace";
import { LISTINGS_PAGE, LISTING_PAGE as w } from "@/lib/staffWords";
import { ListingCorrect } from "./ListingCorrect";

type Person = { first_name: string | null; last_name: string | null };
type Data = {
  lot: Record<string, unknown> & { id: number; title: string; status: string; category: string; state: string | null; seller_id: string | null; withdrawn_at: string | null; fees: { pay_mode?: string } | null };
  private: { reserve_price: number | null; reserve_hidden?: boolean; withdrawn_reason: string | null; withdrawn_by: Person | null };
  seller: (Person & { id: string; email: string | null; mobile: string | null; member_name: string | null; authenticated_at: string | null; suspended: boolean; balance: number; listed_year: number;
    store: { slug: string; name: string; status: string } | null }) | null;
  photos: { id: number; path: string }[];
  fees: { id: number; kind: string; amount: number; gst: number; status: string; reason: string | null; paid_at: string; refunded_at: string | null; paid_by: string | null; plan: { raised?: boolean; package?: string } | null }[];
  balance: { id: number; kind: string; amount: number; note: string | null; created_at: string }[];
  bidders: (Person & { user_id: string; bid: number | null; mobile: string | null; email: string | null; member_name: string | null; leading: boolean; first_set_at: string })[];
  removed: (Person & { bidder: string | null; reason: string; created_at: string })[];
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
          <span className="muted"><Link className="blue" href="/admin/listings">{w.back}</Link> · #{l.id}</span>
          <h1 className="d2" style={{ fontSize: 40 }}>{l.title}</h1>
          <span className="pill-row"><span className="status-pill" data-testid="admin-listing-status">{listingStatus(l.status, l.withdrawn_at)}</span>
            <span className="muted">{CAT[l.category]?.label || l.category} · {String(l.suburb || "")} {l.state || ""} · {w.watching(d.watchers)} · {w.views(Number(l.views ?? 0))}</span></span>
        </div>
        <Link className="btn btn-soft" href={`/lot/${l.id}`}>{w.view}</Link>
      </div>

      {l.withdrawn_at && (
        <div className="notice bad" data-testid="admin-listing-withdrawn">{w.takenDown(nameOf(d.private.withdrawn_by), dateTime(l.withdrawn_at), d.private.withdrawn_reason || "")}</div>
      )}

      <div className="admin-card" style={card}>
        <h2 style={h2}>{w.listing}</h2>
        <div className="rows">
          <div><span>{w.start}</span><b>{money(n("start_price"))}</b></div>
          <div><span>{w.reserve}</span><b>{d.private.reserve_hidden ? w.reserveHidden : d.private.reserve_price != null ? money(d.private.reserve_price) : w.none}</b></div>
          {n("buy_now_price") ? <div><span>{w.buyNow}</span><b>{money(n("buy_now_price"))}</b></div>
            : n("buy_now_was") ? <div><span>{w.buyNow}</span><b>{w.buyNowGone(money(n("buy_now_was")), !!l.has_reserve)}</b></div> : null}
          <div><span>{l.status === "sold" ? w.soldFor : w.currentBid}</span><b>{l.status === "sold" && !n("sold_price") ? LISTINGS_PAGE.soldByOffer : money(l.status === "sold" ? n("sold_price") : n("current_bid"))} {w.bids(Number(l.bid_count ?? 0))}</b></div>
          <div><span>{open ? w.closes : w.closed}</span><b>{l.ends_at ? whenLabel(String(l.ends_at), l.state) : w.notSet}</b></div>
          <div><span>{w.package}</span><b>{String(l.package || "basic")}{Array.isArray(l.extras) && l.extras.length ? ` + ${(l.extras as string[]).join(", ")}` : ""}</b></div>
          <div><span>{w.listed}</span><b>{l.published_at ? dateTime(String(l.published_at)) : w.notYet}</b></div>
        </div>
        {d.photos.length > 0 && <div className="pill-row">{d.photos.slice(0, 12).map((p) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={p.id} src={photoUrl(p.path)} alt="" style={{ width: 96, height: 72, objectFit: "cover", borderRadius: 8 }} />))}</div>}
        <details><summary style={{ cursor: "pointer", fontWeight: 700 }}>{w.description}</summary><p style={{ whiteSpace: "pre-wrap" }}>{String(l.take || "")}</p></details>
      </div>

      <div className="admin-card" style={card} data-testid="admin-listing-tools">
        <h2 style={h2}>{w.tools}</h2>
        <span className="pill-row">
          {!["sold", "cancelled"].includes(l.status) && <AdminAction action="listing-withdraw" payload={{ lotId: l.id }} label={w.takeDown} tone="bad"
            input={{ name: "reason", placeholder: w.takeDownWhy }} confirmText={w.takeDownConfirm} />}
          {open && market && <ListingCorrect lotId={l.id} category={l.category} form={formFromRow(l, d.private.reserve_price)} />}
          {["draft", "scheduled", "cancelled"].includes(l.status) && paidFees.length > 0 && <AdminAction action="listing-fee-refund" payload={{ lotId: l.id }} label={w.refund} tone="soft"
            input={{ name: "reason", placeholder: w.refundWhy }} confirmText={w.refundConfirm(money(paidFees.reduce((a, f) => a + Number(f.amount), 0), true))} />}
        </span>
        <span className="hint" style={{ margin: 0 }}>{w.toolsNote}</span>
      </div>

      {d.seller && (
        <div className="admin-card" style={card}>
          <h2 style={h2}>{w.seller}</h2>
          <span><b>{nameOf(d.seller)}</b>{d.seller.member_name ? <> · <Link className="blue" href={`/members/${encodeURIComponent(d.seller.member_name)}`}>{d.seller.member_name}</Link></> : ` · ${w.noMemberName}`}{d.seller.suspended ? <b style={{ color: "var(--urgent)" }}> · {w.suspended}</b> : null}</span>
          <span className="muted">{d.seller.email} · {d.seller.mobile || w.noMobile} · {d.seller.authenticated_at ? w.authenticated : w.notAuthenticated} · {w.balance(money(d.seller.balance, true))} · {w.listedYear(d.seller.listed_year)}
            {d.seller.store ? <> · {w.store} <Link className="blue" href={`/stores/${d.seller.store.slug}`}>{d.seller.store.name}</Link> ({d.seller.store.status})</> : null}</span>
        </div>
      )}

      {(d.bidders.length > 0 || d.removed.length > 0) && (
        <div className="admin-card" style={card} data-testid="admin-listing-bidders">
          <h2 style={h2}>{w.bidders}</h2>
          <p className="hint" style={{ margin: 0 }}>{w.biddersNote}</p>
          {d.bidders.map((m) => (
            <div key={m.user_id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
              <span><b>{nameOf(m)}</b> {m.member_name ? `(${m.member_name}) ` : ""}<span className="muted">{m.mobile || m.email} · {m.bid ? w.hasBid(money(m.bid)) : w.noBid}{m.leading ? ` · ${w.leading}` : ""}</span></span>
              {l.status === "live" && <AdminAction action="remove-bidder" payload={{ lotId: l.id, userId: m.user_id }} label={w.removeBids} input={{ name: "reason", placeholder: w.removeWhy }} tone="bad" />}
            </div>
          ))}
          {d.removed.map((r, i) => <span key={i} className="muted" style={{ fontSize: 14 }}>{w.removed(nameOf(r), dateTime(r.created_at), r.reason)}</span>)}
        </div>
      )}

      <div className="admin-card" style={{ ...card, overflowX: "auto" }}>
        <h2 style={h2}>{w.fees}</h2>
        {d.fees.length === 0 && d.balance.length === 0 ? <span className="muted">{w.noFees}</span> : (
          <table className="table"><thead><tr>{w.feeColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>
              {d.fees.map((f) => <tr key={`f${f.id}`}><td>{f.kind === "credit" ? (/^Free relist/.test(f.reason ?? "") ? w.freeRelist : w.freeListing) : f.plan?.raised ? w.higherBand : w.feeOrUpgrade}{f.plan?.package ? ` (${f.plan.package})` : ""}</td>
                <td>{money(f.amount, true)} <span className="muted">{w.gst(money(f.gst, true))}</span></td><td>{f.paid_by === "balance" ? w.byBalance : f.paid_by === "card" ? w.byCard : ""}</td><td>{dateTime(f.paid_at)}</td>
                <td>{f.status === "refunded" ? w.refunded(dateTime(f.refunded_at), f.reason || "") : w.paid}</td></tr>)}
              {d.balance.filter((e) => e.kind !== "listing_fee").map((e) => <tr key={`b${e.id}`}><td>{e.note || e.kind}</td><td>{money(e.amount, true)}</td><td>{w.byBalance}</td><td>{dateTime(e.created_at)}</td><td /></tr>)}
            </tbody></table>
        )}
      </div>

      {d.sale && (
        <div className="admin-card" style={card} data-testid="admin-listing-sale">
          <h2 style={h2}>{w.sale}</h2>
          <span><b>{w.saleLine(d.sale.ref, money(d.sale.price), w.via[d.sale.sold_via] ?? w.via.auction, dateTime(d.sale.created_at))}</b> {saleState(d.sale)}.</span>
          {d.sale.buyer && <span className="muted">{w.buyer} {nameOf(d.sale.buyer)}{d.sale.buyer.member_name ? ` (${d.sale.buyer.member_name})` : ""} · {d.sale.buyer.email} · {d.sale.buyer.mobile || w.noMobile}</span>}
          {d.problems.map((p) => <span key={p.id} className="notice">{w.fellThrough(FAILED_SALE_REASONS.find(([k]) => k === p.reason)?.[1] ?? p.reason, dateTime(p.created_at), p.status)}{p.decision_note ? `, ${p.decision_note}` : ""}. <Link className="blue" href="/admin/sales-problems">{w.problems}</Link></span>)}
        </div>
      )}

      {d.reports.length > 0 && (
        <div className="admin-card" style={card} data-testid="admin-listing-reports">
          <h2 style={h2}>{w.reportsHeading}</h2>
          {d.reports.map((r) => (
            <span key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span>{w.reportFrom(r.type, r.email || w.aMember, dateTime(r.created_at))}{r.details ? `: ${r.details}` : ""} <span className="muted">({r.status})</span></span>
              {r.status === "open" && <AdminAction action="report" payload={{ reportId: r.id }} label={w.reviewed} tone="soft" />}
            </span>
          ))}
        </div>
      )}

      {d.questions.length > 0 && (
        <div className="admin-card" style={card}>
          <h2 style={h2}>{w.questions}</h2>
          {d.questions.map((q) => (
            <span key={q.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span><b>{q.question}</b> <span className="muted">({q.asker || w.aMember}, {dateTime(q.created_at)}{q.status === "hidden" ? `, ${w.hidden}` : ""})</span>{q.answer ? <><br />{q.answer}</> : null}</span>
              {q.status !== "hidden" && <AdminAction action="hide-question" payload={{ questionId: q.id }} label={w.hide} tone="soft" confirmText={w.hideConfirm} />}
            </span>
          ))}
        </div>
      )}

      {d.corrections.length > 0 && (
        <div className="admin-card" style={card}>
          <h2 style={h2}>{w.changes}</h2>
          {d.corrections.map((c, i) => <span key={i} style={{ fontSize: 14 }}><b>{c.label}</b>: {c.before} → {c.after} <span className="muted">{dateTime(c.created_at)}</span></span>)}
        </div>
      )}
    </>
  );
}
