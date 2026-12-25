import { Injectable } from '@angular/core';
import { SPIN_LIMITS } from '@/lib/spins';
import { BLUR_LIMITS, blurPicks, sharpArea, spinBoxes, vehicleBox, type Box, type Found } from '@/lib/spinBlur';

/**
 * Blurring a 360° spin's background on the dealer's device (migration 144; register section 93): the spin's own
 * pictures (the maker's, or fetched from the site), small copies of some of them for Google Cloud Vision to find what's
 * listed in (through the API: findAsk), every picture's box worked out from what's found (src/lib/spinBlur.ts), then each
 * picture drawn again with everything outside its sharp area blurred, the edge soft, as a JPEG of the same size. One
 * picture is decoded at a time, so a phone never holds the whole spin. Browser only.
 */

/** Why it couldn't be blurred (the page says it in BLUR_PAGE's words). */
export class SpinBlurError extends Error {
  constructor(readonly why: 'unreadable' | 'notFound') { super(why); }
}

/** A spin's pictures, as the blur takes them: the maker's own, or their addresses on the site. */
export type BlurSource = Blob | string;

const jpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) =>
  canvas.toBlob((b) => (b ? resolve(b) : reject(new SpinBlurError('unreadable'))), 'image/jpeg', quality));

const context = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new SpinBlurError('unreadable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
};

/** Each picture as a JPEG in hand: the maker's as they are, the site's fetched (its own, so the page may read them). */
export async function pictureFiles(sources: BlurSource[], progress: (done: number) => void): Promise<Blob[]> {
  const out: Blob[] = [];
  try {
    for (const s of sources) {
      if (typeof s === 'string') {
        const res = await fetch(s, { mode: 'cors', credentials: 'omit' });
        if (!res.ok) throw new SpinBlurError('unreadable');
        out.push(await res.blob());
      } else {
        out.push(s);
      }
      progress(out.length);
    }
  } catch {
    throw new SpinBlurError('unreadable');
  }
  return out;
}

const bitmap = async (file: Blob): Promise<ImageBitmap> => {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new SpinBlurError('unreadable');
  }
};

/** The small copies sent to find what's listed (blurPicks()): each at most BLUR_LIMITS.side on its longer side. */
export async function smallCopies(files: Blob[]): Promise<{ picks: number[]; copies: Blob[] }> {
  const picks = blurPicks(files.length);
  const canvas = document.createElement('canvas');
  const copies: Blob[] = [];
  for (const k of picks) {
    const pic = await bitmap(files[k]);
    const scale = Math.min(1, BLUR_LIMITS.side / Math.max(pic.width, pic.height));
    canvas.width = Math.max(1, Math.round(pic.width * scale));
    canvas.height = Math.max(1, Math.round(pic.height * scale));
    context(canvas).drawImage(pic, 0, 0, canvas.width, canvas.height);
    pic.close();
    let copy = await jpeg(canvas, BLUR_LIMITS.quality);
    if (copy.size > BLUR_LIMITS.pictureBytes) copy = await jpeg(canvas, 0.5);
    copies.push(copy);
  }
  return { picks, copies };
}

/** Every picture's box round what's listed, from what was found in the small copies (found[i] is picks[i]'s); a
 *  SpinBlurError("notFound") when it wasn't found in enough of them. */
export function boxesOf(found: Found[][], picks: number[], frames: number): Box[] {
  const boxes = spinBoxes(picks.map((_, i) => vehicleBox(Array.isArray(found[i]) ? found[i] : [])), picks, frames);
  if (!boxes) throw new SpinBlurError('notFound');
  return boxes;
}

/** The canvases one picture is drawn on, made once for the whole spin. */
export interface BlurCanvases { out: HTMLCanvasElement; a: HTMLCanvasElement; b: HTMLCanvasElement; layer: HTMLCanvasElement }

export function blurCanvases(width: number, height: number): BlurCanvases {
  const make = () => Object.assign(document.createElement('canvas'), { width, height });
  return { out: make(), a: make(), b: make(), layer: make() };
}

/** One picture drawn with everything outside its sharp area blurred: the background made small and drawn big again in
 *  halving steps (smooth on every browser), then the picture itself over it inside the sharp area, its edge soft. */
export function drawBlurred(pic: CanvasImageSource, box: Box, c: BlurCanvases): void {
  const W = c.out.width, H = c.out.height;
  // the background, blurred
  let w = Math.max(8, Math.round(W * BLUR_LIMITS.blur)), h = Math.max(4, Math.round((H * w) / W));
  let from = c.a, to = c.b;
  from.width = W; from.height = H;
  to.width = W; to.height = H;
  let fx = context(from);
  fx.clearRect(0, 0, W, H);
  fx.drawImage(pic, 0, 0, w, h);
  while (w < W || h < H) {
    const nw = Math.min(W, w * 2), nh = Math.min(H, h * 2);
    const tx = context(to);
    tx.clearRect(0, 0, W, H);
    tx.drawImage(from, 0, 0, w, h, 0, 0, nw, nh);
    [from, to] = [to, from];
    w = nw; h = nh;
  }
  fx = context(c.out);
  fx.drawImage(from, 0, 0, W, H, 0, 0, W, H);
  // the picture itself, inside the sharp area, its edge soft: the area's shadow, blurred, cut out of the picture
  const s = sharpArea(box);
  const soft = Math.max(2, W * BLUR_LIMITS.soft);
  const lx = context(c.layer);
  lx.save();
  lx.globalCompositeOperation = 'source-over';
  lx.clearRect(0, 0, W, H);
  lx.shadowColor = '#000000';
  lx.shadowBlur = soft;
  lx.shadowOffsetX = W * 2;
  lx.fillStyle = '#000000';
  // inset by half the softness, so the edge fades inside the area's own room
  lx.fillRect(s.x * W + soft / 2 - W * 2, s.y * H + soft / 2, Math.max(1, s.w * W - soft), Math.max(1, s.h * H - soft));
  lx.restore();
  lx.save();
  lx.globalCompositeOperation = 'source-in';
  lx.drawImage(pic, 0, 0, W, H);
  lx.restore();
  fx.drawImage(c.layer, 0, 0);
}

/** Every picture blurred (one decoded at a time), as JPEGs of the spin's own size. */
export async function blurPictures(files: Blob[], boxes: Box[], width: number, height: number, progress: (done: number) => void): Promise<Blob[]> {
  const c = blurCanvases(width, height);
  const out: Blob[] = [];
  for (let i = 0; i < files.length; i++) {
    const pic = await bitmap(files[i]);
    try {
      drawBlurred(pic, boxes[i], c);
    } finally {
      pic.close();
    }
    let done = await jpeg(c.out, SPIN_LIMITS.quality);
    if (done.size > SPIN_LIMITS.frameBytes) done = await jpeg(c.out, 0.6);
    out.push(done);
    progress(out.length);
  }
  return out;
}

/** The steps, as the blur panel uses them (a service, so the page's tests can stand in for the drawing). */
@Injectable({ providedIn: 'root' })
export class SpinBlurer {
  readonly files = pictureFiles;
  readonly copies = smallCopies;
  readonly boxes = boxesOf;
  readonly blur = blurPictures;
}
