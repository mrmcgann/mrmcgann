import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { HistoryReportPage } from './history-report';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ON = { check: 6.6, report: 24.95, inspections: true, mechanics: false };

async function open(o: { query?: Record<string, string>; vehicle?: object; lot?: unknown; signedIn?: boolean; reports?: unknown[] } = {}) {
  const sent: unknown[] = [];
  const map = convertToParamMap(o.query ?? {});
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(map), snapshot: { queryParamMap: map } } },
      { provide: Session, useValue: { signedIn: signal(o.signedIn ?? true), me: signal(null) } },
      {
        provide: Api, useValue: {
          lot: () => of(o.lot ?? { lot: { id: 7, title: '2016 Mazda CX-5 Maxx Sport' }, report: { price: 24.95 } }),
          get: (path: string) => of(path === '/api/app/config' ? { vehicle: o.vehicle ?? ON } : path === '/api/reports' ? { reports: o.reports ?? [] } : { balance: 80, cards: [], ready: true }),
          post: (path: string, body: unknown) => { sent.push([path, body]); return of({ ok: true, paid: true, sale: { id: 1 }, report: { id: 'r1', status: 'waiting' } }); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(HistoryReportPage);
  const went: unknown[] = [];
  TestBed.inject(Router).navigate = (async (to: unknown) => { went.push(to); return true; }) as Router['navigate'];
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  return { el, sent, went, settle, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null,
    type: (id: string, v: string) => { const i = el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input')); } };
}

describe('Buying a vehicle history report (migration 160)', () => {
  it('for a listing: what it costs, an example to read, and it opens once it\'s paid for', async () => {
    const { q, el, sent, went, settle } = await open({ query: { lot: '7' } });
    expect(q('report-for')!.textContent).toBe('For 2016 Mazda CX-5 Maxx Sport');
    expect(q('report-price')!.textContent).toBe('$24.95, including GST');
    expect(q('report-plate')).toBeNull();
    // the whole example, in the words a real one uses
    expect(q('report-example')!.textContent).toContain('This is a made-up car');
    expect([...q('report-example')!.querySelectorAll('[data-testid^="report-"][data-look]')].map((x) => `${x.getAttribute('data-testid')}:${x.getAttribute('data-look')}`)).toEqual([
      'report-stolen:ok', 'report-written:note', 'report-owing:ok', 'report-registered:ok', 'report-km:ok', 'report-listings:none', 'report-vehicle:none']);
    expect(q('report-inspect')!.getAttribute('href')).toBe('/inspections?lot=7');
    q('service-pay')!.click();
    await settle();
    expect(sent).toEqual([['/api/services', { kind: 'report', lotId: 7, method: 'balance' }]]);
    expect(went).toEqual([['/account/reports', 'r1']]);
    expect(el.querySelector('meta')).toBeNull();
  });

  it('by number plate or VIN: checked before anything\'s paid', async () => {
    const { q, sent, type, settle } = await open();
    q('service-pay')!.click();
    await settle();
    expect(q('service-error')!.textContent).toBe('Give its number plate and state, or its VIN.');
    type('report-plate', 'abc 12d');
    await settle();
    q('service-pay')!.click();
    await settle();
    expect(q('service-error')!.textContent).toBe("Choose the state it's registered in.");
    type('report-state', 'QLD');
    await settle();
    q('service-pay')!.click();
    await settle();
    expect(sent).toEqual([['/api/services', { kind: 'report', plate: 'ABC12D', state: 'QLD', method: 'balance' }]]);
    q('report-by-vin')!.click();
    await settle();
    type('report-vin', 'JM0KE1072AO123456');
    await settle();
    q('service-pay')!.click();
    await settle();
    expect(q('service-error')!.textContent).toContain('never has the letters I, O or Q');
    type('report-vin', 'jm0ke1072a0123456');
    await settle();
    q('service-pay')!.click();
    await settle();
    expect(sent[1]).toEqual(['/api/services', { kind: 'report', vin: 'JM0KE1072A0123456', method: 'balance' }]);
  });

  it('a listing that gives nothing to look up asks for its VIN instead', async () => {
    const { q } = await open({ query: { lot: '7' }, lot: { lot: { id: 7, title: 'A trailer' }, report: null } });
    expect(q('report-none')!.textContent).toBe("We can't look it up from that listing: its number plate or VIN is missing, or it's for something else. Ask the seller for its VIN, then buy the report with that.");
    expect(q('report-vin')).not.toBeNull();
    expect(q('report-for')).toBeNull();
  });

  it('logged out, it\'s logging in first, and back here; one bought already is said', async () => {
    let x = await open({ query: { lot: '7' }, signedIn: false });
    expect(x.q('service-pay')).toBeNull();
    expect(x.q('report-signin')!.getAttribute('href')).toBe('/signin?next=%2Fhistory-report%3Flot%3D7');
    TestBed.resetTestingModule();
    x = await open({ query: { lot: '7' }, reports: [{ id: 'old', lot: 7, status: 'ready', at: '2026-12-20T01:00:00Z', what: 'x', sale: {} }] });
    expect(x.q('report-again')!.textContent!.trim()).toBe('You bought one for it on 20 December 2026. See it ›');
    expect(x.q('report-again')!.querySelector('a')!.getAttribute('href')).toBe('/account/reports/old');
  });

  it('while they\'re off, it says so and where to search the PPSR', async () => {
    const { q } = await open({ vehicle: { check: null, report: null, inspections: false, mechanics: false } });
    expect(q('report-off')!.textContent).toBe("History reports aren't available right now.");
    expect(q('service-pay')).toBeNull();
    expect(q('report-buy')!.textContent).toContain('You can search the PPSR yourself, with its VIN, at ppsr.gov.au.');
    expect(q('report-mine')!.getAttribute('href')).toBe('/account/reports');
    // the example can still be read
    expect(q('report-example')).not.toBeNull();
  });
});
