import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { startListingFee, confirmListingFee } from "@/lib/listingFees";

// The seller pays their listing fee (migration 44): POST { lotId } starts it (Stripe's checkout page, or test mode),
// POST { sessionId } confirms it on the way back from Stripe.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`listing-fee:${user.id}`, 20, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  if (b.sessionId) return json({ ok: await confirmListingFee(String(b.sessionId), user.id) });
  const lotId = Number(b.lotId);
  if (!Number.isInteger(lotId) || lotId <= 0) return fail("Choose the listing to pay for.");
  const r = await startListingFee(lotId, user.id, user.email);
  if (r.error) return fail(r.error);
  return json(r);
}
