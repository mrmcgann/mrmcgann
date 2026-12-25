import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { API_APPS_STAFF } from '@/lib/publicApi';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminApiAppsPage } from './api-apps';

const wait = () => new Promise((r) => setTimeout(r, 0));
const app = (o: Record<string, unknown> = {}) => ({
  id: 7, name: 'Ada Lister', purpose: "Lists our customers' car parts on Tyrebiter from their stock systems, and keeps them in step.", website: 'https://adasoft.example',
  contact: 'api@adasoft.example', callbacks: ['https://app.adasoft.example/back'], access: 'write', scopes: ['read', 'write'], client_id: 'tba_abc', secret_hint: 'wxyz',
  terms: '2026-12-25', status: 'waiting', approved: false, asked_at: '2026-12-25T00:00:00Z', decided_at: null, note: null, made_at: '2026-12-25T00:00:00Z',
  changed_at: null, members: 1, used_at: null, owner: { id: 'u-1', company: 'Ada Pty Ltd', member_name: 'adaparts', email: 'ada@example.com', suspended: false, deleted: false },
  writers: 1, calls_hour: 12, decided_note: null, decider: null, deleted: false, ...o,
});

async function open(url: string, one = app()) {
  const asked: { path: string; params?: Record<string, string> }[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: 'admin/api-apps', component: AdminApiAppsPage }]), {
      provide: Api,
      useValue: {
        get: (path: string, params?: Record<string, string>) => {
          asked.push({ path, params });
          return path === '/api/admin/api-apps' ? of({ apps: [app()], counts: { waiting: 1, approved: 3 } }) : of(one);
        },
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ ok: true, note: 'Approved: its business is told.', app: app({ status: 'approved', approved: true }) }); },
      },
    }],
  });
  TestBed.inject(Staff).roles.set(['tech']);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, AdminApiAppsPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); harness.detectChanges(); } };
  await settle();
  const el = harness.routeNativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked, sent, settle };
}

describe('API applications (staff)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists those waiting first, with how many in each', async () => {
    const { q, asked } = await open('/admin/api-apps');
    expect(asked[0]).toEqual({ path: '/api/admin/api-apps', params: { status: 'waiting' } });
    expect(q('api-apps-row-7')!.textContent).toContain('Ada Lister');
    expect(q('api-apps-row-7')!.textContent).toContain('Ada Pty Ltd · adaparts');
    expect(q('api-apps-row-7')!.textContent).toContain('Waiting for our team');
    expect(q('api-apps-tab-waiting')!.textContent).toContain('(1)');
    expect(q('api-apps-tab-all')!.textContent).toContain('(4)');
  });

  it('opens one and approves it, saying how it was checked', async () => {
    const { q, sent, settle } = await open('/admin/api-apps?a=7');
    expect(q('api-app-name')!.textContent).toBe('Ada Lister');
    expect(q('api-app-facts')!.textContent).toContain(API_APPS_STAFF.members(1, 1));
    expect(q('api-app-owner')!.getAttribute('href')).toBe('/admin/users/u-1');
    (q('api-app-approve') as HTMLButtonElement).click();
    await settle();
    const box = q('api-app-approve-open')!;
    const input = box.querySelector('input') as HTMLInputElement;
    input.value = 'Checked its purpose, site and contact';
    input.dispatchEvent(new Event('input'));
    await settle();
    (box.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/admin/api-app', body: { appId: 7, do: 'approve', note: 'Checked its purpose, site and contact' } });
    expect(q('api-apps-notice')!.textContent).toContain('Approved: its business is told.');
  });

  it('offers setting a suspended one going again, and nothing for a deleted one', async () => {
    const suspended = await open('/admin/api-apps?a=7', app({ status: 'suspended', approved: true, decided_note: 'Scraping prices.' }));
    expect(suspended.q('api-app-reinstate')).not.toBeNull();
    expect(suspended.q('api-app-suspend')).toBeNull();
    expect(suspended.q('api-app-approve')).toBeNull();
    expect(suspended.q('api-app-facts')!.textContent).toContain('Scraping prices.');
    TestBed.resetTestingModule();
    const deleted = await open('/admin/api-apps?a=7', app({ deleted: true }));
    expect(deleted.q('api-app-actions')).toBeNull();
  });
});
