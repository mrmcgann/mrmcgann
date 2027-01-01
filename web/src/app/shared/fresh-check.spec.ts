import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { AUTH_LABELS, AUTH_WORDS } from '@/lib/authWords';
import { Api } from '../core/api';
import { Passkeys } from '../core/passkeys';
import { FreshCheck } from './fresh-check';

const wait = () => new Promise((r) => setTimeout(r, 0));

/** The check over the page, for a member or (`staff`) for the staff pages, in a browser with passkeys or without. */
async function open(staff: boolean, { works = true, sign = () => Promise.resolve({ id: 'made' } as Record<string, unknown>), check = { ticket: 't', methods: ['passkey'] }, refuse = null as HttpErrorResponse | null } = {}) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [
      { provide: Passkeys, useValue: { works, sign } },
      { provide: Api, useValue: { post: (path: string, body: Record<string, unknown>) => {
        sent.push({ path, body });
        if (path === '/api/auth/fresh') return refuse ? throwError(() => refuse) : of({ check });
        return of(path.endsWith('/send') ? { options: { challenge: 'c' } } : { ok: true });
      } } },
    ],
  });
  const f = TestBed.createComponent(FreshCheck);
  const over: boolean[] = [];
  f.componentInstance.over.subscribe((ok) => over.push(ok));
  f.componentRef.setInput('staff', staff);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 6; i++) { await wait(); f.detectChanges(); TestBed.tick(); } };
  await settle();
  const q = (id: string) => (f.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el: f.nativeElement as HTMLElement, q, sent, over, settle };
}

describe('showing it’s them again', () => {
  it('asks a member for the first way they have, and waits for them to press it', async () => {
    const { el, q, sent, over } = await open(false);
    expect(el.textContent).toContain(AUTH_WORDS.freshLede);
    expect(sent).toEqual([{ path: '/api/auth/fresh', body: {} }]);
    expect(q('second-step-passkey')).not.toBeNull();
    expect(over).toEqual([]);
  });

  it('asks somebody on the team for their passkey there and then, and nothing else', async () => {
    const { el, sent, over } = await open(true);
    expect(el.textContent).toContain(AUTH_WORDS.staffLede);
    expect(sent.map((s) => s.path)).toEqual(['/api/auth/fresh', '/api/auth/check/send', '/api/auth/check']);
    expect(sent[0].body).toEqual({ staff: true });
    expect(sent[2].body).toEqual({ ticket: 't', method: 'passkey', credential: { id: 'made' } });
    expect(over).toEqual([true]);
  });

  it('leaves the button there when the prompt was closed, so they can try again', async () => {
    const { q, sent, over } = await open(true, { sign: () => Promise.reject(new DOMException('closed', 'NotAllowedError')) });
    expect(sent.map((s) => s.path)).toEqual(['/api/auth/fresh', '/api/auth/check/send']);
    expect(q('second-step-passkey')!.textContent).toContain(AUTH_LABELS.checkPasskey);
    expect(q('second-step-error')).toBeNull();
    expect(over).toEqual([]);
  });

  it("says so in a browser that can't use one, and never offers a code in its place", async () => {
    const { q, sent } = await open(true, { works: false });
    expect(q('fresh-error')!.textContent).toBe(AUTH_WORDS.staffNoPasskeys);
    expect(q('second-step')).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("shows the API's own words when it can't be asked, and can be tried again or closed", async () => {
    const { q, sent, over, settle } = await open(true, { refuse: new HttpErrorResponse({ status: 403, error: { error: 'You need a passkey to open the staff pages.' } }) });
    expect(q('fresh-error')!.textContent).toBe('You need a passkey to open the staff pages.');
    q('fresh-again')!.click();
    await settle();
    expect(sent).toHaveLength(2);
    q('fresh-cancel')!.click();
    expect(over).toEqual([false]);
  });
});
