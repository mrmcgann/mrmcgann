import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StaffAction } from './staff-action';

function button(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(StaffAction);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  const said: unknown[] = [];
  f.componentInstance.done.subscribe((x) => said.push(x));
  f.detectChanges();
  return { f, el: f.nativeElement as HTMLElement, said, http: TestBed.inject(HttpTestingController) };
}

describe('StaffAction', () => {
  it('asks for the reason and to confirm, then posts it with the payload and hands back what the API said', async () => {
    const { f, el, said, http } = button({ action: 'listing-withdraw', payload: { lotId: 7 }, label: 'Take it down', tone: 'bad', field: { name: 'reason', placeholder: 'Why (the seller is told)' }, confirmText: 'The seller is told why.', testid: 'take-down' });
    const open = el.querySelector('[data-testid="take-down"]') as HTMLButtonElement;
    expect(open.textContent).toContain('Take it down');
    expect(open.className).toBe('btn btn-soft');
    open.click();
    f.detectChanges();
    expect(el.textContent).toContain('The seller is told why.');
    const input = el.querySelector('input') as HTMLInputElement;
    input.value = 'A scam';
    input.dispatchEvent(new Event('input'));
    const go = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Confirm') as HTMLButtonElement;
    go.click();
    const req = http.expectOne((r) => r.url.endsWith('/api/admin/listing-withdraw'));
    expect(req.request.body).toEqual({ lotId: 7, reason: 'A scam' });
    req.flush({ ok: true, note: 'Taken down. The seller and 2 bidders were told.' });
    await f.whenStable();
    f.detectChanges();
    expect(said).toEqual([{ ok: true, note: 'Taken down. The seller and 2 bidders were told.' }]);
    expect(el.querySelector('[data-testid="take-down"]')).not.toBeNull();
  });

  it('where all the page does is draw itself again, says it worked to somebody who cannot see that', async () => {
    const { f, el, http } = button({ action: 'report', payload: { reportId: 'r1' }, label: 'Mark reviewed', tone: 'soft', says: '' });
    expect(el.querySelector('[role="status"]')).toBeNull();
    (el.querySelector('button') as HTMLButtonElement).click();
    http.expectOne((r) => r.url.endsWith('/api/admin/report')).flush({ ok: true });
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Mark reviewed: done.');
  });

  it('runs straight away when there is nothing to ask, and shows a refusal in the API\'s words', async () => {
    const { f, el, said, http } = button({ action: 'report', payload: { reportId: 'r1' }, label: 'Mark reviewed', tone: 'soft' });
    (el.querySelector('button') as HTMLButtonElement).click();
    http.expectOne((r) => r.url.endsWith('/api/admin/report')).flush({ error: 'Admins only.' }, { status: 403, statusText: 'Forbidden' });
    await f.whenStable();
    f.detectChanges();
    expect(said).toEqual([]);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Admins only.');
  });
});
