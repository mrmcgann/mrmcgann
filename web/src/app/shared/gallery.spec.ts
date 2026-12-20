import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SPIN_VIEW } from '@/lib/spins';
import { Gallery } from './gallery';

const photos = [1, 2, 3, 4, 5, 6].map((n) => ({ url: `https://photos.example/lot-photos/1/${n}.jpg`, angle: n === 1 ? 'Front' : null }));
const spin = { frames: 36, width: 1280, height: 720, reverse: false, urls: Array.from({ length: 36 }, (_, i) => `https://photos.example/lot-photos/spins/k/${String(i).padStart(2, '0')}.jpg`) };

function gallery(s: typeof spin | null, list = photos) {
  const fixture = TestBed.createComponent(Gallery);
  fixture.componentRef.setInput('photos', list);
  fixture.componentRef.setInput('spin', s);
  fixture.componentRef.setInput('title', '2019 Toyota HiLux SR5');
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, c: fixture.componentInstance };
}

describe("a listing's photos", () => {
  it('put its 360° spin second, pushing the second photo to third, as Trade Me does (migration 88)', () => {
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
