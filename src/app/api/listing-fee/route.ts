import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { startListingFee, confirmListingFee } from "@/lib/listingFees";
import { cleanPlan, optionsProblem } from "@/lib/listingPlans";

// The seller chooses and pays for their listing (migrations 44 and 47).
// POST { lotId, plan: { package, extras }, options?: { run_days, end_hour, subtitle } } sets how long it runs and when
// it closes (before it goes live), then starts paying what's due (Stripe's checkout page, or nothing due, or test mode).
// POST { sessionId } confirms it on the way back from Stripe.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`listing-fee:${user.id}`, 30, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  if (b.sessionId) return json({ ok: await confirmListingFee(String(b.sessionId), user.id) });
  const lotId = Number(b.lotId);
  if (!Number.isInteger(lotId) || lotId <= 0) return fail("Choose the listing to pay for.");
  if (b.options && typeof b.options === "object") {
    const o = b.options as { run_days?: unknown; end_hour?: unknown; subtitle?: unknown };
    const problem = optionsProblem(o);
    if (problem) return fail(problem);
    const days = o.run_days == null || o.run_days === "" ? null : Number(o.run_days);
    const hour = o.end_hour == null || o.end_hour === "" ? null : Number(o.end_hour);
    const { error } = await db.rpc("seller_listing_options", { p_lot: lotId, p_days: days, p_hour: hour, p_subtitle: o.subtitle == null ? null : String(o.subtitle) });
    if (error) {
      if (/already_listed/.test(error.message)) return fail("It's live now, so how long it runs stays as it is.");
      if (/no_contact_details|subtitle_long|bad_days|bad_hour/.test(error.message)) {
        const m = error.message.split(":").slice(1).join(":").trim();
        return fail(m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}.` : "Check what you chose.");
      }
      return fail("We couldn't find that listing in your account.", 404);
    }
  }
  const r = await startListingFee(lotId, user.id, cleanPlan(b.plan), user.email);
  if (r.error) return fail(r.error);
  return json(r);
}
