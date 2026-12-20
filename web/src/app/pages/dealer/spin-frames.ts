import { SPIN_LIMITS, spinPhotoOrder, spinSize, spinTimes } from '@/lib/spins';

/**
 * Taking a 360° spin's pictures on the device (migration 88): from a walk-around video, still pictures at even times
 * between where the walk starts and where it's back where it began; or the photos chosen, in the order they were taken.
 * Each is drawn afresh as a JPEG of the same size (at most SPIN_LIMITS.longSide on its longer side), so nothing but the
 * picture goes: not the video, its sound, or where it was taken. Browser only.
 */

/** A spin's pictures, ready to send. */
export interface SpinFrames { blobs: Blob[]; width: number; height: number; source: 'video' | 'photos' }

/** Why the pictures couldn't be taken (the page says it in SPINS_PAGE's words). */
export class SpinFramesError extends Error {
  constructor(readonly why: 'unreadable' | 'tooShort' | 'unreadablePhotos' | 'count') { super(why); }
}

const once = (el: HTMLElement, ok: string, ms: number) => new Promise<void>((resolve, reject) => {
  const done = (fn: () => void) => () => { el.removeEventListener(ok, good); el.removeEventListener('error', bad); clearTimeout(timer); fn(); };
  const good = done(resolve);
  const bad = done(() => reject(new SpinFramesError('unreadable')));
  const timer = setTimeout(bad, ms);
  el.addEventListener(ok, good);
  el.addEventListener('error', bad);
});

const jpeg = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) =>
  canvas.toBlob((b) => (b ? resolve(b) : reject(new SpinFramesError('unreadable'))), 'image/jpeg', SPIN_LIMITS.quality));

/** A video to take pictures from, one at a time (each waits for the one before). */
export class VideoReader {
  private turn: Promise<unknown> = Promise.resolve();

  private constructor(private readonly video: HTMLVideoElement, private readonly url: string) {}

  get duration(): number { return this.video.duration; }
  get width(): number { return this.video.videoWidth; }
  get height(): number { return this.video.videoHeight; }

  /** Opens a video file (refused when this device can't play it, or it's too short for a walk round). */
  static async open(file: File): Promise<VideoReader> {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    // an object URL is always "blob:" and an id: the address is written from that constant, so nothing read from the
    // page could make it another kind of address (CodeQL's js/xss-through-dom)
    const made = URL.createObjectURL(file);
    if (!made.startsWith('blob:')) { URL.revokeObjectURL(made); throw new SpinFramesError('unreadable'); }
    const url = `blob:${made.slice('blob:'.length)}`;
    const reader = new VideoReader(video, url);
    try {
      const ready = once(video, 'loadeddata', 20000);
      video.src = url;
      video.load();
      await ready;
      // some phones only show a video's pictures once it has played (muted, it's allowed to)
      await video.play().then(() => video.pause(), () => undefined);
      if (!reader.width || !reader.height || !Number.isFinite(reader.duration)) throw new SpinFramesError('unreadable');
      if (reader.duration < 4) throw new SpinFramesError('tooShort');
      return reader;
    } catch (e) {
      reader.close();
      throw e instanceof SpinFramesError ? e : new SpinFramesError('unreadable');
    }
  }

  /** Draws the picture at t seconds onto the canvas, at the canvas's size. */
  draw(t: number, canvas: HTMLCanvasElement): Promise<void> {
    const next = this.turn.then(async () => {
      const v = this.video;
      const at = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.05));
      // always a seek (a hair off where it is already), so the picture is ready to draw: a video that's only just
      // opened can be at the right time with nothing to show yet
      const seeked = once(v, 'seeked', 10000);
      v.currentTime = Math.abs(v.currentTime - at) > 0.0005 ? at : at + (at > 0.01 ? -0.001 : 0.001);
      await seeked;
      canvas.getContext('2d')?.drawImage(v, 0, 0, canvas.width, canvas.height);
    });
    this.turn = next.catch(() => undefined);
    return next;
  }

  close(): void {
    this.video.removeAttribute('src');
    this.video.load();
    URL.revokeObjectURL(this.url);
  }
}

/** The spin's pictures from the video: `count` of them, evenly from start to end (seconds). */
export async function videoFrames(reader: VideoReader, start: number, end: number, count: number, progress: (done: number) => void): Promise<SpinFrames> {
  if (end - start < 4) throw new SpinFramesError('tooShort');
  const { width, height } = spinSize(reader.width, reader.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const blobs: Blob[] = [];
  for (const t of spinTimes(start, end, count)) {
    await reader.draw(t, canvas);
    blobs.push(await jpeg(canvas));
    progress(blobs.length);
  }
  return { blobs, width, height, source: 'video' };
}

/** The spin's pictures from photos: in the order they were taken (their names), each the first one's size (filled,
 *  centred, if one's a different shape). */
export async function photoFrames(files: File[], progress: (done: number) => void): Promise<SpinFrames> {
  if (files.length < SPIN_LIMITS.minFrames || files.length > SPIN_LIMITS.maxFrames) throw new SpinFramesError('count');
  const ordered = [...files].sort((a, b) => spinPhotoOrder(a.name, b.name));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const blobs: Blob[] = [];
  for (const file of ordered) {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new SpinFramesError('unreadablePhotos');
    }
    if (!blobs.length) Object.assign(canvas, spinSize(bitmap.width, bitmap.height));
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx?.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    bitmap.close();
    blobs.push(await jpeg(canvas));
    progress(blobs.length);
  }
  return { blobs, width: canvas.width, height: canvas.height, source: 'photos' };
}
