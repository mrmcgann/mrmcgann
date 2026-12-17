import { adminApi, audit } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail } from "@/lib/api";
import { IMAGE_EXT, IMAGE_MIME, imageInfo, isSize, stripGif } from "@/lib/ads";
import { ACTION_WORDS, adImageProblem } from "@/lib/adminActions";
import { stripImageMetadata } from "@/lib/mediaPrivacy";

// Staff upload a banner image for one size (Admin → Ads). It must be exactly that size (or twice it, for sharper
// screens), a JPEG, PNG, WebP or GIF of 300 KB or less; everything but the picture is removed (camera details, places,
// comments), and it's stored in the public ad-banners bucket under a new name. The banner is saved separately
// (admin action 'ad-save'), with the path this returns.
export async function POST(req: Request) {
  const { s, error } = await adminApi();
  if (error) return error;
  const form = await req.formData().catch(() => null);
  const size = String(form?.get("size") || "");
  const file = form?.get("file");
  // the size it's for and how heavy it is first, then its shape (read from its bytes, never its name)
  const before = adImageProblem(size, file instanceof File ? file.size : null);
  if (before || !isSize(size) || !(file instanceof File)) return fail(before || ACTION_WORDS.imageChoose);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageInfo(bytes);
  const problem = adImageProblem(size, bytes.length, info);
  if (problem || !info) return fail(problem || ACTION_WORDS.imageKind);
  const clean = info.kind === "gif" ? stripGif(bytes) : stripImageMetadata(bytes)?.bytes ?? null;
  if (!clean) return fail(ACTION_WORDS.imageUnreadable);
  const path = `banners/${crypto.randomUUID()}.${IMAGE_EXT[info.kind]}`;
  const up = await supabaseAdmin().storage.from("ad-banners").upload(path, clean, { contentType: IMAGE_MIME[info.kind], upsert: false, cacheControl: "31536000" });
  if (up.error) return fail(ACTION_WORDS.imageNotStored);
  await audit(s.user?.id, "ad image", `ad-image:${path}`, { size, width: info.width, height: info.height, bytes: clean.length }, "ok");
  return json({ ok: true, path, width: info.width, height: info.height });
}
