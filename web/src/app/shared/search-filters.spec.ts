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
  it('opens on what the search has chosen, in every menu', async () => {
    const { el } = await panel({ cat: 'cars', make: 'Toyota', model: 'HiLux', state: 'QLD', ymin: '2015', min: '5000', km: '150000', ending: 'today' });
    const value = (label: string) => (el.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement | null)?.value;
    expect([value('Category'), value('Location'), value('Make'), value('Model'), value('Year, From'), value('Year, To'), value('Price, No min'), value('Odometer')])
      .toEqual(['cars', 'QLD', 'Toyota', 'HiLux', '2015', '', '5000', '150000']);
    expect((el.querySelector('.rf-closing select') as HTMLSelectElement).value).toBe('today');
  });

  it("Location: a state, or within a distance of a suburb or postcode, never both (migration 123)", async () => {
    const { el, changed } = await panel({ near: 'Toowoomba, QLD 4350', within: '25' });
    expect(el.querySelector('details.rf .rf-val')?.textContent).toBeTruthy();
    expect(Array.from(el.querySelectorAll('details.rf .rf-val')).map((v) => v.textContent?.trim())[1]).toBe('Within 25 km of Toowoomba, QLD 4350');
    expect((el.querySelector('[data-testid="near-input"]') as HTMLInputElement).value).toBe('Toowoomba, QLD 4350');
    const state = el.querySelector('[data-testid="filter-state"]') as HTMLSelectElement;
    state.value = 'NSW';
    state.dispatchEvent(new Event('change'));
    expect(changed.at(-1)).toEqual({ state: 'NSW', district: '', near: '', within: '' });
    state.value = '';
    state.dispatchEvent(new Event('change'));
    expect(changed.at(-1)).toEqual({ state: '', district: '' });
  });

  it('new, demonstrators or used, for every kind that says (migration 168)', async () => {
    const { el, groups, changed } = await panel({ cat: 'cars', cond: 'demo' });
    expect(groups).toContain('New or used');
    const row = Array.from(el.querySelectorAll('details.rf')).find((d) => d.querySelector('.rf-name')?.textContent?.trim() === 'New or used')!;
    expect(row.querySelector('.rf-val')!.textContent!.trim()).toBe('Demonstrators');
    const chips = Array.from(row.querySelectorAll('.chipset button')) as HTMLButtonElement[];
    expect(chips.map((b) => [b.textContent!.trim(), b.getAttribute('aria-pressed')])).toEqual([['All', null], ['New', 'false'], ['Demonstrators', 'true'], ['Used', 'false']]);
    chips[1].click();
    expect(changed.at(-1)).toEqual({ cond: 'new' });
    TestBed.resetTestingModule();
    expect((await panel({ cat: 'wrecked-cars' })).groups).not.toContain('New or used');
  });

  it("Cars have a safety rating to choose, for the ones in the ratings (migration 158)", async () => {
    expect((await panel({ cat: 'boats' })).groups).not.toContain('Safety rating');
    expect((await panel({})).groups).not.toContain('Safety rating');
    const { el, groups, changed } = await panel({ cat: 'cars', safety: '4' });
    expect(groups.indexOf('Safety rating')).toBe(groups.indexOf('Seller type') - 1);
    const row = Array.from(el.querySelectorAll('details.rf')).find((d) => d.querySelector('.rf-name')?.textContent?.trim() === 'Safety rating')!;
    expect(row.querySelector('.rf-val')!.textContent!.trim()).toBe('4 stars or more');
    const chips = Array.from(row.querySelectorAll('.chipset button')) as HTMLButtonElement[];
    expect(chips.map((b) => b.textContent!.trim())).toEqual(['Any', '3 stars or more', '4 stars or more', '5 stars']);
    expect(chips[2].getAttribute('aria-pressed')).toBe('true');
    expect(row.querySelector('[data-testid="filter-safety-hint"]')!.textContent).toBe('Shows only cars in the Used Car Safety Ratings.');
    chips[3].click();
    expect(changed.at(-1)).toEqual({ safety: '5' });
    chips[0].click();
    expect(changed.at(-1)).toEqual({ safety: '' });
  });

  it("Location has a state's districts once it's chosen, A to Z with their counts (migration 127)", async () => {
    expect((await panel({})).el.querySelector('[data-testid="filter-district"]')).toBeNull();
    // the ACT has only one, so there's nothing to choose
    expect((await panel({ state: 'ACT' })).el.querySelector('[data-testid="filter-district"]')).toBeNull();
    const { el, changed } = await panel({ cat: 'cars', state: 'QLD' }, { total: 5, states: { QLD: 5 }, districts: { Toowoomba: 3, Brisbane: 2 } });
    const select = el.querySelector('[data-testid="filter-district"]') as HTMLSelectElement;
    expect(select.closest('.rf-body')).not.toBeNull();
    expect(select.getAttribute('aria-label')).toBe('District');
    const options = Array.from(select.options).map((o) => o.textContent?.trim());
    expect(options.slice(0, 3)).toEqual(['All districts', 'Aurukun (0)', 'Balonne (0)']);
    expect(options).toContain('Brisbane (2)');
    expect(options).toContain('Toowoomba (3)');
    expect(options).toHaveLength(79);
    expect(select.value).toBe('');
    select.value = 'Toowoomba';
    select.dispatchEvent(new Event('change'));
    expect(changed.at(-1)).toEqual({ district: 'Toowoomba' });
    // chosen, it's in Location's line before its state, and its menu opens on it
    const on = await panel({ cat: 'cars', state: 'QLD', district: 'Toowoomba' });
    expect(Array.from(on.el.querySelectorAll('details.rf .rf-val')).map((v) => v.textContent?.trim())[1]).toBe('Toowoomba, Queensland');
    expect((on.el.querySelector('[data-testid="filter-district"]') as HTMLSelectElement).value).toBe('Toowoomba');
    // a place to be near takes the state and its district with it
    expect(on.el.querySelector('tb-near-place')).not.toBeNull();
  });

  it("shows a part's filters in the reference site's order: what it suits, but no year or kilometres", async () => {
    const { el, groups } = await panel({ cat: 'car-parts' });
    expect(groups).toEqual(['Category', 'Location', 'Type', 'Suits make', 'Price', 'New or used', 'Seller type', 'Listing type']);
    // each folded group says what's chosen there, the reference site's "All" or "Any" when nothing is
    expect(Array.from(el.querySelectorAll('details.rf .rf-val')).map((v) => v.textContent?.trim())).toEqual(['Car parts & accessories', 'All locations', 'All', 'All', 'Any', 'All', 'All', 'All']);
    expect(Array.from(el.querySelectorAll('.rf-switches .rf-switch span')).map((v) => v.textContent?.trim())).toEqual(['Buy Now', 'No reserve, or reserve met', 'Free shipping']);
  });

  it('a motorbike part suits a make and model; a helmet has a brand of its own (migration 155)', async () => {
    const part = await panel({ cat: 'motorbike-parts', make: 'Yamaha' }, { total: 2, makes: { Yamaha: 2 } });
    const make = part.el.querySelector('[data-testid="filter-make"]') as HTMLSelectElement;
    expect(make.value).toBe('Yamaha');
    expect(Array.from(make.options).map((o) => o.textContent?.trim())[0]).toBe('Any make');
    expect(Array.from((part.el.querySelector('select[aria-label="Model"]') as HTMLSelectElement).options).some((o) => o.textContent?.includes('MT-07'))).toBe(true);
    TestBed.resetTestingModule();
    const gear = await panel({ cat: 'motorbike-gear' }, { total: 1, makes: { Shoei: 1 } });
    expect(gear.groups.slice(0, 4)).toEqual(['Category', 'Location', 'Type', 'Brand']);
    const brand = gear.el.querySelector('[data-testid="filter-make"]') as HTMLSelectElement;
    expect(Array.from(brand.options).map((o) => o.textContent?.trim())[0]).toBe('Any brand');
    expect(Array.from(brand.options).some((o) => o.textContent?.startsWith('Shoei'))).toBe(true);
    // a helmet's brand has no models to choose from
    expect(gear.el.querySelector('select[aria-label="Model"]')).toBeNull();
  });

  it("Location has the reference site's Pick-up available, for every category (migration 125)", async () => {
    const { el, changed } = await panel({ cat: 'cars' });
    const pickup = el.querySelector('[data-testid="filter-pickup"]') as HTMLInputElement;
    expect(pickup.closest('.rf-body')).not.toBeNull();
    expect(pickup.closest('label')?.textContent?.trim()).toBe('Pick-up available');
    expect(pickup.checked).toBe(false);
    pickup.click();
    expect(changed.at(-1)).toEqual({ pickup: '1' });
    // on, it's in Location's line with the place (as the apps' Pick-up near me sets them)
    const on = await panel({ near: 'Fortitude Valley, QLD 4006', pickup: '1' });
    expect((on.el.querySelector('[data-testid="filter-pickup"]') as HTMLInputElement).checked).toBe(true);
    expect(Array.from(on.el.querySelectorAll('details.rf .rf-val')).map((v) => v.textContent?.trim())[1]).toBe('Within 50 km of Fortitude Valley, QLD 4006, Pick-up available');
    (on.el.querySelector('[data-testid="filter-pickup"]') as HTMLInputElement).click();
    expect(on.changed.at(-1)).toEqual({ pickup: '' });
  });

  it("has the reference site's Free shipping switch for parts and every category, not a car's (migration 93)", async () => {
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
    expect(changed.at(-1)).toEqual({ cat: 'boats', type: '', cond: '', safety: '', lams: '', lic: '', berths: '', ccmin: '', ccmax: '', lenmin: '', lenmax: '', hrs: '', km: '' });
  });

  it('lists the makes with listings first, with their counts', async () => {
    const { el } = await panel({ cat: 'cars' }, { total: 9, makes: { Mazda: 2, Ford: 7 } });
    const makes = Array.from((el.querySelector('[aria-label="Make"]') as HTMLSelectElement).options).map((o) => o.textContent?.trim());
    expect(makes.slice(0, 3)).toEqual(['Any make', 'Ford (7)', 'Mazda (2)']);
    expect(makes).toContain('Toyota (0)');
  });
});
