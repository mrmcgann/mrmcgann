import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { NotMePage } from './not-me';

const wait = () => new Promise((r) => setTimeout(r, 0));

async function open(answers: (() => Observable<unknown>)[], hash = '#the-secret') {
  history.replaceState(null, '', `/not-me${hash}`);
  const posts: unknown[] = [];
  let loads = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { load: () => { loads++; return Promise.resolve(); } } },
      { provide: Api, useValue: { post: (path: string, body: unknown) => { posts.push([path, body]); return answers[posts.length - 1](); } } },
    ],
  });
  const f = TestBed.createComponent(NotMePage);
  const settle = async () => { f.detectChanges(); await wait(); await wait(); f.detectChanges(); };
  await settle();
  const q = (id: string) => (f.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { q, posts, settle, loads: () => loads, text: () => (f.nativeElement as HTMLElement).textContent };
}

const about = { ok: true, kind: 'email', what: 'thief@example.com', device: 'Chrome on Windows', place: 'overseas', at: new Date().toISOString(), used: false, locked: false };

// (the address is the browser's, which every other spec here shares)
afterEach(() => history.replaceState(null, '', '/'));

describe('NotMePage', () => {
  it('says what was changed, and does nothing until the button is pressed', async () => {
    const p = await open([() => of(about), () => of({ ok: true, message: 'Your account is locked.', sales: true, bank: true })]);
    expect(p.q('not-me-about')?.textContent).toContain('Email changed to thief@example.com');
    expect(p.q('not-me-about')?.textContent).toMatch(/\d+:\d\d [ap]m on Chrome on Windows, outside Australia/);
    expect(p.posts).toEqual([['/api/auth/not-me', { token: 'the-secret' }]]);
    // the secret is off the address as soon as it's been read
    expect(location.hash).toBe('');
    p.q('not-me-lock')!.click();
    await p.settle();
    expect(p.posts.at(-1)).toEqual(['/api/auth/not-me', { token: 'the-secret', lock: true }]);
    expect(p.q('not-me-done')?.textContent).toBe('Your account is locked.');
    expect(p.q('not-me-next')?.getAttribute('href')).toBe('/forgot');
    expect(p.q('not-me-sales')?.textContent).toContain('A buyer may be about to pay you.');
    expect(p.q('not-me-bank')?.textContent).toContain("We've put back the bank account your buyers pay you into");
    expect(p.loads()).toBe(1);
  });

  it('"It was me" leaves everything as it is', async () => {
    const p = await open([() => of(about)]);
    p.q('not-me-keep')!.click();
    await p.settle();
    expect(p.q('not-me-kept')?.textContent).toBe("Good. There's nothing else to do.");
    expect(p.posts).toHaveLength(1);
  });

  it("a link that's run out says so, in the API's words", async () => {
    const p = await open([() => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'That link has run out.', code: 'not_me_gone' } }))], '');
    expect(p.q('not-me-error')?.textContent).toBe('That link has run out.');
    expect(p.q('not-me-lock')).toBeNull();
  });
});
