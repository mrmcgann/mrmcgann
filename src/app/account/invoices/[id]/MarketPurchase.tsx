import Link from "next/link";
import { money, dateLong } from "@/lib/format";
import { PAY_SELLER_STEPS, PAY_SELLER_WARNING } from "@/lib/marketplace";
import { SaidPaid } from "./SaidPaid";
import { FeedbackBox, type SaleFeedbackView } from "@/components/feedback/FeedbackBox";

type Party = { name: string; company: string | null; mobile: string | null; email: string | null } | null;
export type Contacts = {
  ref: string; price: number; due_at: string | null; status: string; seller: Party;
  pay: { account_name: string; bsb: string; account_number: string; payid: string | null } | null;
  pickup: { address: string | null; notes: string | null } | null;
} | null;

/** A purchase on the marketplace (migration 44): the buyer pays the seller directly. Not a tax invoice: we aren't the
 *  seller, and add nothing to the price. */
export function MarketPurchase({ inv, c, feedback }: {
  inv: { id: string; lot_id: number; ref: string; status: string; price: number; due_at: string | null; buyer_says_paid_at?: string | null; cancel_reason?: string | null;
    lots: { title: string; gst_status?: string | null } };
  c: Contacts;
  feedback?: SaleFeedbackView | null;
}) {
  const awaiting = inv.status === "deposit_paid";
  const paid = inv.status === "paid";
  const who = c?.seller ? (c.seller.company || c.seller.name) : "the seller";
  return (
    <div className="wrap" style={{ maxWidth: 820 }}>
      <section style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <Link className="more no-print" style={{ fontSize: 16 }} href="/account#invoices">‹ Your purchases</Link>
        <h1 className="d2" style={{ fontSize: "clamp(36px,5vw,60px)" }}>{inv.lots.title}.</h1>
        <div className="soft" style={{ background: "#FFFFFF", border: "1px solid var(--line)", padding: 28, gap: 8 }} data-testid="purchase-record">
          <b style={{ fontSize: 20 }}>Purchase {inv.ref}</b>
          <span>You bought it from <b>{who}</b> for <b>{money(inv.price)}</b>. No buyer fees: that&apos;s the whole price, paid to the seller.</span>
          <span className="hint">{inv.lots.gst_status === "inc" ? "The seller is GST-registered: the price includes GST, and they give you their tax invoice." : "A private sale: no GST on the price."} Lot {inv.lot_id}. <Link className="blue" href={`/lot/${inv.lot_id}`}>See the listing</Link>.</span>
        </div>

        {awaiting && c?.pay && (
          <div className="soft" style={{ background: "var(--sun)", gap: 14 }} data-testid="pay-seller">
            <b style={{ fontSize: 22, letterSpacing: "-0.02em" }}>Pay {who} {money(inv.price)}{inv.due_at ? ` by ${dateLong(inv.due_at)}` : ""}.</b>
            <div className="allin" style={{ borderTop: 0, paddingTop: 0 }}>
              <div><span className="muted">Account name</span><b>{c.pay.account_name}</b></div>
              <div><span className="muted">BSB</span><b>{c.pay.bsb}</b></div>
              <div><span className="muted">Account number</span><b>{c.pay.account_number}</b></div>
              {c.pay.payid && <div><span className="muted">Or PayID</span><b>{c.pay.payid}</b></div>}
              <div><span className="muted">Reference</span><b>{inv.ref}</b></div>
            </div>
            <span className="notice bad" style={{ fontSize: 14, margin: 0 }}><b>Scam warning:</b> {PAY_SELLER_WARNING}</span>
            <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4 }}>{PAY_SELLER_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
            {inv.buyer_says_paid_at ? <span className="notice ok" style={{ margin: 0 }}>You told the seller you&apos;ve paid. They confirm once it&apos;s in their account.</span> : <SaidPaid invoiceId={inv.id} />}
          </div>
        )}
        {awaiting && !c?.pay && <div className="notice">The seller&apos;s account details aren&apos;t ready yet. We&apos;ll text you when they are. Don&apos;t pay anyone in the meantime.</div>}
        {(awaiting || paid) && c?.seller && (
          <div className="soft" style={{ gap: 6 }} data-testid="seller-contact">
            <b>The seller</b>
            <span>{c.seller.company ? `${c.seller.company} (${c.seller.name})` : c.seller.name}</span>
            {c.seller.mobile && <span><a className="blue" href={`tel:${c.seller.mobile}`}>{c.seller.mobile}</a></span>}
            {c.seller.email && <span>{c.seller.email}</span>}
          </div>
        )}
        {paid && (
          <div className="notice ok" style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="pickup">
            <b>Paid. It&apos;s yours.</b>
            {c?.pickup?.address && <span>Pick it up from <b>{c.pickup.address}</b>{c.pickup.notes ? ` (${c.pickup.notes})` : ""}. Agree a time with the seller, bring your licence, and check it&apos;s the vehicle you bought before you drive away.</span>}
            <span className="hint">If it&apos;s registered, transfer the registration into your name within your state&apos;s time limit. If it&apos;s sold unregistered, register it (or use a permit) before it&apos;s driven on a road.</span>
          </div>
        )}
        {inv.status === "cancelled" && <div className="notice bad">This sale has been cancelled{inv.cancel_reason === "buyer_default" ? " because it wasn't paid for" : ""}. If you think that&apos;s wrong, contact us.</div>}
        {/* feedback both ways (migration 48): once it's paid for, or after a sale that fell through */}
        {feedback && (paid || inv.status === "cancelled") && <FeedbackBox invoiceId={inv.id} view={feedback} other="the seller" />}
      </section>
    </div>
  );
}
