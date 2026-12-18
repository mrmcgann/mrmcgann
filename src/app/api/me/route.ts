import { getSession, missingSteps } from "@/lib/auth";
import { json } from "@/lib/api";
import { env, has } from "@/lib/env";
import { payIdEnabled } from "@/lib/payid";
import { getFeesCached } from "@/lib/cache";
import { payMode } from "@/lib/fees";

export async function GET(req: Request) {
  const [{ supabase, user, profile }, fees] = await Promise.all([getSession(), getFeesCached()]);
  const withWatched = new URL(req.url).searchParams.get("watched") === "1";
  const watched = user && withWatched ? ((await supabase.from("watchlist").select("lot_id").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1000)).data || []).map((r: { lot_id: number }) => r.lot_id) : [];
  const res = json({
    user: user ? { id: user.id, email: user.email } : null,
    profile,
    missing: user ? missingSteps(profile) : [1, 2, 3, 4, 5],
    watched,
    config: { stripe: has.stripe && Boolean(env.stripePublishable),
      // the apps' card sheet takes Stripe's publishable key from here (public by design): a new key needs no new app
      stripeKey: has.stripe && env.stripePublishable ? env.stripePublishable : null,
      testMode: env.testMode, sms: has.twilioVerify, payId: payIdEnabled(), payMode: payMode(fees),
      // the hold on a winner's card, as the settings have it (sign-up shows it before the card is added)
      hold: { hold_amount: fees.hold_amount, hold_high: fees.hold_high, hold_high_from: fees.hold_high_from },
      bank: { name: env.bankName, bsb: env.bankBsb, account: env.bankAccount, payId: env.payId || null } },
  });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
