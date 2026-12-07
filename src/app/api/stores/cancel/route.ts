import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { cancelStore } from "@/lib/storesServer";
import { revalidateTag } from "next/cache";

// The owner stops paying for their store (migration 49): it stays up until the end of the month paid for.
export async function POST() {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const r = await cancelStore(user.id);
  if (r.error) return fail(r.error);
  revalidateTag("stores"); revalidateTag("members");
  return json({ ok: true, until: r.until });
}
