import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { AUTOPAY_PAGE, termsPoints, type AutoPayCard } from '@/lib/autopay';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { AutoPayPage, type AutoPayView } from './autopay';

const wait = () => new Promise((r) => setTimeout(r, 0));
const year = new Date().getFullYear();
const card = (id: number, brand: string, last4: string, more: Partial<AutoPayCard> = {}): AutoPayCard => ({
  id, brand, last4, name: `${brand === 'visa' ? 'Visa' : 'Mastercard'} ending ${last4}`, exp_month: 12, exp_year: year + 2, state: 'ok', ...more,
});
const visa = card(2, 'visa', '4242'), master = card(1, 'mastercard', '5555');
const off = (more: Partial<AutoPayView> = {}): AutoPayView => ({
  on: false, card: null, balance: 0, owe: 0, next_on: '2027-01-07', charge: null, authenticated: true, version: '2026-12-25',
  cards: [visa, master], charges: [], ready: true, ...more,
});
const on = (more: Partial<AutoPayView> = {}): AutoPayView => off({ on: true, card: visa, since: '2026-12-25T01:00:00Z', ...more });

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = () => of({ ok: true, autopay: on() }), query: Record<string, string> = {}) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, hasCookie: () => true, load: async () => null } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(AutoPayPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, sent, settle };
}

describe('AutoPay (migration 133)', () => {
  it("turns on with a saved card once they've agreed to its terms", async () => {
    const { el, q, sent, settle } = open(() => of(off()));
    await settle();
    expect(el.querySelector('h1')!.textContent).toBe(AUTOPAY_PAGE.title);
    expect(q('autopay-state')!.textContent).toContain(AUTOPAY_PAGE.off);
    expect(el.textContent).toContain(termsPoints()[2]);
    expect(el.textContent).toContain('by up to $500 between charges');
    const go = q('autopay-on') as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    (q('autopay-card-1') as HTMLInputElement).click();
    (q('autopay-agree') as HTMLInputElement).click();
    await settle();
    expect(go.disabled).toBe(false);
    go.click();
    await settle();
    expect(sent).toEqual([{ op: 'on', card: 1, agree: true, version: '2026-12-25' }]);
    expect(q('autopay-said')!.textContent).toContain(AUTOPAY_PAGE.turnedOn);
    expect(q('autopay-card')!.textContent).toContain('Each Thursday we charge your Visa ending 4242');
  });

  it("finishes turning it on when they're back from their bank's page", async () => {
    const { q, sent, settle } = open(() => of(off()), () => of({ ok: true, autopay: on() }), { setup_intent: 'seti_test_abc123', redirect_status: 'succeeded' });
    await settle();
    expect(sent).toEqual([{ op: 'checked', setupIntent: 'seti_test_abc123' }]);
    expect(q('autopay-said')!.textContent).toContain(AUTOPAY_PAGE.turnedOn);
  });

  it("shows the week's charge, changes its card, and turns it off, asked on the page", async () => {
    let data = on({ owe: 49, charge: { id: 7, due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, status: 'told', card: 'Visa ending 4242' } });
    const { q, sent, settle } = open(() => of(data), (body) => {
      data = body['op'] === 'off' ? off({ owe: 49, off: { at: '2027-01-05T01:00:00Z', why: 'member' } }) : on({ card: master });
      return of({ ok: true, autopay: data });
    });
    await settle();
    expect(q('autopay-next')!.textContent).toBe('Next charge: Thursday 7 January, $50.23 ($49.00 in fees and the $1.23 top-up fee).');
    (q('autopay-change') as HTMLButtonElement).click();
    await settle();
    expect(q('autopay-card-2')).toBeNull();
    (q('autopay-on') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'on', card: 1, agree: true, version: '2026-12-25' });
    expect(q('autopay-said')!.textContent).toContain('AutoPay now charges your Mastercard ending 5555.');
    data = on({ owe: 49, charge: { id: 7, due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, status: 'told', card: 'Visa ending 4242' } });
    TestBed.resetTestingModule();
    const again = open(() => of(data), () => of({ ok: true, autopay: off({ owe: 49, off: { at: '2027-01-05T01:00:00Z', why: 'member' } }) }));
    await again.settle();
    (again.q('autopay-off') as HTMLButtonElement).click();
    await again.settle();
    expect(again.q('autopay-off-ask')!.textContent).toContain("The $50.23 charge on Thursday 7 January won't be taken.");
    expect(again.q('autopay-off-ask')!.textContent).toContain('You owe $49.00');
    expect(again.sent.length).toBe(0);
    (again.q('autopay-off-yes') as HTMLButtonElement).click();
    await again.settle();
    expect(again.sent).toEqual([{ op: 'off' }]);
    expect(again.q('autopay-state')!.textContent).toContain(AUTOPAY_PAGE.off);
  });

  it("after a charge that didn't go through: why, and what's owed is paid first", async () => {
    const { q, settle } = open(() => of(off({ owe: 7.5, card: visa, off: { at: '2027-01-07T00:00:00Z', why: 'failed', note: 'Your card was declined.' } })));
    await settle();
    expect(q('autopay-why')!.textContent).toContain("Your last AutoPay charge didn't go through");
    expect(q('autopay-bank')!.textContent).toContain('Your bank said: Your card was declined.');
    expect(q('autopay-owe')!.textContent).toContain('You owe $7.50 in fees. Pay it first, then turn AutoPay on.');
    expect(q('autopay-form')).toBeNull();
  });

  it('asks them to save a card, get authenticated, or says it isn\'t set up', async () => {
    let { q, settle } = open(() => of(off({ cards: [] })));
    await settle();
    expect(q('autopay-no-cards')!.textContent).toContain(AUTOPAY_PAGE.noCards);
    TestBed.resetTestingModule();
    ({ q, settle } = open(() => of(off({ authenticated: false }))));
    await settle();
    expect(q('autopay-authenticate')!.textContent).toContain('Get authenticated first: top up your balance with at least $10.');
    TestBed.resetTestingModule();
    ({ q, settle } = open(() => of(off({ ready: false }))));
    await settle();
    expect(q('autopay-not-ready')!.textContent).toBe("AutoPay isn't set up yet.");
  });

  it("sends them to their bank's page when it wants to check the card, and says why it said no", async () => {
    const { q, settle } = open(() => of(off()), () => throwError(() => new HttpErrorResponse({ status: 402, error: { error: "Your bank didn't approve this card for AutoPay. Choose another card, or try again." } })));
    await settle();
    (q('autopay-agree') as HTMLInputElement).click();
    await settle();
    (q('autopay-on') as HTMLButtonElement).click();
    await settle();
    expect(q('autopay-error')!.textContent).toContain("Your bank didn't approve this card for AutoPay.");
  });
});
