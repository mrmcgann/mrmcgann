import { revalidateTag } from "next/cache";
import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { allow } from "@/lib/ratelimit";

// A store's sale price on its own asking-price listing (migration 67): POST { lotId, price, days } puts it on sale (or
// lower during a sale), { lotId, end: true } ends the sale. The database decides it all (seller_sale_price(),
// seller_sale_end()): the seller's own live listing, a store on show, the price held for 28 days first, up to 28 days.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { lotId?: unknown; price?: unknown; days?: unknown; end?: unknown };
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`sale-price:${user.id}`, 30, 3600))) return fail("Too many changes. Try again in a while.", 429);
  const lot = Number(b.lotId);
  if (!Number.isInteger(lot) || lot <= 0) return fail("Which listing?");
  const days = Number(b.days);
  const { data, error } = b.end === true
    ? await db.rpc("seller_sale_end", { p_lot: lot })
    : await db.rpc("seller_sale_price", { p_lot: lot, p_price: Number(b.price), p_days: Number.isInteger(days) && Math.abs(days) <= 2_147_483_647 ? days : null });
  if (error) return fail(friendly(error.message));
  revalidateTag(`lot-${lot}`); revalidateTag("lots");
  return json({ ok: true, sale: b.end === true ? null : data, ended: b.end === true ? data === true : undefined });
}
