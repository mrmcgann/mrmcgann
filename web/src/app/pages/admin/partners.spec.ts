import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { Partner } from '@/lib/types';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminPartnersPage } from './partners';

const wait = () => new Promise((r) => setTimeout(r, 0));
const looks = { id: 'p1', kind: 'inspection', slug: 'sample-looks', name: 'Sample Looks', licence: null, active: true, sponsored: false, sample: false, accepts_leads: false, price_from: 289, turnaround: 'The same day', sort: 1,
  referral_url: 'https://looks.example/book?rego={plate}', commission_note: 'We may be paid a fee.', features: { drive: 'Yes' }, states: ['QLD', 'NSW'], categories: ['cars'] } as unknown as Partner;

async function open(partners: Partner[]) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({ partners, private: [], last30: [], all: [] }), post: (path: string, body: Record<string, unknown>) => { sent.push({ path, ...body }); return of({ ok: true }); } } }],
  });
  TestBed.inject(Staff).roles.set(['owner'] as never);
  const f = TestBed.createComponent(AdminPartnersPage);
  document.body.appendChild(f.nativeElement as HTMLElement);
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  return { el, sent, settle, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('Partners: who to book an inspection or a mechanic with (migration 160)', () => {
  it('shows where one works and its price, and keeps what it covers when it\'s changed', async () => {
    const { q, el, sent, settle } = await open([looks]);
    expect(q('partner-sample-looks')!.textContent).toContain('QLD, NSW · from $289');
    (el.querySelector('[data-testid="partner-edit"]') as HTMLElement).click();
    await settle();
    expect((q('partner-state-QLD') as HTMLInputElement).checked).toBe(true);
    expect((q('partner-state-WA') as HTMLInputElement).checked).toBe(false);
    expect((el.querySelector('input[name="f_drive"]') as HTMLInputElement).value).toBe('Yes');
    (q('partner-state-WA') as HTMLInputElement).checked = true;
    q('partner-save')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ path: '/api/admin/partner-save', partnerId: 'p1', kind: 'inspection', price_from: '289', states: ['QLD', 'NSW', 'WA'], categories: ['cars'], features: { drive: 'Yes', checks: '' }, active: true });
  });

  it('a new one can be a mechanic; a lender isn\'t asked where it works', async () => {
    const { q, el, sent, settle } = await open([]);
    q('partner-add')!.click();
    await settle();
    expect(q('partner-state-QLD')).toBeNull();
    const kind = el.querySelector('select[name="kind"]') as HTMLSelectElement;
    expect([...kind.options].map((o) => o.value)).toEqual(['finance', 'insurance', 'inspection', 'mechanic']);
    kind.value = 'mechanic';
    kind.dispatchEvent(new Event('change'));
    await settle();
    expect(q('partner-state-QLD')).not.toBeNull();
    expect(q('partner-editor')!.textContent).toContain('None ticked: anything with a number plate or VIN.');
    q('partner-save')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ kind: 'mechanic', states: [], categories: [], features: {} });
  });
});
