import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../core/api';
import { HomeFinder } from './home-finder';
import { fakeApi } from '../../testing/fake-api';

const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));

async function finder() {
  const asked: Record<string, string>[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: fakeApi({ get: (_path: string, params: Record<string, string> = {}) => { asked.push(params); return of({ total: params['make'] ? 3 : 21 }); } }) },
    ],
  });
  const f = TestBed.createComponent(HomeFinder);
  const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  f.detectChanges();
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const q = (s: string) => el.querySelector(s);
  const tab = async (key: string) => { (q(`[data-testid="finder-tab-${key}"]`) as HTMLButtonElement).click(); f.detectChanges(); await wait(); f.detectChanges(); };
  const pick = async (sel: string, value: string) => {
    const s = q(sel) as HTMLSelectElement;
    s.value = value;
    s.dispatchEvent(new Event('change'));
    f.detectChanges();
    await wait();
    f.detectChanges();
  };
  return { f, el, q, tab, pick, go, asked };
}

describe('HomeFinder', () => {
  it("opens on Cars, the reference site's way: the six tiles and All categories, a car's make, model and body style", async () => {
    const { el, q } = await finder();
    expect([...el.querySelectorAll('.hf-tab')].map((t) => t.textContent!.trim()))
      .toEqual(['Cars', 'Motorbikes', 'Caravans & motorhomes', 'Boats', 'Trucks', 'Car parts', 'All categories']);
    expect(q('.hf-h')!.textContent).toBe('Find your next car');
    expect(q('[data-testid="finder-make"]')).not.toBeNull();
    expect((q('[data-testid="finder-model"]') as HTMLSelectElement).disabled).toBe(true);
    expect(el.textContent).toContain('Body style');
  });

  it('counts what matches, and opens the search it describes', async () => {
    const { q, pick, go, asked } = await finder();
    await pick('[data-testid="finder-make"]', 'Toyota');
    expect(q('[data-testid="finder-go"]')!.textContent!.trim()).toBe('View 3 results');
    expect(asked.at(-1)).toEqual({ cat: 'cars', make: 'Toyota' });
    await pick('[data-testid="finder-state"]', 'VIC');
    (q('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    expect(go).toHaveBeenCalledWith('/auctions?cat=cars&make=Toyota&state=VIC');
  });

  it("asks each category for its own things: what a part suits but no year, and All categories no kind", async () => {
    const { q, tab } = await finder();
    await tab('car-parts');
    expect(q('.hf-h')!.textContent).toBe('Find your next part');
    expect(q('[data-testid="finder-make"]')!.closest('label')!.querySelector('span')!.textContent).toBe('Suits make');
    expect(q('[data-testid="finder-type"]')).not.toBeNull();
    expect(q('[name="ymin"]')).toBeNull();
    await tab('all');
    expect(q('.hf-h')!.textContent).toBe('Find anything with tyres');
    expect(q('[data-testid="finder-type"]')).toBeNull();
    expect(q('input[name="cat"]')).toBeNull();
  });
});
