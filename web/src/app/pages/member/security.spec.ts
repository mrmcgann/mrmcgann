import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { Passkeys } from '../../core/passkeys';
import { LoginSecurityPage, type SecurityPage } from './security';

const wait = () => new Promise((r) => setTimeout(r, 0));
const page = (p: Partial<SecurityPage>): SecurityPage => ({ factors: [], recoveryLeft: 0, admin: false, manage: false, email: 'rory@example.com', ...p });
const codes = ['aaaaa-bbbbb', 'ccccc-ddddd', 'eeeee-fffff', 'ggggg-hhhhh', 'jjjjj-kkkkk', 'mmmmm-nnnnn', 'ppppp-qqqqq', 'rrrrr-sssss', 'ttttt-uuuuu', 'vvvvv-wwwww'];
const app = { id: 'f1', kind: 'totp' as const, name: 'Authenticator app', verified: true, created: '2026-12-19T01:00:00Z', used: null, phone: null };

/** The page with GET /api/auth/security's answers in turn, and POST's by op. */
async function open(reads: (() => Observable<SecurityPage>)[], ops: Record<string, (b: Record<string, unknown>) => Observable<unknown>> = {}) {
  const posts: Record<string, unknown>[] = [];
  let read = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { member: () => Promise.resolve({ user: { email: 'rory@example.com' } }), me: () => null } },
      { provide: Passkeys, useValue: { works: true, create: () => Promise.resolve({ id: 'new-passkey' }) } },
      {
        provide: Api,
        useValue: {
          get: () => reads[Math.min(read++, reads.length - 1)](),
          post: (_path: string, body: Record<string, unknown>) => { posts.push(body); return ops[String(body['op'])](body); },
        },
      },
    ],
  });
  const f = TestBed.createComponent(LoginSecurityPage);
  f.detectChanges();
  await wait();
  await wait();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); f.detectChanges(); };
  const submit = async (form: string, code: string) => {
    (el.querySelector(`[data-testid="${form}"] input[name="code"]`) as HTMLInputElement).value = code;
    q(form)!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  };
  return { f, el, q, posts, settle, submit };
}

