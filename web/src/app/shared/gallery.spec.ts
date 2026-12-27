import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SPIN_VIEW } from '@/lib/spins';
import { VIDEO_WORDS, youtubeEmbed, youtubeWatch } from '@/lib/listingVideo';
import { INSIDE_VIEW } from '@/lib/insides';
import { Gallery } from './gallery';

const photos = [1, 2, 3, 4, 5, 6].map((n) => ({ url: `https://photos.example/lot-photos/1/${n}.jpg`, angle: n === 1 ? 'Front' : null }));
const spin = { frames: 36, width: 1280, height: 720, reverse: false, urls: Array.from({ length: 36 }, (_, i) => `https://photos.example/lot-photos/spins/k/${String(i).padStart(2, '0')}.jpg`) };

type Spot = { id: number; kind: 'feature' | 'damage'; label: string; note: string | null; photo: string | null; frame?: number; track?: { d: number; x: number; y: number }[]; yaw?: number; pitch?: number };
type Spin = typeof spin & { inside?: { url: string; small: string; heading: number; spots?: Spot[] } | null; spots?: Spot[] };
const inside = { url: 'https://photos.example/lot-photos/insides/k/large.jpg', small: 'https://photos.example/lot-photos/insides/k/small.jpg', heading: 90 };

function gallery(s: Spin | null, list = photos, video: string | null = null) {
  const fixture = TestBed.createComponent(Gallery);
  fixture.componentRef.setInput('photos', list);
  fixture.componentRef.setInput('spin', s);
  fixture.componentRef.setInput('video', video);
  fixture.componentRef.setInput('title', '2019 Toyota HiLux SR5');
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, c: fixture.componentInstance };
}

describe("a listing's photos", () => {
  it('put its 360° spin second, pushing the second photo to third, as the reference site does (migration 88)', () => {
    const { el } = gallery(spin);
    const tiles = Array.from(el.querySelectorAll('.mosaic .tile'));
    expect(tiles.map((t) => t.querySelector('img')!.getAttribute('src'))).toEqual([photos[0].url, spin.urls[0], photos[1].url, photos[2].url, photos[3].url]);
    expect(el.querySelector('[data-testid="gallery-spin"]')?.textContent?.trim()).toBe(SPIN_VIEW.tag);
    expect(el.querySelector('[data-testid="gallery-spin"]')?.getAttribute('aria-label')).toBe(`View ${SPIN_VIEW.thumb}`);
    // it doesn't count toward the photos: six photos and the spin, "+2" on the last tile
    expect(el.querySelector('.mosaic .more')?.textContent?.trim()).toBe('+2');
    expect(el.textContent).toContain('Show all 6 photos');
    expect(tiles[2].getAttribute('aria-label')).toBe('View Photo 2');
  });

  it('turns it in the viewer, where it is counted with the photos', () => {
    const { el, fixture } = gallery(spin);
    (el.querySelector('[data-testid="gallery-spin"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.lb-top')?.textContent).toContain(`${SPIN_VIEW.thumb} · 2 of 7`);
    expect(el.querySelector('tb-spin-view [data-testid="spin-view"]')).not.toBeNull();
    expect(el.querySelectorAll('.lb-strip button.spin').length).toBe(1);
    (el.querySelector('.lb-arrow.r') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('tb-spin-view')).toBeNull();
    expect(el.querySelector('.lb-stage img')?.getAttribute('src')).toBe(photos[1].url);
  });

  it('has no spin when the listing has none, and the spin alone when it has no photos', () => {
    let { el } = gallery(null);
    expect(el.querySelector('[data-testid="gallery-spin"]')).toBeNull();
    expect(el.querySelectorAll('.mosaic .tile').length).toBe(5);
    ({ el } = gallery(spin, []));
    expect(el.querySelectorAll('.mosaic .tile').length).toBe(1);
    expect(el.querySelector('.mosaic-actions button')?.textContent?.trim()).toBe(SPIN_VIEW.thumb);
  });
});

