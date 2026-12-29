import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SHOWROOM_ERRORS } from '@/lib/newCars';
import { Api } from '../../core/api';
import { AdminNewCarsPage, type NewCarsAdmin } from './new-cars';

const wait = () => new Promise((r) => setTimeout(r, 0));
const page = (more: Partial<NewCarsAdmin> = {}): NewCarsAdmin => ({ settings: { show: 'auto' }, state: { show: 'ours' }, new: 12, demo: 3, businesses: 4, models: 0, makes: 0, mark: null, ...more });
async function open(data: NewCarsAdmin, post: (b: Record<string, unknown>) => Observable<unknown>) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(data), post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return post(body); } } }] });
  const f = TestBed.createComponent(AdminNewCarsPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };
  return { q, sent, settle, type };
}

describe('the New Car Showroom, our own team’s side (migration 168)', () => {
  it('says what the menus open, what’s in it and where its data comes from', async () => {
    const { q } = await open(page(), () => of({}));
    expect(q('new-cars-now')!.textContent).toBe('Ours is in the menus.');
    expect((q('new-cars-auto') as HTMLInputElement).checked).toBe(true);
    expect(q('new-cars-here')!.textContent).toContain('12 new and 3 demonstrators, from 4 businesses');
    expect(q('new-cars-data')!.textContent).toContain("There's no data company yet");
    expect(q('new-cars-name')).toBeNull();
    TestBed.resetTestingModule();
    const on = await open(page({ models: 420, makes: 40, mark: { at: '2026-12-29T18:00:00Z', value: { source: 'Sample Car Data' } } }), () => of({}));
    expect(on.q('new-cars-data')!.textContent).toContain('420 models from Sample Car Data');
    TestBed.resetTestingModule();
    const old = await open(page({ mark: { at: '2026-12-01T18:00:00Z', value: { source: 'Sample Car Data' } } }), () => of({}));
    expect(old.q('new-cars-data')!.textContent).toContain("It hasn't loaded for a week");
  });

  it('sends people to a partner’s showroom instead, once it has their name and address', async () => {
    let refuse = true;
    const { q, sent, settle, type } = await open(page(), () => (refuse ? throwError(() => new HttpErrorResponse({ status: 400, error: { error: SHOWROOM_ERRORS.partner } }))
      : of({ newCars: page({ settings: { show: 'partner', name: 'Sample Motoring', url: 'https://motoring.example/new' }, state: { show: 'partner', name: 'Sample Motoring', url: 'https://motoring.example/new' } }), note: 'Saved.' })));
    (q('new-cars-partner') as HTMLInputElement).click();
    await settle();
    q('new-cars-save')!.click();
    await settle();
    expect(q('new-cars-said')!.textContent).toBe(SHOWROOM_ERRORS.partner);
    refuse = false;
    type('new-cars-name', 'Sample Motoring');
    type('new-cars-url', 'https://motoring.example/new');
    q('new-cars-save')!.click();
    await settle();
    expect(sent.at(-1)).toEqual({ path: '/api/admin/new-cars-set', body: { show: 'partner', name: 'Sample Motoring', url: 'https://motoring.example/new' } });
    expect(q('new-cars-now')!.textContent).toBe("The menus open Sample Motoring's website.");
  });
});
