import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { LOCATIONS_PAGE, LOCATION_ERRORS, type LocationsData } from '@/lib/dealerWords';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { Site } from '../../core/site';
import { DealerLocationsPage } from './locations';

const wait = () => new Promise((r) => setTimeout(r, 0));
const UNTIL = '2027-01-05T02:00:00Z';
const fresh: LocationsData = {
  store: { name: 'Stella Motors', slug: 'stella-motors', live: true }, max: 20, group: [], asked: [], removed: null,
  waiting: [{ id: 7, slug: 'stella-motors-yatala', name: 'Stella Motors Yatala', suburb: 'Yatala', state: 'QLD', live: true, asked_at: '2026-12-22T02:00:00Z',
    expires_at: UNTIL, with: ['Stella Motors Toowoomba'] }],
};
const linked: LocationsData = {
  ...fresh, waiting: [],
  group: [{ slug: 'stella-motors', name: 'Stella Motors', suburb: 'Wacol', state: 'QLD', live: true, joined_at: '2026-12-22T02:00:00Z', you: true },
    { slug: 'stella-motors-toowoomba', name: 'Stella Motors Toowoomba', suburb: 'Toowoomba', state: 'QLD', live: false, joined_at: '2026-12-20T02:00:00Z', you: false },
    { slug: 'stella-motors-yatala', name: 'Stella Motors Yatala', suburb: 'Yatala', state: 'QLD', live: true, joined_at: '2026-12-22T02:00:00Z', you: false }],
};

