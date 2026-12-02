import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe, cents } from "@/lib/stripe";
import { notify } from "@/lib/notify";
import { env } from "@/lib/env";
import { money, dateLong } from "@/lib/format";

// The hold on a winner's card (migration 40, like Truck Dealers Australia): $1,000, or $5,000 from $100,000, held when
// they win and the whole price paid by PayID or bank transfer. The database decides what each hold needs
// (claim_card_holds: place, release, capture or refund, claimed for 5 minutes so nothing runs twice) and records the
// result (card_hold_done); this file only talks to Stripe and tells the buyer. Every Stripe call has an idempotency key,
// so a retry after a crash never holds, takes or refunds twice.

type Claimed = {
  hold_id: number; action: "place" | "release" | "capture" | "refund"; amount: number; stripe_pi: string | null;
  invoice_id: string; invoice_ref: string; user_id: string; stripe_customer_id: string | null; payment_method_id: string | null;
  card_brand: string | null; card_last4: string | null; title: string | null; lot_id: number | null; attempts: number;
  balance_due: number; due_at: string | null;
};
type Outcome = { ok: boolean; pi?: string | null; failure?: string | null; retry?: boolean; expires?: string | null };

const cardName = (h: Pick<Claimed, "card_brand" | "card_last4">) => (h.card_last4 ? `your ${h.card_brand || "card"} ending ${h.card_last4}` : "your card");
// the card saved in test mode (api/stripe/setup) is never a real one
const isTestCard = (pm: string | null) => !!pm && pm.startsWith("test_");

async function stripeCall(h: Claimed): Promise<Outcome> {
  const stripe = getStripe();
  if (env.testMode && (!stripe || isTestCard(h.payment_method_id))) {
    // test mode: pretend the card company agreed
    return { ok: true, pi: h.stripe_pi || `test_hold_${h.hold_id}` };
  }
  if (!stripe) return { ok: false, failure: "Card payments aren't set up yet." };
  if (isTestCard(h.payment_method_id) && h.action === "place") return { ok: false, failure: "That card was saved in test mode. Add your card again." };
  try {
    if (h.action === "place") {
      if (!h.stripe_customer_id || !h.payment_method_id) return { ok: false, failure: "No card on file." };
      const pi = await stripe.paymentIntents.create({
        amount: cents(h.amount), currency: "aud", customer: h.stripe_customer_id, payment_method: h.payment_method_id,
        capture_method: "manual", off_session: true, confirm: true, expand: ["latest_charge"],
        description: `${h.invoice_ref} holding deposit${h.title ? ` · ${h.title}` : ""}`,
        metadata: { invoice_id: h.invoice_id, hold_id: String(h.hold_id), kind: "hold" },
      }, { idempotencyKey: `hold-${h.hold_id}-place` });
      // when the card company lets it go: a hold we place on a Visa card lasts 4 days 18 hours, most others 7 days
      const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      const before = charge?.payment_method_details?.card?.capture_before;
      if (pi.status === "requires_capture") return { ok: true, pi: pi.id, expires: before ? new Date(before * 1000).toISOString() : null };
      return { ok: false, pi: pi.id, failure: pi.status === "requires_action" ? "Your bank asked to confirm it, and you weren't there to." : `The card company said: ${pi.status}.` };
    }
    if (!h.stripe_pi) return { ok: false, failure: "No hold to act on." };
    if (h.action === "release") {
      await stripe.paymentIntents.cancel(h.stripe_pi, {}, { idempotencyKey: `hold-${h.hold_id}-release` });
      return { ok: true, pi: h.stripe_pi };
    }
    if (h.action === "capture") {
      const pi = await stripe.paymentIntents.capture(h.stripe_pi, {}, { idempotencyKey: `hold-${h.hold_id}-capture` });
      return pi.status === "succeeded" ? { ok: true, pi: pi.id } : { ok: false, pi: pi.id, failure: `The card company said: ${pi.status}.` };
    }
    await stripe.refunds.create({ payment_intent: h.stripe_pi, metadata: { invoice_id: h.invoice_id, hold_id: String(h.hold_id) } },
      { idempotencyKey: `hold-${h.hold_id}-refund` });
    return { ok: true, pi: h.stripe_pi };
  } catch (e: unknown) {
    const err = e as { message?: string; type?: string; statusCode?: number; code?: string; payment_intent?: { id: string } };
    // Stripe busy, unreachable or broken: the result is unknown, so try again next minute with the same key
    if (err.statusCode === 429 || err.type === "StripeConnectionError" || err.type === "StripeAPIError") return { ok: false, retry: true, failure: err.message || "Stripe unavailable" };
    // releasing a hold the card company already let go of is fine: nothing is held either way
    if (h.action === "release" && /canceled|cannot be canceled|status of succeeded/i.test(err.message || "")) return { ok: !/succeeded/i.test(err.message || ""), pi: h.stripe_pi, failure: err.message || null };
    return { ok: false, pi: err.payment_intent?.id || h.stripe_pi, failure: (err.message || "Card declined.").slice(0, 300) };
  }
}

