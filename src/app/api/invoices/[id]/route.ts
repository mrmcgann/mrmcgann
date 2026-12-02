import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { getFeesCached } from "@/lib/cache";
import { json, fail } from "@/lib/api";
import { invoiceGst } from "@/lib/fees";
import { env, payBank } from "@/lib/env";
import type { Invoice } from "@/lib/types";
import type { BuyerPickup, BuyerTransport } from "@/lib/transport";

type Coll = { id: string; status: string; preferred_day: string; preferred_time: string; confirmed_for: string | null; collector_name: string | null; release_code: string; collected_at: string | null };

// One invoice for the app, with what the website's invoice page shows: the tax invoice lines, payment state, how it's
// collected (from the seller where it's kept, or from our depot for older listings), the collection booking and the
// address once the time is confirmed, claims, and the bank details for a balance. The buyer's own invoices only.
// Never the seller's name, phone or email.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Invoice not found.", 404);
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const { data } = await db.from("invoices").select("*, lots(title, suburb, state, vin, gst_status, category, backdrop, cover_path, collect_from)").eq("id", id).eq("buyer_id", user.id).maybeSingle();
  if (!data) return fail("Invoice not found.", 404);
  const inv = data as Invoice & { lots: { title: string; suburb: string; state: string; vin: string | null; gst_status: string; category: string; backdrop: string; cover_path: string | null; collect_from?: string | null } };
  const fromSeller = inv.lots.collect_from !== "depot";
  const [{ data: coll }, { data: claims }, fees, { data: tr }, { data: prof }, { data: jobRows }, { data: hold }] = await Promise.all([
    db.from("collections").select("id, status, preferred_day, preferred_time, confirmed_for, collector_name, release_code, collected_at").eq("invoice_id", inv.id).maybeSingle(),
    db.from("claims").select("id, reason, status, resolution, created_at").eq("invoice_id", inv.id).order("created_at", { ascending: false }),
    getFeesCached(),
    db.from("ownership_transfers").select("status, registration, rego_state, buyer_choice, transport, reference, review_note, seller_done_at, proof_paths").eq("invoice_id", inv.id).maybeSingle(),
    db.from("profiles").select("bpay_crn").eq("id", user.id).maybeSingle(),
    db.rpc("invoice_transport", { p_invoice: inv.id }),
    // the hold on the buyer's card (migration 40): members read their own
    db.from("card_holds").select("amount, status, failure, capture_after").eq("invoice_id", inv.id).maybeSingle(),
  ]);
  const pickup = ((jobRows || []) as BuyerTransport[])[0] || null;
  // from the seller: the suburb until a time is confirmed, then the address; and whether a time can be booked yet
  const [{ data: pickRows }, { data: clear }] = fromSeller
    ? await Promise.all([db.rpc("invoice_pickup", { p_invoice: inv.id }), db.rpc("transfer_clear", { p_invoice: inv.id })])
    : [{ data: null }, { data: null }];
  const sellerPickup = ((pickRows || []) as BuyerPickup[])[0] || null;
  const crn = (prof as { bpay_crn?: string | null } | null)?.bpay_crn;
  // Transfer of ownership (between payment and collection); the app shows the same steps as the website.
  const transfer = tr ? { ...tr, proof_paths: undefined, proof_count: (tr.proof_paths || []).length } : null;
  const c = coll as Coll | null;
  const address = fromSeller ? sellerPickup?.address || null : pickup?.depot_address || null;
  const paidCard = ["paid", "deposit_paid"].includes(inv.status);
  const collectBy = inv.collect_by ? new Date(inv.collect_by) : null;
  const overdueDays = collectBy && !inv.collected_at ? Math.max(0, Math.ceil((Date.now() - collectBy.getTime()) / 86400000)) : 0;
  const claimOpen = (claims || []).some((x: { status: string }) => x.status === "open");
  const canClaim = paidCard && !claimOpen && (!inv.collected_at || (!!inv.claim_until && new Date(inv.claim_until).getTime() > Date.now()));
  const lines: [string, number][] = [
    [inv.sold_via === "buy_now" ? "Buy Now price" : inv.sold_via === "offer" ? "Accepted offer" : inv.sold_via === "after_auction" ? "Agreed price (after the auction)" : "Winning bid", Number(inv.price)],
    [Number(inv.transport) > 0 ? `Buyer's premium (includes $${Number(inv.transport).toLocaleString("en-AU")} transport to our depot)` : "Buyer's premium", Number(inv.premium)], ...(Number(inv.admin_fee) > 0 ? [[invoiceGst(inv).adminLabel, Number(inv.admin_fee)] as [string, number]] : []), [invoiceGst(inv).gstLabel, Number(inv.gst)],
    ...(Number(inv.surcharge) > 0 ? [["Card surcharge", Number(inv.surcharge)] as [string, number]] : []),
    ...(Number(inv.storage_fee) > 0 ? [["Storage", Number(inv.storage_fee)] as [string, number]] : []),
  ];
  const res = json({
    invoice: inv,
    lines,
    total: Number(inv.total) + Number(inv.storage_fee || 0),
    gstTotal: invoiceGst(inv).total,
    hold: hold || null,
    transfer,
    certificateUrl: inv.status === "paid" ? `${env.siteUrl}/api/invoices/${inv.id}/certificate` : null,
    collection: c,
    pickup,
    collectFrom: fromSeller ? "seller" : "depot",
    sellerPickup,
    canBook: fromSeller ? inv.status === "paid" && !!clear && !c : null,
    address,
    claims: claims || [],
    canClaim,
    overdueDays,
    storagePerDay: Number(fees.storage_per_day || 50),
    bank: inv.status === "deposit_paid" ? { ...payBank(), reference: inv.ref, crn: crn || null } : null,
    seller: { legalName: env.legalName, abn: env.abn, phone: env.phone, supportEmail: env.supportEmail },
    pdfUrl: `${env.siteUrl}/api/invoices/${inv.id}/pdf`,
  });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
