import { afterEach, describe, expect, it, vi } from 'vitest';
import { Component, DOCUMENT, TransferState, makeStateKey } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { pageMeta, type PageInfo } from './meta';
import type { SiteConfig } from './site';

@Component({ selector: 'tb-meta-host', template: '' })
class Host {
  readonly set = pageMeta();
}

function setUp() {
  TestBed.configureTestingModule({});
  // the site's settings as the server hands them over (core/site.ts)
  TestBed.inject(TransferState).set(makeStateKey<SiteConfig>('tb-site'), { apiOrigin: '', publicOrigin: 'https://tyrebiter.com.au', photoBase: '', testMode: false, legalName: 'Tyrebiter', abn: '', phone: '', email: '', address: '', securityEmail: '' });
  const fixture = TestBed.createComponent(Host);
  return { fixture, set: (i: PageInfo) => fixture.componentInstance.set(i), doc: TestBed.inject(DOCUMENT) };
}

const canonical = (doc: Document) => doc.head.querySelectorAll('link[rel="canonical"]');
const data = (doc: Document) => doc.head.querySelectorAll('script[data-tb-ld]');
const robots = (doc: Document) => doc.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;

afterEach(() => { TestBed.resetTestingModule(); vi.unstubAllGlobals(); });

describe('pageMeta', () => {
  it('sets the title, description, canonical address and structured data', () => {
    const { set, doc } = setUp();
    set({ title: 'Cars for sale in Australia', description: 'Cars for sale.', path: '/for-sale/cars', data: [{ '@type': 'BreadcrumbList', name: '</script><b>' }] });
    expect(TestBed.inject(Title).getTitle()).toBe('Cars for sale in Australia · Tyrebiter');
    expect(doc.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Cars for sale.');
    expect([...canonical(doc)].map((l) => l.getAttribute('href'))).toEqual(['https://tyrebiter.com.au/for-sale/cars']);
    expect(data(doc)).toHaveLength(1);
    // never a way out of the script element
    expect(data(doc)[0].textContent).toBe('[{"@type":"BreadcrumbList","name":"\\u003c/script>\\u003cb>"}]');
    expect(robots(doc)).toBeNull();
  });

  it("takes over what's already there (the server's) rather than adding more, and keeps an empty page out of search", () => {
    const { set, doc } = setUp();
    set({ title: 'One', path: '/one', data: [{ a: 1 }] });
    set({ title: 'Two', path: '/two', noindex: true });
    expect([...canonical(doc)].map((l) => l.getAttribute('href'))).toEqual(['https://tyrebiter.com.au/two']);
    expect(data(doc)).toHaveLength(0);
    expect(robots(doc)).toBe('noindex');
    set({ title: 'Three' });
    expect(canonical(doc)).toHaveLength(0);
  });

  it('makes no script where the browser holds us to our own rules: only what the server wrote is changed', () => {
    vi.stubGlobal('trustedTypes', {});
    const { set, doc } = setUp();
    set({ title: 'Gone to from another page', path: '/two', data: [{ a: 2 }] });
    expect(data(doc)).toHaveLength(0);
    const wrote = doc.createElement('script');
    wrote.setAttribute('type', 'application/ld+json');
    wrote.setAttribute('data-tb-ld', '');
    wrote.appendChild(doc.createTextNode('[{"a":1}]'));
    doc.head.appendChild(wrote);
    set({ title: 'The same page, a moment later', path: '/two', data: [{ a: 3 }] });
    expect([...data(doc)]).toEqual([wrote]);
    expect(wrote.textContent).toBe('[{"a":3}]');
    set({ title: 'With nothing to say', path: '/two' });
    expect(data(doc)).toHaveLength(0);
  });

  it('takes it all away when the page goes', () => {
    const { fixture, set, doc } = setUp();
    set({ title: 'Gone', path: '/gone', noindex: true, data: [{ a: 1 }] });
    fixture.destroy();
    expect(canonical(doc)).toHaveLength(0);
    expect(data(doc)).toHaveLength(0);
    expect(robots(doc)).toBeNull();
  });
});
