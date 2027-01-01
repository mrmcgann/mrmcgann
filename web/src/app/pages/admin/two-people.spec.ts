import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { type Observable, of, throwError } from 'rxjs';
import { TWO_PAGE } from '@/lib/staffRoles';
import { Api } from '../../core/api';
import { AdminTwoPeoplePage, type StaffAsk } from './two-people';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ask = (more: Partial<StaffAsk>): StaffAsk => ({ id: 1, what: 'Put $900 on Bea Bidwell’s balance', at: '2027-01-02T01:00:00Z', ok: null, by: null, note: null, used: false, ...more });

async function open(data: { waiting: StaffAsk[]; mine: StaffAsk[]; done: StaffAsk[] }, answer: () => Observable<unknown> = () => of({ ok: true })) {
  const sent: { path: string; body: unknown }[] = [];
  let read = 0;
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => { read++; return of(data); }, post: (path: string, body: unknown) => { sent.push({ path, body }); return answer(); } } }] });
  const f = TestBed.createComponent(AdminTwoPeoplePage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, sent, settle, reads: () => read };
}

describe('two people (migration 182)', () => {
  it("shows what's waiting, and a yes is asked about first, then said", async () => {
    const { q, sent, settle, reads } = await open({ waiting: [ask({ id: 7, who: 'Fin Ance', until: '2027-01-03T01:00:00Z', yes: true })], mine: [], done: [] });
    expect(q('two-7')!.textContent).toContain('Put $900 on Bea Bidwell’s balance');
    expect(q('two-7')!.textContent).toContain('Fin Ance asked');
    q('two-yes-7')!.click();
    await settle();
    expect(sent).toEqual([]);
    expect(q('two-yes-7-open')!.textContent).toContain(TWO_PAGE.yesAsk);
    (q('two-yes-7-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ path: '/api/admin/staff-ask', body: { id: 7, ok: true } }]);
    expect(q('two-notice')!.textContent).toBe(TWO_PAGE.saidYes);
    expect(reads()).toBe(2);
  });

  it('says no with why', async () => {
    const { q, sent, settle } = await open({ waiting: [ask({ id: 8, who: 'Fin Ance', yes: true })], mine: [], done: [] });
    q('two-no-8')!.click();
    await settle();
    const box = q('two-no-8-open')!;
    const input = box.querySelector('input')!;
    input.value = 'Fin says it wasn’t them';
    input.dispatchEvent(new Event('input'));
    (box.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ path: '/api/admin/staff-ask', body: { id: 8, ok: false, note: 'Fin says it wasn’t them' } }]);
  });

  it('lets somebody new say no, and never yes', async () => {
    const { q } = await open({ waiting: [ask({ id: 9, who: 'Fin Ance', yes: false })], mine: [], done: [] });
    expect(q('two-not-yet')!.textContent).toBe(TWO_PAGE.notYet);
    expect(q('two-yes-9')).toBeNull();
    expect(q('two-no-9')).not.toBeNull();
  });

  it("says where what they've asked for is up to, and goes back to it", async () => {
    const { q, el } = await open({
      waiting: [], done: [ask({ id: 3, who: 'Fin Ance', ok: true, by: 'Olive Owner', used: true }), ask({ id: 2, who: 'Sal Staff', used: true })],
      mine: [ask({ id: 4, ok: true, by: 'Olive Owner', link: '/admin/users/abc?x=1' }), ask({ id: 5, ok: false, by: 'Olive Owner', note: 'Not her account' }), ask({ id: 6 })],
    });
    expect(q('two-nothing')!.textContent).toBe(TWO_PAGE.nothing);
    expect(q('two-mine-4')!.textContent).toContain('Olive Owner said yes: do it again, just as it was, within a day');
    expect(q('two-mine-4')!.querySelector('a')!.getAttribute('href')).toBe('/admin/users/abc?x=1');
    expect(q('two-mine-5')!.textContent).toContain('Olive Owner said no: Not her account');
    expect(q('two-mine-6')!.textContent).toContain('Waiting for an answer');
    expect(el.querySelector('[data-testid="two-done"]')!.textContent).toContain('Olive Owner said yes, and it was done');
    expect(el.querySelector('[data-testid="two-done"]')!.textContent).toContain('Nobody else could say yes, so one person did it');
  });

  it("keeps the refusal where it was pressed", async () => {
    const { q, settle } = await open({ waiting: [ask({ id: 7, who: 'Fin Ance', yes: true })], mine: [], done: [] },
      () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: "That's been answered, or it's run out." } })));
    q('two-yes-7')!.click();
    await settle();
    (q('two-yes-7-open')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(q('two-yes-7-open')!.textContent).toContain("That's been answered, or it's run out.");
  });
});
