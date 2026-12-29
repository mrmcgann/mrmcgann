// Photos at the size they're shown, the way the reference site's are served: Fastly's Image Optimizer (infra/fastly.tf) makes a
// listing's photo or a store's picture at the width a page, an app or an email asks for, and keeps each one at the edge,
// so a phone never downloads a 2,400-pixel photo for a 300-pixel card. Only our own media route is resized
// (/media/lot-photos/…, /media/store-images/… and an article's /media/articles/…; never a 360° spin's pictures or the inside, which are drawn at their own
// size, nor an advert, which is shown as it was made), only a JPEG, PNG or WebP, and only at one of these widths: the
// edge drops any other and serves the photo as it is. Anything else (a photo in development, an outside address) is used
// as it is.
// Shared by the website, the email cards and both apps (through api/tools/export-shared.mjs); infra/fastly.tf keeps the
// same widths and paths (tests/unit/photosizes.test.mjs holds the two together).
// Plain TypeScript with no imports, so tests can run it directly.

/** The widths a photo can be asked for, in pixels: the smallest that covers what's shown is asked for. */
export const PHOTO_WIDTHS = [160, 320, 480, 640, 960, 1280, 1920] as const;

/** What the edge resizes: a listing photo, a store's picture or an article's on our media route, by its own address (no query). */
export const PHOTO_RESIZABLE = /^(?:https?:\/\/[^/?#\s]+)?\/media\/(?:lot-photos|store-images|articles)\/(?!(?:spins|insides)\/)[^?#\s]+\.(?:jpe?g|png|webp)$/i;

/** Whether this photo's address can be asked for at a width. */
export const resizablePhoto = (url: string | null | undefined): url is string => typeof url === "string" && PHOTO_RESIZABLE.test(url);

/** The width to ask for, for a space this many pixels wide: the smallest step that covers it, else the largest. */
export function photoWidth(pixels: number): number {
  const px = Number.isFinite(pixels) ? Math.ceil(pixels) : 0;
  return PHOTO_WIDTHS.find((w) => w >= px) ?? PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1];
}

/** How wide a photo must be to fill a space this wide and tall (in pixels), cropped to fill it: listing photos are
 *  mostly 4:3, so a space taller than that needs a wider photo than the space (an unknown side counts as nothing). */
export function photoPixels(width: number, height: number): number {
  const w = Number.isFinite(width) && width > 0 ? width : 0;
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  return Math.ceil(Math.max(w, (h * 4) / 3));
}

/** A photo's address at the width that covers this many pixels (photoWidth()), or the address as it is when it can't be
 *  resized or there's no space to fill. */
export function sizedPhoto(url: string, pixels: number): string;
export function sizedPhoto(url: string | null | undefined, pixels: number): string | null;
export function sizedPhoto(url: string | null | undefined, pixels: number): string | null {
  if (!url) return null;
  if (!resizablePhoto(url) || !(pixels > 0)) return url;
  return `${url}?width=${photoWidth(pixels)}`;
}

/** A photo's srcset: each width it can be had at, for the browser to pick from by the space it's shown in (sizes), or
 *  null when it can't be resized. */
export function photoSrcset(url: string | null | undefined): string | null {
  if (!resizablePhoto(url)) return null;
  return PHOTO_WIDTHS.map((w) => `${url}?width=${w} ${w}w`).join(", ");
}