describe("a listing's video (migration 124)", () => {
  const id = 'dQw4w9WgXcQ';
  const title = '2019 Toyota HiLux SR5';

  it('comes after its spin, a tile of its own with a play button, and counts with the photos', () => {
    const { el } = gallery(spin, photos, id);
    const tiles = Array.from(el.querySelectorAll('.mosaic .tile'));
    expect(tiles[1].getAttribute('data-testid')).toBe('gallery-spin');
    expect(tiles[2].getAttribute('data-testid')).toBe('gallery-video');
    expect(tiles[2].querySelector('img')).toBeNull();
    expect(tiles[2].textContent?.trim()).toContain(VIDEO_WORDS.tag);
    expect(tiles[2].getAttribute('aria-label')).toBe(VIDEO_WORDS.playLabel(title));
    expect(tiles[3].querySelector('img')?.getAttribute('src')).toBe(photos[1].url);
    // six photos, the spin and the video: "+3" on the last tile, and "Play video" beside "Show all"
    expect(el.querySelector('.mosaic .more')?.textContent?.trim()).toBe('+3');
    expect(el.querySelector('[data-testid="gallery-play-video"]')?.textContent).toContain(VIDEO_WORDS.play);
    expect(el.textContent).toContain('Show all 6 photos');
  });

  it("loads nothing from YouTube until Play is pressed, then its privacy-enhanced player, stopped when a buyer moves on", () => {
    const { el, fixture } = gallery(null, photos, id);
    expect(el.querySelector('iframe')).toBeNull();
    (el.querySelector('[data-testid="gallery-play-video"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.lb-top')?.textContent).toContain(`${VIDEO_WORDS.tag} · 2 of 7`);
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.querySelector('[data-testid="gallery-video-stage"]')?.textContent).toContain(VIDEO_WORDS.from);
    const watch = el.querySelector('[data-testid="gallery-video-watch"]') as HTMLAnchorElement;
    expect(watch.getAttribute('href')).toBe(youtubeWatch(id));
    expect(watch.getAttribute('target')).toBe('_blank');
    expect(watch.getAttribute('rel')).toBe('noopener noreferrer');
    (el.querySelector('[data-testid="gallery-video-go"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const frame = el.querySelector('[data-testid="gallery-video-player"]') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe(youtubeEmbed(id));
    expect(frame.getAttribute('src')!.startsWith('https://www.youtube-nocookie.com/embed/')).toBe(true);
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(frame.getAttribute('allow')).toContain('autoplay');
    expect(frame.getAttribute('title')).toBe(VIDEO_WORDS.playLabel(title));
    (el.querySelector('.lb-arrow.r') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('iframe')).toBeNull();
    (el.querySelector('.lb-arrow.l') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.querySelector('[data-testid="gallery-video-go"]')).not.toBeNull();
  });

  it("is the listing's own tile when it has no photos, and isn't shown for anything but a YouTube id", () => {
    let { el } = gallery(null, [], id);
    expect(el.querySelectorAll('.mosaic .tile').length).toBe(1);
    expect(el.querySelector('[data-testid="gallery-play-video"]')).toBeNull();
    expect(el.querySelector('.mosaic-actions button')?.textContent?.trim()).toBe(VIDEO_WORDS.play);
    ({ el } = gallery(null, photos, 'not a video'));
    expect(el.querySelector('[data-testid="gallery-video"]')).toBeNull();
    expect(el.querySelector('[data-testid="gallery-play-video"]')).toBeNull();
    ({ el } = gallery(null, photos, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
    expect(el.querySelector('[data-testid="gallery-video"]')).not.toBeNull();
  });
});

describe("a spin's 360° photo of the inside (migration 136)", () => {
  // jsdom has no graphics card: the inside shows flat (and quietly)
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('is the Inside beside the Outside in the viewer, the outside first, back to it on another photo', () => {
    const { el, fixture } = gallery({ ...spin, inside });
    // the mosaic is as it was: the spin's tile, second, with its 360° tag
    expect(el.querySelectorAll('[data-testid="gallery-spin"]').length).toBe(1);
    expect(el.querySelector('.mosaic .more')?.textContent?.trim()).toBe('+2');
    (el.querySelector('[data-testid="gallery-spin"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const outside = el.querySelector('[data-testid="gallery-outside"]') as HTMLButtonElement;
    const inner = el.querySelector('[data-testid="gallery-inside"]') as HTMLButtonElement;
    expect(outside.closest('[role="group"]')?.getAttribute('aria-label')).toBe(INSIDE_VIEW.views);
    expect(outside.textContent?.trim()).toBe(INSIDE_VIEW.outside);
    expect(inner.textContent?.trim()).toBe(INSIDE_VIEW.inside);
    expect(outside.getAttribute('aria-pressed')).toBe('true');
    expect(inner.getAttribute('aria-pressed')).toBe('false');
    expect(el.querySelector('tb-spin-view')).not.toBeNull();
    expect(el.querySelector('tb-inside-view')).toBeNull();
    inner.click();
    fixture.detectChanges();
    expect(inner.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('tb-spin-view')).toBeNull();
    expect(el.querySelector('tb-inside-view [data-testid="inside-view"]')?.getAttribute('aria-label')).toBe(INSIDE_VIEW.insideLabel('2019 Toyota HiLux SR5'));
    // on to the next photo and back: the spin's outside again
    (el.querySelector('.lb-arrow.r') as HTMLButtonElement).click();
    fixture.detectChanges();
    (el.querySelector('.lb-arrow.l') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="gallery-outside"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('tb-inside-view')).toBeNull();
    expect(el.querySelector('tb-spin-view')).not.toBeNull();
  });

  it('lists the hotspots on the spin and on the inside, each under its own view (migration 144)', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { el, fixture } = gallery({ ...spin, spots: [{ id: 7, kind: 'feature', label: 'Tow bar', note: null, photo: null, frame: 0, track: [{ d: 0, x: 0.5, y: 0.6 }] }],
      inside: { ...inside, spots: [{ id: 8, kind: 'damage', label: 'Seat wear', note: null, photo: null, yaw: 0, pitch: 0 }] } });
    (el.querySelector('[data-testid="gallery-spin"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('tb-spin-view [data-testid="spot-7"]')?.textContent).toContain('Tow bar');
    expect(el.querySelector('[data-testid="spot-8"]')).toBeNull();
    (el.querySelector('[data-testid="gallery-inside"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('tb-inside-view [data-testid="spot-8"]')?.textContent).toContain('Seat wear');
    expect(el.querySelector('tb-inside-view')?.classList).toContain('with-spots');
  });

  it('has no Outside and Inside for a spin without one', () => {
    const { el, fixture } = gallery({ ...spin, inside: null });
    (el.querySelector('[data-testid="gallery-spin"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="gallery-inside"]')).toBeNull();
    expect(el.querySelector('tb-spin-view')).not.toBeNull();
  });
});
