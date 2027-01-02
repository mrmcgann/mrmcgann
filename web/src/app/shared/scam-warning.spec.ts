import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { SCAM_SIGNS, SCAM_WORDS, type MessageWarning } from '@/lib/scamWords';
import { Api } from '../core/api';
import { ScamWarning } from './scam-warning';
import { fakeApi } from '../../testing/fake-api';

async function show(warning: MessageWarning | null, post: (path: string, body: unknown) => Observable<unknown> = () => of({ state: 'fine' }), was: 'fine' | 'reported' | null = null) {
  const calls: [string, unknown][] = [], said: string[] = [];
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: fakeApi({ post: (path: string, body: unknown) => { calls.push([path, body]); return post(path, body); } }) }] });
  const f = TestBed.createComponent(ScamWarning);
  f.componentRef.setInput('warning', warning);
  f.componentRef.setInput('was', was);
  f.componentInstance.said.subscribe((s) => said.push(s));
  document.body.append(f.nativeElement as HTMLElement);
  await f.whenStable();
  const el = f.nativeElement as HTMLElement, q = (id: string) => el.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  return { f, el, q, calls, said, settle: async () => { await new Promise((r) => setTimeout(r)); await f.whenStable(); } };
}

describe('A message that reads like a known scam (migration 186)', () => {
  it('says what it reads like, the two that matter most, and that it can be wrong', async () => {
    const { el, q } = await show({ id: 7, signs: ['elsewhere', 'payid', 'code'] });
    const box = q('scam-warning')!;
    expect(box.getAttribute('role')).toBe('note');
    expect(box.textContent).toContain(SCAM_WORDS.head);
    expect([...box.querySelectorAll('p')].map((p) => p.textContent)).toEqual([SCAM_SIGNS.payid, SCAM_SIGNS.code]);
    expect(box.textContent).toContain(SCAM_WORDS.why);
    el.remove();
  });

  it('nothing at all without one, or for a sign this page has never heard of', async () => {
    for (const w of [null, { id: 7, signs: [] }, { id: 7, signs: ['weather'] }]) {
      const { el } = await show(w);
      expect(el.textContent!.trim()).toBe('');
      el.remove();
    }
  });

  it("it's fine: the warning goes, and what they said is where it was, with the keyboard on it", async () => {
    const { q, el, calls, said, settle } = await show({ id: 7, signs: ['payid'] });
    q('scam-ok')!.focus();
    q('scam-ok')!.click();
    await settle();
    expect(calls).toEqual([['/api/messages/warnings/7', { op: 'fine' }]]);
    expect(said).toEqual(['fine']);
    expect(q('scam-warning')).toBeNull();
    expect(q('scam-fine')!.textContent).toBe(SCAM_WORDS.saidFine);
    expect(document.activeElement).toBe(q('scam-fine'));
    el.remove();
  });

  it('reported: the warning stays, without its buttons, saying our team will look', async () => {
    const answer = new Subject<unknown>();
    const { q, el, settle, f } = await show({ id: 7, signs: ['payid'] }, () => answer);
    q('scam-report')!.click();
    f.detectChanges();
    expect(q('scam-report')!.disabled).toBe(true);
    answer.next({ state: 'reported' });
    answer.complete();
    await settle();
    expect(q('scam-warning')!.textContent).toContain(SCAM_SIGNS.payid);
    expect(q('scam-report')).toBeNull();
    expect(document.activeElement).toBe(q('scam-reported'));
    el.remove();
    // and as it comes back next time
    const again = await show({ id: 7, signs: ['payid'], reported: true });
    expect(again.q('scam-reported')!.textContent).toBe(SCAM_WORDS.reported);
    again.el.remove();
  });

  it('a refusal is said in words, and they can press again', async () => {
    const { q, el, settle } = await show({ id: 7, signs: ['payid'] }, () => throwError(() => new HttpErrorResponse({ status: 404, error: { error: "We couldn't find that message." } })));
    q('scam-ok')!.click();
    await settle();
    expect(el.querySelector('[role="alert"]')!.textContent).toBe("We couldn't find that message.");
    expect(q('scam-ok')!.disabled).toBe(false);
    el.remove();
  });
});
