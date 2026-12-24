import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { SAVED_CARDS_PAGE, type SavedCard } from '@/lib/savedCards';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { SavedCardsPage, type CardsView } from './cards';

const wait = () => new Promise((r) => setTimeout(r, 0));
const year = new Date().getFullYear();
const card = (id: number, brand: string, last4: string, more: Partial<SavedCard> = {}): SavedCard => ({
  id, brand, last4, name: `${brand === 'visa' ? 'Visa' : brand === 'mastercard' ? 'Mastercard' : 'Card'} ending ${last4}`,
  exp_month: 12, exp_year: year + 2, funding: 'credit', added_at: '2026-12-20T01:00:00Z', used_at: null, state: 'ok', ...more,
});
const two = (): CardsView => ({ max: 5, adding: true, cards: [card(2, 'visa', '4242'), card(1, 'mastercard', '4444', { funding: 'debit', state: 'expiring', exp_month: 1, exp_year: year + 1 })] });

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = () => of({ ok: true }), query: Record<string, string> = {}) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, hasCookie: () => true, load: async () => null } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(SavedCardsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, sent, settle };
}

describe('saved cards (migration 132)', () => {
  it('lists each card by its brand, last four digits and expiry, never the number', async () => {
    const { el, q, settle } = open(() => of(two()));
    await settle();
    expect(el.querySelector('h1')!.textContent).toBe(SAVED_CARDS_PAGE.title);
    expect(q('card-2')!.textContent).toContain('Visa ending 4242');
    expect(q('card-line-2')!.textContent).toContain(`Expires 12/${year + 2}`);
    expect(q('card-line-1')!.textContent).toContain(`Expires soon (01/${year + 1})`);
    expect(q('card-line-1')!.textContent).toContain('Debit');
    expect(el.textContent).toContain(SAVED_CARDS_PAGE.keep);
    expect(el.textContent).toContain(SAVED_CARDS_PAGE.reminder);
    expect((q('cards-add') as HTMLButtonElement).textContent).toContain(SAVED_CARDS_PAGE.add);
  });

  it("adds one on Stripe's own page", async () => {
    const { q, sent, settle } = open(() => of(two()), () => of({ added: true, card: card(3, 'visa', '1881') }));
    await settle();
    (q('cards-add') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'add', back: '/account/cards' });
    expect(q('cards-said')!.textContent).toContain('Your Visa ending 1881 is saved.');
  });

  it("keeps the card when they're back from Stripe's page", async () => {
    const { q, sent, settle } = open(() => of(two()), () => of({ card: card(3, 'visa', '1881') }), { saved: 'cs_test_abc123' });
    await settle();
    expect(sent[0]).toEqual({ op: 'added', sessionId: 'cs_test_abc123' });
    expect(q('cards-said')!.textContent).toContain('Your Visa ending 1881 is saved.');
  });

  it('removes one, asked on the page first', async () => {
    let data = two();
    const { q, sent, settle } = open(() => of(data), () => { data = { ...data, cards: data.cards.slice(1) }; return of({ ok: true }); });
    await settle();
    (q('card-remove-2') as HTMLButtonElement).click();
    await settle();
    expect(q('card-ask-2')!.textContent).toContain('Remove your Visa ending 4242?');
    expect(sent.length).toBe(0);
    (q('card-remove-yes-2') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ op: 'remove', id: 2 }]);
    expect(q('card-2')).toBeNull();
    expect(q('cards-said')!.textContent).toContain('Your Visa ending 4242 is removed.');
  });

  it("says so when they've saved as many as they can, or none, or saving's off", async () => {
    let { q, settle } = open(() => of({ max: 2, adding: true, cards: two().cards }));
    await settle();
    expect(q('cards-full')!.textContent).toBe("You've saved 2 cards, the most you can. Remove one to save another.");
    expect(q('cards-add')).toBeNull();
    TestBed.resetTestingModule();
    ({ q, settle } = open(() => of({ max: 5, adding: false, cards: [] })));
    await settle();
    expect(q('cards-none')!.textContent).toBe(SAVED_CARDS_PAGE.none);
    expect(q('cards-off')!.textContent).toBe(SAVED_CARDS_PAGE.off);
  });

  it("says why a card couldn't be saved", async () => {
    const { q, settle } = open(() => of(two()), () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'That card is saved on another account.' } })));
    await settle();
    (q('cards-add') as HTMLButtonElement).click();
    await settle();
    expect(q('cards-error')!.textContent).toContain('That card is saved on another account.');
  });
});

describe('saved cards with Autobiller (migration 133)', () => {
  it('says which card Autobiller charges, and that removing it turns Autobiller off', async () => {
    const { q, settle } = open(() => of({ ...two(), autobiller: 2 }));
    await settle();
    expect(q('card-autobiller-2')!.textContent).toContain(SAVED_CARDS_PAGE.autobiller);
    expect(q('card-autobiller-1')).toBeNull();
    (q('card-remove-2') as HTMLButtonElement).click();
    await settle();
    expect(q('card-ask-2')!.textContent).toContain(SAVED_CARDS_PAGE.removeAutobiller);
    (q('card-remove-1') as HTMLButtonElement).click();
    await settle();
    expect(q('card-ask-1')!.textContent).not.toContain(SAVED_CARDS_PAGE.removeAutobiller);
  });
});

