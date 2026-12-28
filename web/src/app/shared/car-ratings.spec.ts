import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ratingsView, type CarRatings, type SafetyModel } from '@/lib/carRatings';
import { CarRatingsBox } from './car-ratings';

const corolla = (o: Partial<SafetyModel> = {}): SafetyModel => ({ name: 'Toyota Corolla', series: null, from: 2007, to: 2013, overall: null, driver: 2, others: 3, avoid: 3, group: 'Small', pick: false, ...o });
const safety = (models: SafetyModel[], year = 2010): CarRatings => ({ safety: { edition: 2021, year, model: 'Corolla', models } });

function show(ratings: CarRatings, links = true) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(CarRatingsBox);
  f.componentRef.setInput('view', ratingsView(ratings));
  f.componentRef.setInput('links', links);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, lines: () => [...el.querySelectorAll('[data-testid="ratings-stars"]')] as HTMLElement[] };
}

describe("A car's safety and fuel ratings (migration 158)", () => {
  it('shows each rating in stars and in words, for which model and years, and where it comes from', () => {
    const { q, lines } = show(safety([corolla()]));
    expect(q('ratings-of')!.textContent).toBe('Toyota Corolla, 2007 to 2013');
    expect(lines().map((l) => [l.querySelectorAll('svg.on').length, l.textContent!.trim()])).toEqual([
      [2, '2 out of 5 for protecting its driver'], [3, '3 out of 5 for protecting other people'], [3, '3 out of 5 for avoiding a crash, against other small cars']]);
    // the stars are drawn; the words say how many
    expect(lines()[0].querySelector('tb-stars')!.getAttribute('aria-hidden')).toBe('true');
    expect(lines()[0].querySelectorAll('svg')).toHaveLength(5);
    expect(q('ratings-foot')!.textContent).toContain('Used Car Safety Ratings, 2021 edition');
    expect(q('ratings-look')!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(q('ratings-about')!.getAttribute('href')).toMatch(/^\/help#h-/);
    expect(q('ratings-fuel')).toBeNull();
  });

  it("one that could be either of two shows both, and says to ask", () => {
    const { q, lines } = show(safety([corolla(), corolla({ from: 2012, to: 2019, driver: 3 })], 2013));
    expect(q('ratings-lead')!.textContent).toContain('More than one Corolla was sold in 2013');
    expect(q('ratings-of')).toBeNull();
    expect(lines().map((l) => l.querySelectorAll('svg.on').length)).toEqual([2, 3]);
  });

  it("one that isn't rated says so, with where to look it up; a Safer Pick is named", () => {
    let x = show(safety([], 2021));
    expect(x.q('ratings-lead')!.textContent).toContain("isn't in the Used Car Safety Ratings");
    expect(x.q('ratings-look')!.getAttribute('href')).toContain('ancap.com.au');
    expect(x.lines()).toHaveLength(0);
    expect(x.q('ratings-foot')).toBeNull();
    TestBed.resetTestingModule();
    x = show(safety([corolla({ pick: true })]), false);
    expect(x.q('ratings-pick')!.textContent).toBe('The 2021 edition names it one of its Safer Picks.');
    expect(x.q('ratings-look')).toBeNull();
  });

  it('what it uses and what a year costs, beside the stars once there is a figure', () => {
    const { q, el } = show({ ...safety([corolla()]), fuel: { litres: [7.3, 7.7], co2: [173, 182], grade: '91', price: 1.859, km_year: 15000, cost: [2040, 2150] } });
    expect([...el.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Safety rating', 'Fuel use']);
    expect(q('ratings-fuel')!.textContent).toContain('7.3 to 7.7 litres every 100 km');
    expect(q('ratings-fuel')!.textContent).toContain("About $2,040 to $2,150 of fuel a year, if it's driven 15,000 km a year, at $1.86 a litre");
  });
});
