import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { API_DOCS, API_ENDPOINTS, API_ERRORS, API_FIELDS } from '@/lib/publicApi';
import { Site } from '../core/site';
import { DevelopersApiPage } from './developers-api';

describe('the Tyrebiter API reference', () => {
  it('shows who it is for, registering, allowing, tokens, every method, field and error, with examples at the site\'s own address', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Site, useValue: { config: { publicOrigin: 'https://tyrebiter.example' } } }],
    });
    const fixture = TestBed.createComponent(DevelopersApiPage);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    expect(el.querySelector('h1')!.textContent).toBe(API_DOCS.title);
    expect(TestBed.inject(Title).getTitle()).toBe(`${API_DOCS.title} · Tyrebiter`);
    // for businesses' own listings, never buyer tools (the reference site's API since 10 April 2026)
    expect(el.textContent).toContain(API_DOCS.forWhom[1]);
    expect(q('dva-authorise')!.textContent).toBe('https://tyrebiter.example/oauth/authorise');
    expect(q('dva-methods')!.querySelectorAll('tbody tr').length).toBe(API_ENDPOINTS.length);
    expect(q('dva-methods')!.textContent).toContain('/api/v1/listings/{id}/list');
    expect(q('dva-methods')!.textContent).not.toMatch(/\/bid|watchlist|buy-now/);
    expect(q('dva-fields')!.querySelectorAll('tbody tr').length).toBe(API_FIELDS.length);
    expect(q('dva-field-start_price')!.textContent).toContain('whole dollars');
    expect(q('dva-errors')!.querySelectorAll('tbody tr').length).toBe(API_ERRORS.length);
    expect(q('dva-example-token')!.textContent).toContain('https://tyrebiter.example/api/oauth/token');
    expect(q('dva-example-list')!.textContent).toContain('https://tyrebiter.example/api/v1/listings/12345/list');
    expect(q('dva-dealer')!.querySelector('a')!.getAttribute('href')).toBe('/developers');
    // no secret or token of anyone's in the examples: only placeholders
    expect(el.textContent).not.toMatch(/tbs_[A-Za-z0-9_-]{8}|tbx_[A-Za-z0-9_-]{8}|tbr_[A-Za-z0-9_-]{8}/);
  });
});
