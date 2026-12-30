import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError, type Observable } from 'rxjs';
import { PRICE_GUIDE } from '@/lib/priceGuide';
import { BLANK_LISTING, type ListingForm, type SaleKind } from '@/lib/listItem';
import { Api } from '../core/api';
import { PriceGuideBox } from './price-guide';
import { fakeApi } from '../../testing/fake-api';

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ute = (over: Partial<ListingForm> = {}): ListingForm => ({
  ...BLANK_LISTING, category: 'cars', kind: 'ute', title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', year: '2018', odometer: '84000', ...over,
});
const GUIDE = {
  parts: false, how: 'near', sold: { n: 5, low: 19000, mid: 20000, high: 22000 }, auctions: { closed: 7, sold: 5, start: 10000 },
  for_sale: { n: 6, low: 22000, high: 25000 }, search: '/auctions?cat=cars&make=Toyota&model=HiLux', closed: '/auctions?cat=cars&make=Toyota&model=HiLux&view=closed',
};

async function guide(answer: () => Observable<unknown>, sale: SaleKind, form = ute()) {
  const sent: unknown[] = [];
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: fakeApi({ post: (path: string, body: unknown) => { sent.push({ path, body }); return answer(); } }) }] });
  const fixture = TestBed.createComponent(PriceGuideBox);
  fixture.componentRef.setInput('form', form);
  fixture.componentRef.setInput('lotId', 41);
  fixture.componentRef.setInput('sale', sale);
  const used: unknown[] = [];
  fixture.componentInstance.use.subscribe((u) => used.push(u));
  const settle = async () => { fixture.detectChanges(); await later(400); fixture.detectChanges(); await later(0); fixture.detectChanges(); };
  await settle();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const lines = () => [...el.querySelectorAll('[data-testid^="price-guide-line-"]')].map((p) => p.textContent);
  return { fixture, el, q, lines, sent, used, settle };
}

describe('the price guide', () => {
  it("says what similar listings sold for, how auctions went, and suggests an auction's starting price", async () => {
    const g = await guide(() => of(GUIDE), 'auction');
    expect(g.sent).toEqual([{ path: '/api/listings/price-guide', body: { id: 41, form: ute() } }]);
    expect(g.lines()).toEqual([
      'Similar listings sold for $19,000 to $22,000 on Tyrebiter in the last 12 months (the middle half of 5 sales), and the middle price was $20,000.',
      '5 of 7 similar auctions in the last 12 months sold. Those that sold started at about $10,000.',
      '6 similar listings are for sale now, the middle half priced $22,000 to $25,000.',
      'Similar means the same make and model, within 2 years of yours and with about the same kilometres.',
      PRICE_GUIDE.note,
    ]);
    expect(g.q('price-guide-use')!.textContent!.trim()).toBe('Use $10,000 as my starting price');
    g.q('price-guide-use')!.click();
    expect(g.used).toEqual([{ key: 'start_price', amount: 10000, label: 'Use $10,000 as my starting price' }]);
    expect(g.q('price-guide-search')!.getAttribute('href')).toBe(GUIDE.search);
    expect(g.q('price-guide-search')!.getAttribute('target')).toBe('_blank');
    expect(g.q('price-guide-closed')!.getAttribute('href')).toBe(GUIDE.closed);

    // an asking price is the middle price they sold for, with no auctions line
    g.fixture.componentRef.setInput('sale', 'classified');
    g.fixture.detectChanges();
    expect(g.lines().length).toBe(4);
    expect(g.q('price-guide-use')!.textContent!.trim()).toBe('Use $20,000 as my asking price');
    // the same details aren't asked again
    expect(g.sent.length).toBe(1);
  });

  it("asks again when what it goes on changes, says what's missing, and says so when it can't", async () => {
    let answer: Observable<unknown> = of({ why: 'details', parts: false });
    const g = await guide(() => answer, 'auction', ute({ make: '', model: '' }));
    expect(g.lines()).toEqual([PRICE_GUIDE.details]);
    expect(g.q('price-guide-use')).toBeNull();
    expect(g.q('price-guide-search')).toBeNull();
    answer = of({ parts: false, how: 'any', sold: null, auctions: { closed: 2, sold: 0, start: null }, for_sale: null, search: '/auctions?cat=cars', closed: '/auctions?cat=cars&view=closed' });
    g.fixture.componentRef.setInput('form', ute());
    await g.settle();
    expect(g.sent.length).toBe(2);
    expect(g.lines()).toEqual([PRICE_GUIDE.few]);
    expect(g.q('price-guide-use')).toBeNull();
    answer = throwError(() => new HttpErrorResponse({ status: 429 }));
    g.fixture.componentRef.setInput('form', ute({ year: '2019' }));
    await g.settle();
    expect(g.q('price-guide-failed')!.textContent).toBe(PRICE_GUIDE.many);
    answer = throwError(() => new HttpErrorResponse({ status: 500 }));
    g.fixture.componentRef.setInput('form', ute({ year: '2020' }));
    await g.settle();
    expect(g.q('price-guide-failed')!.textContent).toBe(PRICE_GUIDE.failed);
    TestBed.resetTestingModule();

    // a category that isn't sold here shows nothing
    const none = await guide(() => of({ why: 'category' }), 'auction', ute({ category: 'utes' }));
    expect(none.q('price-guide')).toBeNull();
  });
});
