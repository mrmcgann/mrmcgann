import { revalidateTag } from "next/cache";
import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail } from "@/lib/api";
import { photoUrl } from "@/lib/photos";
import { allow } from "@/lib/ratelimit";
import { stripImageMetadata } from "@/lib/mediaPrivacy";

// The seller's photos for their own listing (migration 52). The browser redraws each photo before it's sent (which drops
// its location and camera details); here the bytes are checked again, stripped of anything left, and stored.
// POST (form data: lotId, file): adds one. DELETE { lotId, id }: removes one. PUT { lotId, order: [ids] }: reorders.
const MAX_BYTES = 8 * 1024 * 1024;

async function ownedLot(lotId: number, userId: string) {
  const { data } = await supabaseAdmin().from("lots").select("id, seller_id, status").eq("id", lotId).maybeSingle();
  return data && data.seller_id === userId && ["draft", "live", "scheduled"].includes(data.status) ? data : null;
}

export async function POST(req: Request) {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`listing-photo:${user.id}`, 200, 3600))) return fail("Too many photos in an hour. Try again soon.", 429);
  const form = await req.formData().catch(() => null);
  const lotId = Number(form?.get("lotId"));
  const file = form?.get("file");
  if (!form || !Number.isInteger(lotId) || !(file instanceof Blob)) return fail("Choose a photo.");
  if (!(await ownedLot(lotId, user.id))) return fail("We couldn't find that listing in your account.", 404);
  if (file.size > MAX_BYTES) return fail("That photo is too big. Try a smaller one.");
  const raw = new Uint8Array(await file.arrayBuffer());
  const clean = stripImageMetadata(raw);
  if (!clean) return fail("Photos must be JPEG, PNG or WebP.");
  const admin = supabaseAdmin();
  const { count } = await admin.from("lot_photos").select("id", { count: "exact", head: true }).eq("lot_id", lotId);
  const type = clean.kind === "png" ? "image/png" : clean.kind === "webp" ? "image/webp" : "image/jpeg";
  const ext = clean.kind === "png" ? "png" : clean.kind === "webp" ? "webp" : "jpg";
  const path = `${lotId}/${crypto.randomUUID()}.${ext}`;
  const up = await admin.storage.from("lot-photos").upload(path, clean.bytes, { contentType: type });
  if (up.error) return fail("We couldn't store that photo. Try again.");
  const { data, error } = await admin.from("lot_photos").insert({ lot_id: lotId, path, sort: count || 0 }).select("id, path, sort").single();
  if (error) {
    await admin.storage.from("lot-photos").remove([path]);
    return fail(error.message.includes("media_limit") ? error.message.split("media_limit:")[1]?.split("\n")[0] || "That's as many photos as this listing can have." : "We couldn't add that photo.");
  }
  revalidateTag(`lot-${lotId}`);
  // with its address, for the apps
  return json({ ok: true, photo: { ...data, url: photoUrl(String(data.path)) } });
}

export async function DELETE(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const lotId = Number(b.lotId);
  if (!(await ownedLot(lotId, user.id))) return fail("We couldn't find that listing in your account.", 404);
  const admin = supabaseAdmin();
  const { data: ph } = await admin.from("lot_photos").select("id, path").eq("id", String(b.id || "")).eq("lot_id", lotId).maybeSingle();
  if (!ph) return fail("That photo has gone already.");
  await admin.from("lot_photos").delete().eq("id", ph.id);
  await admin.storage.from("lot-photos").remove([String(ph.path)]);
  revalidateTag(`lot-${lotId}`);
  return json({ ok: true });
}

export async function PUT(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const lotId = Number(b.lotId);
  if (!(await ownedLot(lotId, user.id))) return fail("We couldn't find that listing in your account.", 404);
  const order = (Array.isArray(b.order) ? b.order : []).map(String).slice(0, 30);
  const admin = supabaseAdmin();
  await Promise.all(order.map((id: string, n: number) => admin.from("lot_photos").update({ sort: n }).eq("id", id).eq("lot_id", lotId)));
  revalidateTag(`lot-${lotId}`);
  return json({ ok: true });
}
