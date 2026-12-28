import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import type { Lot } from '@/lib/types';
import { ASKING_WORDS, WATCH_OFFER } from '@/lib/buyWords';
import { ENQUIRY_WORDS, type EnquiryForms } from '@/lib/enquiries';
import { PRICE_WAYS } from '@/lib/priceWays';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { AskingBox } from './asking-box';

const wait = () => new Promise((r) => setTimeout(r, 0));
const lot = { id: 501, title: '2019 Toyota HiLux SR5', status: 'live', method: 'classified', asking_price: 41990, start_price: 41990, show_phone: true, near_offer: false } as unknown as Lot;
const forms: EnquiryForms = {
  viewing: true, note: 'Test drives welcome 7 days.', trade_in: true, state: 'VIC',
  days: [{ day: '2027-01-02', times: ['10:00', '10:30'] }, { day: '2027-01-04', times: ['08:30', '09:00', '17:00'] }],
};

function open(o: { lot?: Record<string, unknown>; forms?: EnquiryForms | null; signedIn?: boolean; mobile?: string | null; post?: (body: Record<string, unknown>) => Observable<unknown> } = {}) {
  const sent: Record<string, unknown>[] = [];
  let reloads = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: { get: () => of({}), post: (_: string, body: Record<string, unknown>) => { sent.push(body); return o.post?.(body) ?? of({ ok: true, watched: true, replied: false }); } } },
      { provide: Session, useValue: { hasCookie: () => o.signedIn !== false, profile: signal(o.mobile === null ? { mobile: null, mobile_verified: false } : { mobile: o.mobile ?? '0491570079', mobile_verified: true }), load: () => { reloads++; return Promise.resolve({}); } } },
    ],
  });
  const fixture = TestBed.createComponent(AskingBox);
  fixture.componentRef.setInput('lot', { ...lot, ...o.lot });
  fixture.componentRef.setInput('forms', o.forms === undefined ? forms : o.forms);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = async () => { (q('asking-email') as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  return { fixture, el, q, sent, settle, type, submit, reloads: () => reloads };
}

describe('asking box', () => {
  it('plus GST: the full price under it, just as big (migration 164)', () => {
    const { q } = open({ forms: null, lot: { price_type: 'plus_gst', asking_price: 49500, start_price: 49500, near_offer: true } });
    const [before, full] = [q('asking-price')!, q('asking-full')!];
    expect([before.textContent, full.textContent]).toEqual(['$45,000 + GST', '$49,500']);
    expect([before.className, before.getAttribute('style')]).toEqual([full.className, full.getAttribute('style')]);
    expect(full.previousElementSibling!.textContent).toBe('Including GST');
    expect(q('asking-near')!.textContent).toBe('or near offer');
  });

  it('on application: no price, and the email asking for it ready to send', async () => {
    const { el, q, sent, submit } = open({ forms: null, lot: { price_type: 'poa', asking_price: null, start_price: 0 } });
    expect(q('asking-price')!.textContent).toBe('Price on application');
    expect(q('asking-poa')!.textContent).toBe('Contact the seller for the price.');
    expect(el.textContent).not.toContain('$');
    expect((q('asking-message') as HTMLTextAreaElement).placeholder).toBe(PRICE_WAYS.poaHint);
    q('asking-ask-price')!.click();
    await submit();
    expect(sent[0]).toMatchObject({ message: PRICE_WAYS.poaAskText, kind: 'general' });
  });

  it('emails a private seller as before, with a copy and the watchlist', async () => {
    const { q, sent, type, submit, reloads } = open({ forms: null });
    expect(q('enquiry-kinds')).toBeNull();
    expect((q('asking-send') as HTMLButtonElement).disabled).toBe(true);
    type('asking-message', 'Is it still for sale, please?');
    (q('enquiry-copy') as HTMLInputElement).click();
    expect(q('enquiry-phone')!.parentElement!.textContent).toContain('Send my mobile too (0491 570 079), so they can ring you');
    await submit();
    expect(sent[0]).toEqual({ message: 'Is it still for sale, please?', kind: 'general', phone: false, copy: true });
    expect(q('asking-sent')!.textContent).toBe(`${ASKING_WORDS.sent} ${ENQUIRY_WORDS.watched}`);
    expect(reloads()).toBe(1);
  });

  it('asks a business for a viewing at a day and time it offers, on its clock', async () => {
    const { q, sent, settle, submit } = open();
    expect([...q('enquiry-kinds')!.querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Email', 'Arrange a viewing', 'Trade-in']);
    q('enquiry-viewing')!.click();
    await settle();
    expect(q('enquiry-viewing')!.getAttribute('aria-checked')).toBe('true');
    expect(q('enquiry-note')!.textContent).toBe('Test drives welcome 7 days.');
    const day = q('enquiry-day') as HTMLSelectElement;
    expect([...day.options].map((x) => x.textContent)).toEqual(['Saturday 2 January', 'Monday 4 January']);
    expect([...(q('enquiry-time') as HTMLSelectElement).options].map((x) => x.textContent)).toEqual(['10:00 am', '10:30 am']);
    expect(q('asking-contact')!.textContent).toContain('Times are Melbourne time.');
    day.value = '2027-01-04';
    day.dispatchEvent(new Event('change'));
    await settle();
    const time = q('enquiry-time') as HTMLSelectElement;
    expect([...time.options].map((x) => x.textContent)).toEqual(['8:30 am', '9:00 am', '5:00 pm']);
    time.value = '17:00';
    time.dispatchEvent(new Event('change'));
    (q('enquiry-phone') as HTMLInputElement).click();
    expect(q('asking-send')!.textContent!.trim()).toBe(ENQUIRY_WORDS.sendViewing);
    await submit();
    expect(sent[0]).toEqual({ message: '', kind: 'viewing', phone: true, copy: false, viewing: { day: '2027-01-04', time: '17:00' } });
    expect(q('asking-sent')!.textContent).toContain(ENQUIRY_WORDS.sentViewing);
  });

  it('offers a trade-in, checked before it goes, and says what the API refuses', async () => {
    const { q, sent, settle, type, submit } = open({ mobile: null, post: (b) => (b['trade'] ? throwError(() => new HttpErrorResponse({ status: 400, error: { error: "That's a lot of messages for now." } })) : of({ ok: true })) });
    expect(q('enquiry-phone')).toBeNull();
    q('enquiry-trade_in')!.click();
    await settle();
    type('trade-year', '15');
    type('trade-make', 'Toyota');
    type('trade-model', 'Corolla');
    expect((q('asking-send') as HTMLButtonElement).disabled).toBe(true);
    type('trade-year', '2015');
    type('trade-km', '120,500');
    type('trade-rego', 'ABC 123');
    expect((q('asking-send') as HTMLButtonElement).disabled).toBe(false);
    await submit();
    expect(sent[0]).toEqual({ message: '', kind: 'trade_in', phone: false, copy: false, trade: { year: '2015', make: 'Toyota', model: 'Corolla', km: '120500', rego: 'ABC 123' } });
    expect(q('asking-sent')!.textContent).toBe("That's a lot of messages for now.");
    expect(q('asking-sent')!.getAttribute('role')).toBe('alert');
  });

  it('asks about finance while the listing shows a finance offer (migration 163), with nothing they have to write', async () => {
    const { fixture, q, sent, settle, submit } = open();
    expect(q('enquiry-finance')).toBeNull();
    fixture.componentRef.setInput('finance', true);
    fixture.detectChanges();
    expect([...q('enquiry-kinds')!.querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Email', 'Arrange a viewing', 'Trade-in', 'Finance']);
    // "Ask about finance", from the offer or its dealer services: the kind, picked for them
    fixture.componentInstance.askService('finance', "Hi, I'd like to ask about finance.");
    await settle();
    expect(q('enquiry-finance')!.getAttribute('aria-checked')).toBe('true');
    expect(q('enquiry-finance-lead')!.textContent).toBe(ENQUIRY_WORDS.financeLead);
    expect((q('asking-message') as HTMLTextAreaElement).value).toBe('');
    expect(q('asking-send')!.textContent!.trim()).toBe(ENQUIRY_WORDS.sendFinance);
    expect((q('asking-send') as HTMLButtonElement).disabled).toBe(false);
    await submit();
    expect(sent[0]).toEqual({ message: '', kind: 'finance', phone: false, copy: false });
    expect(q('asking-sent')!.textContent).toContain(ENQUIRY_WORDS.sentFinance);
  });

  it('says so when a business has no times left to offer', async () => {
    const { q, settle } = open({ forms: { ...forms, trade_in: false, days: [] } });
    expect([...q('enquiry-kinds')!.querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Email', 'Arrange a viewing']);
    q('enquiry-viewing')!.click();
    await settle();
    expect(q('enquiry-no-times')!.textContent).toBe(ENQUIRY_WORDS.noTimes);
    expect((q('asking-send') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a member the business\'s offer they got, and asks about it by email', async () => {
    const { fixture, q, sent, settle, submit } = open({ forms: null });
    expect(q('watch-offer')).toBeNull();
    const me = { my_max: null, is_leader: null, is_seller: false, watched: true, remind_hours: null, favourite_seller: false, invoice_id: null, last_offer: null, questions: [] };
    const offer = { id: 7, store: 'Stella Motors', slug: 'stella', kind: 'discount' as const, price: 39990, was: 41990, asking: 41990, extra: null,
      last_day: '2026-12-23', ends_at: '2026-12-23T14:00:00Z', state: 'QLD' };
    fixture.componentRef.setInput('me', { ...me, watch_offer: offer });
    fixture.detectChanges();
    expect(q('watch-offer')!.textContent).toContain(WATCH_OFFER.title('Stella Motors'));
    expect(q('watch-offer-price')!.textContent).toBe('$39,990');
    expect(q('watch-offer')!.textContent).toContain('$2,000 off the asking price');
    expect(q('watch-offer')!.textContent).toContain('Until the end of Wednesday 23 December (Brisbane time).');
    q('watch-offer-ask')!.click();
    await settle();
    expect((q('asking-message') as HTMLTextAreaElement).value).toBe("Hi, I'd like to take up your offer: $39,990. What's the next step?");
    await submit();
    expect(sent[0]).toEqual({ message: "Hi, I'd like to take up your offer: $39,990. What's the next step?", kind: 'general', phone: false, copy: false });
    // something extra, at the asking price; the price came down to below the offer, so it's gone
    fixture.componentRef.setInput('me', { ...me, watch_offer: { ...offer, kind: 'extra', price: null, extra: 'Free rego transfer' } });
    fixture.detectChanges();
    expect(q('watch-offer-extra')!.textContent).toBe('Free rego transfer');
    expect(q('watch-offer-price')).toBeNull();
    fixture.componentRef.setInput('me', { ...me, watch_offer: null });
    fixture.detectChanges();
    expect(q('watch-offer')).toBeNull();
    // never on the seller's own listing
    fixture.componentRef.setInput('me', { ...me, is_seller: true, watch_offer: offer });
    fixture.detectChanges();
    expect(q('watch-offer')).toBeNull();
  });
});

describe('asking box: sold by an offer (migration 150)', () => {
  it('says it\'s sold and how, never for how much; its buyer goes on to their purchase', async () => {
    const { fixture, q, settle } = open({ forms: null });
    fixture.componentRef.setInput('lot', { ...lot, status: 'sold', sold_price: null, sold_via: 'offer' });
    await settle();
    expect(q('asking-sold')!.textContent).toBe('SoldThe seller accepted an offer. What it sold for is between them and the buyer.');
    expect(q('asking-email')).toBeNull();
    fixture.componentRef.setInput('me', { invoice_id: 'inv-9' });
    await settle();
    expect(q('asking-sold')!.textContent).toContain('You bought it.');
    expect(q('asking-purchase')!.getAttribute('href')).toBe('/account/invoices/inv-9');
  });
});
