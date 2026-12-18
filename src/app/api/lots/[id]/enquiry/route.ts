import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { kickOutbox } from "@/lib/notify";

// "Email the seller" on an asking-price listing (migration 64), the Trade Me Motors way: the database sends the seller
// the message with the member's name and email address, and the seller replies to them direct. POST { message }.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { message } = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to email the seller.", 401);
  const lotId = Number(id);
  if (!Number.isSafeInteger(lotId) || lotId <= 0) return fail("Which listing?");
  const { error } = await db.rpc("send_enquiry", { p_lot: lotId, p_message: String(message ?? "").slice(0, 4000) });
  if (error) return fail(friendly(error.message), /enquiry_limit/.test(error.message) ? 429 : 400);
  kickOutbox();
  return json({ ok: true });
}
