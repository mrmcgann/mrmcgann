import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError, type Observable } from 'rxjs';
import { DESCRIBE_SAID, DESCRIBE_WORDS } from '@/lib/describe';
import { BLANK_LISTING, type ListingForm } from '@/lib/listItem';
import { Api } from '../core/api';
import { DescribeBox } from './describe-box';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ute = (over: Partial<ListingForm> = {}): ListingForm => ({
  ...BLANK_LISTING, category: 'cars', kind: 'ute', title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', year: '2018', odometer: '84000', ...over,
});

async function box(on: boolean, post: (body: unknown) => Observable<unknown>, form = ute()) {
  const sent: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [{ provide: Api, useValue: fakeApi({
      get: (path: string) => (path === '/api/app/config' ? of({ describe: on }) : throwError(() => new Error(path))),
      post: (path: string, body: unknown) => { sent.push({ path, body }); return post(body); },
    }) }],
  });
  const fixture = TestBed.createComponent(DescribeBox);
  fixture.componentRef.setInput('form', form);
  const used: string[] = [];
  fixture.componentInstance.use.subscribe((d) => used.push(d));
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  fixture.detectChanges();
  await settle();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => { q(id)!.click(); await settle(); };
  return { fixture, el, q, click, sent, used, settle };
}

describe('write my description', () => {
  it("picks what's true about it, sends that with the form, and uses the draft once it's checked", async () => {
    const b = await box(true, () => of({ ok: true, description: 'A tidy 2018 HiLux SR5 with one owner.\n\n- Towbar' }));
    expect(b.q('describe-box')).toBeNull();
    expect(b.q('describe-open')!.textContent!.trim()).toBe(DESCRIBE_WORDS.open);
    await b.click('describe-open');
    // a car's own picks, its condition one at most
    expect([...b.el.querySelectorAll('[data-testid^="describe-group-"]')].map((g) => g.getAttribute('data-testid'))).toEqual(
      ['describe-group-condition', 'describe-group-history', 'describe-group-use']);
    expect(b.q('describe-tag-fishing')).toBeNull();
    await b.click('describe-tag-good');
    await b.click('describe-tag-excellent');
    expect(b.q('describe-tag-good')!.getAttribute('aria-pressed')).toBe('false');
    expect(b.q('describe-tag-excellent')!.getAttribute('aria-pressed')).toBe('true');
    await b.click('describe-tag-owner');
    await b.click('describe-tag-family');
    const notes = b.q('describe-notes') as HTMLTextAreaElement;
    notes.value = 'New tyres in May';
    notes.dispatchEvent(new Event('input'));
    await b.settle();
    expect(b.q('describe-uses-yours')).toBeNull();
    expect(b.q('describe-privacy')!.textContent).toContain(DESCRIBE_WORDS.privacy);
    expect(b.q('describe-privacy')!.querySelector('a')!.getAttribute('target')).toBe('_blank');
    await b.click('describe-write');
    expect(b.sent).toEqual([{ path: '/api/listings/describe', body: { form: ute(), tags: ['excellent', 'owner', 'family'], notes: 'New tyres in May' } }]);
    expect(b.q('describe-draft')!.textContent).toBe('A tidy 2018 HiLux SR5 with one owner.\n\n- Towbar');
    expect(b.q('describe-check')!.textContent).toBe(DESCRIBE_WORDS.check);
    expect(b.q('describe-use')!.textContent!.trim()).toBe(DESCRIBE_WORDS.use);
    await b.click('describe-use');
    expect(b.used).toEqual(['A tidy 2018 HiLux SR5 with one owner.\n\n- Towbar']);
    expect(b.q('describe-box')).toBeNull();
    expect(b.q('describe-used')!.textContent).toBe(DESCRIBE_WORDS.used);
  });

  it("says what's there is replaced, keeps eight picks, and says why it can't write one", async () => {
    let answer: Observable<unknown> = throwError(() => new HttpErrorResponse({ status: 503, error: { error: DESCRIBE_SAID.failed } }));
    const b = await box(true, () => answer, ute({ description: 'Selling my ute.' }));
    await b.click('describe-open');
    expect(b.q('describe-uses-yours')!.textContent).toBe(DESCRIBE_WORDS.usesYours);
    for (const t of ['good', 'owner', 'service', 'serviced', 'tyres', 'covered', 'smoke', 'family']) await b.click(`describe-tag-${t}`);
    expect((b.q('describe-tag-first') as HTMLButtonElement).disabled).toBe(true);
    expect((b.q('describe-tag-excellent') as HTMLButtonElement).disabled).toBe(false);
    await b.click('describe-write');
    expect(b.q('describe-error')!.textContent).toBe(DESCRIBE_SAID.failed);
    answer = of({ ok: true, description: 'A tidy ute with one owner, ready for work.' });
    await b.click('describe-write');
    expect(b.q('describe-replace-note')!.textContent).toBe(DESCRIBE_WORDS.replaceNote);
    expect(b.q('describe-use')!.textContent!.trim()).toBe(DESCRIBE_WORDS.replace);
    expect(b.q('describe-again')!.textContent!.trim()).toBe(DESCRIBE_WORDS.again);
    TestBed.resetTestingModule();

    // contact details in the notes never leave the page; nor a title too short
    const c = await box(true, () => of({ ok: true, description: 'x' }), ute({ title: 'Ute' }));
    await c.click('describe-open');
    await c.click('describe-write');
    expect(c.q('describe-error')!.textContent).toBe(DESCRIBE_SAID.details);
    c.fixture.componentRef.setInput('form', ute());
    const notes = c.q('describe-notes') as HTMLTextAreaElement;
    notes.value = 'Ring 0412 345 678 to see it';
    notes.dispatchEvent(new Event('input'));
    await c.click('describe-write');
    expect(c.q('describe-error')!.textContent).toBe(DESCRIBE_SAID.contact);
    expect(c.sent).toEqual([]);
  });

  it('shows nothing while it is switched off', async () => {
    const b = await box(false, () => of({}));
    expect(b.q('describe-open')).toBeNull();
    expect(b.el.textContent!.trim()).toBe('');
  });
});
