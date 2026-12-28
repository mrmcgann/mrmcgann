import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { Partner } from '@/lib/types';
import { Api } from '../core/api';
import { InspectionsPage } from './inspections';

const wait = () => new Promise((r) => setTimeout(r, 0));
const partner = (o: Partial<Partner>): Partner => ({ id: 'p1', kind: 'inspection', slug: 'sample-looks', name: 'Sample Looks', active: true, referral_url: 'https://looks.example', price_from: 289, turnaround: 'The same day',
  blurb: null, commission_note: 'We may be paid a fee.', sponsored: false, sample: false, features: { drive: 'Yes, where it\'s registered' }, states: ['QLD', 'NSW'], categories: ['cars'], sort: 0, ...o }) as unknown as Partner;
const listing = (o: object = {}) => ({ lot: { id: 7, title: '2016 Mazda CX-5', status: 'live', method: 'auction', category: 'cars', state: 'QLD', suburb: 'Toowoomba', postcode: '4350', ...o } });

async function open(o: { query?: Record<string, string>; partners?: Partner[]; lot?: unknown; vehicle?: object } = {}) {
  const map = convertToParamMap(o.query ?? {});
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(map), snapshot: { queryParamMap: map } } },
      { provide: Api, useValue: { lot: () => of(o.lot ?? listing()), get: (path: string) => of(path === '/api/partners' ? { partners: o.partners ?? [partner({})] } : { vehicle: o.vehicle ?? { check: 6.6, report: 24.95, inspections: true, mechanics: true } }) } },
    ],
  });
  const f = TestBed.createComponent(InspectionsPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  return { el, settle, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('Booking a pre-purchase inspection (migration 160)', () => {
  it('for a listing: ask the seller first, then who covers it, booked on their own site with its details', async () => {
    const { q } = await open({ query: { lot: '7' }, partners: [partner({}), partner({ id: 'p2', slug: 'west-only', name: 'West Only', states: ['WA'] }), partner({ id: 'p3', slug: 'trucks-only', categories: ['trucks'] }), partner({ id: 'p4', kind: 'finance', slug: 'a-lender' })] });
    expect(q('inspect-for')!.textContent).toBe('For 2016 Mazda CX-5, in Toowoomba, QLD');
    expect(q('inspect-ask')!.getAttribute('href')).toBe('/lot/7#questions');
    expect(q('inspect-auction')!.textContent).toContain('a winning bid is a purchase');
    expect(q('inspectors')!.querySelectorAll('article').length).toBe(1);
    const card = q('inspector-sample-looks')!;
    expect(card.textContent).toContain('Covers Queensland and New South Wales');
    expect(card.textContent).toContain('From $289');
    expect(card.textContent).toContain('We may be paid a fee.');
    const book = q('inspect-book-sample-looks')!;
    expect(book.getAttribute('href')).toBe('/go/sample-looks?lot=7&src=inspections');
    expect(book.getAttribute('rel')).toBe('sponsored noopener');
    expect(q('inspect-note')!.textContent).toContain('you book with it and pay it');
    expect(q('inspect-state')).toBeNull();
    expect(q('inspect-report')!.getAttribute('href')).toBe('/history-report?lot=7');
    expect(q('inspect-mechanic')!.getAttribute('href')).toBe('/mechanics?near=Toowoomba,%20QLD%204350');
  });

  it('an asking price goes to the box that emails its seller, and says nothing about bidding', async () => {
    const { q } = await open({ query: { lot: '7' }, lot: listing({ method: 'classified' }) });
    expect(q('inspect-ask')!.getAttribute('href')).toBe('/lot/7#bid');
    expect(q('inspect-auction')).toBeNull();
  });

  it('without one: choose where it is, and nobody there yet is said plainly', async () => {
    const { q, settle } = await open();
    expect(q('inspect-for')).toBeNull();
    expect(q('inspector-sample-looks')).not.toBeNull();
    expect(q('inspect-book-sample-looks')!.getAttribute('href')).toBe('/go/sample-looks?src=inspections');
    const s = q('inspect-state') as HTMLSelectElement;
    s.value = 'WA';
    s.dispatchEvent(new Event('change'));
    await settle();
    expect(q('inspect-none')!.textContent).toContain('Nobody we work with covers Western Australia yet.');
  });

  it('with nobody to book with, it says any mechanic they trust can do one', async () => {
    const { q } = await open({ partners: [], vehicle: { check: null, report: null, inspections: false, mechanics: false } });
    expect(q('inspect-off')!.textContent).toContain("We don't have a company to book with yet.");
    expect(q('inspect-off')!.textContent).toContain('Any mechanic you trust can do one');
    expect(q('inspect-report')).toBeNull();
    expect(q('inspect-mechanic')).toBeNull();
  });
});
