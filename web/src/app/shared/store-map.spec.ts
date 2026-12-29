import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MAP_WORDS } from '@/lib/storeMap';
import { StoreMap } from './store-map';

/** Pictures being fetched: each comes when the test says so. */
const coming: { src: string; onload?: () => void }[] = [];
class Slow { onload?: () => void; onerror?: () => void; private at = ''; set src(v: string) { this.at = v; coming.push(this as unknown as { src: string; onload?: () => void }); } get src() { return this.at; } }

const steps = [0, 1, 2, 3].map((i) => ({ light: `/api/stores/westside/map/0123456789ab-${i}-light.webp`, dark: `/api/stores/westside/map/0123456789ab-${i}-dark.webp` }));
const map = { lat: -27.7551, lng: 153.2198, steps };

async function show(inputs: Record<string, unknown> = {}) {
  const f = TestBed.createComponent(StoreMap);
  for (const [k, v] of Object.entries({ map, name: 'Westside Trucks', address: '3 Peachey Rd, Yatala QLD 4207', ...inputs })) f.componentRef.setInput(k, v);
  f.detectChanges();
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { f, el, q, src: () => q('store-map-picture')!.getAttribute('src') };
}

describe('Where a business is on the map', () => {
  beforeEach(() => { coming.length = 0; vi.stubGlobal('Image', Slow); });
  afterEach(() => vi.unstubAllGlobals());

  it('opens on the streets around it, with its address, directions and OpenStreetMap credited', async () => {
    const { el, q, src } = await show();
    expect(src()).toBe(steps[1].light);
    const img = q('store-map-picture') as HTMLImageElement;
    expect(img.alt).toBe('Map with a pin on Westside Trucks, 3 Peachey Rd, Yatala QLD 4207');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(q('store-map-address')!.textContent).toBe('3 Peachey Rd, Yatala QLD 4207');
    const go = q('store-map-directions') as HTMLAnchorElement;
    expect([go.textContent, go.getAttribute('href'), go.target, go.rel]).toEqual([MAP_WORDS.directions, 'https://www.google.com/maps/dir/?api=1&destination=-27.75510%2C153.21980', '_blank', 'noopener noreferrer']);
    const credit = [...el.querySelectorAll('a')].find((a) => a.textContent === MAP_WORDS.credit)!;
    expect(credit.getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
    expect(q('store-map-elsewhere')).toBeNull();
  });

  it("comes closer and goes further out, each picture taking the last one's place once it's there", async () => {
    const { f, el, q, src } = await show();
    const press = (id: string) => { (q(id) as HTMLButtonElement).click(); f.detectChanges(); };
    press('store-map-further');
    expect(src()).toBe(steps[1].light);
    expect(el.querySelector('[aria-live]')!.textContent).toBe(MAP_WORDS.steps[2]);
    coming[0].onload!();
    f.detectChanges();
    expect(src()).toBe(steps[2].light);
    // two presses quickly: the first one's picture coming last changes nothing
    press('store-map-further');
    press('store-map-closer');
    coming[2].onload!();
    coming[1].onload!();
    f.detectChanges();
    expect(src()).toBe(steps[2].light);
    press('store-map-further');
    expect([(q('store-map-further') as HTMLButtonElement).disabled, (q('store-map-closer') as HTMLButtonElement).disabled]).toEqual([true, false]);
    for (let i = 0; i < 3; i++) press('store-map-closer');
    expect([(q('store-map-further') as HTMLButtonElement).disabled, (q('store-map-closer') as HTMLButtonElement).disabled]).toEqual([false, true]);
  });

  it("still gives the address and directions when there's no map, and says when a listing's kept somewhere else", async () => {
    const { q } = await show({ map: { ...map, steps: [] }, elsewhere: MAP_WORDS.elsewhere('Dandenong, VIC') });
    expect(q('store-map-picture')).toBeNull();
    expect(q('store-map-closer')).toBeNull();
    expect(q('store-map-address')).not.toBeNull();
    expect(q('store-map-directions')).not.toBeNull();
    expect(q('store-map-elsewhere')!.textContent).toBe('This listing is in Dandenong, VIC, not at this address. Ask them where you can see it.');
  });
});
