import { describe, expect, it } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { VALUE_PAGE, VALUE_PLATE } from '@/lib/carValue';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { Site } from '../core/site';
import { ValuePage } from './value';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const HILUX = { cat: 'cars', make: 'Toyota', model: 'HiLux', year: '2018', km: '95000' };
const WORTH = { why: null, how: 'model', found: 9, moved: 'both', sold: { n: 9, low: 38000, mid: 40000, high: 42000 }, for_sale: { n: 7, low: 40000, high: 45000 },
  search: '/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2014&ymax=2022', closed: '/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2014&ymax=2022&view=closed' };
const PLATE = { id: 'p1', status: 'ready', at: '2026-12-28T01:00:00Z', km: 120000, make: 'Toyota', model: 'HiLux', variant: 'SR5', year: 2018, low: 36000, mid: 40000, high: 44000, list: { cat: 'cars', make: 'Toyota', model: 'HiLux' } };

async function open(o: { query?: Record<string, string>; config?: Record<string, unknown>; worth?: unknown; plate?: (body: Record<string, unknown>) => unknown; member?: { authenticated: boolean } | null } = {}) {
  const asked: unknown[] = [], sent: unknown[] = [], went: unknown[] = [];
  const query = new BehaviorSubject(convertToParamMap(o.query ?? {}));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: query, snapshot: { queryParamMap: query.value } } },
      { provide: Site, useValue: { config: {} } },
      { provide: Session, useValue: { signedIn: signal(o.member === undefined ? null : !!o.member), profile: signal(o.member ?? null) } },
      { provide: Api, useValue: fakeApi({
        get: (path: string, params?: unknown) => {
          if (path === '/api/app/config') return of({ value: { on: true, shown: true, plates: false }, vehicle: { inspections: true, report: null }, balance: { minTopup: 10 }, ...o.config });
          asked.push(params);
          return o.worth instanceof HttpErrorResponse ? throwError(() => o.worth) : of(o.worth ?? WORTH);
        },
        post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); const a = o.plate?.(body); return a instanceof HttpErrorResponse ? throwError(() => a) : of(a); },
      }) },
    ],
  });
  const f = TestBed.createComponent(ValuePage);
  TestBed.inject(Router).navigate = (async (_: unknown, extra: { queryParams?: Record<string, string> }) => { went.push(extra.queryParams); query.next(convertToParamMap(extra.queryParams ?? {})); return true; }) as Router['navigate'];
  const settle = async () => { for (let i = 0; i < 4; i++) { f.detectChanges(); await wait(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const press = async (id: string) => { q(id)!.click(); await settle(); };
  const choose = async (id: string, v: string) => { const s = q(id) as HTMLSelectElement; s.value = v; s.dispatchEvent(new Event(s.tagName === 'SELECT' ? 'change' : 'input')); await settle(); };
  const options = (id: string) => [...(q(id) as HTMLSelectElement).options].map((x) => x.value);
  const say = (id: string) => q(id)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  return { f, el, asked, sent, went, q, press, choose, options, say, settle };
}

describe('Value my car (migration 161)', () => {
  it('starts with a car being sold, and asks for nothing until it knows what it is', async () => {
    const x = await open();
    expect(x.el.querySelector('h1')!.textContent).toBe("What's your car worth?");
    expect(x.q('value-selling')!.getAttribute('aria-pressed')).toBe('true');
    expect(x.q('value-kind-cars')!.getAttribute('aria-pressed')).toBe('true');
    expect(x.options('value-make')).toContain('Toyota');
    expect((x.q('value-model') as HTMLSelectElement).disabled).toBe(true);
    await x.press('value-go');
    expect(x.say('value-error')).toBe(VALUE_PAGE.need);
    expect(x.asked).toEqual([]);
    expect(x.went).toEqual([]);
    expect(x.q('value-answer')).toBeNull();
    expect(x.q('value-changes')).not.toBeNull();
    // no number plates until a valuer's connected
    expect(x.q('value-by-plate')).toBeNull();
  });

  it('what they choose goes in the address, and the answer is gone to', async () => {
    const x = await open();
    await x.choose('value-make', 'Toyota');
    expect(x.options('value-model')).toContain('HiLux');
    await x.choose('value-model', 'HiLux');
    await x.choose('value-year', '2018');
    await x.choose('value-km', '95,000 km');
    await x.press('value-go');
    expect(x.went).toEqual([{ make: 'Toyota', model: 'HiLux', year: '2018', km: '95000' }]);
    expect(x.asked).toEqual([{ cat: 'cars', make: 'Toyota', model: 'HiLux', year: '2018', km: '95000' }]);
    expect(x.say('value-mid')).toBe('$40,000');
    expect(document.activeElement === x.q('value-answer') || !document.contains(x.el)).toBe(true);
    // changing what it is starts again
    await x.press('value-kind-boats');
    expect(x.el.querySelector('h1')!.textContent).toBe("What's your boat worth?");
    expect((x.q('value-make') as HTMLSelectElement).value).toBe('');
    expect(x.options('value-make')).not.toContain('Toyota');
    expect(x.q('value-km')).toBeNull();
  });

  it('says what it is worth, where that comes from, and starts a listing with it filled in', async () => {
    const x = await open({ query: HILUX });
    expect(x.asked).toEqual([HILUX]);
    expect(x.q('value-answer')!.querySelector('h2')!.textContent).toBe('2018 Toyota HiLux, 95,000 km');
    expect([x.say('value-low'), x.say('value-mid'), x.say('value-high')]).toEqual(['$38,000', '$40,000', '$42,000']);
    expect([...x.q('value-answer')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'About half of those like it sold for between $38,000 and $42,000.',
      `Worked out from 9 sold on Tyrebiter in the last 12 months: Toyota HiLux, 2014 to ${Math.min(2022, new Date().getFullYear())}.`,
      'Each price is adjusted to 2018 and 95,000 km first, from how age and kilometres have changed prices in our own sales.',
      '7 like it are for sale now, about half of them for $40,000 to $45,000.',
      VALUE_PAGE.isnt,
    ]);
    expect(new URL(x.q('value-start')!.getAttribute('href')!, 'http://x').searchParams.toString()).toBe('title=2018+Toyota+HiLux&make=Toyota&model=HiLux&year=2018&km=95000');
    expect(x.q('value-search')!.getAttribute('href')).toBe('/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2014&ymax=2022');
    // the form says what the address asked
    expect([(x.q('value-make') as HTMLSelectElement).value, (x.q('value-model') as HTMLSelectElement).value, (x.q('value-year') as HTMLSelectElement).value, (x.q('value-km') as HTMLInputElement).value]).toEqual(['Toyota', 'HiLux', '2018', '95000']);
  });

  it('for someone buying: ones like it, an inspection, and a history report only while they are sold', async () => {
    const x = await open({ query: { ...HILUX, for: 'buying' } });
    expect(x.q('value-start')).toBeNull();
    expect(x.say('value-search')).toBe(VALUE_PAGE.buyGo);
    expect(x.q('value-inspect')!.getAttribute('href')).toBe('/inspections');
    expect(x.q('value-report')).toBeNull();
    TestBed.resetTestingModule();
    const y = await open({ query: { ...HILUX, for: 'buying' }, config: { vehicle: { inspections: false, report: 24.95 } } });
    expect(y.q('value-inspect')).toBeNull();
    expect(y.q('value-report')!.getAttribute('href')).toBe('/history-report');
  });

  it('too few sold: how many, and no price', async () => {
    const x = await open({ query: HILUX, worth: { ...WORTH, sold: null, found: 3, moved: null, for_sale: null } });
    expect(x.q('value-mid')).toBeNull();
    expect(x.q('value-isnt')).toBeNull();
    expect(x.q('value-answer')!.querySelector('h2')!.textContent).toBe('2018 Toyota HiLux, 95,000 km');
    expect([...x.q('value-answer')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(["Only 3 like it have sold on Tyrebiter in the last 12 months. We say what it's worth once 5 have."]);
    expect(x.q('value-start')).not.toBeNull();
  });

  it('it can fail, and it can be off', async () => {
    const x = await open({ query: HILUX, worth: new HttpErrorResponse({ status: 500 }) });
    expect(x.say('value-failed')).toBe(VALUE_PAGE.failed);
    TestBed.resetTestingModule();
    const gone = await open({ query: HILUX, worth: new HttpErrorResponse({ status: 404 }) });
    expect(gone.say('value-off')).toContain(VALUE_PAGE.off);
    expect(gone.q('value-form')).toBeNull();
    TestBed.resetTestingModule();
    const off = await open({ config: { value: { on: false, shown: false, plates: false } } });
    expect(off.say('value-off')).toContain(VALUE_PAGE.off);
  });

  it('by number plate: for members, once they are authenticated', async () => {
    const on = { value: { on: true, shown: true, plates: true } };
    const out = await open({ config: on, member: null });
    expect(out.say('value-lede')).toBe(VALUE_PAGE.lede);
    await out.press('value-by-plate');
    // it takes a member, so it stops saying nobody needs to log in
    expect(out.say('value-lede')).toBe(VALUE_PLATE.lede);
    expect(out.q('value-signin')!.getAttribute('href')).toBe('/signin?next=%2Fvalue-my-car');
    expect(out.q('value-go')).toBeNull();
    TestBed.resetTestingModule();
    const fresh = await open({ config: on, member: { authenticated: false } });
    await fresh.press('value-by-plate');
    expect(fresh.say('value-topup')).toBe('Valuing by number plate is for members who are authenticated: top up your balance with $10 or more first. Get authenticated');
    expect(fresh.q('value-topup')!.querySelector('a')!.getAttribute('href')).toBe('/account/balance?back=%2Fvalue-my-car');
    expect(fresh.q('value-plate')).toBeNull();
  });

  it('a plate is asked about in the request, never the address, and starts a listing with what it is', async () => {
    const answers = [new HttpErrorResponse({ status: 400, error: { error: 'Choose the state or territory it was registered in.' } }), { ok: true, value: PLATE }];
    const x = await open({ config: { value: { on: true, shown: true, plates: true } }, member: { authenticated: true }, plate: () => answers.shift() });
    await x.press('value-by-plate');
    expect(x.say('value-form')).toContain('You can value 3 number plates in 30 days. We look the plate up to find out what it is and what it\'s worth, and delete it after 30 days.');
    await x.choose('value-plate', 'abc 12d');
    await x.press('value-go');
    expect(x.say('value-error')).toBe('Choose the state or territory it was registered in.');
    await x.choose('value-state', 'QLD');
    expect(x.q('value-error')).not.toBeNull();
    await x.choose('value-plate-km', '120,000');
    await x.press('value-go');
    expect(x.sent[1]).toEqual(['/api/value/plate', { plate: 'abc 12d', state: 'QLD', km: '120000' }]);
    expect(x.went).toEqual([]);
    expect(x.asked).toEqual([]);
    expect(x.q('value-answer')!.querySelector('h2')!.textContent).toBe('2018 Toyota HiLux SR5');
    expect([x.say('value-low'), x.say('value-mid'), x.say('value-high'), x.say('value-isnt')]).toEqual(['$36,000', '$40,000', '$44,000', VALUE_PLATE.isnt]);
    expect(new URL(x.q('value-start')!.getAttribute('href')!, 'http://x').searchParams.toString()).toBe('title=2018+Toyota+HiLux+SR5&make=Toyota&model=HiLux&variant=SR5&year=2018&km=120000');
    expect(x.q('value-search')!.getAttribute('href')).toBe('/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2016&ymax=2020');
    // back to its make and model: a plate's answer isn't shown for them
    await x.press('value-by-details');
    expect(x.q('value-answer')).toBeNull();
  });
});
