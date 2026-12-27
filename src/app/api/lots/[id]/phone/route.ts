import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { phoneShown, phoneTel } from "@/lib/buyWords";

// An asking-price listing's seller's number (migration 64), the reference site's way: only to a signed-in member, only if
// the seller chose to show it, and never in the listing itself (so it's never cached or crawled). The database checks
// the listing and limits how many numbers a member looks up.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to see the phone number.", 401);
  const lotId = Number(id);
  if (!Number.isSafeInteger(lotId) || lotId <= 0) return fail("Which listing?");
  const { data, error } = await db.rpc("lot_phone", { p_lot: lotId });
  if (error) return fail(friendly(error.message), /phone_limit/.test(error.message) ? 429 : 400);
  const raw = String((data as { phone?: string } | null)?.phone || "");
  return json({ phone: phoneShown(raw), tel: phoneTel(raw) });
}