type Body = { op: string; id?: number; accept?: boolean; store?: string };
function open(get: () => Observable<unknown>, post: (body: Body) => Observable<unknown> = () => of(linked)) {
  const sent: Body[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Site, useValue: { config: { publicOrigin: 'https://tyrebiter.example' } } },
      { provide: Api, useValue: { get, post: (_: string, body: Body) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerLocationsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const press = async (id: string) => { q(id)!.click(); fixture.detectChanges(); await settle(); };
  const type = (value: string) => { const i = q('lc-address') as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = async () => { (q('lc-ask')!.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  return { el, q, sent, settle, press, type, submit };
}

describe('other locations', () => {
  it('shows an ask waiting, with who the asking store is linked with, and accepts it', async () => {
    const { q, sent, settle, press } = open(() => of(fresh));
    await settle();
    expect(q('lc-none')!.textContent).toBe(LOCATIONS_PAGE.none);
    expect(q('lc-leave')).toBeNull();
    const row = q('lc-wait-7')!;
    expect(row.textContent).toContain(LOCATIONS_PAGE.asks('Stella Motors Yatala', 'Yatala QLD'));
    expect(row.textContent).toContain("It's linked with Stella Motors Toowoomba already: accept, and your store joins them.");
    expect(row.textContent).toContain(LOCATIONS_PAGE.openUntil(teamDay(UNTIL)));
    expect(row.querySelector('a')!.getAttribute('href')).toBe('/stores/stella-motors-yatala');
    expect(q('lc-accept-7')!.getAttribute('aria-label')).toBe("Accept Stella Motors Yatala's ask to link your stores");
    await press('lc-accept-7');
    expect(sent).toEqual([{ op: 'answer', id: 7, accept: true }]);
    expect(q('lc-said')!.textContent).toBe(LOCATIONS_PAGE.accepted('Stella Motors Yatala'));
    // linked: this store first, the others linking to their pages, one not on show said so
    expect(q('lc-waiting')).toBeNull();
    expect(q('lc-store-stella-motors')!.textContent).toContain('This store · Wacol QLD');
    expect(q('lc-store-stella-motors')!.querySelector('a')).toBeNull();
    expect(q('lc-store-stella-motors-toowoomba')!.textContent).toContain(`Toowoomba QLD · ${LOCATIONS_PAGE.notShown}`);
    expect(q('lc-store-stella-motors-yatala')!.querySelector('a')!.getAttribute('href')).toBe('/stores/stella-motors-yatala');
    expect(q('lc-store-link')!.getAttribute('href')).toBe('/stores/stella-motors');
  });

  it('can\'t accept an ask while both stores are in a group, and declines it', async () => {
    const { q, sent, settle, press } = open(() => of({ ...linked, waiting: fresh.waiting }), () => of({ ...linked, waiting: [] }));
    await settle();
    expect(q('lc-wait-7')!.textContent).toContain(LOCATIONS_PAGE.bothGrouped);
    expect((q('lc-accept-7') as HTMLButtonElement).disabled).toBe(true);
    await press('lc-decline-7');
    expect(sent).toEqual([{ op: 'answer', id: 7, accept: false }]);
    expect(q('lc-said')!.textContent).toBe(LOCATIONS_PAGE.declined('Stella Motors Yatala'));
  });

  it('asks another store by its page\'s address, says what\'s wrong first, and takes an ask back', async () => {
    const asked: LocationsData = { ...fresh, waiting: [], asked: [{ id: 9, slug: 'coast-utes', name: 'Coast Utes', suburb: 'Caloundra', state: 'QLD',
      asked_at: '2026-12-22T02:00:00Z', expires_at: UNTIL, by: 'Stella Smith' }] };
    const { q, sent, settle, type, submit, press } = open(() => of({ ...fresh, waiting: [] }), (b) => of(b.op === 'cancel' ? { ...asked, asked: [] } : asked));
    await settle();
    expect(q('lc-add')!.textContent).toContain(LOCATIONS_PAGE.addressHint('tyrebiter.example'));
    // not an address: said here, nothing sent
    type('Coast Utes');
    await submit();
    expect(sent).toEqual([]);
    expect(q('lc-error')!.textContent).toBe(LOCATION_ERRORS.address);
    expect(q('lc-address')!.getAttribute('aria-invalid')).toBe('true');
    type('  https://tyrebiter.example/stores/coast-utes?cat=cars ');
    await submit();
    expect(sent).toEqual([{ op: 'ask', store: 'https://tyrebiter.example/stores/coast-utes?cat=cars' }]);
    expect(q('lc-said')!.textContent).toBe(LOCATIONS_PAGE.askedNote('Coast Utes'));
    expect((q('lc-address') as HTMLInputElement).value).toBe('');
    expect(q('lc-sent-9')!.textContent).toContain(LOCATIONS_PAGE.sentLine('Stella Smith', teamDay(UNTIL)));
    await press('lc-cancel-9');
    expect(sent[1]).toEqual({ op: 'cancel', id: 9 });
    expect(q('lc-said')!.textContent).toBe(LOCATIONS_PAGE.cancelled);
    expect(q('lc-sent-9')).toBeNull();
  });

  it('shows the API\'s refusal in its words, beside the ask', async () => {
    const no = new HttpErrorResponse({ status: 400, error: { error: LOCATION_ERRORS.both } });
    const { q, settle, type, submit } = open(() => of({ ...fresh, waiting: [] }), () => throwError(() => no));
    await settle();
    type('coast-utes');
    await submit();
    expect(q('lc-error')!.textContent).toBe(LOCATION_ERRORS.both);
    expect(q('lc-problem')).toBeNull();
  });

  it('unlinks this store, asked on the page first', async () => {
    const { q, sent, settle, press } = open(() => of(linked), () => of({ ...fresh, waiting: [] }));
    await settle();
    await press('lc-leave');
    expect(q('lc-leave-ask')!.textContent).toContain(LOCATIONS_PAGE.leaveAsk('Stella Motors'));
    await press('lc-leave-no');
    expect(q('lc-leave-ask')).toBeNull();
    expect(sent).toEqual([]);
    await press('lc-leave');
    await press('lc-leave-yes');
    expect(sent).toEqual([{ op: 'leave' }]);
    expect(q('lc-said')!.textContent).toBe(LOCATIONS_PAGE.left);
    expect(q('lc-none')).not.toBeNull();
  });

  it('says when its store isn\'t on show, or our team took it out of its group, and when it didn\'t load', async () => {
    let { q, settle } = open(() => of({ ...fresh, waiting: [], store: { ...fresh.store, live: false }, removed: { at: '2026-12-21T02:00:00Z', why: 'It isn\'t one of Stella Motors\'s yards.' } }));
    await settle();
    expect(q('lc-not-live')!.textContent).toBe(LOCATIONS_PAGE.notLive);
    expect(q('lc-removed')!.textContent).toContain(`Tyrebiter took your store out of its group on ${teamDay('2026-12-21T02:00:00Z')}: It isn't one of Stella Motors's yards.`);
    expect(q('lc-store-link')).toBeNull();
    TestBed.resetTestingModule();
    ({ q, settle } = open(() => throwError(() => new HttpErrorResponse({ status: 500 }))));
    await settle();
    expect(q('lc-failed')!.textContent).toContain(LOCATIONS_PAGE.failed);
  });
});
