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
  if (f.componentInstance instanceof SiteHeader) f.componentInstance.open.set('menu');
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

describe('The header with a keyboard alone', () => {
  async function header() {
    links(SiteHeader);
    const f = TestBed.createComponent(SiteHeader);
    document.body.append(f.nativeElement as HTMLElement);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const key = (key: string, more: KeyboardEventInit = {}) => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more })); f.detectChanges(); };
    return { f, el, key, more: [...el.querySelectorAll<HTMLButtonElement>('.nav-more')] };
  }

  it('each category has an arrow beside it that opens its menu and says so; Escape shuts it and gives the keyboard back', async () => {
    const { f, el, key, more } = await header();
    const cars = more[0];
    expect(cars.getAttribute('aria-label')).toBe(`${cars.previousElementSibling!.textContent} menu`);
    expect(cars.getAttribute('aria-expanded')).toBe('false');
    cars.focus();
    cars.click();
    f.detectChanges();
    expect(cars.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.nav-group.open .nav-menu a')!.textContent).toBeTruthy();
    el.querySelector<HTMLElement>('.nav-group.open .nav-menu a')!.focus();
    key('Escape');
    expect(cars.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(cars);
    el.remove();
  });

  it('one menu at a time, and moving on shuts it', async () => {
    const { f, el, more } = await header();
    more[0].click();
    f.detectChanges();
    more[1].click();
    f.detectChanges();
    expect(el.querySelectorAll('.nav-group.open').length).toBe(1);
    el.querySelector<HTMLElement>('[data-testid="nav-watchlist"]')!.focus();
    f.detectChanges();
    expect(el.querySelectorAll('.nav-group.open').length).toBe(0);
    el.remove();
  });

  it('no single key does anything by itself: search is Ctrl or Command with K', async () => {
    const { el, key, f } = await header();
    el.querySelector<HTMLElement>('[data-testid="nav-watchlist"]')!.focus();
    key('/');
    key('k');
    expect(f.componentInstance.open()).toBe('');
    key('k', { ctrlKey: true });
    expect(f.componentInstance.open()).toBe('search');
    el.remove();
  });

  it('a count says what it counts, after the name people see', async () => {
    const { el } = await header();
    for (const a of el.querySelectorAll('.hd-item')) expect(a.getAttribute('aria-label')).toBeNull();
    el.remove();
  });
});
