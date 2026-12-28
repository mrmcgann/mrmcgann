import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminVehicleChecksPage, type VehicleChecksAdmin } from './vehicle-checks';

const wait = () => new Promise((r) => setTimeout(r, 0));
const page = (o: Partial<VehicleChecksAdmin> = {}): VehicleChecksAdmin => ({
  checks: { on: true, owing: true, wanted: true, off: null, mark: { supplier: 'Sample records' } },
  reports: { on: false, wanted: true, off: { why: 'price', prices: ['Vehicle history report'] }, mark: { supplier: 'Sample histories' } },
  value: { on: true, plates: true, shown: true, models: 34, wanted: true, show: false, needed: 20, plates_wanted: true, plates_off: null, mark: { supplier: 'Sample valuer' }, spent: 12.6 },
  costs: { records: 2, owing: 1.5, report: 30, value: 1.8, value_month: 90 },
  prices: [
    { product: 'auction.basic', name: 'Basic listing', band: 0, band_words: 'Under $5,000', amount: 29, needs: 7, spare: 19.36, covered: true, test: null },
    { product: 'service.report', name: 'Vehicle history report', band: null, band_words: null, amount: 24.95, needs: 30, spare: -7.32, covered: false, test: null },
  ],
  months: [{ month: '2026-12', reads: [{ why: 'price', records: 1204, owing: 380, cost: 2978 }, { why: 'bought', records: 12, owing: 12, cost: 42 }], reports: { n: 3, cost: 90 }, plates: { n: 7, cost: 12.6 },
    sold: [{ kind: 'check', n: 12, refunded: 0, net: 72 }, { kind: 'report', n: 1, refunded: 1, net: 0 }] }],
  latest: [{ id: 'r1', what: 'ABC12D (QLD)', status: 'failed', at: '2026-12-28T00:10:00Z', problem: "The records don't know it", ref: 'SV-00041', amount: 24.95, refunded: true, member: { id: 'm1', name: 'Bo Buyer' } }],
  partners: { inspection: 1 }, ...o,
});

async function open(d: VehicleChecksAdmin, roles: string[] = ['owner'], post?: (path: string, body: Record<string, unknown>) => unknown) {
  const sent: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of(d), post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return post ? post(path, body) : of({}); } } }],
  });
  TestBed.inject(Staff).roles.set(roles as never);
  const f = TestBed.createComponent(AdminVehicleChecksPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  return { sent, settle, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null,
    type: (id: string, v: string) => { const i = el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); } };
}

