import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { optionsProblem } from "@/lib/listingPlans";

// The seller's own choices with nothing to pay (migration 47): how long it runs and when it closes (before it goes
// live), and the subtitle (any time). POST { lotId, run_days?, end_hour?, subtitle? }.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`listing-options:${user.id}`, 60, 3600))) return fail("Too many changes. Try again in a while.", 429);
  const lotId = Number(b.lotId);
  if (!Number.isInteger(lotId) || lotId <= 0) return fail("Choose the listing.");
  const problem = optionsProblem(b);
  if (problem) return fail(problem);
  const days = b.run_days == null || b.run_days === "" ? null : Number(b.run_days);
  const hour = b.end_hour == null || b.end_hour === "" ? null : Number(b.end_hour);
  const { error } = await db.rpc("seller_listing_options", { p_lot: lotId, p_days: days, p_hour: hour, p_subtitle: b.subtitle == null ? null : String(b.subtitle) });
  if (error) {
    if (/already_listed/.test(error.message)) return fail("It's live now, so how long it runs stays as it is.");
    if (/no_contact_details/.test(error.message)) return fail("A subtitle can't include a phone number, email or website. Buyers contact you through Tyrebiter.");
    return fail("We couldn't find that listing in your account.", 404);
  }
  return json({ ok: true });
}
