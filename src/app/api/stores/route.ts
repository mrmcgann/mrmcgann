import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { storeError, storeProblem, type StoreForm } from "@/lib/stores";
import { revalidateTag } from "next/cache";

// A business sets up or changes its store page (migration 49): POST the store's details. The first save asks our team to
// approve it (migration 66).
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as StoreForm;
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`store:${user.id}`, 30, 3600))) return fail("Too many changes. Try again in a while.", 429);
  const problem = storeProblem(b);
  if (problem) return fail(problem);
  const clean: StoreForm = {
    slug: String(b.slug).trim().toLowerCase(), name: String(b.name).trim(), tagline: b.tagline ?? null, about: b.about ?? null, colour: b.colour ?? null,
    phone: b.phone ?? null, website: b.website ?? null, suburb: b.suburb ?? null, state: b.state ?? null,
    dealer_licence: b.dealer_licence ?? null, dealer_licence_state: b.dealer_licence_state ?? null,
  };
  // the store's own pages and banners, when they come as lists (store_save() keeps them as they are otherwise, and takes
  // only banners from the owner's own uploads)
  if (Array.isArray(b.pages)) clean.pages = b.pages;
  if (Array.isArray(b.promos)) clean.promos = b.promos;
  // the monthly stats email (migration 67), when it's said
  if (typeof b.stats_email === "boolean") clean.stats_email = b.stats_email;
  // pictures only from our own upload (the path it gave back), or none
  for (const k of ["logo_path", "banner_path"] as const) {
    const v = b[k];
    if (v === null || v === "") clean[k] = "";
    else if (typeof v === "string" && new RegExp(`^${user.id}/(logo|banner)-[0-9a-f-]{36}\\.(jpg|png|webp)$`).test(v)) clean[k] = v;
  }
  const { data, error } = await db.rpc("store_save", { p: clean });
  if (error) return fail(storeError(error.message));
  revalidateTag("stores"); revalidateTag("members");
  return json({ ok: true, id: data });
}