describe('Vehicle checks, our team\'s page (migrations 159 and 160)', () => {
  it('says what\'s on, why what isn\'t isn\'t, and what each price has left', async () => {
    const { q } = await open(page());
    expect(q('vehicle-checks-on')!.textContent).toBe('On');
    expect(q('vehicle-checks-why')!.textContent).toBe("Listings are checked as they're paid for.");
    expect(q('vehicle-reports-on')!.textContent).toBe('Off');
    expect(q('vehicle-reports-why')!.textContent).toBe("These prices don't cover what they cost us: Vehicle history report. Raise them on Prices, or change the costs below if they're wrong.");
    const rows = [...q('vehicle-prices')!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent!.trim()));
    expect(rows).toEqual([['Basic listing (Under $5,000)', '$29', '$7', '$19.36'], ['Vehicle history report', '$24.95', '$30', 'Too low']]);
    const used = [...q('vehicle-used')!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent!.trim()).join('|'));
    expect(used).toEqual(["December 2026|Built into a listing's price|1,204|380|$2,978", 'December 2026|Bought on its own|12|12|$42', 'December 2026|History reports: 3|-|-|$90', 'December 2026|Number plates valued: 7|-|-|$12.60']);
    expect(q('vehicle-used')!.textContent).toContain('December 2026: 12 background checks, $72 before GST');
    expect(q('vehicle-used')!.textContent).toContain('December 2026: 1 history report, $0 before GST, 1 refunded');
    expect(q('vehicle-latest')!.textContent).toContain('SV-00041, refunded');
    expect(q('vehicle-book')!.textContent).toContain('1 company to book an inspection with.');
    expect(q('vehicle-book')!.textContent).toContain('Nobody to find a mechanic with yet');
  });

  it('costs are checked against our prices before they\'re saved', async () => {
    const { q, sent, type, settle } = await open(page(), ['owner'], (_, b) => of(b['dry']
      ? { check: { checks: false, report: true, dry: true, short: [{ name: 'Basic listing', band_words: 'Under $5,000', amount: 29, least: 31.9, test: null }] } }
      : { check: { checks: true, report: true, dry: false, short: [] }, note: 'Saved.' }));
    expect((q('vehicle-cost-owing') as HTMLInputElement).value).toBe('1.5');
    type('vehicle-cost-records', '9');
    q('vehicle-costs-check')!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/vehicle-costs', { records: '9', owing: '1.5', report: '30', value: '1.8', value_month: '90', dry: true }]);
    expect(q('vehicle-would')!.textContent).toContain("These prices don't cover it, so checks or reports stay off until they do:");
    expect(q('vehicle-would')!.textContent).toContain('Basic listing (Under $5,000): $29 now, and it has to be at least $31.90.');
    type('vehicle-cost-records', '2');
    await settle();
    expect(q('vehicle-would')).toBeNull();
    q('vehicle-costs-save')!.click();
    await settle();
    expect(sent[1]).toEqual(['/api/admin/vehicle-costs', { records: '2', owing: '1.5', report: '30', value: '1.8', value_month: '90', dry: false }]);
    expect(q('vehicle-would')!.textContent!.trim()).toBe('Every price covers it.');
    expect(q('vehicle-said')!.textContent).toBe('Saved.');
  });

  it('turned off while a supplier\'s having trouble; support can, but can\'t change the costs', async () => {
    const { q, sent, settle } = await open(page(), ['support'], () => of({ page: page({ checks: { on: false, owing: true, wanted: false, off: { why: 'team' }, mark: null } }), note: 'Turned off.' }));
    expect(q('vehicle-costs-save')).toBeNull();
    expect((q('vehicle-cost-records') as HTMLInputElement).disabled).toBe(true);
    q('vehicle-checks-switch')!.click();
    await settle();
    expect(sent).toEqual([['/api/admin/vehicle-switch', { what: 'checks', on: false }]]);
    expect(q('vehicle-checks-why')!.textContent).toBe('Turned off by our team.');
    expect(q('vehicle-checks-switch')!.textContent).toBe('Turn on');
    expect(q('vehicle-said')!.textContent).toBe('Turned off.');
  });

  it('Value my car: in the menus once it can price enough, and number plates within a month\'s money (migration 161)', async () => {
    const x = await open(page());
    expect(x.q('vehicle-value-on')!.textContent).toBe('On');
    expect(x.q('vehicle-value-why')!.textContent).toBe("It's in the menus. 34 models have enough sales for a price.");
    expect(x.q('vehicle-value-show')).toBeNull();
    expect(x.q('vehicle-plates-why')!.textContent).toBe("It's free to members, so it's only for those who are authenticated: 3 each in 30 days.");
    expect(x.q('vehicle-plates-spent')!.textContent).toBe('$12.60 of $90 spent this month, before GST.');
    TestBed.resetTestingModule();
    const early = page({ value: { on: true, plates: false, shown: false, models: 1, wanted: true, show: false, needed: 20, plates_wanted: true, plates_off: 'supplier', mark: null, spent: 0 }, costs: {} });
    const y = await open(early, ['owner'], (_, b) => of({ page: page({ value: { ...early.value, shown: true, show: true } }), note: b['on'] ? "It's in the menus now." : '' }));
    expect(y.q('vehicle-value-why')!.textContent).toBe("The page works, but it isn't in the menus yet: 1 model has enough sales for a price. It goes in by itself at 20, or once number plates can be valued.");
    expect(y.q('vehicle-plates-why')!.textContent).toContain("No valuer's connected yet.");
    expect(y.q('vehicle-plates-spent')).toBeNull();
    y.q('vehicle-value-show')!.click();
    await y.settle();
    expect(y.sent).toEqual([['/api/admin/vehicle-switch', { what: 'value_show', on: true }]]);
    expect(y.q('vehicle-value-show')!.textContent).toBe('Take it out until then');
    expect(y.q('vehicle-said')!.textContent).toBe("It's in the menus now.");
  });

  it('a refusal is said in the API\'s words', async () => {
    const { q, settle } = await open(page(), ['finance'], () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Give each cost in dollars and cents, before GST.' } })));
    q('vehicle-costs-save')!.click();
    await settle();
    expect(q('vehicle-said')!.textContent).toBe('Give each cost in dollars and cents, before GST.');
  });
});
