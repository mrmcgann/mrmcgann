import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { API_APP_ERRORS, API_LIMITS, API_PAGE, type ApiApp, type MyApi } from '@/lib/publicApi';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { ApiAppsPage } from './api-apps';

const wait = () => new Promise((r) => setTimeout(r, 0));
const app: ApiApp = {
  id: 7, name: 'Ada Lister', purpose: "Lists our customers' car parts on Tyrebiter from their stock systems, and keeps them in step.", website: 'https://adasoft.example',
  contact: 'api@adasoft.example', callbacks: ['https://app.adasoft.example/back'], access: 'write', scopes: ['read', 'write'], client_id: 'tba_abc', secret_hint: 'wxyz',
  terms: '2026-12-25', status: 'waiting', approved: false, asked_at: '2026-12-25T00:00:00Z', decided_at: null, note: null, made_at: '2026-12-25T00:00:00Z',
  changed_at: null, members: 1, used_at: null,
};
const base: MyApi = {
  business: true, can_register: true, limits: API_LIMITS, terms: '2026-12-25', apps: [],
  grants: [{ id: 3, app: 'Sam Sync', business: 'Sam Pty Ltd', website: 'https://sam.example', access: 'read', granted_at: '2026-12-20T00:00:00Z', used_at: null, working: true, mine: false }],
};

function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown>) {
  const sent: Record<string, unknown>[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => null } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(ApiAppsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  return { q, type, sent, settle };
}

describe('API applications', () => {
  it('registers an application, checked here first, and shows its secret once', async () => {
    const { q, type, sent, settle } = open(() => of(base), () => of({ ...base, apps: [app], made: { id: 7, client_id: 'tba_abc', secret: 'tbs_secret1234' } }));
    await settle();
    expect(q('api-grant-3')!.textContent).toContain('Sam Sync');
    expect(q('api-grant-3')!.textContent).toContain('Sam Pty Ltd · Read');
    (q('api-register') as HTMLButtonElement).click();
    await settle();
    type('api-f-name', 'Ada Lister');
    type('api-f-purpose', 'Too short');
    (q('api-save') as HTMLButtonElement).click();
    await settle();
    expect(q('api-form-error')!.textContent).toBe(API_APP_ERRORS.purpose);
    expect(sent.length).toBe(0);
    type('api-f-purpose', app.purpose);
    type('api-f-website', 'https://adasoft.example');
    type('api-f-contact', 'api@adasoft.example');
    (q('api-access-write') as HTMLInputElement).click();
    type('api-f-callbacks', 'https://app.adasoft.example/back\n');
    (q('api-save') as HTMLButtonElement).click();
    await settle();
    expect(q('api-form-error')!.textContent).toBe(API_APP_ERRORS.terms);
    (q('api-f-agree') as HTMLInputElement).click();
    (q('api-save') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'register', agree: true, version: '2026-12-25',
      app: { name: 'Ada Lister', purpose: app.purpose, website: 'https://adasoft.example', contact: 'api@adasoft.example', access: 'write', callbacks: ['https://app.adasoft.example/back'] } });
    expect(q('api-said')!.textContent).toBe(API_PAGE.registered);
    expect(q('api-made-secret')!.textContent).toBe('tbs_secret1234');
    expect(q('api-app-status-7')!.textContent).toBe('Waiting for our team');
    expect(q('api-form')).toBeNull();
    (q('api-made-done') as HTMLButtonElement).click();
    await settle();
    expect(q('api-made')).toBeNull();
  });

  it('stops an application it allowed, asked on the page first', async () => {
    const { q, sent, settle } = open(() => of(base), () => of({ ...base, grants: [] }));
    await settle();
    (q('api-stop-3') as HTMLButtonElement).click();
    await settle();
    expect(q('api-stop-ask')!.textContent).toContain(API_PAGE.stopAsk('Sam Sync'));
    expect(sent.length).toBe(0);
    (q('api-stop-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'stop', id: 3 });
    expect(q('api-said')!.textContent).toBe(API_PAGE.stopped('Sam Sync'));
    expect(q('api-allowed-none')!.textContent).toBe(API_PAGE.allowedNone);
  });

  it("asks for the API terms again only for a change our team checks, and says our team's note", async () => {
    const declined = { ...app, status: 'declined' as const, note: "It's a price tracker." };
    const approved = { ...app, status: 'approved' as const, approved: true };
    const { q, type, sent, settle } = open(() => of({ ...base, apps: [declined, { ...approved, id: 8 }] }), () => of({ ...base, apps: [approved] }));
    await settle();
    expect(q('api-app-note-7')!.textContent).toBe(API_PAGE.ourNote("It's a price tracker."));
    (q('api-edit-8') as HTMLButtonElement).click();
    await settle();
    expect(q('api-f-agree')).toBeNull();
    type('api-f-contact', 'help@adasoft.example');
    await settle();
    expect(q('api-f-agree')).toBeNull();
    type('api-f-name', 'Ada Lister 2');
    await settle();
    expect(q('api-f-agree')).not.toBeNull();
    type('api-f-name', 'Ada Lister');
    await settle();
    (q('api-save') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'change', id: 8, agree: false, app: { contact: 'help@adasoft.example' } });
    expect(q('api-said')!.textContent).toBe(API_PAGE.saved);
  });

  it('makes a new secret and deletes one, each asked on the page; a refusal is said in its words', async () => {
    let n = 0;
    const { q, sent, settle } = open(() => of({ ...base, apps: [app] }), () => {
      n++;
      if (n === 1) return of({ ...base, apps: [app], made: { id: 7, client_id: 'tba_abc', secret: 'tbs_new9999' } });
      return throwError(() => new HttpErrorResponse({ status: 400, error: { error: API_APP_ERRORS.notFound } }));
    });
    await settle();
    (q('api-secret-7') as HTMLButtonElement).click();
    await settle();
    expect(q('api-secret-ask')!.textContent).toContain(API_PAGE.newSecretAsk);
    (q('api-secret-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'secret', id: 7 });
    expect(q('api-made-secret')!.textContent).toBe('tbs_new9999');
    (q('api-delete-7') as HTMLButtonElement).click();
    await settle();
    expect(q('api-delete-ask')!.textContent).toContain(API_PAGE.deleteAsk('Ada Lister'));
    (q('api-delete-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'delete', id: 7 });
    expect(q('api-error')!.textContent).toBe(API_APP_ERRORS.notFound);
  });

  it('tells a personal member only business members register applications', async () => {
    const { q, settle } = open(() => of({ ...base, business: false, can_register: false, grants: [] }), () => of(base));
    await settle();
    expect(q('api-personal')!.textContent).toBe(API_PAGE.personal);
    expect(q('api-register')).toBeNull();
  });
});
