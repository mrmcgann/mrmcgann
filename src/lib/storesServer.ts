import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe, cents } from "@/lib/stripe";
import { env } from "@/lib/env";
import { STORE_SERVER_WORDS, storeSetup } from "@/lib/stores";
import { DEALER_SERVER_WORDS, dealerName, fillWords, isStorePlan, planPrice, type StorePlan } from "@/lib/dealers";

// Paying for a store by the month (migration 49): Stripe's subscriptions on Stripe's own checkout page. Each paid
// month is recorded once (the return from Stripe, checkout.session.completed and invoice.paid all record it; the
// invoice counts once) and keeps the store on show until the month ends (plus a few days' grace for the next payment).
// Cancelling stops the next month; the store stays up until the end of the one paid for. Test mode pretends.
// A store's plan (migration 75) sets the price: the store on its own, or a dealer package (no setup). Changing a plan
// while paying is the new website's (the API's StoreBilling.ChangeAsync).

type Inv = { id: string; amount_paid?: number; billing_reason?: string | null; customer?: string | { id: string } | null; subscription?: string | { id: string } | null;
  parent?: { subscription_details?: { subscription?: string | { id: string } | null; metadata?: Record<string, string> | null } | null } | null;
  subscription_details?: { metadata?: Record<string, string> | null } | null; lines?: { data?: { period?: { start?: number; end?: number } }[] } };

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id) || null;

async function priceNow(plan: StorePlan, limit: number | null) {
  const { data } = await supabaseAdmin().from("settings").select("value").eq("key", "selling").maybeSingle();
  const v = (data?.value || {}) as { store_price?: unknown; store_setup?: unknown; dealer_packages?: unknown };
  return { price: planPrice(plan, limit, v), setup: plan === "store" ? storeSetup(v) : 0 };
}

/** The one-off setup is on a store's first payment only (migration 51 keeps it on its own line). */
async function setupDue(storeId: number) {
  const { count } = await supabaseAdmin().from("store_payments").select("id", { count: "exact", head: true }).eq("store_id", storeId);
  return !count;
}

/** Records a paid store invoice (any API version's shape), if it's a store's. */
export async function recordStoreInvoice(raw: unknown): Promise<boolean> {
  const inv = raw as Inv;
  const sub = idOf(inv.subscription) || idOf(inv.parent?.subscription_details?.subscription);
  const meta = inv.parent?.subscription_details?.metadata || inv.subscription_details?.metadata || {};
  if (!sub && !meta?.store_id) return false;
  const db = supabaseAdmin();
  let storeId = Number(meta?.store_id) || null;
  if (!storeId && sub) {
    const { data } = await db.from("store_private").select("store_id").eq("stripe_subscription", sub).maybeSingle();
    storeId = data?.store_id ? Number(data.store_id) : null;
  }
  if (!storeId || meta?.kind && meta.kind !== "store") return false;
  const period = inv.lines?.data?.[0]?.period;
  // the one-off setup: the invoice's lines that don't repeat
  const lines = ((inv as { lines?: { data?: { amount?: number; price?: { recurring?: unknown } | null; pricing?: { price_details?: unknown } | null; parent?: { subscription_item_details?: unknown } | null }[] } }).lines?.data || []);
  const setup = lines.filter((l) => l.price ? !l.price.recurring : !l.parent?.subscription_item_details).reduce((s, l) => s + (l.amount || 0), 0) / 100;
  const { error } = await db.rpc("record_store_payment", {
    p_store: storeId, p_amount: (inv.amount_paid || 0) / 100, p_invoice: inv.id,
    p_start: period?.start ? new Date(period.start * 1000).toISOString() : new Date().toISOString(),
    p_end: period?.end ? new Date(period.end * 1000).toISOString() : new Date(Date.now() + 31 * 86400000).toISOString(),
    p_customer: idOf(inv.customer), p_subscription: sub,
    // a dealer package changed to a dearer one charges the rest of the month on its own invoice (migration 75)
    p_part: inv.billing_reason === "subscription_update",
  });
  if (!error && setup > 0) await db.from("store_payments").update({ setup }).eq("stripe_invoice", inv.id);
  return !error;
}

