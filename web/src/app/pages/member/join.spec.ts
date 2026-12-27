import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { MEMBERSHIPS, MEMBERSHIP_WORDS } from '@/lib/memberWords';
import type { Profile } from '@/lib/types';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { JoinPage } from './join';

const wait = () => new Promise((r) => setTimeout(r, 0));
const CONFIG = { stripe: false, testMode: true, sms: false, payId: false, payMode: 'direct', bank: { name: '', bsb: '', account: '', payId: null } };

/** The join page at an address (?as=, ?step=), for the member /api/me says, with the API's answers made up here. */
async function page(me: Partial<Me>, query: Record<string, string> = {}) {
  const posts: [string, Record<string, unknown>][] = [];
  const navs: unknown[] = [];
  const full = { user: null, profile: null, memberName: null, missing: [1, 2, 3, 4], watched: [], config: CONFIG, ...me } as Me;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      { provide: Session, useValue: { load: () => Promise.resolve(full), signedInNow: () => Promise.resolve(full) } },
      { provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { posts.push([path, body]); return of({ ok: true }); }, get: () => of({}) } },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = (...a: unknown[]) => { navs.push(a); return Promise.resolve(true); };
  router.navigateByUrl = (u: unknown) => { navs.push(u); return Promise.resolve(true); };
  const f = TestBed.createComponent(JoinPage);
  f.detectChanges();
  await wait();
  await wait();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const input = (name: string) => el.querySelector(`input[name="${name}"]`) as HTMLInputElement;
  return { f, el, q, input, posts, navs };
}

const member = (profile: Partial<Profile>, missing: number[]): Partial<Me> =>
  ({ user: { id: 'u1', email: 'mel@example.com' }, profile: { id: 'u1', notify: {}, suspended: false, ...profile } as Profile, missing });

describe('JoinPage: personal or business, as the reference site asks (migration 87)', () => {
  it('asks who the account is for first, and keeps a business in the address', async () => {
    const p = await page({});
    expect([...p.q('join-membership')!.querySelectorAll('button b')].map((b) => b.textContent)).toEqual(MEMBERSHIPS.map((m) => m[1]));
    expect(p.q('join-as-personal')!.getAttribute('aria-checked')).toBe('true');
    p.q('join-as-business')!.click();
    p.f.detectChanges();
    expect(p.q('join-as-business')!.getAttribute('aria-checked')).toBe('true');
    expect(p.navs).toEqual([[[], expect.objectContaining({ queryParams: { as: 'business' }, replaceUrl: true })]]);
  });

  it('takes a business\'s name, ABN and GST with the details, or goes back to personal before they\'re saved', async () => {
    const p = await page(member({ details_done: false, membership: 'personal' }, [2, 3, 4]), { as: 'business' });
    expect(p.q('join-business')!.textContent).toContain(MEMBERSHIP_WORDS.forGood);
    p.input('company').value = 'Mel Motors';
    p.input('abn').value = '51 824 753 556';
    (p.q('join-gst') as HTMLInputElement).checked = true;
    p.q('join-details')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await wait();
    const [path, body] = p.posts[0];
    expect(path).toBe('/api/profile');
    expect(body).toEqual(expect.objectContaining({ membership: 'business', company: 'Mel Motors', abn: '51 824 753 556', gst: true }));

    p.q('join-as-personal')!.click();
    p.f.detectChanges();
    expect(p.q('join-business')).toBeNull();
    expect(p.q('join-as-business-link')!.textContent).toBe(MEMBERSHIP_WORDS.businessInstead);
  });

  it('a business member updates its details here, and can\'t go back to personal', async () => {
    const p = await page(member({ details_done: true, membership: 'business', company_name: 'Mel Motors', abn: '51824753556', gst_registered: true }, [3, 4]), { step: '2' });
    expect(p.input('company').value).toBe('Mel Motors');
    expect((p.q('join-gst') as HTMLInputElement).checked).toBe(true);
    expect(p.q('join-as-personal')).toBeNull();
    p.q('join-details')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await wait();
    expect(p.posts[0][1]).toEqual(expect.objectContaining({ membership: 'business', company: 'Mel Motors', gst: true }));
  });

  it('a personal member\'s details say nothing about a business', async () => {
    const p = await page(member({ details_done: false, membership: 'personal' }, [2, 3, 4]));
    expect(p.q('join-business')).toBeNull();
    p.q('join-details')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await wait();
    expect(p.posts[0][1]).not.toHaveProperty('membership');
    expect(p.posts[0][1]).not.toHaveProperty('gst');
  });
});
