import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { marketplaceError } from "@/lib/marketplace";

// The buyer says they've paid the seller (migration 44): the seller is asked to check their account and confirm it.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`purchase:${user.id}`, 20, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  const { error } = await db.rpc("buyer_says_paid", { p_invoice: String(b.invoiceId || "") });
  if (error) return fail(marketplaceError(error.message.replace(/^.*?ERROR:\s*/, "")) || friendly(error.message));
  return json({ ok: true });
}
