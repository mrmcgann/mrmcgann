import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SearchFilterPanel } from './search-filters';
import type { Facets, SearchFilters } from '@/lib/search';

async function panel(filters: SearchFilters, facets: Facets | null = null) {
  const f = TestBed.createComponent(SearchFilterPanel);
  f.componentRef.setInput('filters', filters);
  f.componentRef.setInput('facets', facets);
  const changed: SearchFilters[] = [];
  f.componentInstance.changed.subscribe((c) => changed.push(c));
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const groups = Array.from(el.querySelectorAll('.fgrp > b')).map((b) => b.textContent?.trim());
  return { f, el, groups, changed };
}

describe('SearchFilterPanel', () => {
  it("shows a part's filters: no make, year or kilometres", async () => {
    const { groups } = await panel({ cat: 'car-parts' });
    expect(groups).toEqual(['Category', 'Price', 'Location', 'Seller', 'Auction']);
  });

  it("shows a truck's: the licence and a million kilometres", async () => {
    const { el, groups } = await panel({ cat: 'trucks' });
    expect(groups).toContain('Licence you hold');
    expect(groups).not.toContain('Engine size');
    expect(el.querySelector('[aria-label="Maximum kilometres"]')?.textContent).toContain('Under 1,000,000 km');
  });

  it('changing the category clears what only some categories have', async () => {
    const { el, changed } = await panel({ cat: 'trucks', lic: 'HR', km: '500000', make: 'Isuzu' });
    const select = el.querySelector('[aria-label="Category"]') as HTMLSelectElement;
    select.value = 'boats';
    select.dispatchEvent(new Event('change'));
    expect(changed.at(-1)).toEqual({ cat: 'boats', type: '', lams: '', lic: '', berths: '', ccmin: '', ccmax: '', lenmin: '', lenmax: '', hrs: '', km: '' });
  });

  it('lists the makes with listings first, with their counts', async () => {
    const { el } = await panel({ cat: 'cars' }, { total: 9, makes: { Mazda: 2, Ford: 7 } });
    const makes = Array.from((el.querySelector('[aria-label="Make"]') as HTMLSelectElement).options).map((o) => o.textContent?.trim());
    expect(makes.slice(0, 3)).toEqual(['Any make', 'Ford (7)', 'Mazda (2)']);
    expect(makes).toContain('Toyota (0)');
  });
});
