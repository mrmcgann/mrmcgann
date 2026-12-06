import { adminApi, audit } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail } from "@/lib/api";
import { AD_IMAGE_MAX, AD_SIZES, IMAGE_EXT, IMAGE_MIME, fitsSize, imageInfo, isSize, sizeText, stripGif } from "@/lib/ads";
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
  if (!isSize(size) || !(file instanceof File)) return fail("Choose an image.");
  if (file.size > AD_IMAGE_MAX) return fail(`The image must be 300 KB or less (this one is ${Math.ceil(file.size / 1024)} KB). Save it smaller, or as a JPEG or WebP.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageInfo(bytes);
  if (!info) return fail("Use a JPEG, PNG, WebP or GIF image.");
  const want = AD_SIZES[size];
  if (!fitsSize(size, info.width, info.height)) return fail(`That image is ${info.width} × ${info.height}. This one needs exactly ${sizeText(size)} (or ${want.w * 2} × ${want.h * 2} for sharper screens).`);
  const clean = info.kind === "gif" ? stripGif(bytes) : stripImageMetadata(bytes)?.bytes ?? null;
  if (!clean) return fail("We couldn't read that image. Save it again as a JPEG, PNG, WebP or GIF and try again.");
  const path = `banners/${crypto.randomUUID()}.${IMAGE_EXT[info.kind]}`;
  const up = await supabaseAdmin().storage.from("ad-banners").upload(path, clean, { contentType: IMAGE_MIME[info.kind], upsert: false, cacheControl: "31536000" });
  if (up.error) return fail("Couldn't store the image. Please try again.");
  await audit(s.user?.id, "ad image", `ad-image:${path}`, { size, width: info.width, height: info.height, bytes: clean.length }, "ok");
  return json({ ok: true, path, width: info.width, height: info.height });
}
