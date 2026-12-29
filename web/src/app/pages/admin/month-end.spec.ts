import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, map, of, throwError } from 'rxjs';
import type { MonthEndData } from '@/lib/monthEnd';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminMonthEndPage } from './month-end';
// @ts-expect-error the made-up month is plain JavaScript, shared with the unit tests and the API's
import { SAMPLE_MONTH } from '../../../../../tests/unit/samplemonth.mjs';

const wait = () => new Promise((r) => setTimeout(r, 0));
const sample = SAMPLE_MONTH as unknown as MonthEndData;
const open: MonthEndData = { ...sample, closed: null, log: [] };
const ready: MonthEndData = { ...open, steps: open.steps.map((s) => ({ ...s, done: s.done || !s.look })) };

async function show(d: MonthEndData, { m = null as string | null, roles = ['finance'], fails = null as string | null, after = null as MonthEndData | null } = {}) {
  const asked: string[] = [], sent: [string, unknown][] = [];
  let now = d;
  const q$ = new BehaviorSubject<Record<string, string>>(m ? { m } : {});
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: q$.pipe(map((q) => convertToParamMap(q))) } },
      { provide: Api, useValue: {
        get: (path: string) => { asked.push(path); return of(now); },
        post: (path: string, body: unknown) => { sent.push([path, body]); if (fails) return throwError(() => new HttpErrorResponse({ status: 400, error: { error: fails } })); if (after) now = after; return of({ ok: true }); },
      } }],
  });
  TestBed.inject(Staff).roles.set(roles);
  const f = TestBed.createComponent(AdminMonthEndPage);
  const settle = async () => { for (let i = 0; i < 4; i++) { f.detectChanges(); await wait(); } f.detectChanges(); };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { asked, sent, el, q, settle, text: (id: string) => (q(id)?.textContent ?? '').replace(/\s+/g, ' ').trim(), press: async (id: string) => { q(id)!.click(); await settle(); } };
}

describe('Month-end (migration 172)', () => {
  it('says what\'s left to do, and where', async () => {
    const { asked, text, q } = await show({ ...open, steps: open.steps.map((s) => (s.key === 'books' ? { ...s, done: false } : s)) });
    expect(asked).toEqual(['/api/admin/month-end']);
    expect(text('month-state')).toBe('Not closed yet.');
    expect(text('step-bank')).toBe('1 line on the bank statement needs a person.Open Money');
    expect(q('step-bank')!.querySelector('a')!.getAttribute('href')).toBe('/admin/money');
    expect(text('step-hand')).toContain('Look over the 2 things our team changed by hand ($46.90 in all), below.');
    expect(q('step-check-open')).not.toBeNull();
    // the books haven't been checked: there's no closing it, whatever's said
    expect(q('month-close')).toBeNull();
    expect(text('month-earlier')).toContain('October 2026');
    expect(q('month-later')!.getAttribute('href')).toContain('m=2026-12');
  });

  it('closes a month with everything done, after saying what that means', async () => {
    const { sent, asked, text, q, press } = await show(ready, { after: sample });
    expect(text('month-close')).toBe('Close November 2026');
    await press('month-close');
    expect(text('month-ask')).toContain('Nothing can be posted into it after that.');
    expect(q('month-note')).toBeNull();
    await press('month-close-yes');
    expect(sent).toEqual([['/api/admin/month-close', { month: '2026-11', anyway: false, note: '' }]]);
    // the same month again, not the next that's open
    expect(asked.at(-1)).toBe('/api/admin/month-end?m=2026-11');
    expect(text('month-said')).toBe('November 2026 is closed. Download its report and send it to your accountant.');
    expect(text('month-state')).toBe('Closed on 4 December 2026 by Olive Books.');
  });

  it('closes one with something left only when it\'s said why', async () => {
    const { sent, text, q, press, settle } = await show(open, { fails: "Say why you're closing it with that left to do." });
    expect(text('month-close')).toBe('Close it with that left to do');
    await press('month-close');
    const note = q('month-note') as HTMLTextAreaElement;
    note.value = 'The bank is still looking';
    note.dispatchEvent(new Event('input'));
    await settle();
    await press('month-close-yes');
    expect(sent[0]).toEqual(['/api/admin/month-close', { month: '2026-11', anyway: true, note: 'The bank is still looking' }]);
    expect(text('month-ask')).toContain("Say why you're closing it with that left to do.");
  });

  it('a closed month says what was left and why, and only an owner can open it again', async () => {
    let page = await show(sample, { m: '2026-11' });
    expect(page.asked).toEqual(['/api/admin/month-end?m=2026-11']);
    expect(page.text('month-undone')).toBe('Closed with this left to do: the bank statement. Why: The bank is still looking for one deposit');
    expect(page.q('month-reopen')).toBeNull();
    expect(page.text('month-steps')).toContain('An owner can open it again.');
    expect(page.text('month-log')).toContain('November 2026 closed on 4 December 2026 by Olive Books. The bank is still looking for one deposit');
    TestBed.resetTestingModule();
    page = await show(sample, { m: '2026-11', roles: ['owner'] });
    expect(page.q('month-reopen')).not.toBeNull();
  });

  it('shows the report as the accountant gets it, with every file', async () => {
    const { el, text, q } = await show({ ...sample, parts: 2 });
    const rows = (id: string) => [...q(id)!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent!.trim()).join('|'));
    expect(rows('month-earned')[0]).toBe('Listing fees and promotions|$2,000.00|$1,840.00|+$160.00');
    expect(rows('month-bas')).toEqual(['Total sales, GST included (G1)|$6,805.15', 'GST on sales (1A)|$618.65', 'GST on purchases (1B)|$27.89', 'To pay|$590.76']);
    expect(rows('month-hand')).toHaveLength(2);
    expect(rows('month-accounts').at(-1)).toMatch(/^Total\|\|(\$[\d,.]+)\|\1\|$/);
    expect(q('month-pdf')!.getAttribute('href')).toBe('/api/admin-export/month-end?m=2026-11&what=report');
    expect([...el.querySelectorAll('.files a')].map((a) => a.textContent!.trim())).toEqual(['Each account', 'Every posting, file 1 of 2', 'Every posting, file 2 of 2', "Members' balances", "Businesses' accounts", 'Changes by hand']);
    expect(q('sheet-journals-2')!.getAttribute('href')).toBe('/api/admin-export/month-end?m=2026-11&what=journals&part=2');
    expect(text('month-xero')).toBe("Downloaded for Xero on 4 December 2026, and nothing's changed since. Download it for Xero, on Money");
  });

  it('keeps how GST is reported', async () => {
    const { el, sent, text, settle } = await show(sample, { m: '2026-11' });
    const basis = el.querySelector<HTMLSelectElement>('#basis')!;
    expect(basis.value).toBe('accruals');
    basis.value = 'cash';
    basis.dispatchEvent(new Event('change'));
    await settle();
    expect(sent).toEqual([['/api/admin/month-settings', { basis: 'cash' }]]);
    expect(text('month-saved')).toBe('Saved.');
  });
});
