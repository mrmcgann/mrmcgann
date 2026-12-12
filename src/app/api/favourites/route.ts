import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { favouriteError } from "@/lib/reminders";

// Favourite sellers (migration 54). GET: the member's list, or with ?name= whether they've saved that seller (and
// whether it's themselves). POST { name, on }: save or forget a seller, by member name.
export async function GET(req: Request) {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const name = new URL(req.url).searchParams.get("name");
  const res = name !== null
    ? json({ state: (await db.rpc("favourite_seller_state", { p_name: name })).data ?? null })
    : json({ sellers: (await db.rpc("my_favourite_sellers")).data ?? [] });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export async function POST(req: Request) {
  const { name, on } = await req.json().catch(() => ({}));
  if (typeof name !== "string" || !name.trim() || typeof on !== "boolean") return fail("Which seller?", 400);
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to save sellers.", 401);
  const { data, error } = await db.rpc("favourite_seller", { p_name: name.trim().slice(0, 40), p_on: on });
  if (error) return fail(favouriteError(error.message), 400);
  return json({ ok: true, ...(data || {}) });
}
