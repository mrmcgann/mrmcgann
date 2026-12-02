import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe } from "@/lib/stripe";
import { json, fail } from "@/lib/api";
import { getFeesCached } from "@/lib/cache";
import { payMode } from "@/lib/fees";

export async function POST(req: Request) {
  // No cards: bidders pay a refundable bidding deposit by PayID or bank transfer (Account → Bidding deposit).
  if (payMode(await getFeesCached()) === "deposit") return fail("We don't take cards. Bidding uses a refundable deposit paid by PayID or bank transfer.", 410);
  const { setupIntentId } = await req.json();
  const { user } = await getSession();
  const stripe = getStripe();
  if (!user || !stripe) return fail("Sign in first.", 401);
  const si = await stripe.setupIntents.retrieve(setupIntentId, { expand: ["payment_method"] });
  if (si.metadata?.user_id !== user.id || si.status !== "succeeded") return fail("We couldn't confirm that card. Please try again.");
  const pm = si.payment_method as { id: string; card?: { brand: string; last4: string; funding?: string; exp_month?: number; exp_year?: number } };
  // A hold needs money behind it: credit and debit cards only, never a prepaid card (they're the throwaway kind).
  if (pm.card?.funding === "prepaid") {
    await stripe.paymentMethods.detach(pm.id).catch(() => undefined);
    return fail("Prepaid cards can't be used. Add a credit or debit card in your name.");
  }
  await stripe.customers.update(si.customer as string, { invoice_settings: { default_payment_method: pm.id } });
  const brand = pm.card?.brand ? pm.card.brand[0].toUpperCase() + pm.card.brand.slice(1) : "Card";
  await supabaseAdmin().from("profiles").update({ payment_method_id: pm.id, card_brand: brand, card_last4: pm.card?.last4 || "",
    card_funding: pm.card?.funding || null, card_exp_month: pm.card?.exp_month ?? null, card_exp_year: pm.card?.exp_year ?? null,
    card_added_at: new Date().toISOString() }).eq("id", user.id);
  return json({ brand, last4: pm.card?.last4 });
}
