import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { Site, type SiteConfig } from '../core/site';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

/** The header's or footer's links, with what's on beside a vehicle (migration 160) and Value my car (161). */
function links(what: typeof SiteFooter | typeof SiteHeader, vehicle?: { report: boolean; inspections: boolean; mechanics: boolean }, value?: boolean, more: Partial<SiteConfig> = {}): string[] {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Site, useValue: { config: { email: 'help@tyrebiter.com.au', vehicle, value, ...more } } }, { provide: Api, useValue: { get: () => of({}) } },
      { provide: Session, useValue: { hasCookie: () => false, signedIn: signal(false), me: signal(null), profile: signal(null), load: async () => null } }],
  });
  const f = TestBed.createComponent<SiteFooter | SiteHeader>(what as typeof SiteFooter);
  // the phone's menu, drawn once it's opened
  if (f.componentInstance instanceof SiteHeader) f.componentInstance.menuOpen.set(true);
  f.detectChanges();
  return [...(f.nativeElement as HTMLElement).querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
}
const PAGES = ['/history-report', '/inspections', '/mechanics'];

describe('The menus: history reports, inspections and mechanics (migration 160)', () => {
  it('are there only while each is on, the mechanics beside Finance on a wide screen too', () => {
    for (const what of [SiteFooter, SiteHeader]) {
      expect(PAGES.filter((p) => links(what).includes(p))).toEqual([]);
      expect(PAGES.filter((p) => links(what, { report: true, inspections: false, mechanics: true }).includes(p))).toEqual(['/history-report', '/mechanics']);
      expect(PAGES.filter((p) => links(what, { report: true, inspections: true, mechanics: true }).includes(p))).toEqual(PAGES);
    }
    // in the phone's menu, and in the second row's Finance & services
    for (const p of PAGES) expect(links(SiteHeader, { report: true, inspections: true, mechanics: true }).filter((x) => x === p).length).toBe(2);
  });

  it('Value my car is there once it can price enough to be any use (migration 161)', () => {
    for (const what of [SiteFooter, SiteHeader]) {
      expect(links(what)).not.toContain('/value-my-car');
      expect(links(what, undefined, false)).not.toContain('/value-my-car');
      expect(links(what, undefined, true)).toContain('/value-my-car');
    }
    expect(links(SiteHeader, undefined, true).filter((p) => p === '/value-my-car').length).toBe(2);
  });

  it('Reviews & advice once there is something to read, and the New Car Showroom: ours, a partner’s own website, or not at all (migration 168)', () => {
    const partner = 'https://motoring.example/new';
    for (const what of [SiteFooter, SiteHeader]) {
      expect(links(what).filter((p) => /new-cars|reviews-advice|motoring/.test(p))).toEqual([]);
      const ours = links(what, undefined, undefined, { reading: true, showroom: { show: 'ours' } });
      expect(ours).toContain('/new-cars');
      expect(ours).toContain('/reviews-advice');
      const theirs = links(what, undefined, undefined, { showroom: { show: 'partner', name: 'Sample Motoring', url: partner } });
      expect(theirs).toContain(partner);
      expect(theirs).not.toContain('/new-cars');
    }
    // on a wide screen's second row too, where finance, insurance and what's beside a vehicle share one menu
    expect(links(SiteHeader, undefined, undefined, { reading: true, showroom: { show: 'ours' } }).filter((p) => p === '/new-cars').length).toBe(2);
  });
});
