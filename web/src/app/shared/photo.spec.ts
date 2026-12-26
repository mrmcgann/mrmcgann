import { describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Photo } from './photo';
import { LotCard } from './lot-card';

@Component({
  imports: [Photo],
  template: `<img [tbPhoto]="url()" photoSizes="auto, (max-width: 640px) 50vw, 340px" alt="" loading="lazy" />`,
})
class Host {
  readonly url = signal<string | null>(null);
}

const photo = 'https://tyrebiter.com.au/media/lot-photos/10716/f4a073ca.jpg';

describe('Photo', () => {
  it("hands the browser every width a photo on our media route comes in, and how wide it's drawn (Fastly's Image Optimizer)", async () => {
    const f = TestBed.createComponent(Host);
    f.componentInstance.url.set(photo);
    await f.whenStable();
    const img = (f.nativeElement as HTMLElement).querySelector('img')!;
    // anything that doesn't read srcset gets twice the width sizes ends with
    expect(img.getAttribute('src')).toBe(`${photo}?width=960`);
    expect(img.getAttribute('srcset')).toBe([160, 320, 480, 640, 960, 1280, 1920].map((w) => `${photo}?width=${w} ${w}w`).join(', '));
    expect(img.getAttribute('sizes')).toBe('auto, (max-width: 640px) 50vw, 340px');
  });

  it('uses any other photo as it is: a spin, an outside address, development', async () => {
    const f = TestBed.createComponent(Host);
    for (const url of ['https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg', 'https://photos.example/lot-photos/1/a.jpg', '/p/1.jpg']) {
      f.componentInstance.url.set(url);
      await f.whenStable();
      const img = (f.nativeElement as HTMLElement).querySelector('img')!;
      expect(img.getAttribute('src')).toBe(url);
      expect(img.hasAttribute('srcset')).toBe(false);
      expect(img.hasAttribute('sizes')).toBe(false);
    }
  });

  it("sizes a card's cover to the space it's drawn in", async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(LotCard);
    const lot = { id: 1, title: 'A ute', status: 'live', category: 'cars', backdrop: 'sky', start_price: 1000, current_bid: 0, bid_count: 0,
      ends_at: new Date(Date.now() + 86_400_000).toISOString(), fees: { pay_mode: 'direct' }, cover_url: photo };
    f.componentRef.setInput('lot', lot);
    await f.whenStable();
    const img = (f.nativeElement as HTMLElement).querySelector('img.lotimg')!;
    expect(img.getAttribute('sizes')).toBe('auto, (max-width: 640px) calc(100vw - 32px), 340px');
    expect(img.getAttribute('srcset')).toContain(`${photo}?width=320 320w`);
    f.componentRef.setInput('wide', true);
    await f.whenStable();
    expect((f.nativeElement as HTMLElement).querySelector('img.lotimg')!.getAttribute('sizes')).toBe('auto, (max-width: 640px) 42vw, 300px');
  });
});
