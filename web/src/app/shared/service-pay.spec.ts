import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import type { ServiceWays } from '@/lib/services';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { ServicePay, type ServiceBought, type ServiceWhat } from './service-pay';

const wait = () => new Promise((r) => setTimeout(r, 0));
const visa = { id: 9, brand: 'visa', last4: '1881', exp_month: 12, exp_year: 2031, name: 'Visa ending in 1881', state: 'ok' } as unknown as NonNullable<ServiceWays['cards']>[number];
const ways = (o: Partial<ServiceWays> = {}): ServiceWays => ({ balance: 80, autopay: null, account: null, cards: [], ready: true, ...o });

async function open(w: ServiceWays, o: { what?: ServiceWhat; problem?: string | null; post?: () => Observable<unknown>; cardsDown?: string } = {}) {
  const sent: unknown[] = [], left: string[] = [], bought: ServiceBought[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Session, useValue: { cardsDown: () => o.cardsDown ?? null, noticed: () => undefined } }, { provide: Api, useValue: { get: () => of(w), post: (path: string, body: unknown) => { sent.push([path, body]); return (o.post ?? (() => of({ ok: true, paid: true, sale: { id: 1 }, report: { id: 'r1', status: 'waiting' } })))(); } } }],
  });
  const f = TestBed.createComponent(ServicePay);
  f.componentInstance.leave = (url: string) => { left.push(url); };
  f.componentInstance.bought.subscribe((b) => bought.push(b));
  f.componentRef.setInput('price', 24.95);
  f.componentRef.setInput('what', o.what ?? { kind: 'report', lotId: 7 });
  f.componentRef.setInput('problem', o.problem ?? null);
  f.componentRef.setInput('back', '/history-report?lot=7');
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  return { f, sent, left, bought, settle, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('Paying for something bought on its own (migration 159)', () => {
  it('from the balance when it has enough, and says what came of it', async () => {
    const { q, sent, bought, settle } = await open(ways());
    expect(q('service-balance')!.textContent).toBe('From my balance ($80)');
    expect(q('service-balance')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('service-pay')!.textContent!.trim()).toBe('Pay $24.95');
    expect(q('service-under')!.textContent).toBe('Including GST, with a tax invoice.');
    q('service-pay')!.click();
    await settle();
    expect(sent).toEqual([['/api/services', { kind: 'report', lotId: 7, method: 'balance' }]]);
    expect(bought[0].report).toEqual({ id: 'r1', status: 'waiting' });
  });

  it('by card: a new one on Stripe\'s page, a saved one in a tap', async () => {
    let x = await open(ways({ balance: 0 }), { post: () => of({ url: 'https://checkout.stripe.example/1' }) });
    expect((x.q('service-balance') as HTMLButtonElement).disabled).toBe(true);
    expect(x.q('service-card')!.getAttribute('aria-pressed')).toBe('true');
    expect(x.q('service-cards')).toBeNull();
    x.q('service-pay')!.click();
    await x.settle();
    expect(x.sent).toEqual([['/api/services', { kind: 'report', lotId: 7, method: 'card' }]]);
    expect(x.left).toEqual(['https://checkout.stripe.example/1']);
    expect(x.bought).toEqual([]);
    TestBed.resetTestingModule();
    x = await open(ways({ balance: 0, cards: [visa] }), { what: { kind: 'report', plate: 'ABC12D', state: 'QLD' }, post: () => of({ processing: true, said: 'Your bank is still taking it.' }) });
    expect((x.q('service-card-9') as HTMLInputElement).checked).toBe(true);
    x.q('service-pay')!.click();
    await x.settle();
    expect(x.sent[0]).toEqual(['/api/services', { kind: 'report', plate: 'ABC12D', state: 'QLD', method: 'card', card: 9 }]);
    expect(x.q('service-said')!.textContent).toBe('Your bank is still taking it.');
    (x.q('service-card-new') as HTMLInputElement).click();
    await x.settle();
    x.q('service-pay')!.click();
    await x.settle();
    expect(x.sent[1]).toEqual(['/api/services', { kind: 'report', plate: 'ABC12D', state: 'QLD', method: 'card' }]);
  });

  it("while cards can't be taken, says so with where to top up another way, and the balance still pays (build 24)", async () => {
    const down = "Card payments aren't working just now.";
    const a = await open(ways({ balance: 0, cards: [visa] }), { cardsDown: down });
    expect(a.q('cards-down')!.textContent).toContain(down);
    expect(a.q('cards-down')!.querySelector('a')!.getAttribute('href')).toBe('/account/balance?back=%2Fhistory-report%3Flot%3D7');
    TestBed.resetTestingModule();
    const b = await open(ways({ balance: 80, cards: [visa] }), { cardsDown: down });
    expect(b.q('cards-down')).toBeNull();
  });

  it('on a business\'s account while it has room, else says why not', async () => {
    let x = await open(ways({ balance: 0, account: { hold: false, room: 100 } }));
    expect(x.q('service-pay')!.textContent!.trim()).toBe('Put $24.95 on my account');
    expect(x.q('service-under')!.textContent).toBe('It goes on your next monthly invoice.');
    TestBed.resetTestingModule();
    x = await open(ways({ account: { hold: true, room: 100 } }));
    expect((x.q('service-account') as HTMLButtonElement).disabled).toBe(true);
    expect(x.q('service-account-why')!.textContent).toBe('Your account is on hold, so pay from your balance or by card for now.');
    expect(x.q('service-balance')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('nothing to pay it with: says to top up, and can\'t be pressed', async () => {
    const { q } = await open(ways({ balance: 3, ready: false }));
    expect(q('service-card')).toBeNull();
    expect((q('service-pay') as HTMLButtonElement).disabled).toBe(true);
    expect(q('service-short')!.textContent!.trim()).toBe('Your balance is $3, so top it up first. Top up ›');
    expect(q('service-short')!.querySelector('a')!.getAttribute('href')).toBe('/account/balance?back=%2Fhistory-report%3Flot%3D7');
  });

  it('what\'s wrong with what they typed is said, and nothing\'s paid; a refusal is the API\'s own words', async () => {
    let x = await open(ways(), { problem: "Choose the state it's registered in." });
    x.q('service-pay')!.click();
    await x.settle();
    expect(x.sent).toEqual([]);
    expect(x.q('service-error')!.textContent).toBe("Choose the state it's registered in.");
    TestBed.resetTestingModule();
    x = await open(ways(), { post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Your card was declined. Try another card, or another way to pay.' } })) });
    x.q('service-pay')!.click();
    await x.settle();
    expect(x.q('service-error')!.textContent).toBe('Your card was declined. Try another card, or another way to pay.');
    expect((x.q('service-pay') as HTMLButtonElement).disabled).toBe(false);
    expect(x.bought).toEqual([]);
  });
});
