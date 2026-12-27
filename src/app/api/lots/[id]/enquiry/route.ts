import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { kickOutbox } from "@/lib/notify";

// "Email the seller" on an asking-price listing (migration 64), the reference site's way: the database sends the seller
// the message with the member's name and email address, and the seller replies to them direct. POST { message, kind?,
// viewing?: { day, time }, trade?: { year, make, model, km, rego }, phone?, copy? }: since migration 79 a viewing
// request or a trade-in to a business, the member's mobile if they choose, and a copy to them. { ok, watched, replied }.
const part = (o: unknown, key: string, max: number) => {
  const v = (o as Record<string, unknown> | null)?.[key];
  return typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : null;
};

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { message, kind, viewing, trade, phone, copy } = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to email the seller.", 401);
  const lotId = Number(id);
  if (!Number.isSafeInteger(lotId) || lotId <= 0) return fail("Which listing?");
  const isObject = (o: unknown) => !!o && typeof o === "object" && !Array.isArray(o);
  const { data, error } = await db.rpc("send_enquiry", {
    p_lot: lotId, p_message: String(message || "").slice(0, 4000), p_kind: typeof kind === "string" && kind && kind.length <= 20 ? kind : "general",
    p_viewing: isObject(viewing) ? { day: part(viewing, "day", 10), time: part(viewing, "time", 5) } : null,
    p_trade: isObject(trade) ? { year: part(trade, "year", 10), make: part(trade, "make", 100), model: part(trade, "model", 100), km: part(trade, "km", 20), rego: part(trade, "rego", 20) } : null,
    p_phone: !!phone, p_copy: !!copy,
  });
  if (error) return fail(friendly(error.message), /enquiry_limit/.test(error.message) ? 429 : 400);
  kickOutbox();
  return json(data ?? { ok: true });
}
