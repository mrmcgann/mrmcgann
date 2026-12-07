import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { confirmStore, startStore } from "@/lib/storesServer";
import { revalidateTag } from "next/cache";

// Paying for the store by the month (migration 49): POST {} starts it (Stripe's checkout page, or test mode),
// POST { sessionId } confirms it on the way back from Stripe.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`store-pay:${user.id}`, 20, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  if (b.sessionId) { const ok = await confirmStore(String(b.sessionId), user.id); revalidateTag("stores"); return json({ ok }); }
  const r = await startStore(user.id, user.email);
  if (r.error) return fail(r.error);
  revalidateTag("stores"); revalidateTag("members");
  return json(r);
}
