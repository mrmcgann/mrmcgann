import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { FORMS_PAGE, type StoreForms } from '@/lib/dealerWords';
import { REPLY_DEFAULTS } from '@/lib/enquiries';
import { LISTING_WORDS, STORE_WORDS_WHERE } from '@/lib/listingWords';
import { Api } from '../../core/api';
import { DealerFormsPage } from './forms';

const wait = () => new Promise((r) => setTimeout(r, 0));
const fresh: StoreForms = {
  store: { name: 'Stella Motors', slug: 'stella-motors', state: 'VIC', live: true, phone: '03 9000 0000', suburb: 'Dandenong', website: null },
  hours: null, viewings: false, viewing_note: null, trade_ins: false,
  reply: { on: false, name: null, email: null, subject: null, open: null, closed: null }, email: 'stella@example.com',
  sender: 'Sent by Tyrebiter for Stella Motors Pty Ltd, ABN 51 824 753 556.',
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = (b) => of({ ...fresh, ...b, reply: { ...fresh.reply, ...(b['reply'] as object) } })) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerFormsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const choose = (id: string, value: string) => { const s = q(id) as HTMLSelectElement; s.value = value; s.dispatchEvent(new Event('change')); fixture.detectChanges(); };
  return { fixture, el, q, sent, settle, type, choose };
}

describe('enquiry forms', () => {
  it('sets the opening hours, the forms and the automatic reply, saved together', async () => {
    const { q, sent, settle, type, choose } = open(() => of(fresh));
    await settle();
    expect(q('ef-hours')!.textContent).toContain('Melbourne time');
    expect(q('ef-from-mon')).toBeNull();
    // Monday 8:30 to 5:30, then the same Monday to Friday
    (q('ef-open-mon') as HTMLInputElement).click();
    await settle();
    choose('ef-from-mon', '08:30');
    choose('ef-to-mon', '17:30');
    q('ef-same-week')!.click();
    await settle();
    expect((q('ef-to-fri') as HTMLSelectElement).value).toBe('17:30');
    expect(q('ef-day-sun')!.textContent).toContain(FORMS_PAGE.closed);
    (q('ef-viewings') as HTMLInputElement).click();
    type('ef-note', 'Test drives welcome 7 days.');
    (q('ef-trade-ins') as HTMLInputElement).click();
    (q('ef-reply-on') as HTMLInputElement).click();
    type('ef-name', 'Sam');
    // the reply starts filled in, and its preview is as a buyer gets it
    expect((q('ef-subject') as HTMLInputElement).value).toBe(REPLY_DEFAULTS.subject);
    await settle();
    expect(q('ef-preview')!.textContent).toContain('Thanks for your enquiry about the 2019 Toyota HiLux SR5');
    expect(q('ef-preview')!.textContent).toContain('Hi Alex,');
    expect(q('ef-preview')!.textContent).toContain('Sam\nStella Motors\n03 9000 0000\nDandenong, VIC');
    // it ends naming the business by its legal name and ABN, as the reply does (the law asks it of an email sent for a business)
    expect(q('ef-preview')!.textContent!.endsWith('Reply to this email to reach them.\nSent by Tyrebiter for Stella Motors Pty Ltd, ABN 51 824 753 556.')).toBe(true);
    expect(q('ef-reply')!.textContent).toContain(FORMS_PAGE.replyLede);
    // a word it can't fill in is caught as it's typed
    type('ef-open-text', 'Hi {frist_name}');
    await settle();
    expect(q('ef-bad-word')!.textContent).toContain('{frist_name}');
    type('ef-open-text', 'Hi {first_name}, thanks for your email.');
    await settle();
    expect(q('ef-bad-word')).toBeNull();
    (q('ef-save') as HTMLButtonElement).click();
    await settle();
    const body = sent[0] as { hours: Record<string, string[] | null>; viewings: boolean; viewing_note: string; trade_ins: boolean; reply: Record<string, unknown> };
    expect(body.hours['mon']).toEqual(['08:30', '17:30']);
    expect(body.hours['fri']).toEqual(['08:30', '17:30']);
    expect(body.hours['sat']).toBeNull();
    expect([body.viewings, body.viewing_note, body.trade_ins]).toEqual([true, 'Test drives welcome 7 days.', true]);
    expect(body.reply).toEqual({ on: true, name: 'Sam', email: '', subject: REPLY_DEFAULTS.subject, open: 'Hi {first_name}, thanks for your email.', closed: REPLY_DEFAULTS.closed });
    expect(q('ef-saved')!.textContent).toBe(FORMS_PAGE.saved);
  });

  it('says what the API refuses, and that buyers need opening hours for viewings', async () => {
    const { q, settle } = open(() => of({ ...fresh, store: { ...fresh.store, live: false } }),
      () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Add your opening hours first: buyers choose a time from them.' } })));
    await settle();
    expect(q('ef-not-live')!.textContent).toBe(FORMS_PAGE.notLive);
    (q('ef-viewings') as HTMLInputElement).click();
    await settle();
    expect(q('ef-needs-hours')!.textContent).toBe(FORMS_PAGE.needsHours);
    (q('ef-save') as HTMLButtonElement).click();
    await settle();
    expect(q('ef-error')!.textContent).toBe('Add your opening hours first: buyers choose a time from them.');
  });

  it('never lets the reply or the viewing form take away the buyers\' rights, said before anything is sent (migration 114)', async () => {
    const { q, sent, settle, type } = open(() => of(fresh));
    await settle();
    type('ef-note', 'Test drives welcome. No warranty.');
    (q('ef-save') as HTMLButtonElement).click();
    await settle();
    expect(q('ef-error')!.textContent).toBe(LISTING_WORDS.storeRights(STORE_WORDS_WHERE.viewing));
    type('ef-note', 'Test drives welcome 7 days.');
    type('ef-closed-text', 'We\'re closed. All our cars are sold as is, where is.');
    (q('ef-save') as HTMLButtonElement).click();
    await settle();
    expect(q('ef-error')!.textContent).toBe(LISTING_WORDS.storeRights(STORE_WORDS_WHERE.reply));
    expect(sent.length).toBe(0);
    // "no refunds for change of mind" is fine
    type('ef-closed-text', 'We\'re closed: we\'ll be in touch. No refunds for change of mind.');
    (q('ef-save') as HTMLButtonElement).click();
    await settle();
    expect(sent.length).toBe(1);
    expect(q('ef-error')).toBeNull();
    expect(q('ef-saved')!.textContent).toBe(FORMS_PAGE.saved);
  });

  it('says so when the settings do not load', async () => {
    const { q, settle } = open(() => throwError(() => new HttpErrorResponse({ status: 500 })));
    await settle();
    expect(q('ef-failed')!.textContent).toContain(FORMS_PAGE.failed);
  });
});
