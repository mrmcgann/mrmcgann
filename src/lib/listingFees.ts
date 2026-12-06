import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe, cents } from "@/lib/stripe";
import { env } from "@/lib/env";
import { notify } from "@/lib/notify";
import { money } from "@/lib/format";

// The seller's listing fee (migration 44): paid by card on Stripe's own checkout page, recorded once Stripe says it's
// paid (the return to the dashboard and the webhook both record it; the same payment counts once). Test mode pretends.

/** The fee for a lot as the settings say it now (GST included). */
export async function listingFeeFor(): Promise<number> {
  const { data } = await supabaseAdmin().rpc("listing_fee_amount");
  return Number(data ?? 49);
}

/** Records a paid fee (idempotent on the payment), and tells the seller and our team. */
export async function recordListingFee(lotId: number, sellerId: string, amount: number, intent: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: before } = await db.from("listing_fees").select("id").eq("stripe_payment_intent", intent).maybeSingle();
  const { error } = await db.rpc("record_listing_fee", { p_lot: lotId, p_seller: sellerId, p_amount: amount, p_intent: intent });
  if (error) return { ok: false, error: error.message };
  if (!before) {
    const { data: lot } = await db.from("lots").select("title").eq("id", lotId).maybeSingle();
    await notify(sellerId, "seller", `Listing fee paid: ${lot?.title || `lot ${lotId}`}`,
      `Thanks: we've received your ${money(amount)} listing fee (including GST), and your tax invoice is in your seller dashboard. We'll check the details and let you know when it goes live.`,
      "/sell/dashboard", { dedupe: `listing-fee:${intent}` }).catch(() => undefined);
  }
  return { ok: true };
}

/** Starts Stripe's checkout for a lot's listing fee, or (test mode, no Stripe) records it straight away. */
export async function startListingFee(lotId: number, sellerId: string, email?: string | null): Promise<{ url?: string; paid?: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: lot } = await db.from("lots").select("id, title, status, seller_id").eq("id", lotId).maybeSingle();
  if (!lot || lot.seller_id !== sellerId) return { error: "We couldn't find that listing in your account." };
  if (!["draft", "scheduled"].includes(lot.status)) return { error: "This listing has already gone live." };
  const { data: paid } = await db.rpc("listing_fee_ok", { p_lot: lotId });
  if (paid) return { paid: true };
  const amount = await listingFeeFor();
  const stripe = getStripe();
  if (!stripe) {
    if (!env.testMode) return { error: "Card payments aren't set up yet. Call us and we'll take the fee over the phone." };
    const r = await recordListingFee(lotId, sellerId, amount, `test_listing_${lotId}_${Date.now()}`);
    return r.ok ? { paid: true } : { error: r.error };
  }
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: email || undefined,
    line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: cents(amount), product_data: { name: `Listing fee: ${lot.title}`, description: "One listing on Tyrebiter (one auction, with Buy Now and offers). Includes GST." } } }],
    payment_intent_data: { metadata: { kind: "listing_fee", lot_id: String(lotId), seller_id: sellerId } },
    metadata: { kind: "listing_fee", lot_id: String(lotId), seller_id: sellerId },
    success_url: `${env.siteUrl}/sell/dashboard?fee=${lotId}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.siteUrl}/sell/dashboard?fee=${lotId}`,
  }, { idempotencyKey: `listing-fee-${lotId}-${Math.floor(Date.now() / 600000)}` });
  return session.url ? { url: session.url } : { error: "Stripe didn't start the payment. Try again." };
}

/** Back from Stripe: records the fee if the session is paid and is this seller's. */
export async function confirmListingFee(sessionId: string, sellerId: string): Promise<boolean> {
  const stripe = getStripe();
  if (!stripe || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  const s = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
  if (!s || s.payment_status !== "paid" || s.metadata?.kind !== "listing_fee" || s.metadata.seller_id !== sellerId) return false;
  const intent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id || s.id;
  const r = await recordListingFee(Number(s.metadata.lot_id), sellerId, (s.amount_total || 0) / 100, intent);
  return r.ok;
}
