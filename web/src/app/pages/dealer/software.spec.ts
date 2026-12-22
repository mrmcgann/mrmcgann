import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SOFTWARE_PAGE, type SoftwareAnswer } from '@/lib/partnerApi';
import { Api } from '../../core/api';
import { DealerData } from './data';
import { DealerSoftwarePage } from './software';

const wait = () => new Promise((r) => setTimeout(r, 0));
const one: SoftwareAnswer = {
  max: 5,
  connections: [{ id: 4, client_id: 'tbc_one', name: 'DealerSoft DMS', scopes: ['leads', 'stock'], hint: 'k9Qx', made_at: '2026-12-18T00:00:00Z', made_by: 'Pia Partner', used_at: '2026-12-20T03:00:00Z' }],
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown>) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: DealerData, useValue: { days: () => 30 } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerSoftwarePage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { el, q, sent, settle, fixture };
}

describe('connected software', () => {
  it('lists the connections, connects one and shows its ID and secret once, then switches one off, asked on the page', async () => {
    const made: SoftwareAnswer = {
      max: 5, made: { client_id: 'tbc_two', secret: 'tbs_secret' },
      connections: [...one.connections, { id: 5, client_id: 'tbc_two', name: 'LeadDesk', scopes: ['leads'], hint: 'cret', made_at: '2026-12-20T04:00:00Z', made_by: 'Pia Partner', used_at: null }],
    };
    const { q, sent, settle, fixture } = open(() => of(one), (b) => of(b['op'] === 'connect' ? made : { max: 5, connections: made.connections.slice(1) }));
    await settle();
    expect(q('sw-conn-4')!.textContent).toContain('DealerSoft DMS');
    // in the scopes' own order, whatever order they're kept in
    expect(q('sw-conn-4')!.textContent).toContain('Can use your stock and your leads.');
    expect(q('sw-conn-4')!.textContent).toContain('Connected by Pia Partner on 18 December 2026. Last used 20 December 2026. Its secret ends in k9Qx.');
    expect(q('sw-docs')!.getAttribute('href')).toBe('/developers');
    // the stock note while the stock is ticked
    expect(q('sw-stock-note')!.textContent).toContain(SOFTWARE_PAGE.stockNote);
    (q('sw-scope-stock') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(q('sw-stock-note')).toBeNull();
    const name = q('sw-name') as HTMLInputElement;
    name.value = ' LeadDesk ';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (q('sw-send') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'connect', name: 'LeadDesk', scopes: ['leads'] });
    expect(q('sw-made')!.textContent).toContain(SOFTWARE_PAGE.made('LeadDesk'));
    expect(q('sw-client-id')!.textContent).toBe('tbc_two');
    expect(q('sw-secret')!.textContent).toBe('tbs_secret');
    expect(q('sw-made')!.textContent).toContain(SOFTWARE_PAGE.secretOnce);
    expect(q('sw-conn-5')!.textContent).toContain('Can use your leads.');
    expect(q('sw-conn-5')!.textContent).toContain(SOFTWARE_PAGE.notUsed);
    expect((q('sw-name') as HTMLInputElement).value).toBe('');
    (q('sw-done') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(q('sw-made')).toBeNull();
    // switching one off is asked first
    (q('sw-off-4') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(q('sw-off-ask')!.textContent).toContain(SOFTWARE_PAGE.switchAsk('DealerSoft DMS'));
    expect(sent.length).toBe(1);
    (q('sw-off-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'switch-off', id: 4 });
    expect(q('sw-said')!.textContent).toBe(SOFTWARE_PAGE.switched('DealerSoft DMS'));
    expect(q('sw-conn-4')).toBeNull();
    expect(q('sw-off-ask')).toBeNull();
  });

  it('says when there are as many as there can be, and when there are none', async () => {
    const full: SoftwareAnswer = { max: 1, connections: one.connections };
    let page = open(() => of(full), () => of(full));
    await page.settle();
    expect(page.q('sw-max')!.textContent).toBe(SOFTWARE_PAGE.max);
    expect(page.q('sw-name')).toBeNull();
    TestBed.resetTestingModule();
    page = open(() => of({ max: 5, connections: [] }), () => of(full));
    await page.settle();
    expect(page.q('sw-none')!.textContent).toBe(SOFTWARE_PAGE.none);
  });

  it('says what our team switched off, and why, with the way back (migration 106)', async () => {
    const stopped: SoftwareAnswer = {
      max: 5, connections: [],
      stopped: [{ id: 9, client_id: 'tbc_nine', name: 'Old DMS', hint: 'Zq7w', at: '2026-12-22T01:00:00Z', why: 'Its secret was posted in a forum.' }],
    };
    const { q, settle } = open(() => of(stopped), () => of(stopped));
    await settle();
    expect(q('sw-stopped-9')!.textContent).toContain('Old DMS');
    expect(q('sw-stopped-9')!.textContent).toContain(SOFTWARE_PAGE.stoppedBy('22 December 2026', 'Its secret was posted in a forum.'));
    expect(q('sw-stopped-9')!.textContent).toContain(SOFTWARE_PAGE.secretEnds('Zq7w'));
    expect(q('sw-stopped-contact')!.getAttribute('href')).toBe('/contact');
    // nothing to switch off, and the list isn't empty
    expect(q('sw-off-9')).toBeNull();
    expect(q('sw-none')).toBeNull();
  });

  it('says what the API refuses, in its words, and when the list did not load', async () => {
    let page = open(() => of(one), () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Give it the name of the software, 2 to 60 characters.' } })));
    await page.settle();
    (page.q('sw-send') as HTMLButtonElement).click();
    await page.settle();
    expect(page.q('sw-error')!.textContent).toBe('Give it the name of the software, 2 to 60 characters.');
    expect(page.q('sw-made')).toBeNull();
    TestBed.resetTestingModule();
    page = open(() => throwError(() => new HttpErrorResponse({ status: 500 })), () => of(one));
    await page.settle();
    expect(page.q('sw-failed')!.textContent).toContain(SOFTWARE_PAGE.failed);
  });
});
