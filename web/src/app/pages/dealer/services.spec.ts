import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SERVICES_PAGE, type ServicesData } from '@/lib/dealerWords';
import { SERVICE_ERRORS, SERVICE_WORDS } from '@/lib/dealerServices';
import { Api } from '../../core/api';
import { DealerData } from './data';
import { DealerServicesPage } from './services';

const wait = () => new Promise((r) => setTimeout(r, 0));
const fresh: ServicesData = {
  store: { name: 'Stella Motors', slug: 'stella-motors', live: true, colour: '#0B6E4F' }, branded: true, plan: 'premium',
  levels: ['enhanced', 'premium', 'ultimate'], services: [{ kind: 'workshop', link: 'https://stella.example.com.au/service' }],
};

function open(get: () => Observable<unknown>, role = 'owner', post: (body: { services: { kind: string; link: string | null }[] }) => Observable<unknown> = (b) => of({ ...fresh, ...b })) {
  const sent: { services: { kind: string; link: string | null }[] }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: DealerData, useValue: { days: () => 30, access: () => ({ role }) } },
      { provide: Api, useValue: { get, post: (_: string, body: { services: { kind: string; link: string | null }[] }) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerServicesPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const tick = (key: string, on = true) => { const i = q(`sv-${key}`) as HTMLInputElement; i.checked = on; i.dispatchEvent(new Event('change')); fixture.detectChanges(); };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = async () => { (q('sv-save')!.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit')); await settle(); };
  return { el, q, sent, settle, tick, type, submit };
}

describe('dealer services', () => {
  it('ticks what the business offers, each with its own page if it likes, previewed as buyers see them, saved in the reference site\'s order', async () => {
    const { el, q, sent, settle, tick, type, submit } = open(() => of(fresh));
    await settle();
    expect(q('sv-not-live')).toBeNull();
    expect(q('sv-not-branded')).toBeNull();
    expect((q('sv-workshop') as HTMLInputElement).checked).toBe(true);
    expect((q('sv-link-workshop') as HTMLInputElement).value).toBe('https://stella.example.com.au/service');
    expect(q('sv-link-finance')).toBeNull();
    expect(q('sv-rules')!.textContent).toContain('need a licence');
    // the six, in the reference site's order
    expect([...el.querySelectorAll('.sv-row .checkrow')].map((x) => x.textContent!.trim())).toEqual(
      ['Workshop & servicing', 'Parts & accessories', 'Trade-ins', 'Finance', 'Warranties', 'Insurance']);
    tick('insurance');
    tick('finance');
    tick('parts');
    type('sv-link-parts', '  https://stella.example.com.au/parts ');
    // the preview: its page, or how a listing asks about it, with nothing to press; and what a buyer has without a warranty
    expect(q('service-view-workshop')!.getAttribute('href')).toBe('https://stella.example.com.au/service');
    expect(q('service-finance')!.textContent).toContain(SERVICE_WORDS.ask('finance'));
    expect(q('service-ask-finance')).toBeNull();
    expect(q('services-warranty')).toBeNull();
    tick('warranties');
    expect(q('services-warranty')!.textContent).toBe(SERVICE_WORDS.warranty);
    tick('warranties', false);
    await submit();
    expect(sent).toEqual([{ services: [{ kind: 'workshop', link: 'https://stella.example.com.au/service' }, { kind: 'parts', link: 'https://stella.example.com.au/parts' },
      { kind: 'finance', link: null }, { kind: 'insurance', link: null }] }]);
    expect(q('sv-saved')!.textContent).toBe(SERVICES_PAGE.saved);
  });

  it('checks a link before it goes, and shows a refusal in the API\'s words', async () => {
    const refused = new HttpErrorResponse({ status: 403, error: { error: "Only the business's owner or a manager can change its settings." } });
    const { q, sent, settle, tick, type, submit } = open(() => of({ ...fresh, services: [] }), 'manager', () => throwError(() => refused));
    await settle();
    expect(q('sv-preview')!.textContent).toContain(SERVICES_PAGE.previewNone);
    tick('parts');
    type('sv-link-parts', 'http://stella.example.com.au/parts');
    await submit();
    expect(q('sv-error')!.textContent).toBe(SERVICE_ERRORS.link);
    expect(sent).toEqual([]);
    type('sv-link-parts', 'https://stella.example.com.au/parts');
    await submit();
    expect(q('sv-error')!.textContent).toContain('owner or a manager');
    expect(q('sv-saved')).toBeNull();
  });

  it('says when they don\'t show yet: the owner can change the package; saved, they show later', async () => {
    const lite = { ...fresh, branded: false, plan: 'lite' };
    let r = open(() => of(lite), 'owner', (b) => of({ ...lite, ...b }));
    await r.settle();
    expect(r.q('sv-not-branded')!.textContent).toContain(SERVICES_PAGE.notBranded);
    expect(r.q('sv-package')!.getAttribute('href')).toBe('/account/store');
    await r.submit();
    expect(r.q('sv-saved')!.textContent).toBe(SERVICES_PAGE.savedLater);
    TestBed.resetTestingModule();
    r = open(() => of(lite), 'manager');
    await r.settle();
    expect(r.q('sv-not-branded')).not.toBeNull();
    expect(r.q('sv-package')).toBeNull();
    TestBed.resetTestingModule();
    r = open(() => of({ ...fresh, store: { ...fresh.store, live: false } }));
    await r.settle();
    expect(r.q('sv-not-live')!.textContent).toBe(SERVICES_PAGE.notLive);
  });

  it('a workshop gives its repairer licence number, and has to in New South Wales, Western Australia and the ACT (migration 160)', async () => {
    let r = open(() => of({ ...fresh, store: { ...fresh.store, state: 'QLD' } }));
    await r.settle();
    expect(r.q('sv-licence')!.closest('label')!.textContent).toContain('(if you have one)');
    expect(r.q('sv-mechanics')!.textContent).toBe(SERVICES_PAGE.mechanics);
    await r.submit();
    expect(r.sent[0].services).toEqual([{ kind: 'workshop', link: 'https://stella.example.com.au/service' }]);
    TestBed.resetTestingModule();
    r = open(() => of({ ...fresh, store: { ...fresh.store, state: 'NSW' } }));
    await r.settle();
    expect(r.q('sv-licence')!.closest('label')!.textContent).not.toContain('(if you have one)');
    await r.submit();
    expect(r.sent).toEqual([]);
    expect(r.q('sv-error')!.textContent).toContain('New South Wales');
    r.type('sv-licence', ' MVRL 54321 ');
    expect(r.q('service-licence')!.textContent).toBe('Repairer licence MVRL 54321');
    await r.submit();
    expect(r.sent[0].services).toEqual([{ kind: 'workshop', link: 'https://stella.example.com.au/service', licence: 'MVRL 54321' }]);
    // nothing asked for without a workshop
    r.tick('workshop', false);
    expect(r.q('sv-licence')).toBeNull();
  });

  it("says when they didn't load, and tries again", async () => {
    let calls = 0;
    const { q, settle } = open(() => (++calls === 1 ? throwError(() => new HttpErrorResponse({ status: 500 })) : of(fresh)));
    await settle();
    expect(q('sv-failed')).not.toBeNull();
    (q('sv-failed')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(q('sv-failed')).toBeNull();
    expect((q('sv-workshop') as HTMLInputElement).checked).toBe(true);
  });
});