describe('LoginSecurityPage', () => {
  it('asks for an emailed code before anything changes, then offers the second steps', async () => {
    const p = await open([() => of(page({})), () => of(page({ manage: true }))], {
      code: () => of({ ok: true, message: "We've emailed a code to r•••@example.com." }),
      confirm: () => of({ ok: true }),
    });
    expect(p.el.textContent).toContain("You haven't added a second step yet.");
    expect(p.el.textContent).toContain("To change how you log in, we'll email you a code first.");
    expect(p.q('security-add-totp')).toBeNull();
    p.q('security-gate-send')!.click();
    await p.settle();
    expect(p.el.textContent).toContain("We've emailed a code to r•••@example.com.");
    await p.submit('security-gate', '111 222');
    expect(p.posts).toEqual([{ op: 'code' }, { op: 'confirm', code: '111222' }]);
    expect(p.q('security-gate')).toBeNull();
    expect(p.q('security-add-passkey')?.textContent).toBe('Add a passkey');
    expect(p.q('security-add-totp')?.textContent).toBe('Add an authenticator app');
    expect(p.q('security-add-sms')?.textContent).toBe('Add codes to your mobile');
    // WhatsApp off here: codes come by text message only
    expect(p.q('security-add-whatsapp')).toBeNull();
  });

  it('adds an authenticator app from its QR code, then shows the ten recovery codes once', async () => {
    const p = await open([() => of(page({ manage: true })), () => of(page({ manage: true, factors: [app], recoveryLeft: 10 }))], {
      'totp-start': () => of({ ok: true, factorId: 'f1', qr: 'data:image/svg+xml;base64,PHN2Zy8+', secret: 'JBSWY3DPEHPK3PXP' }),
      'totp-verify': () => of({ ok: true, recoveryCodes: codes }),
    });
    p.q('security-add-totp')!.click();
    await p.settle();
    expect(p.el.querySelector('[data-testid="security-adding"] img')?.getAttribute('src')).toBe('data:image/svg+xml;base64,PHN2Zy8+');
    expect(p.el.textContent).toContain('JBSWY3DPEHPK3PXP');
    await p.submit('security-adding', '12');
    expect(p.q('security-error')?.textContent).toBe('Enter the 6-digit code from your authenticator app.');
    await p.submit('security-adding', '123456');
    expect(p.posts.at(-1)).toEqual({ op: 'totp-verify', factorId: 'f1', code: '123456' });
    expect(p.q('security-step')?.textContent).toContain('An authenticator app');
    expect(p.q('security-step')?.textContent).toContain('Added 19 December 2026');
    expect(p.q('security-codes')?.textContent).toContain('aaaaa-bbbbb');
    expect(p.q('security-codes')?.textContent).toContain('vvvvv-wwwww');
    [...p.el.querySelectorAll('button')].find((b) => b.textContent === "I've saved them")!.click();
    p.f.detectChanges();
    expect(p.q('security-codes')).toBeNull();
    expect(p.q('security-recovery')?.textContent).toContain("10 of 10 left. Each works once, when you can't use your second step.");
    // an app is added once: only a passkey and text codes are left to add
    expect(p.q('security-add-totp')).toBeNull();
  });

  it('a passkey made by the browser is kept; a refusal shows in the API\'s words', async () => {
    const p = await open([() => of(page({ manage: true, factors: [app], recoveryLeft: 9 }))], {
      'passkey-start': () => of({ ok: true, ticket: 'pk1', options: { challenge: 'abc' } }),
      'passkey-finish': () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'That passkey is already on an account.' } })),
    });
    p.q('security-add-passkey')!.click();
    await p.settle();
    expect(p.posts).toEqual([{ op: 'passkey-start' }, { op: 'passkey-finish', ticket: 'pk1', credential: { id: 'new-passkey' } }]);
    expect(p.q('security-error')?.textContent).toBe('That passkey is already on an account.');
  });

  it('codes to their mobile by WhatsApp, or by text message instead, the way they choose (migration 138)', async () => {
    const phone = { id: 'f2', kind: 'sms' as const, name: 'WhatsApp', verified: true, created: '2026-12-19T01:05:00Z', used: null, phone: '•••• ••• 678', channel: 'whatsapp', current: true };
    const p = await open([() => of(page({ manage: true, whatsApp: true })), () => of(page({ manage: true, whatsApp: true, factors: [phone], recoveryLeft: 10, first: 'sms' }))], {
      'sms-start': (b) => of({ ok: true, to: '•••• ••• 678', channel: b['channel'] }),
      'sms-verify': () => of({ ok: true, recoveryCodes: codes }),
    });
    expect(p.q('security-whatsapp-optin')?.textContent).toBe('With WhatsApp, Tyrebiter sends your log-in codes to WhatsApp on your checked mobile, and nothing else.');
    expect(p.q('security-add-sms')?.textContent).toBe('Get them by text message');
    p.q('security-add-whatsapp')!.click();
    await p.settle();
    expect(p.posts).toEqual([{ op: 'sms-start', channel: 'whatsapp' }]);
    expect(p.q('security-sent')?.textContent).toBe("We've sent a code to WhatsApp on •••• ••• 678. If it isn't there, check your archived chats.");
    // no WhatsApp: the same code by text message
    expect(p.q('security-adding-switch')?.textContent).toBe('Send it by text instead');
    p.q('security-adding-switch')!.click();
    await p.settle();
    expect(p.posts.at(-1)).toEqual({ op: 'sms-start', channel: 'sms' });
    expect(p.q('security-sent')?.textContent).toBe("We've texted a code to •••• ••• 678.");
    p.q('security-adding-switch')!.click();
    await p.settle();
    await p.submit('security-adding', '123 456');
    expect(p.posts.at(-1)).toEqual({ op: 'sms-verify', code: '123456', channel: 'whatsapp' });
    expect(p.q('security-step')?.textContent).toContain('A code by WhatsApp: •••• ••• 678');
    // one kind of step: nothing to choose first
    expect(p.q('security-first-sms')).toBeNull();
    expect(p.q('security-codes')?.textContent).toContain('aaaaa-bbbbb');
  });

  it('chooses the step asked for first, moves their codes to the other way or a new mobile', async () => {
    const phone = { id: 'f2', kind: 'sms' as const, name: 'WhatsApp', verified: true, created: '2026-12-19T01:05:00Z', used: null, phone: '•••• ••• 678', channel: 'whatsapp', current: true };
    const p = await open([
      () => of(page({ manage: true, whatsApp: true, factors: [app, phone], recoveryLeft: 9, first: 'totp' })),
      () => of(page({ manage: true, whatsApp: true, factors: [app, { ...phone, current: false }], recoveryLeft: 9, first: 'sms' })),
    ], {
      first: () => of({ ok: true, first: 'sms' }),
      'sms-start': (b) => of({ ok: true, to: '•••• ••• 432', channel: b['channel'] }),
    });
    expect(p.q('security-first-totp')?.textContent).toBe('Asked for first when you log in');
    expect(p.q('security-make-first-totp')).toBeNull();
    expect(p.q('security-switch')?.textContent).toBe('Get codes by text message instead');
    p.q('security-make-first-sms')!.click();
    await p.settle();
    expect(p.posts).toEqual([{ op: 'first', kind: 'sms' }]);
    expect(p.q('security-first-sms')?.textContent).toBe('Asked for first when you log in');
    expect(p.q('security-make-first-totp')?.textContent).toBe('Ask for this first');
    // a new mobile on their account: their codes still go to the old one until they move them
    expect(p.q('security-not-current')?.textContent).toBe("This isn't the mobile on your account now.");
    expect(p.q('security-switch')).toBeNull();
    p.q('security-new-mobile')!.click();
    await p.settle();
    expect(p.posts.at(-1)).toEqual({ op: 'sms-start', channel: 'whatsapp' });
    expect(p.q('security-sent')?.textContent).toBe("We've sent a code to WhatsApp on •••• ••• 432. If it isn't there, check your archived chats.");
  });

  it("goes back to My Tyrebiter while our own sign-in isn't on", async () => {
    let went = '';
    TestBed.overrideProvider(Router, { useValue: { navigateByUrl: (u: string) => { went = u; return Promise.resolve(true); } } });
    await open([() => throwError(() => new HttpErrorResponse({ status: 404 }))]);
    expect(went).toBe('/account');
  });
});
