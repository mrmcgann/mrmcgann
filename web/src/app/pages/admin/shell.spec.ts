import { describe, expect, it } from 'vitest';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { STAFF_REFUSALS, STAFF_ROLE_SHELL } from '@/lib/staffRoles';
import { STAFF_NAV } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminShell } from './shell';

@Component({ selector: 'tb-blank', template: '<p data-testid="the-page">The page</p>' })
class Blank {}

const wait = () => new Promise((r) => setTimeout(r, 0));

/** The shell on a page's address, with what GET /api/admin/access says. */
async function open(access: Record<string, unknown>, url: string) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', component: Blank }]), { provide: Api, useValue: { get: () => of(access) } }],
  });
  await TestBed.inject(Router).navigateByUrl(url);
  const f = TestBed.createComponent(AdminShell);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, menu: () => Array.from(el.querySelectorAll('.side-nav a')).map((a) => a.textContent!.trim()) };
}

describe('AdminShell: the menu and pages by role (migration 128)', () => {
  it('shows an owner every page', async () => {
    const { menu } = await open({ access: 'ok', roles: ['owner'], broken: 0 }, '/admin/staff');
    expect(menu()).toEqual(STAFF_NAV.map(([, label]) => label));
  });

  it("shows support only the pages its role includes, and says so in place of one it doesn't", async () => {
    const s = await open({ access: 'ok', roles: ['support'], broken: 0 }, '/admin/messages');
    expect(s.menu()).toEqual(['Dashboard', 'Queue', 'Waiting times', 'Listings', 'Sales that fell through', 'Dispute reports', 'Members', 'Contact messages', 'Car ratings', 'Vehicle checks', 'Couriers', 'On call', 'Fees & settings']);
    expect(s.q('the-page')).not.toBeNull();
    TestBed.resetTestingModule();
    const b = await open({ access: 'ok', roles: ['support'], broken: 0 }, '/admin/balances');
    expect(b.q('the-page')).toBeNull();
    expect(b.q('admin-no-role')!.textContent).toContain(STAFF_ROLE_SHELL.noRole);
    expect(b.q('admin-no-role')!.textContent).toContain('Your roles: Customer support');
  });

  it('tells staff whose access is paused why', async () => {
    const { q, menu } = await open({ access: 'paused', paused: 'idle' }, '/admin');
    expect(q('admin-paused')!.textContent).toContain(STAFF_ROLE_SHELL.pausedTitle);
    expect(q('admin-paused')!.textContent).toContain(STAFF_REFUSALS.paused.idle);
    expect(menu()).toEqual([]);
  });
});
