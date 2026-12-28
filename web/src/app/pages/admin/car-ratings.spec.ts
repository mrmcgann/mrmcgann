import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminCarRatingsPage, type CarRatingsAdmin } from './car-ratings';

const wait = () => new Promise((r) => setTimeout(r, 0));
const page = (more: Partial<CarRatingsAdmin> = {}): CarRatingsAdmin => ({
  safety: true, edition: 2021, models: 377, cars: 1240, rated: 980, off: 3, km_year: 15000, prices: { '91': 1.859 },
  unrated: [{ make: 'Tesla', model: 'Model 3', from_year: 2019, to_year: 2022, n: 14, lot: 10842 }, { make: 'Ford', model: 'Ranger', from_year: 2017, to_year: 2017, n: 1, lot: 10843 }],
  fuel: { models: 0, at: null }, ...more,
});

async function open(data: CarRatingsAdmin, post: (b: Record<string, unknown>) => Observable<unknown> = () => of({ ok: true, note: 'Saved.' }), roles = ['support']) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(data), post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return post(body); } } }],
  });
  TestBed.inject(Staff).roles.set(roles as never);
  const f = TestBed.createComponent(AdminCarRatingsPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };
  return { el, q, sent, settle, type };
}

describe('Car ratings (migration 158)', () => {
  it("says how many cars for sale have a rating, the ones that don't, and that the guide isn't connected", async () => {
    const { q } = await open(page());
    expect(q('ratings-count-cars')!.textContent).toBe('1,240');
    expect(q('ratings-count-rated')!.textContent).toBe('980');
    expect(q('ratings-count-off')!.textContent).toBe('3');
    expect(q('ratings-counts')!.textContent).toContain('Used Car Safety Ratings, 2021 edition: 377 models.');
    expect(q('ratings-unrated')!.textContent).toContain('Tesla Model 3');
    expect(q('ratings-unrated')!.textContent).toContain('2019 to 2022');
    expect(q('ratings-unrated')!.querySelector('a')!.getAttribute('href')).toBe('/admin/listings/10842');
    expect(q('ratings-guide')!.textContent).toBe("The Green Vehicle Guide isn't connected yet, so no listing shows fuel use.");
  });

  it("saves what a year's fuel is worked out on, and shows a refusal in its words", async () => {
    let refuse = true;
    const { q, sent, settle, type } = await open(page(), () => (refuse
      ? throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Kilometres a year are a whole number from 1,000 to 60,000.' } })) : of({ ok: true, note: 'Saved.' })));
    expect((q('ratings-price-91') as HTMLInputElement).value).toBe('1.859');
    type('ratings-km', '20');
    (q('ratings-save') as HTMLButtonElement).click();
    await settle();
    expect(q('ratings-said')!.textContent).toBe('Kilometres a year are a whole number from 1,000 to 60,000.');
    refuse = false;
    type('ratings-km', '12000');
    type('ratings-price-diesel', '1.95');
    (q('ratings-on') as HTMLInputElement).click();
    (q('ratings-save') as HTMLButtonElement).click();
    await settle();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/car-ratings', body: { safety: false, kmYear: '12000', prices: { '91': '1.859', diesel: '1.95' } } });
    expect(q('ratings-said')!.textContent).toBe('Saved.');
  });

  it('nothing to change for someone whose role only reads', async () => {
    const { q } = await open(page({ unrated: [] }), undefined, ['marketing']);
    expect(q('ratings-save')).toBeNull();
    expect(q('ratings-on')).toBeNull();
    expect(q('ratings-unrated')!.textContent).toContain('Every car for sale has a rating.');
  });
});
