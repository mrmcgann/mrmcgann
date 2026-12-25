import { INSIDE_LIMITS, panoramaProblem } from '@/lib/insides';

/**
 * Getting a 360° photo of the inside ready on the device (migration 136): the photo a 360° camera's app saved, checked
 * (twice as wide as it is tall, at least 4,000 pixels across), then drawn afresh as two JPEGs, 4,096 by 2,048 and half
 * that, each within what the API takes. Only those pictures are sent: not the camera's file, where it was taken, or the
 * camera's details. Browser only.
 */

/** The inside's two pictures, ready to send. */
export interface InsidePictures { large: Blob; small: Blob }

/** Why the photo couldn't be used (the page says it in INSIDES_PAGE's words). */
export class InsideError extends Error {
  constructor(readonly why: 'unreadable' | 'notPanorama' | 'tooSmall' | 'tooBig') { super(why); }
}

const jpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) =>
  canvas.toBlob((b) => (b ? resolve(b) : reject(new InsideError('unreadable'))), 'image/jpeg', quality));

/** The photo drawn at a size, as a JPEG within the API's limit (its quality a step lower each time it's over). */
async function picture(source: ImageBitmap, width: number, height: number, most: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new InsideError('unreadable');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  for (const quality of INSIDE_LIMITS.qualities) {
    const blob = await jpeg(canvas, quality);
    if (blob.size <= most) return blob;
  }
  throw new InsideError('tooBig');
}

/** The inside's pictures from the photo chosen. */
export async function insidePictures(file: File): Promise<InsidePictures> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new InsideError('unreadable');
  }
  try {
    const problem = panoramaProblem(bitmap.width, bitmap.height);
    if (problem) throw new InsideError(problem);
    const L = INSIDE_LIMITS;
    const large = await picture(bitmap, L.width, L.height, L.largeBytes);
    const small = await picture(bitmap, L.smallWidth, L.smallHeight, L.smallBytes);
    return { large, small };
  } finally {
    bitmap.close();
  }
}
