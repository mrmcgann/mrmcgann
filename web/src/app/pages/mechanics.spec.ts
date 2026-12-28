import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../core/api';
import { Site } from '../core/site';
import { MechanicsPage } from './mechanics';

const wait = () => new Promise((r) => setTimeout(r, 0));
const shop = { slug: 'range-autos', name: 'Range Autos', logo_url: null, colour: '#0B6E4F', street: '1 Ruthven St', suburb: 'Toowoomba', state: 'QLD', postcode: '4350', phone: '07 4600 0000', link: 'https://range.example/workshop', licence: null, distance: 0 };
const online = { id: 'm1', kind: 'mechanic', slug: 'sample-garage', name: 'Sample Garage Finder', active: true, referral_url: 'https://m.example', states: [], categories: [], blurb: 'Quotes from garages near you.', commission_note: 'We may be paid a fee.', price_from: null, sample: false, sponsored: false };

async function open(o: { near?: string; within?: string; found?: unknown; partners?: unknown[]; on?: boolean } = {}) {
  const asked: unknown[] = [];
  const map = convertToParamMap({ ...(o.near ? { near: o.near } : {}), ...(o.within ? { within: o.within } : {}) });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(map), snapshot: { queryParamMap: map } } },
      { provide: Site, useValue: { config: {}, storeImage: (p: string) => p } },
      { provide: Api, useValue: { get: (path: string, params?: unknown) => {
        if (path === '/api/mechanics') { asked.push(params); return of(o.found ?? { within: 50, workshops: [shop, { ...shop, slug: 'tweed-auto', name: 'Tweed Auto', state: 'NSW', licence: 'MVRL 54321', link: null, phone: null, distance: 31 }] }); }
        return of(path === '/api/partners' ? { partners: o.partners ?? [online] } : { vehicle: { mechanics: o.on ?? true } });
      } } },
    ],
  });
  const f = TestBed.createComponent(MechanicsPage);
  const went: unknown[] = [];
  TestBed.inject(Router).navigate = (async (_: unknown, extra: { queryParams?: unknown }) => { went.push(extra.queryParams); return true; }) as Router['navigate'];
  f.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return { f, asked, went, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('Find a mechanic (migration 160)', () => {
  it('asks where first; the companies that book online are there straight away', async () => {
    const { q, asked, f, went } = await open();
    expect(asked).toEqual([]);
    expect(q('near-input')).not.toBeNull();
    expect(q('mechanics-list')).toBeNull();
    expect(q('mechanic-book-sample-garage')!.getAttribute('href')).toBe('/go/sample-garage?src=mechanics');
    expect(q('mechanics-note')!.textContent).toContain('we may be paid a commission');
    f.componentInstance.to({ near: 'Toowoomba, QLD 4350', within: '', state: '', district: '' });
    f.componentInstance.to({ within: '25' });
    expect(went).toEqual([{ near: 'Toowoomba, QLD 4350', within: null }, { within: '25' }]);
  });

  it('near a place: the workshops on Tyrebiter, nearest first, with how to reach each', async () => {
    const { q, asked } = await open({ near: 'Toowoomba, QLD 4350', within: '50' });
    expect(asked).toEqual([{ near: 'Toowoomba, QLD 4350', within: '50' }]);
    expect(q('mechanics-found')!.textContent).toBe('2 within 50 km of Toowoomba');
    const first = q('mechanic-range-autos')!;
    expect(first.textContent).toContain('1 Ruthven St, Toowoomba QLD 4350');
    expect(first.textContent).toContain('Under 1 km away');
    expect([...first.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['tel:0746000000', 'https://range.example/workshop', '/stores/range-autos']);
    expect(first.querySelector('a[href^="https://range"]')!.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(q('mechanic-tweed-auto')!.textContent).toContain('Repairer licence MVRL 54321');
    expect(q('near-clear')).toBeNull();
  });

  it('nobody near, and not available at all', async () => {
    let x = await open({ near: 'Birdsville, QLD 4482', found: { within: 50, workshops: [] }, partners: [] });
    expect(x.q('mechanics-found')!.textContent).toBe('No businesses on Tyrebiter have a workshop within 50 km of Birdsville yet.');
    expect(x.q('mechanics-online')).toBeNull();
    // a link with a place there isn't
    TestBed.resetTestingModule();
    x = await open({ near: 'Nowhere, QLD 0000', found: { within: 50, workshops: null }, partners: [] });
    expect(x.q('mechanics-found')).toBeNull();
    expect(x.q('mechanics-unknown')!.textContent).toBe("We don't know that place. Start typing your suburb or postcode, then pick it from the list.");
    TestBed.resetTestingModule();
    x = await open({ on: false, partners: [] });
    expect(x.q('mechanics-off')!.textContent).toBe("Find a mechanic isn't available yet.");
    expect(x.q('mechanics-near')).toBeNull();
  });
});
