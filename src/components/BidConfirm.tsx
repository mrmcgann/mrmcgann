"use client";
import { isMarketLot } from "@/lib/marketplace";
import { useState } from "react";
import Link from "next/link";
import type { Fees, Lot } from "@/lib/types";
import { priceBreakdown } from "@/lib/fees";
import { money } from "@/lib/format";
import { Modal } from "@/components/Modal";
import { rightsLine } from "@/lib/listing";
import { ackCheck, feesLine } from "@/lib/transport";
import { ackPayLine, winPayLine } from "@/lib/deposits";
import { CONFIRM_BID } from "@/lib/buyWords";

/** How the winner pays, in one sentence (by PayID or bank transfer, with the hold on their card where there is one;
 *  or, the old way, by card). */
export function payNoteFor(preview: ReturnType<typeof priceBreakdown>, cardLabel: string | null) {
  const line = winPayLine(preview, undefined, cardLabel);
  if (line) return line;
  return preview.mode === "card"
    ? `Charged in full to ${cardLabel || "your card"} as soon as the auction ends.`
    : `A ${money(preview.cardBase)} deposit (you lose it only if you don't pay) is charged to ${cardLabel || "your card"} as soon as the auction ends. Pay the ${money(preview.balanceDue, true)} balance by bank transfer within 2 business days.`;
}

/** A maximum this far above the next bid needs a second tick (fat-finger guard). */
export const isBigJump = (typed: number, minNext: number) => typed >= 50_000 || (typed > minNext * 2 && typed - minNext >= 2_000);

// The confirm step for a bid, shared by the vehicle page, the watchlist and the live room: the all-in price at the full
// maximum, how payment works, the as-is acknowledgement and the consumer-rights line. Nothing is placed until it's
// confirmed. A bid can be withdrawn until the hammer falls: in a live auction (withdrawable), or until a weekly auction
// closes (withdrawable "close"), and it says so.
export function BidConfirm({ lot, typed, minNext, fees, cardLabel, busy, onPlace, onClose, changeLabel = "Change amount", withdrawable = false, reserve = false }: {
  lot: Pick<Lot, "title" | "seller_type"> & { collect_from?: string | null }; typed: number; minNext: number; fees: Fees; cardLabel: string | null; busy: boolean;
  onPlace: () => void; onClose: () => void; changeLabel?: string; withdrawable?: boolean | "close";
  /** the marketplace: the reserve isn't met yet, so how the maximum goes in is said first (migration 152) */
  reserve?: boolean;
}) {
  const [sure, setSure] = useState(false);
  const [ack, setAck] = useState(false);
  const preview = priceBreakdown(typed, fees);
  const bigJump = isBigJump(typed, minNext);
  // the marketplace (migrations 44 and 50): no buyer fees, the winner pays the seller directly
  const market = isMarketLot({ fees });
  return (
    <Modal title={`Confirm your maximum: ${money(typed)}`} onClose={onClose}>
      <p className="muted" style={{ fontSize: 16 }}>{CONFIRM_BID.lead(lot.title, typed, market && reserve)} <b data-testid="confirm-withdraw">{withdrawable === "close" ? "It's binding unless you withdraw it before the auction closes." : withdrawable ? "It's binding unless you withdraw it before the hammer falls." : "Bids can't be withdrawn."}</b></p>
      {market ? (
        <div className="allin" style={{ border: 0, padding: 0 }} data-testid="confirm-market">
          <div className="tot"><span>If you win at your full maximum, you pay the seller</span><span>{money(preview.price)}</span></div>
          <div className="hint">No buyer fees. Shipping is extra if you choose it. You pay the seller directly, the way the listing says.</div>
        </div>
      ) : (
        <>
          <div className="allin" style={{ border: 0, padding: 0 }}>
            <div><span className="muted">If you win at your full maximum</span><span>{money(preview.price)}</span></div>
            <div><span className="muted">{feesLine(preview.transport, preview.adminFee)}</span><span>{money(preview.subtotal - preview.price, true)}</span></div>
            <div className="tot"><span>All-in, at most</span><span>{money(preview.total, true)}</span></div>
          </div>
          <p style={{ fontSize: 14, lineHeight: 1.5 }}>{payNoteFor(preview, cardLabel)}</p>
        </>
      )}
      {bigJump && (
        <label className="notice bad" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} style={{ width: 20, height: 20, flexShrink: 0 }} />
          <span>That&apos;s {typed >= minNext * 2 ? `${Math.floor(typed / Math.max(1, minNext))}×` : "well above"} the next bid of {money(minNext)}. Tick to confirm {money(typed)} is right.</span>
        </label>
      )}
      <label style={{ display: "flex", gap: 12, alignItems: "flex-start", fontSize: 14, lineHeight: 1.5, padding: "14px 16px", borderRadius: 16, background: "var(--panel)" }}>
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} style={{ width: 20, height: 20, margin: "1px 0 0", flexShrink: 0, accentColor: "#2F5BFF" }} />
        {market
          ? <span>I&apos;ve read the listing and asked any questions I have. If I win, I&apos;ll pay the seller and arrange pick-up or shipping with them, under the <Link className="blue" href="/terms" style={{ fontWeight: 700 }} target="_blank">terms</Link>.</span>
          : <span>I understand this vehicle is sold <b>as is, where is</b>: {ackCheck(lot)}. And {ackPayLine(preview.payMode, undefined, preview.hold)}, under the <Link className="blue" href="/terms" style={{ fontWeight: 700 }} target="_blank">terms of sale</Link>.</span>}
      </label>
      <p className="hint" style={{ margin: 0 }} data-testid="rights-auction">{rightsLine(isMarketLot({ fees }) ? "market" : "auction", lot.seller_type)}. <Link className="blue" href={market ? "/terms#m-rights" : "/terms#t-asis"} target="_blank">What that means ›</Link></p>
      <button className="btn btn-blue" onClick={onPlace} disabled={busy || !ack || (bigJump && !sure)}>{busy ? "Placing bid…" : `Place bid of up to ${money(typed)}`}</button>
      <button className="btn btn-soft" onClick={onClose}>{changeLabel}</button>
    </Modal>
  );
}
