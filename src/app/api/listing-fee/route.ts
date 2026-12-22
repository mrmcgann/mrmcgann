import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { startListingFee, confirmListingFee } from "@/lib/listingFees";
import { publishListing } from "@/lib/publish";
import { friendly } from "@/lib/api";
import { kickOutbox } from "@/lib/notify";
import { cleanPlan, optionsProblem } from "@/lib/listingPlans";
import { planPickerProps } from "@/lib/listingPlanProps";
import { bandPrices } from "@/lib/listingPlans";
import { getSettingsCached } from "@/lib/cache";

// The seller chooses and pays for their listing (migrations 44 and 47).
// POST { lotId, plan: { package, extras }, options?: { run_days, end_hour, subtitle } } sets how long it runs and when
// it closes (before it goes live), then starts paying what's due (Stripe's checkout page, or nothing due, or test mode).
// POST { sessionId } confirms it on the way back from Stripe.
// With { method: "balance" } the fee comes off the seller's Tyrebiter balance (migration 50), and a draft goes live at once.
// POST { lotId, publish: true } puts a paid draft live (when it couldn't go live straight after paying).
// GET ?lotId= the seller's own listing: what the plan picker needs (its band, what it has, what's been paid, how long it
// runs), for the app.
export async function GET(req: Request) {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const lotId = Number(new URL(req.url).searchParams.get("lotId"));
  if (!Number.isInteger(lotId) || lotId <= 0) return fail("Which listing?");
  // row level security: a seller reads their own listings (lots_seller_read), drafts included
  const { data: lot } = await db.from("lots").select("id, seller_id").eq("id", lotId).maybeSingle();
  if (!lot || lot.seller_id !== user.id) return fail("We couldn't find that listing in your account.", 404);
  const [{ data: me }, settings] = await Promise.all([db.rpc("me"), getSettingsCached()]);
  const props = await planPickerProps(lotId, settings.selling, me as { balance?: number; authenticated?: boolean } | null);
  if (!props) return fail("We couldn't work out the price. Try again.");
  // its own prices, for the apps' plan picker (the website works them out from `prices`)
  const res = json({ ...props, ...bandPrices(props.band, props.prices) });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`listing-fee:${user.id}`, 30, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  if (b.sessionId) {
    const ok = await confirmListingFee(String(b.sessionId), user.id);
    const lot = Number(b.lotId);
    const live = ok && Number.isInteger(lot) && lot > 0 ? await publishListing(lot, user.id) : null;
    return json({ ok, live: live?.ok ?? false, liveError: live?.error });
  }
  const lotId = Number(b.lotId);
  if (!Number.isInteger(lotId) || lotId <= 0) return fail("Choose the listing to pay for.");
  if (b.publish === true) {
    const live = await publishListing(lotId, user.id);
    return live.ok ? json({ ok: true, live: true }) : fail(live.error || "It couldn't go live.");
  }
  if (b.options && typeof b.options === "object") {
    const o = b.options as { run_days?: unknown; end_hour?: unknown; subtitle?: unknown };
    const problem = optionsProblem(o);
    if (problem) return fail(problem);
    const days = o.run_days == null || o.run_days === "" ? null : Number(o.run_days);
    const hour = o.end_hour == null || o.end_hour === "" ? null : Number(o.end_hour);
    const { error } = await db.rpc("seller_listing_options", { p_lot: lotId, p_days: days, p_hour: hour, p_subtitle: o.subtitle == null ? null : String(o.subtitle) });
    if (error) {
      if (/already_listed/.test(error.message)) return fail("It's live now, so how long it runs stays as it is.");
      if (/no_contact_details|subtitle_long|listing_words|bad_days|bad_hour/.test(error.message)) {
        const m = error.message.split(":").slice(1).join(":").trim();
        return fail(m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : "Check what you chose.");
      }
      return fail("We couldn't find that listing in your account.", 404);
    }
  }
  if (b.method === "balance") {
    const { error } = await db.rpc("pay_listing_from_balance", { p_lot: lotId, p_plan: cleanPlan(b.plan) });
    if (error) return fail(friendly(error.message));
    kickOutbox();
    const live = await publishListing(lotId, user.id);
    return json({ paid: true, live: live.ok, liveError: live.error });
  }
  const r = await startListingFee(lotId, user.id, cleanPlan(b.plan), user.email);
  if (r.error) return fail(r.error);
  if (r.paid) {
    const live = await publishListing(lotId, user.id);
    return json({ ...r, live: live.ok, liveError: live.error });
  }
  return json(r);
}
