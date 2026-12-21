import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { BLANK_LISTING, type ListingForm } from '@/lib/listItem';
import type { ShippingTemplate } from '@/lib/shipTemplates';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { ListItemPage } from './list-item';

const wait = () => new Promise((r) => setTimeout(r, 0));
const COURIER: ShippingTemplate = { id: 7, name: 'Courier parcel', pickup: 'allowed', ship_free: false, ship_arrange: false, ship_per: 'order', combine: 2, listings: 3,
  shipping: [{ label: 'Courier Australia-wide', cost: 15 }] };
const FORM: ListingForm = { ...BLANK_LISTING, category: 'car-parts', kind: 'engine', title: 'Bosch alternator 12V 90A', description: 'Tested and working. Fits a HiLux from 2005 to 2015.',
  condition: 'used', make: 'Toyota', model: 'HiLux', suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', sale: 'buynow', buy_now: '100', quantity: '5',
  pickup: 'allowed', shipping: [{ label: 'Own courier', cost: 20 }], pay_methods: ['bank'] };
const ME = { user: { id: 'u1' }, profile: { first_name: 'Tia', last_name: 'Template', membership: 'personal', mobile: '0491570096' }, missing: [] } as unknown as Me;

async function open(shipTemplate: number | null = null) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ id: '501', step: 'delivery' }) } } },
      { provide: Session, useValue: { me: signal(ME), member: async () => ME, load: async () => ME } },
      {
        provide: Api,
        useValue: {
          get: (path: string) => of(path === '/api/seller/shipping-templates' ? { max: 20, templates: [COURIER] }
            : { id: 501, status: 'draft', form: FORM, photos: [], confirmed: false, address: '', addressNotes: '', bank: null, mediaMax: 10, edit: null, shipTemplate }),
          post: (_: string, body: Record<string, unknown>) => { sent.push(body); return of({ id: 501 }); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(ListItemPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 5; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { f, q, sent, settle };
}

describe('List an item: a shipping template (migration 92)', () => {
  it('fills the step from the template chosen, and says it\'s on it', async () => {
    const { q, settle, sent } = await open();
    const pick = q('li-template') as HTMLSelectElement;
    expect([...pick.options].map((o) => o.textContent)).toEqual(['None: set it here', 'Courier parcel']);
    pick.value = '7';
    pick.dispatchEvent(new Event('change'));
    await settle();
    expect(q('li-template-on')!.textContent).toBe('On your template Courier parcel. Change anything here and it comes off the template.');
    expect((q('li-ship-label-0') as HTMLInputElement).value).toBe('Courier Australia-wide');
    q('li-next')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'save', id: 501, step: 'delivery', shipTemplate: 7 });
    expect((sent[0]['form'] as ListingForm).shipping).toEqual([{ label: 'Courier Australia-wide', cost: 15 }]);
    expect((sent[0]['form'] as ListingForm).ship_per).toBe('order');
  });

  it('a listing on one shows it; changing its shipping takes it off', async () => {
    const { q, settle, sent } = await open(7);
    expect((q('li-template') as HTMLSelectElement).value).toBe('7');
    q('li-ship-later')!.click();
    await settle();
    expect(q('li-template-on')).toBeNull();
    q('li-next')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'save', shipTemplate: null });
  });

  it('links to the templates page', async () => {
    const { q } = await open();
    expect(q('li-templates')!.getAttribute('href')).toBe('/sell/shipping-templates');
  });
});
