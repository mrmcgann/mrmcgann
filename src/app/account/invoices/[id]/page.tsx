import { holdLine } from "@/lib/deposits";
import { invoiceGst } from "@/lib/fees";
import { formatAbn } from "@/lib/abn";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getFeesCached, getPartnersCached } from "@/lib/cache";
import { DeliveryBox } from "@/components/LotExtras";
import { env, payBank } from "@/lib/env";
import { dateLong, money } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { InvoiceActions } from "./InvoiceActions";
import { BookCollection, ChangeDecision, ClaimBox } from "./Collection";
import { buyerPickupLine, buyerTransportLine, type BuyerPickup, type BuyerTransport } from "@/lib/transport";
import { TransferStep, type TransferRow } from "./Transfer";
import { SaleContract } from "./SaleContract";
import { PayBox } from "@/components/deposit/PayBox";
import { payIdEnabled } from "@/lib/payid";
import { MarketPurchase, type Contacts } from "./MarketPurchase";
import type { SaleFeedbackView } from "@/components/feedback/FeedbackBox";

export const dynamic = "force-dynamic";

type Coll = { id: string; status: string; preferred_day: string; preferred_time: string; confirmed_for: string | null; collector_name: string | null; release_code: string; collected_at: string | null; tracking_url: string | null };
type Claim = { id: string; reason: string; status: string; resolution: string | null; created_at: string };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user, profile } = await getSession();
  if (!user) redirect(`/signin?next=/account/invoices/${id}`);
  const { data } = await supabase.from("invoices").select("*, lots(title, suburb, state, vin, gst_status, category, write_off_status, collect_from)").eq("id", id).eq("buyer_id", user.id).maybeSingle();
  if (!data) notFound();
  // the marketplace (migration 44): paid to the seller directly; a purchase record, not our tax invoice
  if (data.pay_method === "direct") {
    const [{ data: c }, { data: fb }] = await Promise.all([supabase.rpc("sale_contacts", { p_invoice: id }), supabase.rpc("sale_feedback", { p_invoice: id })]);
    return <MarketPurchase inv={data as Parameters<typeof MarketPurchase>[0]["inv"]} c={(c || null) as Contacts} feedback={(fb || null) as SaleFeedbackView | null} />;
  }
  const inv = data as Invoice & { lots: { title: string; suburb: string; state: string; vin: string | null; gst_status: string; category: string | null; write_off_status: string | null; collect_from?: string | null } };
  // Tyrebiter: collected from where it's kept (lots.collect_from 'seller'); older listings from our depot
  const fromSeller = inv.lots.collect_from !== "depot";
  // the hold on their card (pay mode "hold", migration 40)
  const { data: hold } = await supabase.from("card_holds").select("amount, status, failure, capture_after").eq("invoice_id", inv.id).maybeSingle();
  const holdText = holdLine(hold, profile?.card_last4 ? `your ${profile.card_brand || "card"} ending ${profile.card_last4}` : null);
  const [{ data: coll }, { data: claims }, fees, { data: tr }, partners, { data: jobRows }] = await Promise.all([
    supabase.from("collections").select("id, status, preferred_day, preferred_time, confirmed_for, collector_name, release_code, collected_at, tracking_url").eq("invoice_id", inv.id).maybeSingle(),
    supabase.from("claims").select("id, reason, status, resolution, created_at").eq("invoice_id", inv.id).order("created_at", { ascending: false }),
    getFeesCached(),
    supabase.from("ownership_transfers").select("status, registration, rego_state, buyer_choice, transport, reference, review_note, seller_done_at, buyer_said_done_at, permit_ref, proof_paths").eq("invoice_id", inv.id).maybeSingle(),
    getPartnersCached(),
    supabase.rpc("invoice_transport", { p_invoice: inv.id }),
  ]);
  // from the seller: where to go (the street address only once a time is confirmed), and whether a time can be booked
  const [{ data: pickRows }, { data: clear }] = fromSeller
    ? await Promise.all([supabase.rpc("invoice_pickup", { p_invoice: inv.id }), supabase.rpc("transfer_clear", { p_invoice: inv.id })])
    : [{ data: null }, { data: null }];
  const pickup = ((pickRows || []) as BuyerPickup[])[0] || null;
  // bought after the auction (migration 26): the signed contract that goes with this invoice
  const { data: afterOffer } = inv.sold_via === "after_auction"
    ? await supabase.from("second_chance_offers").select("id").eq("invoice_id", inv.id).maybeSingle() : { data: null };
  const job = ((jobRows || []) as BuyerTransport[])[0] || null;
  const transporter = partners.find((p) => p.kind === "transport" && p.accepts_leads) || null;
  const hasWarranty = partners.some((p) => p.kind === "warranty");
  const transfer = tr ? ({ ...tr, proof_count: (tr.proof_paths || []).length } as TransferRow) : null;
  const owned = transfer?.status === "complete";
  const c = coll as Coll | null;
  // The depot's street address comes with a confirmed collection time (invoice_transport). The seller's, never.
  const address = job?.depot_address || null;
  // the listing's place is its depot (lots.suburb follows the depot), so before the pickup exists it names the same one
  const depotWhere = job?.depot_suburb ? `our depot in ${job.depot_suburb}, ${job.depot_state}` : inv.lots.suburb ? `our depot in ${inv.lots.suburb}, ${inv.lots.state}` : "our depot";
  const atDepot = job?.status === "at_depot" || job?.status === "released";
  const changeOpen = job?.condition_ok === false && !job.buyer_decision && !job.sale_cancelled;
  const paidCard = ["paid", "deposit_paid"].includes(inv.status);
  const fullyPaid = inv.status === "paid";
  const canBook = fullyPaid && owned && job?.status === "at_depot" && !(job.condition_ok === false && job.buyer_decision !== "proceed");
  const collectBy = inv.collect_by ? new Date(inv.collect_by) : null;
  const overdueDays = collectBy && !inv.collected_at ? Math.max(0, Math.ceil((Date.now() - collectBy.getTime()) / 86400000)) : 0;
  const storageSoFar = overdueDays * Number(fees.storage_per_day || 50);
  const claimOpen = (claims || []).some((x: Claim) => x.status === "open");
  const canClaim = paidCard && !claimOpen && (!inv.collected_at || (inv.claim_until && new Date(inv.claim_until).getTime() > Date.now()));
  const g = invoiceGst(inv);
  const gstTotal = g.total;
  const rows: [string, number][] = [
    [inv.sold_via === "buy_now" ? "Buy Now price" : inv.sold_via === "offer" ? "Accepted offer" : inv.sold_via === "after_auction" ? "Agreed price (after the auction)" : "Winning bid", inv.price],
    [Number(inv.transport) > 0 ? `Buyer's premium (includes ${money(Number(inv.transport))} transport to our depot)` : "Buyer's premium", inv.premium], ...(Number(inv.admin_fee) > 0 ? [[g.adminLabel, inv.admin_fee] as [string, number]] : []), [g.gstLabel, inv.gst],
    ...(Number(inv.surcharge) > 0 ? [["Card surcharge", inv.surcharge] as [string, number]] : []),
    ...(Number(inv.storage_fee) > 0 ? [["Storage", Number(inv.storage_fee)] as [string, number]] : []),
  ];
  const buyerName = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ");

  // the business details at the time of sale (later changes don't rewrite this invoice)
  const biz = (inv.buyer_business as { name?: string | null; abn?: string | null } | null) || (profile?.company_name ? { name: profile.company_name, abn: profile.abn } : null);
  return (
    <div className="wrap" style={{ maxWidth: 820 }}>
      <section style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <Link className="more no-print" style={{ fontSize: 16 }} href="/account#invoices">‹ All invoices</Link>
        <h1 className="d2" style={{ fontSize: "clamp(36px,5vw,60px)" }}>{inv.lots.title}.</h1>
        <div className="soft" style={{ background: "#FFFFFF", border: "1px solid var(--line)", padding: 28 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <span style={{ display: "flex", flexDirection: "column" }}><b style={{ fontSize: 20 }}>Tax invoice {inv.ref}</b><span className="muted" style={{ fontSize: 14 }}>{env.legalName} · ABN {env.abn}</span></span>
            <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}><span className="muted">{dateLong(inv.created_at)}</span><a className="blue no-print" href={`/api/invoices/${inv.id}/pdf`} style={{ fontWeight: 700 }}>Download PDF ›</a></span>
          </div>
          <span className="muted" style={{ fontSize: 14 }}>Billed to {biz?.name ? `${biz.name}${biz.abn ? ` (ABN ${formatAbn(biz.abn)})` : ""} · ` : ""}{buyerName}. Lot {inv.lot_id}{inv.lots.vin ? ` · VIN ${inv.lots.vin}` : ""}.</span>
          <div className="allin" style={{ borderTop: 0, paddingTop: 8 }}>
            {rows.map(([k, v]) => <div key={k}><span className="muted">{k}</span><span>{money(v, true)}</span></div>)}
            <div className="tot"><span>Total</span><span>{money(Number(inv.total) + Number(inv.storage_fee || 0), true)}</span></div>
            <div><span className="muted">Includes GST of</span><span>{money(gstTotal, true)}</span></div>
          </div>
          <span className="hint">{inv.lots.gst_status === "inc" ? "The vehicle price includes GST (the seller is GST-registered)." : "Private sale: no GST on the vehicle price."} Sold by Tyrebiter as agent for the seller{inv.sold_via === "after_auction" ? ", after the auction, by agreement" : ""}. No surcharge.</span>
          {afterOffer?.id && <a className="blue no-print" href={`/api/offers/${afterOffer.id}/contract`} target="_blank" rel="noreferrer" style={{ fontWeight: 700, fontSize: 15 }} data-testid="invoice-contract">Your signed contract of sale ›</a>}
        </div>

        {["pending_charge", "charging"].includes(inv.status) && <div className="notice">We&apos;re taking payment now. This page updates within a minute.</div>}
        {inv.status === "paid" && <div className="notice ok">{inv.pay_method === "bank" ? (Number(inv.balance_due) > 0 ? (Number(inv.deposit_applied) > 0 ? `${money(inv.deposit_applied || 0, true)} from your bidding deposit and ${money(inv.balance_due, true)} by transfer received.` : Number(inv.hold_taken) > 0 ? `${money(inv.hold_taken || 0, true)} taken from your card and ${money(inv.balance_due, true)} by transfer received.` : `${money(inv.balance_due, true)} received by transfer.`) : Number(inv.hold_taken) > 0 ? `Paid by the ${money(inv.hold_taken || 0, true)} taken from your card.` : `Paid from your bidding deposit (${money(inv.deposit_applied || 0, true)}).`) : inv.mode === "card" ? `${money(inv.card_amount, true)} was charged to your card.` : "Deposit and balance received."} Paid in full.{holdText && hold && ["released", "refunded"].includes(hold.status) ? ` ${holdText}` : ""}</div>}
        {inv.status === "cancelled" && holdText && hold && ["captured", "released", "refunded"].includes(hold.status) && <div className="notice">{holdText}</div>}
        {inv.status === "deposit_paid" && inv.pay_method === "bank" && (
          <div className="soft" style={{ background: "var(--sun)", gap: 14 }} data-testid="invoice-pay">
            <span style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <b style={{ fontSize: 22, letterSpacing: "-0.02em" }}>Pay {money(inv.balance_due, true)} by {dateLong(inv.due_at)}.</b>
              <span>{Number(inv.deposit_applied) > 0 ? `${money(inv.deposit_applied || 0, true)} of your bidding deposit has already gone towards it. Pay the rest` : Number(inv.hold_taken) > 0 ? `${money(inv.hold_taken || 0, true)} taken from your card has already gone towards it. Pay the rest` : "Pay it"} by PayID, bank transfer or BPAY, from an account in your name (or from your lender, if you&apos;re using finance), with your invoice number as the reference. We release the vehicle once it has cleared.</span>
              {holdText && <span style={{ fontWeight: 600 }} data-testid="invoice-hold">{holdText}</span>}
            </span>
            <PayBox amount={Number(inv.balance_due)} reference={inv.ref} bank={payBank()} crn={profile?.bpay_crn}
              payIdOn={payIdEnabled()} request={{ url: `/api/invoices/${inv.id}/payid`, label: `Get a PayID for ${money(inv.balance_due, true)}` }}
              note={<span className="hint">Paying late? Interest applies from the due date, and if it isn&apos;t paid the sale is cancelled{Number(inv.deposit_applied) > 0 ? ", the deposit kept" : hold ? ", the amount held on your card taken and kept" : ""} and your account closed (Terms of sale, sections 8 and 11). Call us on {env.phone} if anything&apos;s holding you up.</span>} />
          </div>
        )}
        {inv.status === "deposit_paid" && inv.pay_method !== "bank" && (
          <div className="soft" style={{ background: "var(--sun)" }}>
            <b>Deposit of {money(inv.card_amount, true)} paid. Balance due: {money(inv.balance_due, true)}.</b>
            <span>Pay by bank transfer by <b>{dateLong(inv.due_at)}</b>.</span>
            <span>Account name: <b>{env.bankName}</b> · BSB: <b>{env.bankBsb}</b> · Account: <b>{env.bankAccount}</b> · Reference: <b>{inv.ref}</b>{env.payId && <> · or PayID: <b>{env.payId}</b></>}</span>
            <span className="notice bad" style={{ fontSize: 14 }}><b>Scam warning:</b> we will never change these bank details by email, SMS or phone. If you get a message saying our details have changed, don&apos;t pay. Call us on {env.phone} to confirm before you transfer. Never pay the seller directly.</span>
          </div>
        )}
        {inv.status === "payment_failed" && <InvoiceActions id={inv.id} mode="pay" amount={inv.card_amount} reason={inv.failure_reason} />}
        {inv.status === "cancelled" && <div className="notice bad">{inv.cancel_reason?.startsWith("not_buyer_fault") ? `This sale was cancelled (${inv.cancel_reason.replace("not_buyer_fault: ", "")}).${inv.refunded_amount ? ` Everything you paid (${money(inv.refunded_amount, true)}) is being refunded to where it came from.` : ""}` : `This sale was cancelled because it wasn't paid for${inv.cancel_fee ? `, with a ${money(inv.cancel_fee)} cancellation fee` : ""}.`}</div>}

        {/* The record of the contract made at the fall of the hammer, and the buyer's acknowledgement of it.
            A sale after the auction has its own signed contract instead, linked at the top of the page. */}
        {inv.sold_via !== "after_auction" && (
          <SaleContract id={inv.id} state={inv.lots.state} signedName={inv.buyer_ack_name ?? null} signedAt={inv.buyer_ack_at ?? null}
            signature={inv.buyer_ack_signature ?? null} verifiedName={`${profile?.first_name || ""} ${profile?.last_name || ""}`.trim()} />
        )}

        {fullyPaid && transfer && <TransferStep invoiceId={inv.id} t={transfer} title={inv.lots.title} category={inv.lots.category} consultantPhone={env.phone} transporter={transporter} canPermit={!["repairable","statutory"].includes(String(inv.lots.write_off_status || ""))} fromSeller={fromSeller} />}

        {paidCard && fromSeller && (
          <div className="soft" data-testid="collection">
            <b style={{ fontSize: 20 }}>Collection.</b>
            {!fullyPaid && <span>Once it&apos;s paid for, we lodge the seller&apos;s notice of disposal for them, and you book a time to collect it from the seller{pickup?.suburb ? ` in ${pickup.suburb}, ${pickup.state}` : ""}. The address and your release code come once the time is agreed.</span>}
            {fullyPaid && !c && !clear && <span data-testid="pickup-wait">We&apos;re lodging the seller&apos;s notice of disposal. We&apos;ll text you as soon as you can book a time to collect it.</span>}
            {fullyPaid && !c && !!clear && <><span data-testid="pickup-line">{buyerPickupLine({ suburb: pickup?.suburb || inv.lots.suburb, state: pickup?.state || inv.lots.state, address: null })}{collectBy ? <> Collect it by <b>{dateLong(inv.collect_by)}</b>.</> : ""} Pick a time and we&apos;ll agree it with the seller.</span><BookCollection invoiceId={inv.id} existing={null} fromSeller /></>}
            {fullyPaid && c?.status === "requested" && <BookCollection invoiceId={inv.id} existing={c} fromSeller />}
            {c?.status === "confirmed" && (
              <>
                <span className="notice ok"><b>Confirmed: {c.confirmed_for}</b></span>
                <span>Collect from: <b data-testid="pickup-address">{pickup?.address || "the address in the text and email we sent you"}</b>{pickup?.notes ? <span className="muted" style={{ display: "block" }}>{pickup.notes}</span> : null}</span>
                <span>Your release code. Give it to the seller only once you{c.collector_name ? ` (or ${c.collector_name})` : ""} have checked the truck:</span>
                <div className="code-box">{c.release_code}</div>
                <ol className="steps-mini">
                  <li>Bring photo ID{c.collector_name ? ` (${c.collector_name} brings theirs)` : ""}. The seller checks it against the name we gave them.</li>
                  <li>Check the truck against the listing before you give the code. Photograph anything that&apos;s different.</li>
                  <li>Give the seller the code. They enter it on our handover page: the code is your sign-off.</li>
                  <li>Something materially different (new damage, a missing key, parts removed, it won&apos;t start)? Don&apos;t give the code: call us on {env.phone} from the yard. You can cancel for a full refund.</li>
                  <li>Never pay the seller anything. From the handover it&apos;s yours: insure it before you move it.</li>
                </ol>
              </>
            )}
            {c?.tracking_url && <a className="blue" href={c.tracking_url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700 }} data-testid="tracking-link">Track the delivery ›</a>}
            {c?.status === "collected" && <span className="notice ok">Collected {dateLong(c.collected_at)}. {inv.claim_until && new Date(inv.claim_until).getTime() > Date.now() ? `If something is materially different from the listing, you can claim until ${dateLong(inv.claim_until)}.` : ""}</span>}
            {overdueDays > 0 && !inv.collected_at && <span className="notice bad">The collection window ended {dateLong(inv.collect_by)}. Storage of {money(fees.storage_per_day || 50)} a day applies ({money(storageSoFar)} so far), payable before release.</span>}
            <span className="hint">The address is for collecting it only. Any question about the truck, ask us: every sale goes through Tyrebiter.</span>
          </div>
        )}

        {paidCard && !fromSeller && (
          <div className="soft" data-testid="collection">
            <b style={{ fontSize: 20 }}>Pickup and collection.</b>
            {!fullyPaid && <span>Once it&apos;s paid for, our transport partner picks it up from the seller and takes it to {depotWhere}. You collect it there once the transfer of ownership is done.</span>}
            {fullyPaid && job && !inv.collected_at && <span data-testid="pickup-line">{buyerTransportLine(job)}</span>}
            {fullyPaid && job && !inv.collected_at && !job.sale_cancelled && (
              <ol className="steps-mini" data-testid="pickup-steps">
                <li>{job.picked_up_at ? "✓ " : ""}Picked up from the seller</li>
                <li>{atDepot ? "✓ " : ""}At {depotWhere}</li>
                <li>{owned ? "✓ " : ""}Transfer of ownership done</li>
                <li>{c?.status === "confirmed" || c?.status === "collected" ? "✓ " : ""}Collection time booked</li>
              </ol>
            )}
            {fullyPaid && changeOpen && <ChangeDecision invoiceId={inv.id} note={job?.condition_note || null} />}
            {fullyPaid && job?.condition_ok === false && job.buyer_decision === "cancel" && <span className="notice">You chose to cancel. We&apos;re cancelling the sale and refunding everything you paid; we&apos;ll be in touch.</span>}
            {fullyPaid && !c && canBook && <><span>Collect it from {job?.depot_name || "our depot"} in {job?.depot_suburb}, {job?.depot_state}{collectBy ? <> by <b>{dateLong(inv.collect_by)}</b></> : ""}. Pick a time and we&apos;ll confirm it with the depot.</span><BookCollection invoiceId={inv.id} existing={null} hours={job?.depot_hours} /></>}
            {fullyPaid && !c && !canBook && !owned && atDepot && <span className="muted">It&apos;s at the depot. Book a time once the transfer of ownership above is done.</span>}
            {fullyPaid && c?.status === "requested" && <BookCollection invoiceId={inv.id} existing={c} hours={job?.depot_hours} />}
            {c?.status === "confirmed" && (
              <>
                <span className="notice ok"><b>Confirmed: {c.confirmed_for}</b></span>
                <span>Collect from: <b>{job?.depot_name ? `${job.depot_name}, ` : ""}{address || "we'll text you the address"}</b>{job?.depot_hours ? <span className="muted"> (open {job.depot_hours})</span> : null}</span>
                <span>Your release code. Give it to the depot team only when you{c.collector_name ? ` (or ${c.collector_name})` : ""} are with the vehicle:</span>
                <div className="code-box">{c.release_code}</div>
                <ol className="steps-mini">
                  <li>Bring photo ID{c.collector_name ? ` (${c.collector_name} brings theirs)` : ""} and this invoice.</li>
                  <li>Check the vehicle against the listing before you take the keys. Photograph anything that&apos;s different.</li>
                  <li>Give the depot team the code. They enter it to confirm handover.</li>
                  <li>From handover, the vehicle is your responsibility. Arrange insurance before you drive or move it.</li>
                </ol>
              </>
            )}
            {c?.tracking_url && <a className="blue" href={c.tracking_url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700 }} data-testid="tracking-link">Track the delivery ›</a>}
            {c?.status === "collected" && <span className="notice ok">Collected {dateLong(c.collected_at)}. {inv.claim_until && new Date(inv.claim_until).getTime() > Date.now() ? `If something is materially different from the listing, you can claim until ${dateLong(inv.claim_until)}.` : ""}</span>}
            {overdueDays > 0 && !inv.collected_at && <span className="notice bad">The collection window ended {dateLong(inv.collect_by)}. Storage of {money(fees.storage_per_day || 50)} a day applies ({money(storageSoFar)} so far), payable before release.</span>}
            <span className="hint">We never give out the seller&apos;s name or address, and you never need to contact them: any question about the vehicle, ask us.</span>
          </div>
        )}

        {paidCard && !inv.collected_at && inv.status !== "cancelled" && <DeliveryBox lotId={inv.lot_id} email={user.email || null} partner={transporter} vehicle={`${inv.lots.title} (lot ${inv.lot_id})`} />}

        {paidCard && !inv.collected_at && inv.status !== "cancelled" && (
          <div className="soft" style={{ gap: 8 }}>
            <b style={{ fontSize: 20 }}>Insure it before you collect.</b>
            <span className="muted">It&apos;s yours to insure from the handover. Compare cover and arrange it before collection day.{hasWarranty ? " You can also arrange an extended warranty or roadside assistance." : ""}</span>
            <span className="pill-row"><Link className="btn btn-dark" style={{ height: 46, fontSize: 15 }} href={`/insurance?lot=${inv.lot_id}`}>Compare insurance</Link>
              {hasWarranty && <Link className="btn btn-soft" style={{ height: 46, fontSize: 15, background: "#FFFFFF" }} href={`/warranty?lot=${inv.lot_id}`}>Warranty &amp; roadside</Link>}
              {!fullyPaid && <Link className="btn btn-soft" style={{ height: 46, fontSize: 15, background: "#FFFFFF" }} href={`/finance?lot=${inv.lot_id}`}>Finance the balance</Link>}</span>
          </div>
        )}

        {(claims || []).length > 0 && (
          <div className="soft">
            <b>Your claims</b>
            {(claims as Claim[]).map((x) => <span key={x.id}><span className="status-pill">{x.status}</span> lodged {dateLong(x.created_at)}{x.resolution ? `: ${x.resolution}` : ""}</span>)}
          </div>
        )}
        {canClaim && <ClaimBox invoiceId={inv.id} userId={user.id} until={inv.claim_until || null} />}
        <p className="hint">Questions about this invoice? Call {env.phone} or email {env.supportEmail}. <Link className="blue" href="/terms#t-title">Collection and claims rules ›</Link></p>
      </section>
    </div>
  );
}
