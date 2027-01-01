import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../core/api';
import { Passkeys } from '../core/passkeys';
import { type Check, SecondStep } from './second-step';

const wait = () => new Promise((r) => setTimeout(r, 0));
type Answer = (body: Record<string, unknown>) => Observable<unknown>;

/** The second step with the API's answers made up here, and a browser that has passkeys or not. */
function step(check: Check, answers: Record<string, Answer>, passkeys: { works: boolean; sign?: (o: unknown) => Promise<unknown> } = { works: false }) {
  const posts: [string, Record<string, unknown>][] = [];
  const signed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      { provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => { posts.push([path, body]); return answers[path](body); } } },
      { provide: Passkeys, useValue: { works: passkeys.works, sign: (o: unknown) => { signed.push(o); return passkeys.sign!(o); } } },
    ],
  });
  const f = TestBed.createComponent(SecondStep);
  f.componentRef.setInput('check', check);
  const done: unknown[] = [];
  const restart: string[] = [];
  f.componentInstance.done.subscribe((x) => done.push(x));
  f.componentInstance.restart.subscribe((x) => restart.push(x));
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const send = async (code: string) => {
    (q('second-step-code') as HTMLInputElement).value = code;
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await wait();
    f.detectChanges();
  };
  const click = async (id: string) => {
    q(id)!.click();
    await wait();
    f.detectChanges();
  };
  return { f, el, q, send, click, posts, signed, done, restart };
}

