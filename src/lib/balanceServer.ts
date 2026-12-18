import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe, cents } from "@/lib/stripe";
import { env } from "@/lib/env";
import { money } from "@/lib/format";

// Top-ups to the Tyrebiter balance (migration 50; register section 27). The member starts one (topup_start, as
// themselves, so the database checks the amount and works out the fee); a card top-up is paid on Stripe's own checkout
// page and recorded once Stripe says it's paid (the webhook and the member's return both try; the same payment counts
// once); a PayID or bank top-up waits for our team to match the reference. Test mode with no Stripe records it at once.

export interface Topup { id: number; amount: number; fee: number; total: number; method: "card" | "payid" | "bank"; reference: string }

/** Records a paid top-up (server only, idempotent on the top-up). */
export async function recordTopup(topupId: number, providerRef: string, received?: number | null) {
  const { data, error } = await supabaseAdmin().rpc("record_topup", { p_topup: topupId, p_provider_ref: providerRef, p_received: received ?? null });
  return error ? { ok: false as const, error: error.message } : { ok: true as const, result: data as { credited?: number; authenticated?: boolean; already?: boolean } };
}

/** Starts a top-up: Stripe's checkout for a card (or, for the app, a payment its own card sheet takes), the reference for
 *  PayID or a bank transfer, or (test mode, no Stripe) done. `error` is the database's refusal (words through friendly());
 *  `say` is already in words. */
export async function startTopup(db: SupabaseClient, user: { id: string; email?: string | null }, amount: number, method: string, back: string, sheet = false):
  Promise<{ topup?: Topup; url?: string; clientSecret?: string; paid?: boolean; error?: string; say?: string }> {
  const { data, error } = await db.rpc("topup_start", { p_amount: amount, p_method: method });
  if (error) return { error: error.message };
  const t = data as Topup;
  const topup: Topup = { ...t, amount: Number(t.amount), fee: Number(t.fee), total: Number(t.total) };
  if (topup.method !== "card") return { topup };
  const stripe = getStripe();
  if (!stripe) {
    if (!env.testMode) return { say: "Card top-ups aren't set up yet. Use PayID or a bank transfer." };
    const r = await recordTopup(topup.id, `test_topup_${topup.id}`);
    return r.ok ? { topup, paid: true } : { error: r.error };
  }
  const meta = { kind: "topup", topup_id: String(topup.id), user_id: user.id };
  if (sheet) {
    // the app's card sheet (Stripe's own, so we never see the card): the same webhook records it (payment_intent.succeeded).
    // A card only: the fee is a card's, and a card never leaves the app for another page.
    const pi = await stripe.paymentIntents.create({
      amount: cents(topup.total), currency: "aud", payment_method_types: ["card"], metadata: meta,
      description: `${money(topup.amount, true)} onto your Tyrebiter balance (${topup.reference}), plus the ${money(topup.fee, true)} top-up fee including GST`,
      receipt_email: user.email || undefined,
    }, { idempotencyKey: `topup-pi-${topup.id}` });
    return pi.client_secret ? { topup, clientSecret: pi.client_secret } : { say: "Stripe didn't start the payment. Try again." };
  }
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: user.email || undefined,
    line_items: [
      { quantity: 1, price_data: { currency: "aud", unit_amount: cents(topup.amount), product_data: { name: "Tyrebiter balance top-up", description: `${money(topup.amount, true)} onto your Tyrebiter balance (${topup.reference}).` } } },
      { quantity: 1, price_data: { currency: "aud", unit_amount: cents(topup.fee), product_data: { name: "Top-up fee", description: "Includes GST." } } },
    ],
    payment_intent_data: { metadata: meta },
    metadata: meta,
    success_url: `${env.siteUrl}${back}${back.includes("?") ? "&" : "?"}topup=${topup.id}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.siteUrl}${back}`,
  }, { idempotencyKey: `topup-${topup.id}` });
  return session.url ? { topup, url: session.url } : { say: "Stripe didn't start the payment. Try again." };
}

/** Back from Stripe: records the top-up if the session is paid and is this member's. */
export async function confirmTopup(sessionId: string, userId: string): Promise<boolean> {
  const stripe = getStripe();
  if (!stripe || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  const s = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
  if (!s || s.payment_status !== "paid" || s.metadata?.kind !== "topup" || s.metadata.user_id !== userId) return false;
  const intent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id || s.id;
  const r = await recordTopup(Number(s.metadata.topup_id), intent, (s.amount_total || 0) / 100);
  return r.ok;
}

/** The app's card sheet finished: records the top-up if the payment went through and is this member's. */
export async function confirmTopupIntent(intentId: string, userId: string): Promise<boolean> {
  const stripe = getStripe();
  if (!stripe || !/^pi_[A-Za-z0-9_]+$/.test(intentId)) return false;
  const pi = await stripe.paymentIntents.retrieve(intentId).catch(() => null);
  if (!pi || pi.status !== "succeeded" || pi.metadata?.kind !== "topup" || pi.metadata.user_id !== userId) return false;
  const r = await recordTopup(Number(pi.metadata.topup_id), pi.id, (pi.amount_received || pi.amount || 0) / 100);
  return r.ok;
}
