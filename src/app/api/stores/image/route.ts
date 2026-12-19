import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { IMAGE_EXT, IMAGE_MIME, imageInfo } from "@/lib/ads";
import { stripImageMetadata } from "@/lib/mediaPrivacy";
import { STORE_SERVER_WORDS, promoSizeOk } from "@/lib/stores";

// A store's logo, banner or one of its promotional banners (migrations 49 and 66): a JPEG, PNG or WebP of 1 MB or less,
// the right size for its place, everything but the picture removed (camera details, places, comments), stored in the
// public store-images bucket under a new name. The store is saved separately (POST /api/stores) with the path this returns.
const LIMIT = 1024 * 1024;
export async function POST(req: Request) {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`store-image:${user.id}`, 30, 3600))) return fail("Too many uploads. Try again in a while.", 429);
  const form = await req.formData().catch(() => null);
  const kind = String(form?.get("kind") || "");
  const file = form?.get("file");
  if (!["logo", "banner", "promo"].includes(kind) || !(file instanceof File)) return fail("Choose an image.");
  if (file.size > LIMIT) return fail("The image must be 1 MB or less. Save it smaller, or as a JPEG or WebP.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageInfo(bytes);
  if (!info || info.kind === "gif") return fail("Use a JPEG, PNG or WebP image.");
  if (kind === "logo" && (info.width < 120 || info.height < 120)) return fail("The logo needs to be at least 120 × 120.");
  if (kind === "banner" && (info.width < 960 || info.width < info.height * 2)) return fail("The banner needs to be wide: at least 960 pixels across, and twice as wide as it is tall.");
  if (kind === "promo" && !promoSizeOk(info.width, info.height)) return fail(STORE_SERVER_WORDS.promoSize);
  const clean = stripImageMetadata(bytes)?.bytes ?? null;
  if (!clean) return fail("We couldn't read that image. Save it again and try again.");
  const path = `${user.id}/${kind}-${crypto.randomUUID()}.${IMAGE_EXT[info.kind]}`;
  const up = await supabaseAdmin().storage.from("store-images").upload(path, clean, { contentType: IMAGE_MIME[info.kind], upsert: false, cacheControl: "31536000" });
  if (up.error) return fail("Couldn't store the image. Please try again.");
  return json({ ok: true, path, width: info.width, height: info.height });
}
