import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { COURIER_PLACES, estimateChoices } from '@/lib/courier';
import type { ShippingTemplate } from '@/lib/shipTemplates';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { ShippingTemplatesPage } from './shipping-templates';

const wait = () => new Promise((r) => setTimeout(r, 0));
const COURIER: ShippingTemplate = { id: 7, name: 'Courier parcel', pickup: 'allowed', ship_free: false, ship_arrange: false, ship_per: 'item', combine: 2, listings: 3,
  shipping: [{ label: 'Courier Australia-wide', cost: 15, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }], handling: 2, cutoff: '14:00', times: ['2-5', '1-2'] };
const LISTINGS = [
  { id: 11, title: 'Bosch alternator 12V 90A', status: 'live', method: 'buynow', category: 'car-parts', stock_ref: 'P1', template: 7, can: true },
  { id: 12, title: 'Narva spotlights, pair', status: 'live', method: 'buynow', category: 'car-parts', stock_ref: null, template: null, can: true },
  { id: 13, title: 'Roof racks, pair', status: 'live', method: 'auction', category: 'car-parts', stock_ref: null, template: null, can: false },
];

async function open(o: { templates?: ShippingTemplate[]; post?: (body: Record<string, unknown>) => unknown; business?: boolean; couriers?: boolean; me?: object } = {}) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { me: signal(o.me ?? (o.business ? { profile: { membership: 'business' } } : null)), member: async () => true, load: async () => null } },
      {
        provide: Api,
        useValue: {
          get: (path: string, params?: Record<string, string>) => of(path === '/api/app/config' ? { couriers: o.couriers === true } : { max: 20, templates: o.templates ?? [COURIER], listings: params?.['listings'] ? LISTINGS : null }),
          post: (_: string, body: Record<string, unknown>) => { sent.push(body); const r = o.post?.(body); return r instanceof HttpErrorResponse ? throwError(() => r) : of(r ?? {}); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(ShippingTemplatesPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input')); };
  return { f, el, q, sent, settle, type };
}

describe('Shipping templates (migration 92)', () => {
  it('lists each template as a listing on it would say it, with how many listings are on it', async () => {
    const { q } = await open();
    expect(q('st-7')!.textContent).toContain('Courier Australia-wide: $15');
    expect(q('st-7')!.textContent).toContain('Combined shipping, with another item from this seller: $2');
    expect(q('st-on-7')!.textContent).toBe('On 3 listings');
  });

  it('with none yet, says how to start', async () => {
    const { q } = await open({ templates: [] });
    expect(q('st-none')!.textContent).toContain('No templates yet.');
    expect(q('st-make')).not.toBeNull();
  });

  it('makes one, checked first in List an item\'s words, and says what changed', async () => {
    const { q, sent, settle, type } = await open({ templates: [], post: () => ({ id: 8, changed: 0, kept: 0, templates: [{ ...COURIER, id: 8, name: 'Pallet', listings: 0 }] }) });
    q('st-make')!.click();
    await settle();
    type('st-name', 'Pallet & crate');
    await settle();
    q('st-save')!.click();
    await settle();
    expect(q('st-error')!.textContent).toBe('Give it a name of 2 to 40 letters, numbers and spaces.');
    expect(sent.length).toBe(0);
    type('st-name', '  Pallet ');
    q('st-pickup-none')!.click();
    await settle();
    q('st-save')!.click();
    await settle();
    expect(q('st-error')!.textContent).toBe("With no pick-ups, offer shipping: free, your shipping costs, or shipping you'll arrange later.");
    q('st-ship-costs')!.click();
    await settle();
    type('st-ship-label-0', 'Freight Australia-wide');
    type('st-ship-cost-0', '149.50');
    (q('st-combine-on') as HTMLInputElement).click();
    await settle();
    type('st-combine', '20');
    await settle();
    // its delivery times (migration 93): a handling time, the cut-off, and each option's delivery time
    q('st-save')!.click();
    await settle();
    expect(q('st-error')!.textContent).toBe('Choose how many business days you take to send it, from 0 to 10.');
    type('st-handling', '2');
    type('st-cutoff', '14:30');
    await settle();
    q('st-save')!.click();
    await settle();
    expect(q('st-error')!.textContent).toBe('Choose how long delivery takes for each shipping option.');
    type('st-time-0', '5-10');
    await settle();
    // and where each delivers to (migration 94)
    q('st-save')!.click();
    await settle();
    expect(q('st-error')!.textContent).toBe('Choose where each shipping option delivers to.');
    type('st-to-0', 'QLD');
    await settle();
    expect(q('st-preview')!.textContent).toContain('Freight Australia-wide (Queensland only): $149.50 (5–10 business days)');
    type('st-to-0', 'AU');
    await settle();
    expect(q('st-preview')!.textContent).toContain('Freight Australia-wide: $149.50 (5–10 business days)');
    expect(q('st-preview')!.textContent).toContain('Sent within 2 business days of payment (paid by 2:30pm Brisbane time on a business day counts from that day).');
    q('st-save')!.click();
    await settle();
    expect(sent[0]).toEqual({ op: 'save', template: { name: 'Pallet', pickup: 'none', ship_free: false, ship_arrange: false, shipping: [{ label: 'Freight Australia-wide', cost: 149.5, to: 'AU' }],
      ship_per: 'item', combine: 20, handling: 2, cutoff: '14:30', times: ['5-10'] } });
    expect(q('st-said')!.textContent).toBe('Saved.');
    expect(q('st-8')).not.toBeNull();
  });

  it('takes a courier\'s prices for what it\'s sent in, with where each goes and how long it takes (migration 162)', async () => {
    const states = COURIER_PLACES.map((p) => ({ state: p.state, city: { price: 12, days: [1, 2] as [number, number] }, region: p.region ? { price: 18.5, days: [2, 5] as [number, number] } : null }));
    const { q, sent, settle, type } = await open({ templates: [], couriers: true, me: { profile: { suburb: 'Dubbo', state: 'NSW', postcode: '2830' } },
      post: (b) => (b['op'] === 'save' ? { id: 8, changed: 0, kept: 0, templates: [] } : { ok: true, from: { suburb: 'Dubbo', state: 'NSW', postcode: '2830' }, parcel: { kind: 'bag', length: 30, width: 20, height: 5, weight: 1, count: 1 }, states, choices: estimateChoices(states) }) });
    q('st-make')!.click();
    await settle();
    expect(q('courier-estimate')).toBeNull();
    q('st-ship-costs')!.click();
    await settle();
    q('courier-open')!.click();
    await settle();
    // where they'd send from is their own address until they say otherwise
    expect((q('courier-suburb') as HTMLInputElement).value).toBe('Dubbo');
    q('parcel-bag')!.click();
    for (const [k, v] of [['parcel-length', '30'], ['parcel-width', '20'], ['parcel-height', '5'], ['parcel-weight', '1']]) type(k, v);
    await settle();
    q('courier-ask')!.click();
    await settle();
    q('courier-use-wide')!.click();
    await settle();
    expect((q('st-ship-label-0') as HTMLInputElement).value).toBe('Courier Australia-wide');
    expect((q('st-to-0') as HTMLSelectElement).value).toBe('AU');
    expect((q('st-time-0') as HTMLSelectElement).value).toBe('2-5');
    type('st-name', 'Small parcel');
    type('st-handling', '1');
    type('st-cutoff', '12:00');
    await settle();
    q('st-save')!.click();
    await settle();
    expect(sent.at(-1)).toEqual({ op: 'save', template: { name: 'Small parcel', pickup: 'allowed', ship_free: false, ship_arrange: false, shipping: [{ label: 'Courier Australia-wide', cost: 18.5, to: 'AU' }],
      ship_per: 'item', combine: null, handling: 1, cutoff: '12:00', times: ['2-5'], parcel: { kind: 'bag', length: 30, width: 20, height: 5, weight: 1, count: 1 } } });
  });

  it('keeps a delivery time chosen before the option has its name', async () => {
    const { q, settle, type } = await open({ templates: [] });
    q('st-make')!.click();
    await settle();
    q('st-ship-costs')!.click();
    await settle();
    q('st-add-ship')!.click();
    await settle();
    type('st-time-1', '2-5');
    await settle();
    type('st-time-0', '1');
    await settle();
    type('st-ship-label-1', 'Courier Australia-wide');
    type('st-ship-label-0', 'Brisbane metro');
    await settle();
    expect((q('st-time-0') as HTMLSelectElement).value).toBe('1');
    expect((q('st-time-1') as HTMLSelectElement).value).toBe('2-5');
  });

  it('a business member\'s shipping options never say its buyers have no refunds, as its listings\' don\'t (migration 116)', async () => {
    const rights = "Leave out of the shipping options anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: "
      + "when you sell as a business, your buyers' rights under the Australian Consumer Law apply whatever the listing says. \"No refunds for change of mind\" is fine.";
    for (const business of [true, false]) {
      TestBed.resetTestingModule();
      const { q, sent, settle, type } = await open({ templates: [], business, post: () => ({ id: 8, changed: 0, kept: 0, templates: [] }) });
      q('st-make')!.click();
      await settle();
      type('st-name', 'Parcels');
      q('st-ship-costs')!.click();
      await settle();
      type('st-ship-label-0', 'Courier, no returns');
      type('st-ship-cost-0', '15');
      await settle();
      type('st-handling', '1');
      type('st-time-0', '2-5');
      type('st-to-0', 'AU');
      await settle();
      q('st-save')!.click();
      await settle();
      if (business) {
        expect(q('st-error')!.textContent).toBe(rights);
        expect(sent.length).toBe(0);
        type('st-ship-label-0', 'Courier (no returns for change of mind)');
        await settle();
        q('st-save')!.click();
        await settle();
      }
      expect(sent.length).toBe(1);
    }
  });

  it('changes one: the listings on it change, those with a bid or a sale keep theirs', async () => {
    const { q, sent, settle, type } = await open({ post: () => ({ id: 7, changed: 2, kept: 1, templates: [COURIER] }) });
    q('st-edit-7')!.click();
    await settle();
    type('st-ship-cost-0', '18');
    await settle();
    q('st-save')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'save', template: { id: 7, name: 'Courier parcel', combine: 2 } });
    expect(q('st-said')!.textContent).toBe("Saved. 2 listings changed with it. 1 listing with a bid or a sale keeps its shipping until it's relisted.");
  });

  it('puts it on listings: those with a bid or a sale can\'t be ticked', async () => {
    const { q, sent, settle } = await open({ post: () => ({ applied: 1, kept: 0, templates: [COURIER] }) });
    q('st-use-7')!.click();
    await settle();
    expect((q('st-lot-13')!.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(q('st-lot-13')!.textContent).toContain('Has a bid or a sale');
    expect(q('st-lot-11')!.textContent).toContain('On it');
    expect((q('st-apply-7') as HTMLButtonElement).disabled).toBe(true);
    (q('st-lot-12')!.querySelector('input') as HTMLInputElement).click();
    await settle();
    expect(q('st-apply-7')!.textContent).toBe('Use it on 1 listing');
    q('st-apply-7')!.click();
    await settle();
    expect(sent[0]).toEqual({ op: 'apply', id: 7, lots: [12] });
    expect(q('st-said')!.textContent).toBe('1 listing put on it.');
  });

  it('deletes one, asked on the page: its listings keep their shipping', async () => {
    const { q, sent, settle } = await open({ post: () => ({ listings: 3, templates: [] }) });
    q('st-delete-7')!.click();
    await settle();
    expect(q('st-ask-7')!.textContent).toContain('Delete it? Its 3 listings keep their shipping as it is now.');
    q('st-yes-7')!.click();
    await settle();
    expect(sent[0]).toEqual({ op: 'delete', id: 7 });
    expect(q('st-said')!.textContent).toBe('Deleted. Its 3 listings keep their shipping as it was.');
  });

  it('a refusal in the API\'s words', async () => {
    const { q, settle, type } = await open({ post: () => new HttpErrorResponse({ status: 400, error: { error: 'You already have a template called that.' } }) });
    q('st-make')!.click();
    await settle();
    type('st-name', 'Courier parcel');
    await settle();
    q('st-save')!.click();
    await settle();
    expect(q('st-error')!.textContent).toBe('You already have a template called that.');
  });
});
