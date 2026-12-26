import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FeedAd } from './feed-ad';

/** What goes after the listing at `i` of `count`: the ad's element, and what it's shown on. */
async function after(i: number, count: number, list: boolean) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(FeedAd);
  f.componentRef.setInput('i', i);
  f.componentRef.setInput('count', count);
  f.componentRef.setInput('list', list);
  f.detectChanges();
  TestBed.inject(HttpTestingController).match((r) => r.url.endsWith('/api/ads')).forEach((r) => r.flush({ settings: { spots: {}, placeholder: {} }, banners: [] }));
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const first = el.firstElementChild;
  TestBed.resetTestingModule();
  return first ? first.tagName.toLowerCase() : null;
}

describe('FeedAd (migrations 120 and 146)', () => {
  it('in search results, one column: the large banner or video after the 4th, the native ad after the 7th, a banner after the 10th; only between listings', async () => {
    expect(await after(3, 20, true)).toBe('tb-large-ad');
    expect(await after(6, 20, true)).toBe('tb-native-ad');
    expect(await after(9, 20, true)).toBe('tb-ad-slot');
    expect(await after(0, 20, true)).toBeNull();
    // never after the last listing
    expect(await after(3, 4, true)).toBeNull();
  });

  it('in a grid: a banner after the 3rd on a phone, the large one after the 6th on anything wider, the native ad after the 12th, a banner after the 18th', async () => {
    expect(await after(2, 30, false)).toBe('tb-ad-slot');
    expect(await after(5, 30, false)).toBe('tb-large-ad');
    expect(await after(11, 30, false)).toBe('tb-native-ad');
    expect(await after(17, 30, false)).toBe('tb-ad-slot');
    expect(await after(5, 6, false)).toBeNull();
  });
});