async function runOne(h: Claimed) {
  const db = supabaseAdmin();
  const out = await stripeCall(h);
  const { data, error } = await db.rpc("card_hold_done", { p_hold: h.hold_id, p_action: h.action, p_ok: out.ok, p_pi: out.pi ?? null,
    p_failure: out.failure ?? null, p_retry: !!out.retry && h.attempts < 10, p_expires: out.expires ?? null });
  if (error) throw new Error(error.message);
  const res = (data || {}) as { status?: string; applied?: boolean; balance_due?: number; paid?: boolean };
  const title = h.title || "your truck";
  const link = `/account/invoices/${h.invoice_id}`;
  const card = cardName(h);
  if (h.action === "place" && res.status === "failed") {
    await notify(h.user_id, "account", `We couldn't hold ${money(h.amount, true)} on your card`,
      `You won the ${title}, but we couldn't put the ${money(h.amount, true)} hold on ${card}${out.failure ? ` (${out.failure.replace(/\.$/, "")})` : ""}. Your purchase still stands: pay the ${money(h.balance_due, true)} by PayID or bank transfer${h.due_at ? ` by ${dateLong(h.due_at)}` : ""}, reference ${h.invoice_ref}. Update your card in your account before you bid again.`,
      link, { dedupe: `hold-failed:${h.hold_id}`, invoiceId: h.invoice_id });
  } else if (h.action === "release" && res.status === "released") {
    await notify(h.user_id, "account", `Hold released: ${h.invoice_ref}`,
      `We've released the ${money(h.amount, true)} hold on ${card}. Banks can take a few days to clear it from your statement.`,
      link, { dedupe: `hold-released:${h.hold_id}`, invoiceId: h.invoice_id });
  } else if (h.action === "capture" && res.status === "captured" && res.applied) {
    await notify(h.user_id, "account", `${money(h.amount, true)} taken from your card: ${h.invoice_ref}`,
      res.paid
        ? `Your ${title} wasn't paid for when the hold on ${card} was about to lapse (card holds only last a few days), so we've taken the ${money(h.amount, true)} held. That covers what you owed: it's now paid in full.`
        : `Your ${title} still isn't paid for and the hold on ${card} was about to lapse (card holds only last a few days), so we've taken the ${money(h.amount, true)} held. It has come off what you owe: pay the remaining ${money(Number(res.balance_due || 0), true)} by PayID or bank transfer${h.due_at && new Date(h.due_at).getTime() > Date.now() ? ` by ${dateLong(h.due_at)}` : " now"}, reference ${h.invoice_ref}. If it isn't paid, the sale is cancelled, you lose the ${money(h.amount, true)} and your account is closed (Terms of sale, section 11).`,
      link, { dedupe: `hold-taken:${h.hold_id}`, invoiceId: h.invoice_id });
  } else if (h.action === "refund" && res.status === "refunded") {
    await notify(h.user_id, "account", `Refunded: ${money(h.amount, true)} for ${h.invoice_ref}`,
      `We've refunded the ${money(h.amount, true)} taken from ${card}. It usually shows within 5 to 10 business days.`,
      link, { dedupe: `hold-refunded:${h.hold_id}`, invoiceId: h.invoice_id });
  }
  return res.status || "done";
}

/** Everything the holds need, a few at a time (from the minute clock). */
export async function processHolds(deadlineMs = 30_000) {
  const db = supabaseAdmin();
  const until = Date.now() + deadlineMs;
  let n = 0;
  while (Date.now() < until) {
    const { data, error } = await db.rpc("claim_card_holds", { p_limit: 10, p_invoice: null });
    if (error) throw new Error(error.message);
    const batch = (data || []) as Claimed[];
    if (!batch.length) break;
    await Promise.all(batch.map((h) => runOne(h).catch(() => "error")));
    n += batch.length;
  }
  return n;
}

/** Do what one invoice's hold needs now (staff cancelling a sale): returns what happened, or null if there's nothing
 *  to do (or the clock has it right now, in which case it finishes within a minute). */
export async function settleHoldNow(invoiceId: string): Promise<{ action: string; status: string; amount: number } | null> {
  const { data } = await supabaseAdmin().rpc("claim_card_holds", { p_limit: 1, p_invoice: invoiceId });
  const h = ((data || []) as Claimed[])[0];
  if (!h) return null;
  const status = await runOne(h);
  return { action: h.action, status, amount: Number(h.amount) };
}
