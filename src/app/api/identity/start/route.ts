import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getStripe } from "@/lib/stripe";
import { json, fail } from "@/lib/api";
import { env } from "@/lib/env";
import { allow } from "@/lib/ratelimit";

// ID check via Stripe Identity: a live photo of the bidder's own driver licence or passport, with the name and date of
// birth checked against their details. That's the evidence of identity the auctioneer must see before registering a
// bidder (MDCA Regulation 2014 (Qld) s 28(4)(b), whose example is a photo driver licence). No selfie: like Truck Dealers
// Australia's sign-up, it's as light as the law allows (register sections 2 and 21).
export async function POST(req: Request) {
  const { returnTo } = await req.json().catch(() => ({}));
  const back = typeof returnTo === "string" && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/join?step=5&identity=return";
  const { user, profile } = await getSession();
  if (!user || !profile) return fail("Sign in first.", 401);
  if (!profile.details_done) return fail("Add your details first.");
  // each ID check costs money and a flood of them is a sign of someone testing stolen documents
  if (!(await allow(`identity:${user.id}`, 6, 86400))) return fail("Too many ID checks today. Try again tomorrow, or call us.", 429);
  const admin = supabaseAdmin();
  const stripe = getStripe();
  if (!stripe) {
    if (!env.testMode) return fail("ID checks aren't set up yet.");
    await admin.from("profiles").update({ id_status: "verified" }).eq("id", user.id);
    return json({ test: true });
  }
  const s = await stripe.identity.verificationSessions.create({
    type: "document",
    options: { document: { allowed_types: ["driving_license", "passport"], require_matching_selfie: false, require_live_capture: true } },
    provided_details: { email: user.email || undefined },
    metadata: { user_id: user.id },
    return_url: `${env.siteUrl}${back}`,
  });
  await admin.from("profiles").update({ id_status: "pending", id_session_id: s.id }).eq("id", user.id);
  return json({ url: s.url });
}
