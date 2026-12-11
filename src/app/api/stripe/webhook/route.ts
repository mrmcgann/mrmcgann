import { getStripe } from "@/lib/stripe";
import { syncIdentity } from "@/lib/identity";
import { markInvoicePaid } from "@/lib/charges";
import { recordListingFee, planFromMeta } from "@/lib/listingFees";
import { recordStoreInvoice, storeSubscriptionEnded } from "@/lib/storesServer";
import { recordTopup } from "@/lib/balanceServer";
import { kickOutbox } from "@/lib/notify";
import { env } from "@/lib/env";
import { mark } from "@/lib/health";

export async function POST(req: Request) {
  const stripe = getStripe();
  if (!stripe || !env.stripeWebhookSecret) return new Response("Not configured", { status: 400 });
  const body = await req.text();
  let event;
  try {
    event = stripe.webhooks.constructEvent(body, req.headers.get("stripe-signature") || "", env.stripeWebhookSecret);
  } catch {
    // Anyone can post here, so one bad signature isn't an error. Site health warns if Stripe's own messages keep
    // being turned away (usually STRIPE_WEBHOOK_SECRET isn't the endpoint's signing secret).
    await mark("stripe_webhook_bad");
    return new Response("Bad signature", { status: 400 });
  }
  await mark("stripe_webhook", { type: event.type });
  switch (event.type) {
    // a store's month (migration 49): recorded once, whichever of these comes first
    case "invoice.paid":
      await recordStoreInvoice(event.data.object);
      break;
    case "customer.subscription.deleted":
      if ((event.data.object as { metadata?: Record<string, string> }).metadata?.kind === "store") await storeSubscriptionEnded(event.data.object);
      break;
    case "identity.verification_session.verified":
    case "identity.verification_session.requires_input":
    case "identity.verification_session.canceled":
      await syncIdentity((event.data.object as { id: string }).id);
      break;
    case "payment_intent.succeeded": {
      // Any successful payment for an invoice (the automatic charge, a pay-now, or one that was "processing").
      const pi = event.data.object as { id: string; metadata: Record<string, string> };
      if (pi.metadata?.invoice_id && pi.metadata.kind !== "cancel_fee") await markInvoicePaid(pi.metadata.invoice_id, pi.id);
      // a seller's listing fee (migration 44): recorded once, whether this or their return from Stripe comes first
      if (pi.metadata?.kind === "listing_fee" && pi.metadata.lot_id && pi.metadata.seller_id) {
        const amount = (event.data.object as { amount_received?: number }).amount_received || 0;
        await recordListingFee(Number(pi.metadata.lot_id), pi.metadata.seller_id, amount / 100, pi.id, planFromMeta(pi.metadata.plan));
      }
      // a top-up to the Tyrebiter balance (migration 50): recorded once, whether this or the member's return comes first
      if (pi.metadata?.kind === "topup" && pi.metadata.topup_id) {
        const amount = (event.data.object as { amount_received?: number }).amount_received || 0;
        await recordTopup(Number(pi.metadata.topup_id), pi.id, amount / 100);
        kickOutbox();
      }
      break;
    }
  }
  return new Response("ok");
}
