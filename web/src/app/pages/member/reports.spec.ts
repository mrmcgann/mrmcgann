import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { ReportPage } from './report';
import { ReportsPage } from './reports';

const wait = () => new Promise((r) => setTimeout(r, 0));
const sale = (o: object = {}) => ({ id: 41, ref: 'SV-00041', kind: 'report', status: 'paid', how: 'card', amount: 24.95, ...o });
const row = (o: object = {}) => ({ id: 'r1', what: '2016 Mazda CX-5 Maxx Sport', status: 'ready', at: '2026-12-28T00:10:00Z', lot: 7, sale: sale(), ...o });
const session = { member: async () => true, me: signal(null), profile: signal(null), signedIn: signal(true) };

async function list(o: { query?: Record<string, string>; reports?: unknown[]; confirm?: () => Observable<unknown> } = {}) {
  const sent: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(o.query ?? {}) } } },
      { provide: Session, useValue: session },
      { provide: Api, useValue: {
        get: (path: string) => of(path === '/api/app/config' ? { vehicle: { check: 6.6, report: 24.95, inspections: false, mechanics: false } } : { reports: o.reports ?? [row()] }),
        post: (path: string, body: unknown) => { sent.push([path, body]); return (o.confirm ?? (() => of({ ok: true, paid: true, report: { id: 'r1', status: 'ready' } })))(); },
      } },
    ],
  });
  const went: unknown[] = [];
  TestBed.inject(Router).navigate = (async (to: unknown) => { went.push(to); return true; }) as Router['navigate'];
  const f = TestBed.createComponent(ReportsPage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return { sent, went, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('The history reports they\'ve bought (migration 160)', () => {
  it('each with where it\'s up to, opened on its own page', async () => {
    const { q } = await list({ reports: [row({ id: 'r2', status: 'waiting' }), row(), row({ id: 'r3', status: 'failed', sale: sale({ status: 'refunded' }) })] });
    expect(q('report-r2')!.textContent).toContain('On its way');
    expect(q('report-r1')!.textContent).toContain('28 December 2026');
    expect(q('report-r1')!.getAttribute('href')).toBe('/account/reports/r1');
    expect(q('report-r3')!.textContent).toContain("Couldn't be read, refunded");
    expect(q('reports-buy')).not.toBeNull();
  });

  it('none yet', async () => {
    const { q } = await list({ reports: [] });
    expect(q('reports-none')!.textContent).toBe("You haven't bought any reports yet.");
  });

  it('back from Stripe\'s page or the bank\'s: confirmed, and the report opened; one that didn\'t go through is said', async () => {
    let x = await list({ query: { service: '41', session: 'cs_test_1' } });
    expect(x.sent).toEqual([['/api/services/confirm', { sessionId: 'cs_test_1' }]]);
    expect(x.went).toEqual([['/account/reports', 'r1']]);
    TestBed.resetTestingModule();
    x = await list({ query: { service: '41', payment_intent: 'pi_9' }, confirm: () => throwError(() => new HttpErrorResponse({ status: 409, error: { error: "That payment hasn't gone through. Your card hasn't been charged." } })) });
    expect(x.sent).toEqual([['/api/services/confirm', { intentId: 'pi_9' }]]);
    expect(x.q('reports-error')!.textContent).toBe("That payment hasn't gone through. Your card hasn't been charged.");
    expect(x.went).toEqual([]);
    expect(x.q('reports-list')).not.toBeNull();
  });
});

const doc = (o: object = {}) => ({ ...row(), sections: [{ key: 'stolen', title: 'Reported stolen', look: 'ok', says: 'Not recorded as stolen', rows: [], notes: [] },
  { key: 'km', title: 'Kilometres', look: 'note', says: 'The kilometres go down', rows: [{ label: '4 April 2019', value: '45,200 km' }], notes: ['Ask the seller.'] }], foot: 'Read on 28 December 2026.', certificate: true, ...o });

async function one(answers: (() => Observable<unknown>)[]) {
  let n = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'r1' }) } } },
      { provide: Session, useValue: session },
      { provide: Api, useValue: { get: () => (answers[Math.min(n++, answers.length - 1)])() } },
    ],
  });
  const f = TestBed.createComponent(ReportPage);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, asked: () => n, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('One vehicle history report (migration 160)', () => {
  afterEach(() => vi.useRealTimers());

  it('in words, with its PDF, its PPSR certificate, its tax invoice and the listing', async () => {
    const { f, q } = await one([() => of(doc())]);
    for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
    expect(q('report-stolen')!.dataset['look']).toBe('ok');
    expect(q('report-km')!.textContent).toContain('45,200 km');
    expect(q('report-foot')!.textContent).toBe('Read on 28 December 2026.');
    expect(q('report-pdf')!.getAttribute('href')).toBe('/api/reports/r1/pdf');
    expect(q('report-certificate')!.getAttribute('href')).toBe('/api/reports/r1/certificate');
    expect(q('report-invoice')!.getAttribute('href')).toBe('/api/services/41/invoice');
    expect(q('report-listing')!.getAttribute('href')).toBe('/lot/7');
  });

  it('while it\'s on its way it looks again by itself, and says when it\'s taking a while', async () => {
    vi.useFakeTimers();
    let ready = false;
    const { f, q, asked } = await one([() => of(doc(ready ? {} : { status: 'waiting', sections: [] }))]);
    await vi.advanceTimersByTimeAsync(10);
    f.detectChanges();
    expect(q('report-waiting')!.textContent).toContain("We're getting it now.");
    expect(q('report-pdf')).toBeNull();
    await vi.advanceTimersByTimeAsync(24_000);
    f.detectChanges();
    expect(q('report-waiting')!.textContent).toContain('taking longer than usual');
    const before = asked();
    ready = true;
    await vi.advanceTimersByTimeAsync(16_000);
    f.detectChanges();
    expect(asked()).toBeGreaterThan(before);
    expect(q('report-waiting')).toBeNull();
    expect(q('report-pdf')).not.toBeNull();
    const after = asked();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked()).toBe(after);
  });

  it('one that couldn\'t be read, one on a business\'s account, and one that isn\'t theirs', async () => {
    let x = await one([() => of(doc({ status: 'failed', sections: [], sale: sale({ status: 'refunded' }) }))]);
    for (let i = 0; i < 4; i++) { await wait(); x.f.detectChanges(); }
    expect(x.q('report-failed')!.textContent).toBe("We couldn't get this one, so we've given your money back.");
    expect(x.q('report-refunded')!.textContent).toBe('Refunded');
    TestBed.resetTestingModule();
    x = await one([() => of(doc({ certificate: false, lot: null, sale: sale({ how: 'account' }) }))]);
    for (let i = 0; i < 4; i++) { await wait(); x.f.detectChanges(); }
    expect([x.q('report-invoice'), x.q('report-certificate'), x.q('report-listing')]).toEqual([null, null, null]);
    TestBed.resetTestingModule();
    x = await one([() => throwError(() => new HttpErrorResponse({ status: 404 }))]);
    for (let i = 0; i < 4; i++) { await wait(); x.f.detectChanges(); }
    expect(x.q('report-missing')!.textContent).toBe("We couldn't find that report in your account.");
  });
});
