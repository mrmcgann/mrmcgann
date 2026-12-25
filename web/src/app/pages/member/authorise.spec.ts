import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { API_ACCESS, OAUTH_PAGE, type OAuthView } from '@/lib/publicApi';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { AuthorisePage } from './authorise';

const wait = () => new Promise((r) => setTimeout(r, 0));
const asked = {
  response_type: 'code', client_id: 'tba_abc', redirect_uri: 'https://app.adasoft.example/back', scope: 'read write', state: 's1',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256',
};
const view: OAuthView = {
  app: { name: 'Ada Lister', business: 'Ada Pty Ltd', purpose: "Lists our customers' car parts on Tyrebiter.", website: 'https://adasoft.example', approved: true, mine: false },
  access: 'write', scopes: ['read', 'write'], can: true, why: null, allowed: null, terms: '2026-12-22', deny: 'https://app.adasoft.example/back?error=access_denied&state=s1',
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = () => of({})) {
  const sent: Record<string, unknown>[] = [];
  const asks: Record<string, string>[] = [];
  let back = '';
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ ...asked, extra: 'ignored' }) } } },
      { provide: Session, useValue: { me: signal(null), member: async (b: string) => { back = b; return true; } } },
      { provide: Api, useValue: {
        get: (_: string, params: Record<string, string>) => { asks.push(params); return get(); },
        post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); },
      } }],
  });
  const fixture = TestBed.createComponent(AuthorisePage);
  const left: string[] = [];
  fixture.componentInstance.leave = (url: string) => { left.push(url); };
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  return { q, sent, asks, left, settle, back: () => back };
}

describe('allowing an application', () => {
  it('shows what it does and can do, asks for the seller terms to write, and goes back with its code', async () => {
    const { q, sent, asks, left, settle, back } = open(() => of(view), () => of({ go: 'https://app.adasoft.example/back?code=abc&state=s1' }));
    await settle();
    expect(back()).toBe(`/oauth/authorise?${new URLSearchParams(asked).toString()}`);
    expect(asks[0]).toEqual(asked);
    expect(q('oauth-heading')!.textContent).toBe(OAUTH_PAGE.heading('Ada Lister'));
    expect(q('oauth-by')!.textContent).toBe('By Ada Pty Ltd');
    expect(q('oauth-access-write')!.textContent).toBe(API_ACCESS.write.what);
    expect(q('oauth-terms')!.textContent).toContain(OAUTH_PAGE.terms('2026-12-22'));
    (q('oauth-allow') as HTMLButtonElement).click();
    await settle();
    expect(q('oauth-error')!.textContent).toBe(OAUTH_PAGE.agreeFirst);
    expect(sent.length).toBe(0);
    (q('oauth-agree') as HTMLInputElement).click();
    (q('oauth-allow') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ ...asked, allow: true, agree: true, version: '2026-12-22' });
    expect(left).toEqual(['https://app.adasoft.example/back?code=abc&state=s1']);
    expect(q('oauth-going')!.textContent).toBe(OAUTH_PAGE.going('Ada Lister'));
  });

  it("goes back with access_denied when they don't allow it", async () => {
    const { q, sent, left, settle } = open(() => of({ ...view, access: 'read', scopes: ['read'] }));
    await settle();
    expect(q('oauth-terms')).toBeNull();
    (q('oauth-deny') as HTMLButtonElement).click();
    expect(left).toEqual([view.deny]);
    expect(sent.length).toBe(0);
  });

  it("says why a member can't allow it", async () => {
    const { q, settle } = open(() => of({ ...view, can: false, why: 'personal' }));
    await settle();
    expect(q('oauth-cant')!.textContent).toBe(OAUTH_PAGE.why['personal']);
    expect(q('oauth-allow')).toBeNull();
  });

  it('stops at a link that is wrong, and sends nobody anywhere', async () => {
    const { q, left, settle } = open(() => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'x', code: 'bad_redirect' } })));
    await settle();
    expect(q('oauth-bad')!.textContent).toBe(OAUTH_PAGE.bad['bad_redirect']);
    expect(left).toEqual([]);
  });

  it("sends the application's own mistakes back to it", async () => {
    const { q, left, settle } = open(() => of({ redirect: 'https://app.adasoft.example/back?error=invalid_request&state=s1' }));
    await settle();
    expect(left).toEqual(['https://app.adasoft.example/back?error=invalid_request&state=s1']);
    expect(q('oauth-going')!.textContent).toBe(OAUTH_PAGE.goingBack);
  });
});
