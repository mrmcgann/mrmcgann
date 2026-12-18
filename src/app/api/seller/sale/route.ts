import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { marketplaceError } from "@/lib/marketplace";

// The seller's side of a sale on the marketplace (migration 44): the money is in their account, the sale fell
// through, they list it again, or (migration 64) they take it down. The database checks it's their vehicle (auth.uid()).
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`seller-sale:${user.id}`, 30, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  const say = (m: string) => fail(marketplaceError(m.replace(/^.*?ERROR:\s*/, "")) || friendly(m));
  if (b.action === "confirm_paid") {
    const { error } = await db.rpc("seller_confirm_paid", { p_invoice: String(b.invoiceId || "") });
    return error ? say(error.message) : json({ ok: true });
  }
  if (b.action === "report") {
    const { data, error } = await db.rpc("seller_report_failed_sale", { p_invoice: String(b.invoiceId || ""), p_reason: String(b.reason || ""), p_note: String(b.note || "").slice(0, 1000) });
    return error ? say(error.message) : json({ ok: true, id: data });
  }
  // the seller takes their listing down (migration 64): an asking price any time, an auction before its first bid
  if (b.action === "end") {
    const { error } = await db.rpc("seller_end_listing", { p_lot: Number(b.lotId), p_reason: String(b.reason || "") });
    return error ? say(error.message) : json({ ok: true });
  }
  if (b.action === "relist") {
    const { data, error } = await db.rpc("seller_relist", { p_lot: Number(b.lotId) });
    return error ? say(error.message) : json({ ok: true, lotId: data });
  }
  return fail("Choose what to do.");
}
