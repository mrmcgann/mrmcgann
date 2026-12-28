import { describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { BLANK_PARCEL, COURIER_PLACES, estimateChoices, type EstimateOption, type ParcelDraft } from '@/lib/courier';
import { Api } from '../core/api';
import { CourierEstimate } from './courier-estimate';

const wait = () => new Promise((r) => setTimeout(r, 0));
const STATES = COURIER_PLACES.map((p, i) => ({ state: p.state, city: { price: 10 + i, days: [1, 2] as [number, number] }, region: p.region ? { price: 14.5 + i, days: [2, 5] as [number, number] } : null }));
const answer = { ok: true, from: { suburb: 'Eagle Farm', state: 'QLD', postcode: '4009' }, parcel: { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 }, states: STATES, choices: estimateChoices(STATES) };

@Component({ selector: 'tb-host', imports: [CourierEstimate], template: `<tb-courier-estimate [from]="from()" [template]="template()" [(parcel)]="parcel" (used)="used.set($event)" />` })
class Host {
  readonly from = signal<{ suburb?: string; state?: string; postcode?: string; title?: string }>({ suburb: 'Eagle Farm', state: 'QLD', postcode: '4009' });
  readonly template = signal(false);
  readonly parcel = signal<ParcelDraft>({ ...BLANK_PARCEL });
  readonly used = signal<EstimateOption[]>([]);
}

async function open(o: { template?: boolean; from?: object; post?: () => Observable<unknown> } = {}) {
  const sent: [string, unknown][] = [];
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: (path: string, body: unknown) => { sent.push([path, body]); return (o.post ?? (() => of(answer)))(); } } }] });
  const f = TestBed.createComponent(Host);
  if (o.template) f.componentInstance.template.set(true);
  if (o.from) f.componentInstance.from.set(o.from);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement, q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input')); };
  const box = async () => { type('parcel-length', '40'); type('parcel-width', '30'); type('parcel-height', '20'); type('parcel-weight', '5'); await settle(); };
  return { host: f.componentInstance, sent, settle, q, type, box, press: async (id: string) => { q(id)!.click(); await settle(); } };
}

describe('What a courier would cost, on a listing or a template (migration 162)', () => {
  it('asks what it goes in, then shows each state\'s prices from where the listing is, and puts the ones they choose on it', async () => {
    const x = await open();
    expect(x.q('courier-prices')).toBeNull();
    await x.press('courier-open');
    expect(x.q('courier-suburb')).toBeNull();
    await x.box();
    await x.press('courier-ask');
    expect(x.sent).toEqual([['/api/couriers/estimate', { from: { suburb: 'Eagle Farm', state: 'QLD', postcode: '4009' }, parcel: { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 } }]]);
    expect(x.q('courier-from')!.textContent).toBe('From Eagle Farm QLD 4009. Box, 40 × 30 × 20 cm, 5 kg.');
    expect([...x.q('courier-to-NSW')!.children].map((c) => c.textContent)).toEqual(['New South Wales', '$10 (Sydney)', '$14.50 (Dubbo)']);
    expect([...x.q('courier-to-ACT')!.children].map((c) => c.textContent)).toEqual(['ACT', '$16 (Canberra)', '']);
    await x.press('courier-use-region');
    expect(x.host.used().map((u) => `${u.label} ${u.cost} ${u.to}`)).toContain('Courier to New South Wales 14.5 NSW');
    // they stay up while the rest of the listing's form changes, and go once what was asked does
    x.host.from.set({ suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', title: 'Something else' });
    await x.settle();
    expect(x.q('courier-used')!.textContent).toBe("They're on your listing now. Change any of them if you like.");
    x.type('parcel-weight', '7');
    await x.settle();
    expect(x.q('courier-prices')).toBeNull();
  });

  it('prices that come back for what it was before it changed are never shown', async () => {
    const answers = new Subject<unknown>();
    const x = await open({ post: () => answers });
    await x.press('courier-open');
    await x.box();
    await x.press('courier-ask');
    x.type('parcel-weight', '7');
    await x.settle();
    answers.next(answer);
    answers.complete();
    await x.settle();
    expect(x.q('courier-prices')).toBeNull();
    expect(x.q('courier-ask')!.textContent).toBe('Show courier costs');
  });

  it('says what\'s wrong with the parcel, or with where it is, before anyone\'s asked', async () => {
    const x = await open({ from: { suburb: '', state: 'QLD', postcode: '' } });
    await x.press('courier-open');
    await x.press('courier-ask');
    expect(x.q('courier-error')!.textContent).toBe("Add the suburb and postcode it's in first, a step back.");
    x.host.from.set({ suburb: 'Eagle Farm', state: 'QLD', postcode: '4009' });
    await x.settle();
    await x.press('courier-ask');
    expect(x.q('courier-error')!.textContent).toBe('Enter its length, width and height in whole centimetres.');
    await x.box();
    await x.press('parcel-bag');
    x.type('parcel-height', '10');
    x.type('parcel-weight', '6');
    await x.settle();
    await x.press('courier-ask');
    expect(x.q('courier-error')!.textContent).toBe('A bag goes up to 5 kg. Choose a box for anything heavier.');
    expect(x.sent).toEqual([]);
  });

  it('a template asks where they\'d send from, and the couriers not answering is said', async () => {
    const x = await open({ template: true, post: () => throwError(() => new HttpErrorResponse({ status: 503, error: { error: "The couriers didn't answer. Try again in a minute." } })) });
    await x.press('courier-open');
    expect((x.q('courier-suburb') as HTMLInputElement).value).toBe('Eagle Farm');
    x.type('courier-suburb', 'Dubbo'); x.type('courier-state', 'NSW'); x.type('courier-postcode', '2830');
    await x.box();
    await x.press('courier-ask');
    expect((x.sent[0][1] as { from: object }).from).toEqual({ suburb: 'Dubbo', state: 'NSW', postcode: '2830' });
    expect(x.q('courier-error')!.textContent).toBe("The couriers didn't answer. Try again in a minute.");
    expect(x.q('courier-prices')).toBeNull();
  });
});
