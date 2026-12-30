import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { NEAR_WORDS } from '@/lib/places';
import type { SearchFilters } from '@/lib/search';
import { Api } from '../core/api';
import { NearPlace } from './near-place';
import { fakeApi } from '../../testing/fake-api';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const toowoomba = { name: 'Toowoomba', state: 'QLD', postcode: '4350', label: 'Toowoomba, QLD 4350' };
const toowong = { name: 'Toowong', state: 'QLD', postcode: '4066', label: 'Toowong, QLD 4066' };
const whole = { name: null, state: 'QLD', postcode: '4350', label: '4350' };

async function box(near?: string, within?: string, answer: (q: string) => unknown[] = (q) => (/^\d/.test(q) ? [whole, toowoomba] : [toowong, toowoomba]), fails = false) {
  const asked: Record<string, string>[] = [];
  TestBed.configureTestingModule({
    providers: [{ provide: Api, useValue: fakeApi({ get: (_: string, params: Record<string, string>) => { asked.push(params); return fails ? throwError(() => new Error('down')) : of(answer(params.q)); } }) }],
  });
  const f = TestBed.createComponent(NearPlace);
  f.componentRef.setInput('near', near);
  f.componentRef.setInput('within', within);
  const changed: SearchFilters[] = [];
  f.componentInstance.changed.subscribe((c) => changed.push(c));
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const input = el.querySelector('[data-testid="near-input"]') as HTMLInputElement;
  const type = async (v: string) => { input.value = v; input.dispatchEvent(new Event('input')); await wait(220); f.detectChanges(); await f.whenStable(); };
  const press = async (key: string) => { input.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true })); await wait(5); f.detectChanges(); await f.whenStable(); };
  const options = () => [...el.querySelectorAll('[data-testid="near-list"] [role="option"]')].map((o) => o.textContent!.trim());
  return { f, el, input, type, press, options, changed, asked };
}

describe('NearPlace', () => {
  it('suggests suburbs as someone types, and choosing one searches near it (the state and its district go)', async () => {
    const { el, input, type, options, changed, asked } = await box();
    expect(el.querySelector('label')!.textContent).toContain(NEAR_WORDS.title);
    expect(input.getAttribute('placeholder')).toBe(NEAR_WORDS.placeholder);
    await type('t');
    expect(asked).toEqual([]);
    await type('toow');
    expect(asked).toEqual([{ q: 'toow' }]);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(options()).toEqual(['Toowong, QLD 4066', 'Toowoomba, QLD 4350']);
    (el.querySelectorAll('[data-testid="near-list"] [role="option"]')[1] as HTMLElement).click();
    expect(changed).toEqual([{ near: 'Toowoomba, QLD 4350', within: '', state: '', district: '' }]);
  });

  it('the arrows move through them, Enter picks, Escape closes; a postcode in full is itself', async () => {
    const { input, type, press, options, changed } = await box(undefined, '100');
    await type('4350');
    expect(options()).toEqual(['Postcode 4350', 'Toowoomba, QLD 4350']);
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-o0$/);
    await press('ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-o1$/);
    await press('Escape');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    await press('Enter');
    expect(changed).toEqual([{ near: '4350', within: '100', state: '', district: '' }]);
  });

  it("says what to do when nothing's chosen, and when nothing's found", async () => {
    const out = await box(undefined, undefined, () => [toowong, toowoomba]);
    await out.type('too');
    await out.press('Escape');
    await out.press('Enter');
    expect(out.el.querySelector('[data-testid="near-said"]')!.textContent).toBe(NEAR_WORDS.pick);
    expect(out.changed).toEqual([]);
    TestBed.resetTestingModule();
    const none = await box(undefined, undefined, () => []);
    await none.type('zzzz');
    await none.press('Enter');
    expect(none.el.querySelector('[data-testid="near-said"]')!.textContent).toBe(NEAR_WORDS.none);
    TestBed.resetTestingModule();
    const down = await box(undefined, undefined, undefined, true);
    await down.type('toow');
    expect(down.options()).toEqual([]);
  });

  it('the distance: 50 km until another is chosen, changed at once once a place is; clearing searches everywhere', async () => {
    const { el, f, changed } = await box('Toowoomba, QLD 4350', '25');
    const within = el.querySelector('[data-testid="near-within"]') as HTMLSelectElement;
    expect((el.querySelector('[data-testid="near-input"]') as HTMLInputElement).value).toBe('Toowoomba, QLD 4350');
    expect(within.value).toBe('25');
    expect([...within.options].map((o) => o.textContent)).toEqual(['Within 10 km', 'Within 25 km', 'Within 50 km', 'Within 100 km', 'Within 250 km', 'Within 500 km']);
    within.value = '250';
    within.dispatchEvent(new Event('change'));
    within.value = '50';
    within.dispatchEvent(new Event('change'));
    expect(changed).toEqual([{ within: '250' }, { within: '' }]);
    (el.querySelector('[data-testid="near-clear"]') as HTMLButtonElement).click();
    expect(changed.at(-1)).toEqual({ near: '', within: '' });
    f.componentRef.setInput('near', undefined);
    await f.whenStable();
    expect(el.querySelector('[data-testid="near-clear"]')).toBeNull();
    TestBed.resetTestingModule();
    const fresh = await box();
    expect((fresh.el.querySelector('[data-testid="near-within"]') as HTMLSelectElement).value).toBe('50');
    const w = fresh.el.querySelector('[data-testid="near-within"]') as HTMLSelectElement;
    w.value = '10';
    w.dispatchEvent(new Event('change'));
    expect(fresh.changed).toEqual([]);
    await fresh.type('toow');
    (fresh.el.querySelectorAll('[data-testid="near-list"] [role="option"]')[0] as HTMLElement).click();
    expect(fresh.changed).toEqual([{ near: 'Toowong, QLD 4066', within: '10', state: '', district: '' }]);
  });
});
