import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SearchFilterPanel } from './search-filters';
import { DeliverTo } from '../core/deliver-to';
import type { Facets, SearchFilters } from '@/lib/search';

async function panel(filters: SearchFilters, facets: Facets | null = null) {
  const f = TestBed.createComponent(SearchFilterPanel);
  f.componentRef.setInput('filters', filters);
  f.componentRef.setInput('facets', facets);
  const changed: SearchFilters[] = [];
  f.componentInstance.changed.subscribe((c) => changed.push(c));
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  // Refine's folded groups, by the name on each (the Buy Now and reserve switches sit under them)
  const groups = Array.from(el.querySelectorAll('details.rf .rf-name')).map((b) => b.textContent?.trim());
  return { f, el, groups, changed };
}

describe('SearchFilterPanel', () => {
  it("shows a part's filters in Trade Me's order: no make, year or kilometres", async () => {
    const { el, groups } = await panel({ cat: 'car-parts' });
    expect(groups).toEqual(['Category', 'Location', 'Type', 'Price', 'Seller type', 'Listing type']);
    // each folded group says what's chosen there, Trade Me's "All" or "Any" when nothing is
    expect(Array.from(el.querySelectorAll('details.rf .rf-val')).map((v) => v.textContent?.trim())).toEqual(['Car parts & accessories', 'All locations', 'All', 'Any', 'All', 'All']);
    expect(Array.from(el.querySelectorAll('.rf-switch span')).map((v) => v.textContent?.trim())).toEqual(['Buy Now', 'No reserve, or reserve met', 'Free shipping']);
  });

  it("has Trade Me's Free shipping switch for parts and every category, not a car's (migration 93)", async () => {
    const { el, changed } = await panel({ cat: 'car-parts' });
    (el.querySelector('[data-testid="filter-free"]') as HTMLInputElement).click();
    expect(changed.at(-1)).toEqual({ free: '1' });
    expect((await panel({ cat: 'cars' })).el.querySelector('[data-testid="filter-free"]')).toBeNull();
    expect((await panel({})).el.querySelector('[data-testid="filter-free"]')).not.toBeNull();
  });

  it("asks where you're delivering to, for the shipping shown, without changing the results (migration 94)", async () => {
    const to = TestBed.inject(DeliverTo);
    to.start();
    const { f, el, changed } = await panel({ cat: 'car-parts' });
    const select = el.querySelector('[data-testid="filter-deliver-to"]') as HTMLSelectElement;
    expect(select.closest('label')?.textContent).toContain('Delivering to');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Choose your state', 'Queensland', 'New South Wales', 'Victoria', 'Western Australia',
      'South Australia', 'Tasmania', 'Australian Capital Territory', 'Northern Territory']);
    select.value = 'WA';
    select.dispatchEvent(new Event('change'));
    await f.whenStable();
    expect(to.state()).toBe('WA');
    expect(changed).toHaveLength(0);
    expect((await panel({ cat: 'cars' })).el.querySelector('[data-testid="filter-deliver-to"]')).toBeNull();
    to.set(null);
  });

  it("shows a truck's: the licence and a million kilometres", async () => {
    const { el, groups } = await panel({ cat: 'trucks' });
    expect(groups).toContain('Licence you hold');
    expect(groups).not.toContain('Engine size (cc)');
    expect(el.querySelector('[aria-label="Odometer"]')?.textContent).toContain('Under 1,000,000 km');
  });

  it('a chip opens just its own choices', async () => {
    const f = TestBed.createComponent(SearchFilterPanel);
    f.componentRef.setInput('filters', { cat: 'cars' });
    f.componentRef.setInput('facets', null);
    f.componentRef.setInput('only', 'make');
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('details.rf').length).toBe(0);
    expect(el.querySelector('[aria-label="Make"]')).not.toBeNull();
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