describe('SecondStep', () => {
  it("asks for the authenticator app's code first, and offers a passkey only where the browser has them", async () => {
    const s = step({ ticket: 't1', methods: ['passkey', 'totp', 'sms', 'recovery'] }, { '/api/auth/check': () => of({ ok: true }) });
    expect(s.el.querySelector('h1')?.textContent).toBe("Check it's you.");
    expect(s.el.textContent).toContain('Enter the 6-digit code from your authenticator app.');
    await s.click('second-step-other');
    expect(s.q('second-step-way-sms')?.textContent).toBe('Text me a code');
    expect(s.q('second-step-way-recovery')?.textContent).toBe('Use a recovery code');
    expect(s.q('second-step-way-passkey')).toBeNull();

    await s.send('12');
    expect(s.q('second-step-error')?.textContent).toBe('Enter the 6-digit code from your authenticator app.');
    expect(s.posts).toEqual([]);

    await s.send('123 456');
    expect(s.posts).toEqual([['/api/auth/check', { ticket: 't1', method: 'totp', code: '123456' }]]);
    expect(s.done).toEqual([{ reset: false }]);
  });

  it("says a code couldn't be sent, that it isn't them, and shows every other way (build 24)", async () => {
    const trouble = "We can't send or check codes just now: Twilio, who does it for us, isn't answering.";
    const s = step({ ticket: 't9', methods: ['sms', 'totp', 'recovery'], trouble }, {
      '/api/auth/check/send': () => of({ ok: true, to: '•••• ••• 678' }), '/api/auth/check': () => of({ ok: true }),
    });
    expect(s.q('second-step-trouble')?.textContent).toBe(trouble);
    expect(s.q('second-step-way-totp')).not.toBeNull();
    expect(s.q('second-step-way-recovery')).not.toBeNull();
    // the authenticator app needs nobody else
    await s.click('second-step-way-totp');
    expect(s.q('second-step-trouble')).toBeNull();
    await s.send('123456');
    expect(s.done).toEqual([{ reset: false }]);
  });

  it('texts a code when asked, then takes it; sending again says so', async () => {
    const s = step({ ticket: 't2', methods: ['sms', 'recovery'] }, {
      '/api/auth/check/send': () => of({ ok: true, to: '•••• ••• 678' }),
      '/api/auth/check': () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: "That code doesn't match. Check it and try again." } })),
    });
    expect(s.el.textContent).toContain("We'll text a code to your checked mobile.");
    await s.click('second-step-text');
    expect(s.posts).toEqual([['/api/auth/check/send', { ticket: 't2', method: 'sms' }]]);
    expect(s.el.textContent).toContain("We've texted a code to •••• ••• 678. Enter it to log in.");
    expect(s.el.textContent).not.toContain('New code sent.');

    [...s.el.querySelectorAll('button')].find((b) => b.textContent === 'Send a new code')!.click();
    await wait();
    s.f.detectChanges();
    expect(s.posts.length).toBe(2);
    expect(s.el.textContent).toContain('New code sent.');

    await s.send('654321');
    expect(s.posts[2]).toEqual(['/api/auth/check', { ticket: 't2', method: 'sms', code: '654321' }]);
    expect(s.q('second-step-error')?.textContent).toBe("That code doesn't match. Check it and try again.");
    expect(s.done).toEqual([]);
  });

  it("a passkey signs the API's challenge, and a forgotten password carries on to a new one", async () => {
    const s = step(
      { ticket: 't3', methods: ['passkey', 'recovery'] },
      { '/api/auth/check/send': () => of({ ok: true, options: { challenge: 'abc' } }), '/api/auth/check': () => of({ ok: true, reset: true }) },
      { works: true, sign: async () => ({ id: 'cred1' }) },
    );
    expect(s.el.textContent).toContain('Use your passkey to finish logging in.');
    await s.click('second-step-passkey');
    await wait();
    expect(s.signed).toEqual([{ challenge: 'abc' }]);
    expect(s.posts).toEqual([
      ['/api/auth/check/send', { ticket: 't3', method: 'passkey' }],
      ['/api/auth/check', { ticket: 't3', method: 'passkey', credential: { id: 'cred1' } }],
    ]);
    expect(s.done).toEqual([{ reset: true }]);
  });

  it("says nothing when the passkey prompt is closed, and a step that's run out starts again", async () => {
    const expired = "That took too long, or there were too many tries. Log in again.";
    const s = step(
      { ticket: 't4', methods: ['passkey', 'recovery'] },
      {
        '/api/auth/check/send': () => of({ ok: true, options: { challenge: 'abc' } }),
        '/api/auth/check': () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: expired, code: 'check_expired' } })),
      },
      { works: true, sign: () => Promise.reject(new DOMException('Closed', 'NotAllowedError')) },
    );
    await s.click('second-step-passkey');
    await wait();
    s.f.detectChanges();
    expect(s.q('second-step-error')).toBeNull();

    await s.click('second-step-other');
    await s.click('second-step-way-recovery');
    expect(s.el.textContent).toContain('Enter one of your recovery codes.');
    await s.send(' abcde-fghjk ');
    expect(s.posts.at(-1)).toEqual(['/api/auth/check', { ticket: 't4', method: 'recovery', code: 'abcde-fghjk' }]);
    expect(s.restart).toEqual([expired]);
  });

  it('a code by WhatsApp goes at login, and can come by text message instead (the reference site\'s "Send an SMS instead")', async () => {
    const s = step({ ticket: 't6', methods: ['sms', 'recovery'], to: '•••• ••• 678', channel: 'whatsapp', channels: ['whatsapp', 'sms'] }, {
      '/api/auth/check/send': (b) => of({ ok: true, to: '•••• ••• 678', channel: b['channel'] ?? 'whatsapp' }),
      '/api/auth/check': () => of({ ok: true }),
    });
    expect(s.q('second-step-sent')?.textContent).toBe("We've sent a code to WhatsApp on •••• ••• 678. Enter it to log in. If it isn't there, check your archived chats.");
    expect(s.q('second-step-switch')?.textContent).toBe('Send it by text instead');
    await s.click('second-step-switch');
    expect(s.posts).toEqual([['/api/auth/check/send', { ticket: 't6', method: 'sms', channel: 'sms' }]]);
    expect(s.q('second-step-sent')?.textContent).toBe("We've texted a code to •••• ••• 678. Enter it to log in.");
    expect(s.el.textContent).not.toContain('New code sent.');
    expect(s.q('second-step-switch')?.textContent).toBe('Send it by WhatsApp instead');
    // a new code goes the way the last one did
    [...s.el.querySelectorAll('button')].find((b) => b.textContent === 'Send a new code')!.click();
    await wait();
    s.f.detectChanges();
    expect(s.posts[1]).toEqual(['/api/auth/check/send', { ticket: 't6', method: 'sms', channel: 'sms' }]);
    expect(s.el.textContent).toContain('New code sent.');
    await s.send('123456');
    expect(s.posts[2]).toEqual(['/api/auth/check', { ticket: 't6', method: 'sms', code: '123456' }]);
    expect(s.done).toEqual([{ reset: false }]);
  });

  it('"Use another way" offers their codes the way they chose them', async () => {
    const s = step({ ticket: 't7', methods: ['totp', 'sms', 'recovery'], channels: ['whatsapp', 'sms'] }, {
      '/api/auth/check/send': () => of({ ok: true, to: '•••• ••• 678', channel: 'whatsapp' }),
    });
    expect(s.q('second-step-switch')).toBeNull();
    await s.click('second-step-other');
    expect(s.q('second-step-way-sms')?.textContent).toBe('Send a code to WhatsApp');
    await s.click('second-step-way-sms');
    expect(s.posts).toEqual([['/api/auth/check/send', { ticket: 't7', method: 'sms' }]]);
    expect(s.q('second-step-sent')?.textContent).toBe("We've sent a code to WhatsApp on •••• ••• 678. Enter it to log in. If it isn't there, check your archived chats.");
    expect(s.q('second-step-switch')?.textContent).toBe('Send it by text instead');
  });

  it("an emailed code for a new device, with nothing else to offer", () => {
    const s = step({ ticket: 't5', methods: ['email'], to: 'r•••@example.com' }, {});
    expect(s.el.textContent).toContain("We've emailed a code to r•••@example.com. Enter it to log in.");
    expect(s.q('second-step-other')).toBeNull();
    expect(s.q('second-step-code')).not.toBeNull();
  });

  it("none of them can be used any more: a code to their email, then when they come off; and the way back", async () => {
    const s = step({ ticket: 't9', methods: ['totp', 'recovery'] }, {
      '/api/auth/check/lost': (b) => of(b['code'] ? { ok: true, message: 'Done. Your second steps come off at 4:05 pm on Tuesday 5 January, Brisbane time.' } : { check: { ticket: 't10', methods: ['email'], to: 'r•••@x.example' } }),
    });
    expect(s.q('second-step-lost')).toBeNull();
    await s.click('second-step-other');
    await s.click('second-step-lost');
    for (let i = 0; i < 50 && !s.q('lost-steps'); i++) { await wait(); s.f.detectChanges(); }
    expect(s.q('lost-steps')?.textContent).toContain('It takes three days');
    expect(s.q('second-step')).toBeNull();
    const press = async () => { (s.el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true })); await wait(); s.f.detectChanges(); };
    await press();
    expect(s.q('lost-steps')?.textContent).toContain('r•••@x.example');
    (s.q('lost-code') as HTMLInputElement).value = '12';
    await press();
    expect(s.q('lost-error')?.textContent).toContain('6');
    (s.q('lost-code') as HTMLInputElement).value = '123 456';
    await press();
    expect(s.posts).toEqual([['/api/auth/check/lost', { ticket: 't9' }], ['/api/auth/check/lost', { ticket: 't10', code: '123456' }]]);
    expect(s.q('lost-done')?.textContent).toContain('4:05 pm on Tuesday 5 January');
    await s.click('lost-back');
    expect(s.q('second-step')).not.toBeNull();
  });

  it("a code to their email can't be lost that way, nor is it offered to somebody who's logged in", () => {
    expect(step({ ticket: 't', methods: ['email'], to: 'r•••@x.example' }, {}).q('second-step-lost')).toBeNull();
  });
});
