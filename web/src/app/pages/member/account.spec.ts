import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { MEMBERSHIP_WORDS, membershipLine } from '@/lib/memberWords';
import type { Profile } from '@/lib/types';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { AccountPage } from './account';

const wait = () => new Promise((r) => setTimeout(r, 0));
const CONFIG = { stripe: false, testMode: true, sms: false, payId: false, payMode: 'direct', bank: { name: '', bsb: '', account: '', payId: null } };
const meOf = (profile: Partial<Profile>): Me => ({
  user: { id: 'u1', email: 'mel@example.com' }, memberName: null, missing: [], watched: [], config: CONFIG,
  profile: { id: 'u1', first_name: 'Mel', last_name: 'Member', notify: {}, suspended: false, details_done: true, mobile_verified: true, authenticated: true, ...profile } as Profile,
});

/** My Tyrebiter for a member, its Membership panel, with the API's answers made up here (the next /api/me as given). */
async function page(profile: Partial<Profile>, after: Partial<Profile>) {
  const posts: [string, Record<string, unknown>][] = [];
  let me = meOf(profile);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { fragment: null } } },
      { provide: Session, useValue: { me: signal(null), member: () => Promise.resolve(me), load: () => Promise.resolve(me) } },
      {
        provide: Api, useValue: {
          get: () => of([]),
          post: (path: string, body: Record<string, unknown>) => { posts.push([path, body]); me = meOf(after); return of({ ok: true }); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(AccountPage);
  f.detectChanges();
  await wait();
  await wait();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); f.detectChanges(); };
  return { f, el, q, posts, settle };
}

describe('AccountPage: Membership (migration 87)', () => {
  it('a personal member switches to business only with their word that it\'s for good', async () => {
    const p = await page({ membership: 'personal' }, { membership: 'business', business_since: '2026-12-21T01:00:00Z', company_name: 'Mel Motors' });
    expect(p.q('membership-kind')!.textContent).toBe(MEMBERSHIP_WORDS.personal);
    expect(p.q('account-membership')!.textContent).toContain(MEMBERSHIP_WORDS.personalLine);
    p.q('membership-switch')!.click();
    p.f.detectChanges();
    (p.q('business-name') as HTMLInputElement).value = 'Mel Motors';
    p.q('business-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await p.settle();
    expect(p.q('membership-msg')!.textContent).toBe(MEMBERSHIP_WORDS.agreeError);
    expect(p.posts).toEqual([]);

    (p.q('business-agree') as HTMLInputElement).checked = true;
    p.q('business-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await p.settle();
    expect(p.posts).toEqual([['/api/account/business', { company: 'Mel Motors', abn: '', gst: false, switch: true }]]);
    expect(p.q('membership-msg')!.textContent).toBe(MEMBERSHIP_WORDS.switched);
    expect(p.q('membership-kind')!.textContent).toBe(MEMBERSHIP_WORDS.business);
    expect(p.q('account-membership')!.textContent).toContain(membershipLine('business', '2026-12-21T01:00:00Z'));
    expect(membershipLine('business', '2026-12-21T01:00:00Z')).toBe("Your listings show you're a business. A business member since 21 December 2026.");
    expect(p.q('business-agree')).toBeNull();
  });

  it('a business keeps its details up to date', async () => {
    const p = await page({ membership: 'business', business_since: '2026-12-21T01:00:00Z', company_name: 'Mel Motors', abn: '51824753556' },
      { membership: 'business', business_since: '2026-12-21T01:00:00Z', company_name: 'Mel Motors Pty Ltd', abn: '51824753556', gst_registered: true });
    expect(p.q('membership-switch')).toBeNull();
    expect((p.q('business-abn') as HTMLInputElement).value).toBe('51824753556');
    (p.q('business-name') as HTMLInputElement).value = 'Mel Motors Pty Ltd';
    (p.q('business-form')!.querySelector('input[name="gst"]') as HTMLInputElement).checked = true;
    p.q('business-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await p.settle();
    expect(p.posts).toEqual([['/api/account/business', { company: 'Mel Motors Pty Ltd', abn: '51824753556', gst: true, switch: false }]]);
    expect(p.q('membership-msg')!.textContent).toBe(MEMBERSHIP_WORDS.saved);
  });
});
