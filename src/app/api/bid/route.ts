import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, failBid } from "@/lib/api";
import { kickOutbox } from "@/lib/notify";

// One database call per bid: the engine checks, bids, extends the clock, queues the
// outbid alert and broadcasts the new price to everyone watching, atomically. `max` is the most they'd pay, unless `auto`
// is false: then it's a plain bid and all of it goes in (migration 154).
export async function POST(req: Request) {
  const { lotId, max, auto } = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to bid.", 401);
  const amount = Math.round(Number(max));
  if (!Number.isFinite(amount) || amount <= 0) return fail("Enter a whole-dollar amount.");
  const { data, error } = await db.rpc("place_bid", { p_lot: Number(lotId), p_max: amount, p_auto: auto !== false });
  if (error) return failBid(error.message);
  const r = data as { outbid_user: string | null };
  if (r.outbid_user && r.outbid_user !== user.id) kickOutbox();
  return json(data);
}

// Withdraw a bid before the hammer falls (an early bid while the vehicle waits its turn, or a bid while it's up in the
// live auction). The engine works the price out again as if this bidder had never bid.
export async function DELETE(req: Request) {
  const { lotId } = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to continue.", 401);
  const { data, error } = await db.rpc("withdraw_bid", { p_lot: Number(lotId) });
  if (error) return failBid(error.message);
  kickOutbox();
  return json({ ok: true, ...(data as Record<string, unknown>) });
}
