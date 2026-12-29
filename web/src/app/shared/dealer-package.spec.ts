import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { type Observable, of, throwError } from 'rxjs';
import { DEALER_WORDS } from '@/lib/dealers';
import { Api } from '../core/api';
import { DealerPackage, type DealerFacts } from './dealer-package';

const wait = () => new Promise((r) => setTimeout(r, 0));
const facts = (more: Partial<DealerFacts> = {}): DealerFacts => ({
  plan: 'store', listing_limit: null, next_plan: null, next_limit: null, next_from: null, cleared: true,
  packages: { lite: 47.3, standard: 81.4, enhanced: 95.7, premium: 162.8, ultimate: 234.3 }, limits: { min: 10, max: 500 }, used: 0, storePrice: 71.5,
  running: false, cancelled: false, ...more,
});

/** The part with its facts, and POST /api/stores/plan answered by answer(). */
async function open(f: DealerFacts, answer: (b: Record<string, unknown>) => Observable<unknown> = () => of({ when: 'set' })) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [{ provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { expect(path).toBe('/api/stores/plan'); sent.push(body); return answer(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerPackage);
  fixture.componentRef.setInput('facts', f);
  let saved = 0;
  fixture.componentInstance.saved.subscribe(() => saved++);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); fixture.detectChanges(); };
  const click = async (id: string) => { q(id)!.click(); fixture.detectChanges(); await settle(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges(); };
  return { el, q, sent, click, type, saved: () => saved };
}

describe('DealerPackage', () => {
  it("shows the reference site's five levels in Australian dollars, and saves the one chosen for the next payment", async () => {
    const { el, q, sent, click, type, saved } = await open(facts());
    expect(el.textContent).toContain('Lite');
    expect(q('dealer-premium')!.closest('label')!.textContent).toContain('$148 + GST each listing a month');
    // what each includes beyond placement: branded listing pages from Enhanced (migration 85) with their dealer services
    // (migration 107), offers from Premium (migrations 84 and 163), and boosts to buy (migration 165)
    expect(q('dealer-extras-lite')).toBeNull();
    expect(q('dealer-extras-standard')).toBeNull();
    expect(q('dealer-extras-enhanced')!.textContent).toMatch(/^Branded listing pages: your store's banner, logo and words on each listing/);
    expect(q('dealer-extras-enhanced')!.textContent).toContain('your dealer services');
    expect(q('dealer-extras-premium')!.textContent).toBe('Branded listing pages with your dealer services, special offers and your own finance offers on your listings, offers to the members watching them, your listings first in our weekly email of listings members might like, emails about your business to members who watch or keep looking at your listings, and 7-day boosts you can buy for everything but cars, parts and gear');
    expect(q('dealer-month')!.textContent).toBe('$65 + GST a month ($71.50)');
    expect((q('dealer-save') as HTMLButtonElement).disabled).toBe(true);
    await click('dealer-premium');
    type('dealer-limit', '20');
    expect(q('dealer-month')!.textContent).toBe('$2,960 + GST a month ($3,256)');
    await click('dealer-save');
    expect(sent).toEqual([{ plan: 'premium', limit: 20, dry: false }]);
    expect(q('dealer-msg')!.textContent).toContain(DEALER_WORDS.saved);
    expect(saved()).toBe(1);
  });

  it('asks a business our team has not cleared to add its licence, and offers no level', async () => {
    const { q } = await open(facts({ cleared: false }));
    expect(q('dealer-needs-clearing')!.textContent).toContain('licensed motor dealers');
    expect((q('dealer-ultimate') as HTMLInputElement).disabled).toBe(true);
    expect((q('dealer-store') as HTMLInputElement).disabled).toBe(false);
  });

  it('checks a change while paying first (when it starts and what it costs), then makes it', async () => {
    const answers: Record<string, unknown>[] = [
      { when: 'now', price: 7029, from_price: 3256, until: '2027-01-20T02:00:00.000Z', used: 12, over: 0 },
      { when: 'now', price: 7029, from_price: 3256, until: '2027-01-20T02:00:00.000Z', down: 0 },
    ];
    const { q, sent, click, type, saved } = await open(facts({ plan: 'premium', listing_limit: 20, used: 12, running: true }), () => of(answers.shift()));
    expect(q('dealer-current')!.textContent).toBe('Your Premium dealer package covers 20 listings at once. 12 of 20 in use now.');
    expect(q('dealer-save')).toBeNull();
    expect(q('dealer-check')).toBeNull();
    await click('dealer-ultimate');
    type('dealer-limit', '30');
    await click('dealer-check');
    expect(sent[0]).toEqual({ plan: 'ultimate', limit: 30, dry: true });
    expect(q('dealer-preview')!.textContent).toContain('$6,390 + GST a month from now. We charge the difference for the rest of this month');
    await click('dealer-confirm');
    expect(sent[1]).toEqual({ plan: 'ultimate', limit: 30, dry: false });
    expect(q('dealer-msg')!.textContent).toBe(DEALER_WORDS.changedNow);
    expect(saved()).toBe(1);
  });

  it('says a cheaper change waits for the next month, and what would come down', async () => {
    const { q, click, type } = await open(facts({ plan: 'premium', listing_limit: 20, used: 15, running: true }),
      () => of({ when: 'next', price: 473, from_price: 3256, until: '2027-01-20T02:00:00.000Z', used: 15, over: 5 }));
    await click('dealer-lite');
    type('dealer-limit', '10');
    await click('dealer-check');
    expect(q('dealer-preview')!.textContent).toContain('$430 + GST a month from Wednesday 20 January, when your next month starts.');
    expect(q('dealer-preview')!.textContent).toContain('5 listings over its number will stop being covered');
  });

  it("shows a change that's waiting, takes it back, and says when the card didn't pay", async () => {
    const { q, sent, click } = await open(facts({ plan: 'premium', listing_limit: 20, next_plan: 'lite', next_limit: 10, next_from: '2027-01-20T02:00:00.000Z', running: true }),
      (b) => (b['plan'] === 'premium' ? of({ when: 'kept' }) : throwError(() => new HttpErrorResponse({ status: 400, error: { error: DEALER_WORDS.declined } }))));
    expect(q('dealer-waiting')!.textContent).toContain('From Wednesday 20 January, your Lite dealer package covers 10 listings at once.');
    await click('dealer-keep');
    expect(sent[0]).toEqual({ plan: 'premium', limit: 20 });
    expect(q('dealer-msg')!.textContent).toBe(DEALER_WORDS.changeKept);
    await click('dealer-ultimate');
    await click('dealer-check');
    expect(q('dealer-msg')!.textContent).toBe(DEALER_WORDS.declined);
  });

  it('a store that has stopped paying keeps its package until the month ends', async () => {
    const { q } = await open(facts({ plan: 'lite', listing_limit: 10, running: true, cancelled: true }));
    expect(q('dealer-cancelled')!.textContent).toBe(DEALER_WORDS.cancelled);
    expect(q('dealer-lite')).toBeNull();
  });
});
