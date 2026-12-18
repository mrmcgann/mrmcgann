import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CreatorForm, type StaffCreator } from './creator-form';

function form(creator: StaffCreator | null) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(CreatorForm);
  f.componentRef.setInput('creator', creator);
  let saved = 0;
  f.componentInstance.saved.subscribe(() => saved++);
  f.detectChanges();
  return { f, el: f.nativeElement as HTMLElement, saved: () => saved, http: TestBed.inject(HttpTestingController) };
}
const type = (el: HTMLElement, id: string, v: string) => {
  const i = el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
  i.value = v;
  i.dispatchEvent(new Event('input'));
  return i;
};

describe('CreatorForm', () => {
  it('suggests a code from their handle, adds them with no share asked for, and says where their link is', async () => {
    const { f, el, saved, http } = form(null);
    (el.querySelector('[data-testid="creator-add"]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.textContent).not.toMatch(/premium|share/i);
    type(el, 'creator-name', 'Dana Smith');
    type(el, 'creator-handle', '@Dana Smith').dispatchEvent(new Event('blur'));
    f.detectChanges();
    expect((el.querySelector('[data-testid="creator-code"]') as HTMLInputElement).value).toBe('dana-smith');
    (el.querySelector('[data-testid="creator-save"]') as HTMLButtonElement).click();
    const req = http.expectOne((r) => r.url.endsWith('/api/admin/creator-save'));
    expect(req.request.body).toMatchObject({ creatorId: undefined, name: 'Dana Smith', code: 'dana-smith', rate: null });
    req.flush({ ok: true, id: 'c1' });
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('[data-testid="creator-said"]')?.textContent).toBe('Added. Their link is ready: /c/dana-smith');
    expect(saved()).toBe(1);
  });

  it('keeps an existing creator\'s share as it is, and refuses a code that can\'t be a link before asking the API', async () => {
    const creator = { id: 'c1', code: 'dana', name: 'Dana', handle: null, email: null, user_id: null, status: 'active', commission_rate: 0.4, abn: null, business_name: null,
      gst_registered: false, no_abn_statement: false, signed_on: null, agreement_version: null, note: null, ended_at: null, ended_reason: null, created_at: '2026-12-18T00:00:00Z' };
    const { f, el, http } = form(creator);
    type(el, 'creator-code', 'no');
    (el.querySelector('[data-testid="creator-save"]') as HTMLButtonElement).click();
    f.detectChanges();
    http.expectNone((r) => r.url.endsWith('/api/admin/creator-save'));
    expect(el.querySelector('[data-testid="creator-said"]')?.textContent).toBe('Choose a code: 3 to 24 lower-case letters, numbers or hyphens.');
    type(el, 'creator-code', 'dana');
    (el.querySelector('[data-testid="creator-save"]') as HTMLButtonElement).click();
    const req = http.expectOne((r) => r.url.endsWith('/api/admin/creator-save'));
    expect(req.request.body).toMatchObject({ creatorId: 'c1', code: 'dana', rate: 0.4 });
    req.flush({ error: "That code's taken." }, { status: 400, statusText: 'Bad Request' });
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('[data-testid="creator-said"]')?.textContent).toBe("That code's taken.");
  });
});
