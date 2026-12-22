import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { MAKES_PAGE, MAKE_ERRORS, type StoreMakesData } from '@/lib/dealerMakes';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { DealerMakesPage } from './makes';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ASKED = '2026-12-22T02:00:00Z';
const CHECKED = '2026-12-23T03:00:00Z';
const ENDED = '2026-12-21T03:00:00Z';
const mine: StoreMakesData = {
  store: { name: 'Wacol Toyota', slug: 'wacol-toyota', state: 'QLD', live: true }, max: 30,
  makes: [
    { id: 1, category: 'cars', make: 'Toyota', slug: 'toyota', status: 'approved', link: null, asked_at: ASKED, by: 'Mia Makes', checked_at: CHECKED, ended_at: null, ours: false, why: null },
    { id: 2, category: 'trucks', make: 'Isuzu', slug: 'isuzu', status: 'asked', link: 'https://www.isuzu.example/dealers', asked_at: ASKED, by: 'Max Manager', checked_at: null, ended_at: null, ours: false, why: null },
    { id: 3, category: 'cars', make: 'Lexus', slug: 'lexus', status: 'declined', link: null, asked_at: ASKED, by: null, checked_at: null, ended_at: ENDED, ours: true, why: "Lexus's dealer list doesn't have Wacol Toyota." },
    { id: 4, category: 'buses', make: 'Toyota', slug: 'toyota', status: 'removed', link: null, asked_at: ASKED, by: null, checked_at: CHECKED, ended_at: ENDED, ours: false, why: null },
  ],
};

type Body = { op: string; id?: number; category?: string; make?: string; link?: string };
function open(get: () => Observable<unknown>, post: (body: Body) => Observable<unknown> = () => of(mine)) {
  const sent: Body[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get, post: (_: string, body: Body) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerMakesPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const press = async (id: string) => { q(id)!.click(); fixture.detectChanges(); await settle(); };
  const pick = (id: string, value: string) => { const s = q(id) as HTMLSelectElement; s.value = value; s.dispatchEvent(new Event('change')); fixture.detectChanges(); };
  const type = (value: string) => { const i = q('mk-link') as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = async () => { (q('mk-ask')!.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  return { el, q, sent, settle, press, pick, type, submit };
}

describe('authorised makes', () => {
  it("shows each make and where it's up to: shown, waiting, declined with our team's why, taken off", async () => {
    const { q, settle } = open(() => of(mine));
    await settle();
    expect(q('mk-1')!.querySelector('b')!.textContent).toBe('Toyota (cars)');
    expect(q('mk-line-1')!.textContent).toBe(MAKES_PAGE.shown(teamDay(CHECKED)));
    expect(q('mk-see-1')!.getAttribute('href')).toBe('/dealers/make/toyota/qld');
    expect(q('mk-line-2')!.textContent).toBe(MAKES_PAGE.waiting(teamDay(ASKED), 'Max Manager'));
    expect(q('mk-cancel-2')!.getAttribute('aria-label')).toBe('Cancel the ask to check Isuzu (trucks)');
    expect(q('mk-line-3')!.textContent).toBe(`We couldn't add it (${teamDay(ENDED)}): Lexus's dealer list doesn't have Wacol Toyota.`);
    expect(q('mk-line-4')!.textContent).toBe(MAKES_PAGE.removed(teamDay(ENDED)));
    expect(q('mk-remove-3')).toBeNull();
    expect(q('mk-count')!.textContent).toBe('2 of 30 makes');
    expect(q('mk-not-live')).toBeNull();
    expect(q('mk-rules')!.textContent).toBe(MAKES_PAGE.rules);
  });

  it('asks us to check a make our list has for what it sells, with the page that lists it', async () => {
    const { q, sent, settle, pick, type, submit } = open(() => of({ ...mine, makes: [] }));
    await settle();
    expect(q('mk-none')!.textContent).toBe(MAKES_PAGE.none);
    expect((q('mk-make') as HTMLSelectElement).disabled).toBe(true);
    // nothing chosen, then a make our list hasn't for that, said before it's sent
    await submit();
    expect(q('mk-error')!.textContent).toBe(MAKE_ERRORS.category);
    pick('mk-category', 'trucks');
    expect([...(q('mk-make') as HTMLSelectElement).options].map((o) => o.value)).toContain('Isuzu');
    expect([...(q('mk-make') as HTMLSelectElement).options].map((o) => o.value)).not.toContain('Toyota');
    await submit();
    expect(q('mk-error')!.textContent).toBe(MAKE_ERRORS.make);
    pick('mk-make', 'Isuzu');
    type('http://www.isuzu.example/dealers');
    await submit();
    expect(q('mk-error')!.textContent).toBe(MAKE_ERRORS.link);
    expect(sent).toEqual([]);
    type(' https://www.isuzu.example/dealers/wacol ');
    await submit();
    expect(sent).toEqual([{ op: 'ask', category: 'trucks', make: 'Isuzu', link: 'https://www.isuzu.example/dealers/wacol' }]);
    expect(q('mk-said')!.textContent).toBe("We'll check Isuzu (trucks) on the maker's own dealer list, usually within two business days.");
    expect((q('mk-link') as HTMLInputElement).value).toBe('');
    // what it sells changed to one without that make: the make goes
    pick('mk-category', 'cars');
    pick('mk-make', 'Toyota');
    pick('mk-category', 'boats');
    expect((q('mk-make') as HTMLSelectElement).value).toBe('');
  });

  it("takes one off once it's asked on the page, and takes back an ask", async () => {
    const { q, sent, settle, press } = open(() => of(mine));
    await settle();
    await press('mk-remove-1');
    expect(q('mk-remove-ask-1')!.textContent).toContain('Take Toyota (cars) off your store? It stops showing straight away.');
    expect(sent).toEqual([]);
    await press('mk-remove-no-1');
    expect(q('mk-remove-ask-1')).toBeNull();
    await press('mk-remove-1');
    await press('mk-remove-yes-1');
    expect(sent).toEqual([{ op: 'remove', id: 1 }]);
    expect(q('mk-said')!.textContent).toBe('Toyota (cars) no longer shows on your store.');
    await press('mk-cancel-2');
    expect(sent[1]).toEqual({ op: 'cancel', id: 2 });
    expect(q('mk-said')!.textContent).toBe(MAKES_PAGE.cancelled);
  });

  it("says when the store isn't on show, the API's refusal in its words, and when it didn't load", async () => {
    let t = open(() => of({ ...mine, store: { ...mine.store, live: false } }), () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'You\'ve asked us to check 20 makes today. Try again tomorrow.' } })));
    await t.settle();
    expect(t.q('mk-not-live')!.textContent).toBe(MAKES_PAGE.notLive);
    expect(t.q('mk-see-1')).toBeNull();
    await t.press('mk-cancel-2');
    expect(t.q('mk-problem')!.textContent).toBe("You've asked us to check 20 makes today. Try again tomorrow.");
    TestBed.resetTestingModule();
    t = open(() => throwError(() => new HttpErrorResponse({ status: 500 })));
    await t.settle();
    expect(t.q('mk-failed')!.textContent).toContain(MAKES_PAGE.failed);
  });
});
