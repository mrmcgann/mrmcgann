import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { DEVELOPER_PAGE, PARTNER_ENDPOINTS, PARTNER_ERRORS, partnerFields } from '@/lib/partnerApi';
import { Site } from '../core/site';
import { DevelopersPage } from './developers';

describe('the partner API reference', () => {
  it('shows how to connect, every call, field, status and error, with examples at the site\'s own address', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Site, useValue: { config: { publicOrigin: 'https://tyrebiter.example' } } }],
    });
    const fixture = TestBed.createComponent(DevelopersPage);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    expect(el.querySelector('h1')!.textContent).toBe(DEVELOPER_PAGE.title);
    expect(TestBed.inject(Title).getTitle()).toBe(`${DEVELOPER_PAGE.title} · Tyrebiter`);
    expect(q('dv-endpoints')!.querySelectorAll('tbody tr').length).toBe(PARTNER_ENDPOINTS.length);
    expect(q('dv-endpoints')!.textContent).toContain('/api/partner/v1/stock/{stock_number}');
    expect(q('dv-errors')!.querySelectorAll('tbody tr').length).toBe(PARTNER_ERRORS.length);
    // a listing's fields are the stock file's own, by their keys, never its stock number or status (the address and DELETE say those)
    expect(q('dv-stock')!.querySelectorAll('tbody tr').length).toBe(partnerFields().length);
    expect(q('dv-field-asking_price')!.textContent).toContain('Yes');
    expect(q('dv-field-stock_ref')).toBeNull();
    expect(q('dv-example-token')!.textContent).toContain('https://tyrebiter.example/api/partner/token');
    expect(q('dv-example-put')!.textContent).toContain('curl -X PUT https://tyrebiter.example/api/partner/v1/stock/U1234');
    // top picks, chosen by the software (migration 108's, as dealer software chooses a dealer's Top Picks on the reference site)
    expect(q('dv-top-picks')!.textContent).toContain(DEVELOPER_PAGE.topPicks[0]);
    expect(q('dv-example-picks')!.textContent).toContain('curl -X PUT https://tyrebiter.example/api/partner/v1/top-picks');
    expect(q('dv-endpoints')!.textContent).toContain('/api/partner/v1/top-picks');
    expect(q('dv-rules')!.textContent).toContain(DEVELOPER_PAGE.rules[0]);
    // no secret or key of anyone's in the examples: only placeholders
    expect(el.textContent).not.toMatch(/tbs_[A-Za-z0-9_-]{8}|tbt_[A-Za-z0-9_-]{8}/);
  });
});
