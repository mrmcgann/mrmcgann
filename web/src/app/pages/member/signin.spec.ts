import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { Passkeys } from '../../core/passkeys';
import { SignInPage } from './signin';

const wait = () => new Promise((r) => setTimeout(r, 0));

/** The log-in page, with the API's answers made up here: our own sign-in or Supabase's, a browser with passkeys or not. */
async function page(signin: 'own' | 'supabase', works: boolean, answers: Record<string, (b: Record<string, unknown>) => unknown>) {
  const posts: [string, Record<string, unknown>][] = [];
  const went: string[] = [];
  let signedIn = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { load: () => Promise.resolve({ config: { signin } }), signedInNow: () => { signedIn++; return Promise.resolve({}); } } },
      { provide: Passkeys, useValue: { works, sign: () => Promise.resolve({ id: 'cred1' }) } },
      { provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { posts.push([path, body]); return of(answers[path](body)); } } },
    ],
  });
  TestBed.inject(Router).navigateByUrl = (u: unknown) => { went.push(String(u)); return Promise.resolve(true); };
  const f = TestBed.createComponent(SignInPage);
  f.detectChanges();
  await wait();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); f.detectChanges(); };
  return { f, el, q, posts, went, settle, signedIn: () => signedIn };
}

describe('SignInPage', () => {
  it('asks for the second step after the password, then goes where they were going', async () => {
    const p = await page('own', false, {
      '/api/auth/signin': () => ({ ok: true, check: { ticket: 't1', methods: ['totp', 'recovery'] } }),
      '/api/auth/check': () => ({ ok: true }),
    });
    expect(p.q('signin-passkey')).toBeNull();
    (p.q('signin-email') as HTMLInputElement).value = 'rory@example.com';
    (p.q('signin-password') as HTMLInputElement).value = 'a long password';
    p.q('signin-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await p.settle();
    expect(p.signedIn()).toBe(0);
    expect(p.q('second-step')).not.toBeNull();
    (p.q('second-step-code') as HTMLInputElement).value = '123456';
    p.q('second-step')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await p.settle();
    expect(p.posts.map(([path]) => path)).toEqual(['/api/auth/signin', '/api/auth/check']);
    expect(p.signedIn()).toBe(1);
    expect(p.went).toEqual(['/watchlist']);
  });

  it('logs in with a passkey alone once our own sign-in is on, and only where the browser has passkeys', async () => {
    let p = await page('supabase', true, {});
    expect(p.q('signin-passkey')).toBeNull();
    TestBed.resetTestingModule();
    p = await page('own', true, {
      '/api/auth/passkey/options': () => ({ ok: true, ticket: 'pk1', options: { challenge: 'abc' } }),
      '/api/auth/passkey': () => ({ ok: true }),
    });
    expect(p.q('signin-passkey')?.textContent).toBe('Log in with a passkey');
    p.q('signin-passkey')!.click();
    await p.settle();
    expect(p.posts).toEqual([['/api/auth/passkey/options', {}], ['/api/auth/passkey', { ticket: 'pk1', credential: { id: 'cred1' } }]]);
    expect(p.went).toEqual(['/watchlist']);
  });
});
