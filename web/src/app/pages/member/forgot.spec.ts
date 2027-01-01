import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { ForgotPage } from './forgot';

const wait = () => new Promise((r) => setTimeout(r, 0));

/** The forgotten password page, with the API's answers made up here. */
async function page(answers: Record<string, (b: Record<string, unknown>) => unknown>) {
  const posts: [string, Record<string, unknown>][] = [], went: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { load: () => Promise.resolve({}), signedInNow: () => Promise.resolve({}) } },
      { provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { posts.push([path, body]); return of(answers[path](body)); } } },
    ],
  });
  TestBed.inject(Router).navigateByUrl = (u: unknown) => { went.push(String(u)); return Promise.resolve(true); };
  const f = TestBed.createComponent(ForgotPage);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  const send = async (form: string, input: string, value: string) => {
    q(input)!.value = value;
    q(form)!.dispatchEvent(new Event('submit', { cancelable: true }));
    await wait(); await wait();
    f.detectChanges();
  };
  return { el, q, posts, went, send };
}

describe('ForgotPage', () => {
  it('asks for as many digits as the code it sent has, and then a new password', async () => {
    const p = await page({
      '/api/auth/forgot': () => ({ ok: true, message: 'If that address has an account, a code is on its way.', digits: 8 }),
      '/api/auth/forgot/verify': () => ({ ok: true, reset: true }), '/api/auth/password': () => ({ ok: true }),
    });
    await p.send('forgot-email', 'forgot-email-input', 'mia@example.com');
    expect(p.q('forgot-code-input')?.getAttribute('maxlength')).toBe('8');
    expect(p.q('forgot-code-input')?.getAttribute('placeholder')).toBe('••••••••');
    await p.send('forgot-code', 'forgot-code-input', '123456');
    expect(p.el.textContent).toContain('Enter all 8 digits.');
    expect(p.posts.length).toBe(1);
    await p.send('forgot-code', 'forgot-code-input', '1234 5678');
    expect(p.posts[1]).toEqual(['/api/auth/forgot/verify', { email: 'mia@example.com', code: '12345678' }]);
    await p.send('forgot-password', 'forgot-new-password', 'a-brand-new-passphrase');
    expect(p.posts[2]).toEqual(['/api/auth/password', { password: 'a-brand-new-passphrase' }]);
    expect(p.went).toEqual(['/account']);
  });

  it('and six when it isn’t said, as it was', async () => {
    const p = await page({ '/api/auth/forgot': () => ({ ok: true, message: '' }), '/api/auth/forgot/verify': () => ({ ok: true }) });
    await p.send('forgot-email', 'forgot-email-input', 'mia@example.com');
    expect(p.q('forgot-code-input')?.getAttribute('maxlength')).toBe('6');
    await p.send('forgot-code', 'forgot-code-input', '123456');
    expect(p.posts.length).toBe(2);
  });
});
