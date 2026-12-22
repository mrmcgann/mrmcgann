import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { LISTING_TEXT_PAGE, type ListingText } from '@/lib/dealerWords';
import { Api } from '../../core/api';
import { DealerListingTextPage } from './listing-text';

const wait = () => new Promise((r) => setTimeout(r, 0));
const fresh: ListingText = { store: { name: 'Stella Motors', slug: 'stella-motors', live: true }, subtitle: null, text: null, listings: 8, own_subtitles: 3 };

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = (b) => of({ ...fresh, ...b })) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerListingTextPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = async () => { (q('lt-save')!.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  return { el, q, sent, settle, type, submit };
}

describe('listing text', () => {
  it('sets a subtitle and text for every listing, with a preview and what keeps its own, saved together', async () => {
    const { el, q, sent, settle, type, submit } = open(() => of(fresh));
    await settle();
    expect(q('lt-not-live')).toBeNull();
    expect(q('lt-own')!.textContent).toBe('3 of your 8 live listings have their own subtitles, which they keep.');
    expect(q('lt-rules')!.textContent).toContain('Australian Consumer Law');
    expect(q('lt-preview-subtitle')).toBeNull();
    expect(q('lt-preview-text')).toBeNull();
    type('lt-subtitle', '  Finance   available ');
    type('lt-text', 'Family owned since 1998.\r\n\n\n\nFinance and trade-ins welcome.  ');
    expect(q('lt-preview-subtitle')!.textContent).toBe('Finance available');
    expect(q('lt-preview-text')!.textContent).toBe('Family owned since 1998.\n\nFinance and trade-ins welcome.');
    expect(el.textContent).toContain('22 of 50');
    await submit();
    // sent as typed (a text box keeps its lines as \n); the server tidies them as the preview shows
    expect(sent).toEqual([{ subtitle: '  Finance   available ', text: 'Family owned since 1998.\n\n\n\nFinance and trade-ins welcome.  ' }]);
    expect(q('lt-saved')!.textContent).toBe(LISTING_TEXT_PAGE.saved);
  });

  it('shows a refusal in the API words, and says a store not on show shows it later', async () => {
    const refused = new HttpErrorResponse({ status: 400, error: { error: 'Leave phone numbers, emails and websites out of it: buyers contact you through Tyrebiter.' } });
    const { q, settle, type, submit } = open(() => of({ ...fresh, store: { ...fresh.store, live: false }, own_subtitles: 0 }), () => throwError(() => refused));
    await settle();
    expect(q('lt-not-live')!.textContent).toBe(LISTING_TEXT_PAGE.notLive);
    expect(q('lt-own')).toBeNull();
    type('lt-subtitle', 'Call 0412 345 678');
    await submit();
    expect(q('lt-error')!.textContent).toContain('Leave phone numbers');
    expect(q('lt-saved')).toBeNull();
  });

  it("says when it didn't load, and tries again", async () => {
    let first = true;
    const { q, settle } = open(() => (first ? ((first = false), throwError(() => new Error('down'))) : of({ ...fresh, subtitle: 'Finance available', text: 'Hi.' })));
    await settle();
    expect(q('lt-failed')!.textContent).toContain(LISTING_TEXT_PAGE.failed);
    (q('lt-failed')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect((q('lt-subtitle') as HTMLInputElement).value).toBe('Finance available');
    expect(q('lt-preview-text')!.textContent).toBe('Hi.');
  });
});
