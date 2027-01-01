import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../core/api';
import { Staff } from '../core/staff';
import { Shown } from './shown';

const WHO = '9a9a0002-0000-4000-8000-000000000902';
const wait = () => new Promise((r) => setTimeout(r, 0));

async function open(value: string | null, roles: string[], { what = 'email' as 'email' | 'mobile' | 'address' | 'bank', about = WHO as string | null, answer = of({ value: 'bea@patterns.example' }) as Observable<unknown> } = {}) {
  const sent: { path: string; body: unknown }[] = [];
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: (path: string, body: unknown) => { sent.push({ path, body }); return answer; } } }] });
  TestBed.inject(Staff).roles.set(roles);
  const f = TestBed.createComponent(Shown);
  f.componentRef.setInput('value', value);
  f.componentRef.setInput('about', about);
  f.componentRef.setInput('what', what);
  f.componentRef.setInput('page', 'listings/10432');
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, sent, button: () => el.querySelector('button'), press: async () => { el.querySelector('button')!.click(); await wait(); f.detectChanges(); } };
}

describe('something private on a staff page (migration 182)', () => {
  it('is hidden until somebody whose job needs it asks, which is kept with the page they were on', async () => {
    const { el, sent, button, press } = await open('b•••@patterns.example', ['support']);
    expect(el.textContent).toContain('b•••@patterns.example');
    expect(button()!.getAttribute('aria-label')).toBe('Show their email address');
    await press();
    expect(sent).toEqual([{ path: '/api/admin/show', body: { about: WHO, what: 'email', page: 'listings/10432' } }]);
    expect(el.textContent).toContain('bea@patterns.example');
    expect(button()).toBeNull();
  });

  it("is finance's alone for a bank account: whoever pays cash-outs (migration 183)", async () => {
    const asked = await open('•••678', ['finance'], { what: 'bank', answer: of({ value: '12345678' }) });
    expect(asked.button()!.getAttribute('aria-label')).toBe('Show the account number');
    await asked.press();
    expect(asked.el.textContent).toContain('12345678');
    TestBed.resetTestingModule();
    expect((await open('•••678', ['support'], { what: 'bank' })).button()).toBeNull();
  });

  it("has no button for a role that doesn't need it, for something that isn't hidden, or when it isn't known whose it is", async () => {
    for (const [value, roles, more] of [['b•••@patterns.example', ['marketing'], {}], ['bea@patterns.example', ['support'], {}], ['b•••@patterns.example', ['support'], { about: null }], [null, ['support'], {}]] as const) {
      const { button } = await open(value, [...roles], more as never);
      expect(button()).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it("says the API's own words when it's more than anybody's job needs", async () => {
    const { el, button, press } = await open('•••• ••• 678', ['owner'], { what: 'mobile', answer: throwError(() => new HttpErrorResponse({ status: 429, error: { error: "That's a lot of members to look at." } })) });
    await press();
    expect(el.querySelector('[role="alert"]')!.textContent).toBe("That's a lot of members to look at.");
    expect(button()).not.toBeNull();
  });
});