/** Starts paying for the owner's store: Stripe's checkout page, or (test mode, no Stripe) a month straight away. */
export async function startStore(ownerId: string, email?: string | null): Promise<{ url?: string; live?: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: st } = await db.from("stores").select("id, name, slug, status, approval, paid_until").eq("owner_id", ownerId).maybeSingle();
  if (!st) return { error: "Set up your store first." };
  if (st.status === "suspended") return { error: "Your store is suspended. Call us to sort it out." };
  // our team approves a store before it goes live (migration 66): nobody pays for one we haven't
  if (st.approval !== "approved") return { error: STORE_SERVER_WORDS.notApproved };
  const { data: pv } = await db.from("store_private").select("stripe_subscription, cancel_at, plan, listing_limit").eq("store_id", st.id).maybeSingle();
  if (st.paid_until && new Date(st.paid_until).getTime() > Date.now() && pv?.stripe_subscription && !pv.cancel_at) return { live: true };
  const plan: StorePlan = isStorePlan(pv?.plan) ? pv.plan : "store";
  const limit = pv?.listing_limit ? Number(pv.listing_limit) : null;
  const { price, setup: setupFee } = await priceNow(plan, limit);
  const setup = setupFee > 0 && (await setupDue(st.id)) ? setupFee : 0;
  const stripe = getStripe();
  if (!stripe) {
    if (!env.testMode) return { error: "Card payments aren't set up yet. Call us and we'll set up your store." };
    const now = new Date(), end = new Date(now.getTime() + 30 * 86400000);
    const invoice = `test_store_${st.id}_${now.getTime()}`;
    const { error } = await db.rpc("record_store_payment", { p_store: st.id, p_amount: price + setup, p_invoice: invoice, p_start: now.toISOString(), p_end: end.toISOString(),
      p_customer: null, p_subscription: `test_sub_${st.id}` });
    if (!error && setup > 0) await db.from("store_payments").update({ setup }).eq("stripe_invoice", invoice);
    return error ? { error: "That didn't work. Try again." } : { live: true };
  }
  const meta = { kind: "store", store_id: String(st.id), owner_id: ownerId };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer_email: email || undefined,
    line_items: [
      { quantity: 1, price_data: { currency: "aud", unit_amount: cents(price), recurring: { interval: "month" },
        product_data: plan === "store" ? { name: fillWords(DEALER_SERVER_WORDS.storeLine, { store: st.name }), description: DEALER_SERVER_WORDS.storeAbout }
          : { name: fillWords(DEALER_SERVER_WORDS.dealerLine, { name: dealerName(plan), store: st.name }), description: fillWords(DEALER_SERVER_WORDS.dealerAbout, { limit: limit || 0 }) } } },
      ...(setup > 0 ? [{ quantity: 1, price_data: { currency: "aud", unit_amount: cents(setup),
        product_data: { name: "Store setup", description: "Once, with your first month. Includes GST." } } }] : []),
    ],
    subscription_data: { metadata: meta },
    metadata: meta,
    success_url: `${env.siteUrl}/account/store?session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.siteUrl}/account/store`,
  }, { idempotencyKey: `store-${st.id}-${plan}-${limit || 0}-${Math.floor(Date.now() / 600000)}` });
  return session.url ? { url: session.url } : { error: "Stripe didn't start the payment. Try again." };
}

/** Back from Stripe: records the first month if the session is paid and is this owner's. */
export async function confirmStore(sessionId: string, ownerId: string): Promise<boolean> {
  const stripe = getStripe();
  if (!stripe || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  const s = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
  if (!s || s.mode !== "subscription" || s.metadata?.kind !== "store" || s.metadata.owner_id !== ownerId || s.payment_status !== "paid") return false;
  const invId = idOf(s.invoice as string | { id: string } | null);
  if (!invId) return false;
  const inv = await stripe.invoices.retrieve(invId).catch(() => null);
  return inv ? recordStoreInvoice({ ...inv, subscription_details: { metadata: s.metadata } }) : false;
}

/** The owner cancels: no more months; the store stays up until the end of the one paid for. */
export async function cancelStore(ownerId: string): Promise<{ until?: string; error?: string }> {
  const db = supabaseAdmin();
  const { data: st } = await db.from("stores").select("id, paid_until").eq("owner_id", ownerId).maybeSingle();
  if (!st) return { error: "You don't have a store." };
  const { data: pv } = await db.from("store_private").select("stripe_subscription").eq("store_id", st.id).maybeSingle();
  const sub = pv?.stripe_subscription || null;
  let until = st.paid_until ? new Date(new Date(st.paid_until).getTime() - 3 * 86400000).toISOString() : new Date().toISOString();
  const stripe = getStripe();
  if (stripe && sub && !sub.startsWith("test_")) {
    const r = await stripe.subscriptions.update(sub, { cancel_at_period_end: true }).catch(() => null);
    if (!r) return { error: "We couldn't cancel it with Stripe. Try again, or call us." };
    const end = (r as unknown as { current_period_end?: number; items?: { data?: { current_period_end?: number }[] } });
    const t = end.current_period_end || end.items?.data?.[0]?.current_period_end;
    if (t) until = new Date(t * 1000).toISOString();
  }
  if (sub) await db.rpc("store_cancelled", { p_subscription: sub, p_until: until });
  return { until };
}

/** Stripe says the subscription has ended (cancelled, or the card kept failing). */
export async function storeSubscriptionEnded(raw: unknown): Promise<void> {
  const sub = raw as { id: string; current_period_end?: number; ended_at?: number | null };
  const t = sub.ended_at || sub.current_period_end;
  await supabaseAdmin().rpc("store_cancelled", { p_subscription: sub.id, p_until: t ? new Date(t * 1000).toISOString() : new Date().toISOString() });
}
