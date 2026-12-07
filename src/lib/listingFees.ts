import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe, cents } from "@/lib/stripe";
import { env } from "@/lib/env";
import { notify } from "@/lib/notify";
import { money } from "@/lib/format";
import { cleanPlan, planName, type ListingPlan } from "@/lib/listingPlans";

// The seller's listing fee (migrations 44 and 47): a package and extras, priced by the vehicle's band, paid by card on
// Stripe's own checkout page and recorded once Stripe says it's paid (the return to the dashboard and the webhook both
// record it; the same payment counts once). Promoting a live listing later pays only the difference. A plan the money
// already paid covers (a free relist) needs no payment. Test mode pretends.

export interface ListingQuote {
  package: ListingPlan["package"]; extras: ListingPlan["extras"]; band: number; price: number; paid: number; due: number;
  has_paid: boolean; more: boolean; status: string; current: ListingPlan;
}

/** What a plan costs this listing now: its price in the band, what's been paid, what's due (listing_quote()). */
export async function quoteListing(lotId: number, plan: unknown): Promise<ListingQuote | null> {
  const { data, error } = await supabaseAdmin().rpc("listing_quote", { p_lot: lotId, p_plan: plan == null ? null : cleanPlan(plan as ListingPlan) });
  if (error || !data) return null;
  const q = data as ListingQuote;
  return { ...q, price: Number(q.price), paid: Number(q.paid), due: Number(q.due), current: cleanPlan(q.current) };
}

/** Records a paid fee (idempotent on the payment) with the plan it bought, and tells the seller. */
export async function recordListingFee(lotId: number, sellerId: string, amount: number, intent: string, plan?: ListingPlan | null): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: before } = await db.from("listing_fees").select("id").eq("stripe_payment_intent", intent).maybeSingle();
  const { error } = await db.rpc("record_listing_fee", { p_lot: lotId, p_seller: sellerId, p_amount: amount, p_intent: intent, p_plan: plan ? cleanPlan(plan) : null });
  if (error) {
    // paid for something the listing already has (two payments at once), or for a listing that has since closed:
    // the money goes straight back
    if (/already_paid|already_listed/.test(error.message) && /^pi_/.test(intent)) await refundListingPayment(intent, sellerId, amount, lotId);
    return { ok: false, error: error.message };
  }
  if (!before) {
    const { data: lot } = await db.from("lots").select("title, status, package, extras").eq("id", lotId).maybeSingle();
    const what = planName({ package: lot?.package, extras: lot?.extras });
    await notify(sellerId, "seller", `Listing paid: ${lot?.title || `lot ${lotId}`}`,
      lot?.status === "live"
        ? `Thanks: we've received ${money(amount)} (including GST), and your listing is now ${what}. Your tax invoice is in your seller dashboard.`
        : `Thanks: we've received ${money(amount)} (including GST) for ${what}, and your tax invoice is in your seller dashboard. We'll check the details and let you know when it goes live.`,
      "/sell/dashboard", { dedupe: `listing-fee:${intent}` }).catch(() => undefined);
  }
  return { ok: true };
}

/** Gives back a payment we can't use, once, and tells the seller. */
async function refundListingPayment(intent: string, sellerId: string, amount: number, lotId: number) {
  const stripe = getStripe();
  if (!stripe) return;
  const r = await stripe.refunds.create({ payment_intent: intent }, { idempotencyKey: `listing-fee-refund-${intent}` }).catch(() => null);
  if (!r) return;
  await notify(sellerId, "seller", "We've refunded a payment",
    `Your listing already had what you paid for (or had closed), so we've refunded ${money(amount)} to your card. It can take a few business days to show.`,
    "/sell/dashboard", { dedupe: `listing-fee-refund:${intent}:${lotId}` }).catch(() => undefined);
}

/** Starts paying for a plan: Stripe's checkout for what's due, or (nothing due, or test mode with no Stripe) applies it now. */
export async function startListingFee(lotId: number, sellerId: string, plan: ListingPlan, email?: string | null): Promise<{ url?: string; paid?: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: lot } = await db.from("lots").select("id, title, status, seller_id").eq("id", lotId).maybeSingle();
  if (!lot || lot.seller_id !== sellerId) return { error: "We couldn't find that listing in your account." };
  if (!["draft", "scheduled", "live"].includes(lot.status)) return { error: "This listing has closed." };
  const q = await quoteListing(lotId, plan);
  if (!q) return { error: "We couldn't price that. Try again." };
  if (lot.status === "live" && !q.more) return { error: "Your listing already has all of that." };
  const want: ListingPlan = { package: q.package, extras: q.extras };
  if (q.due <= 0) {
    const { error } = await db.rpc("apply_listing_plan", { p_lot: lotId, p_seller: sellerId, p_plan: want });
    return error ? { error: "We couldn't change the listing. Try again." } : { paid: true };
  }
  const stripe = getStripe();
  if (!stripe) {
    if (!env.testMode) return { error: "Card payments aren't set up yet. Call us and we'll take the fee over the phone." };
    const r = await recordListingFee(lotId, sellerId, q.due, `test_listing_${lotId}_${Date.now()}`, want);
    return r.ok ? { paid: true } : { error: r.error };
  }
  const meta = { kind: "listing_fee", lot_id: String(lotId), seller_id: sellerId, plan: JSON.stringify(want) };
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: email || undefined,
    line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: cents(q.due), product_data: {
      name: `${q.has_paid ? "Listing upgrade" : "Listing"}: ${lot.title}`,
      description: `${planName(want)} on Tyrebiter${q.paid > 0 ? ` (${money(q.price)}, less ${money(q.paid)} already paid)` : ""}. Includes GST.` } } }],
    payment_intent_data: { metadata: meta },
    metadata: meta,
    success_url: `${env.siteUrl}/sell/dashboard?fee=${lotId}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.siteUrl}/sell/dashboard?fee=${lotId}`,
  }, { idempotencyKey: `listing-fee-${lotId}-${planName(want).replace(/\W+/g, "-")}-${Math.round(q.due * 100)}-${Math.floor(Date.now() / 600000)}` });
  return session.url ? { url: session.url } : { error: "Stripe didn't start the payment. Try again." };
}

/** The plan a payment was for, from its metadata (anything else counts as the listing's plan as it is). */
export function planFromMeta(raw: string | undefined | null): ListingPlan | null {
  if (!raw) return null;
  try { return cleanPlan(JSON.parse(raw)); } catch { return null; }
}

/** Back from Stripe: records the fee if the session is paid and is this seller's. */
export async function confirmListingFee(sessionId: string, sellerId: string): Promise<boolean> {
  const stripe = getStripe();
  if (!stripe || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  const s = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
  if (!s || s.payment_status !== "paid" || s.metadata?.kind !== "listing_fee" || s.metadata.seller_id !== sellerId) return false;
  const intent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id || s.id;
  const r = await recordListingFee(Number(s.metadata.lot_id), sellerId, (s.amount_total || 0) / 100, intent, planFromMeta(s.metadata.plan));
  return r.ok;
}
