import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SalePrice, type SaleLot } from './sale-price';

const day = 86_400_000;

async function box(lot: SaleLot) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(SalePrice);
  f.componentRef.setInput('lot', lot);
  await f.whenStable();
  return { f, el: f.nativeElement as HTMLElement };
}

const click = (el: HTMLElement, id: string) => (el.querySelector(`[data-testid="${id}"]`) as HTMLElement).click();
const type = (el: HTMLElement, id: string, v: string) => {
  const i = el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
  i.value = v;
  i.dispatchEvent(new Event('input'));
};

describe('SalePrice', () => {
  it("one that's plus GST: they type the full price, and see what buyers will (migration 164)", async () => {
    const { f, el } = await box({ id: 7, asking_price: 49500, price_type: 'plus_gst', sale_from: new Date(Date.now() - day).toISOString() });
    click(el, 'sale-open-7');
    await f.whenStable();
    const line = () => el.querySelector('[data-testid="sale-shows-7"]')!.textContent;
    expect(line()).toBe('A sale price is the full price, including GST. Buyers would see $45,000 + GST beside it.');
    type(el, 'sale-price-7', '44,000');
    await f.whenStable();
    expect(line()).toBe('A sale price is the full price, including GST. Buyers would see $40,000 + GST beside it.');
    f.componentRef.setInput('lot', { id: 7, asking_price: 49500, price_type: 'asking', sale_from: new Date(Date.now() - day).toISOString() });
    await f.whenStable();
    expect(el.querySelector('[data-testid="sale-shows-7"]')).toBeNull();
  });

  it("says when it can go on sale while its price hasn't held 28 days", async () => {
    const { el } = await box({ id: 7, asking_price: 10000, sale_from: new Date(Date.now() + 3 * day).toISOString() });
    expect(el.querySelector('[data-testid="sale-later-7"]')?.textContent).toMatch(/^It can go on sale from \w+ \d+ \w+, once its price has been the same for 28 days\.$/);
    expect(el.querySelector('[data-testid="sale-start-7"]')).toBeNull();
  });

  it('starts a sale at least 5% off, for the days chosen, and says it started', async () => {
    const { f, el } = await box({ id: 7, asking_price: 10000, sale_from: new Date(Date.now() - day).toISOString() });
    click(el, 'sale-open-7');
    await f.whenStable();
    expect(el.textContent).toContain('Show a lower price, at least 5% off, for up to 28 days.');
    type(el, 'sale-price-7', '$9,600');
    click(el, 'sale-start-7');
    await f.whenStable();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('A sale price is whole dollars, $9,500 or less.');
    type(el, 'sale-price-7', '$9,000');
    click(el, 'sale-start-7');
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/api/seller/sale-price'));
    expect(req.request.body).toEqual({ lotId: 7, price: 9000, days: 28 });
    req.flush({ ok: true, sale: { price: 9000, was: 10000, ends_at: new Date(Date.now() + 28 * day).toISOString() } });
    await f.whenStable();
    expect(el.querySelector('[role="status"]')?.textContent).toBe("It's on sale. Everyone watching it has been told the price dropped.");
  });

  it('during a sale, says so, goes only lower and can end it', async () => {
    const ends = new Date(Date.now() + 5 * day).toISOString();
    const { f, el } = await box({ id: 8, asking_price: 9000, was_price: 10000, sale_ends_at: ends });
    expect(el.querySelector('[data-testid="sale-on-8"]')?.textContent).toMatch(/^On sale at \$9,000, was \$10,000, until \w+ \d+ \w+\.$/);
    click(el, 'sale-open-8');
    await f.whenStable();
    expect(el.querySelector('[data-testid="sale-days-8"]')).toBeNull();
    type(el, 'sale-price-8', '9000');
    click(el, 'sale-start-8');
    await f.whenStable();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('A sale price is whole dollars, $8,999 or less.');
    click(el, 'sale-end-8');
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/api/seller/sale-price'));
    expect(req.request.body).toEqual({ lotId: 8, end: true });
    req.flush({ ok: true, sale: null, ended: true });
    await f.whenStable();
    expect(el.querySelector('[role="status"]')?.textContent).toBe("The sale's over: it's back to its price.");
  });
});
