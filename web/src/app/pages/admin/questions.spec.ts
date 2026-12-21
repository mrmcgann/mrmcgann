import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { AdminQuestionsPage, type StaffQuestion } from './questions';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ID = '0d6f2c1e-5a8b-4c1d-9e2f-3a4b5c6d7e8f';
const question = (more: Partial<StaffQuestion> = {}): StaffQuestion => ({
  id: ID, lot_id: 10835, question: 'Can I pay with a gift card?', answer: null, status: 'open', public: false, created_at: '2027-01-11T01:00:00Z',
  lots: { id: 10835, title: '2019 Toyota HiLux SR5', status: 'live' }, profiles: { first_name: 'Bea', last_name: 'Buyer' },
  check: { id: 81, status: 'done', verdict: 'flag', reasons: ['scam'], note: 'Asks to pay by gift card.', checked_at: '2027-01-11T01:03:00Z' }, ...more,
});

async function open(rows: StaffQuestion[]) {
  const asked: { path: string; params: unknown }[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {
      provide: Api,
      useValue: {
        get: (path: string, params?: unknown) => { asked.push({ path, params }); return of({ rows }); },
        post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of({ check: { again: true } }); },
      },
    }],
  });
  const f = TestBed.createComponent(AdminQuestionsPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked, sent, settle };
}

describe('AdminQuestionsPage: what the automatic checks found (migration 98)', () => {
  it('shows the flag under the question, and checks it again', async () => {
    const { q, sent, settle, asked } = await open([question()]);
    expect(asked[0]).toEqual({ path: '/api/admin/questions', params: { status: 'open' } });
    const check = q('question-check')!;
    expect(check.textContent).toContain('Scam signs');
    expect(check.textContent).toContain('Asks to pay by gift card.');
    (q('question-check-again-open', check)!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ path: '/api/admin/screen', body: { do: 'again', checkId: 81 } }]);
    expect(asked.length).toBe(2);
  });

  it('opened from the queue, asks for just that one, and says so', async () => {
    const { q, asked, settle } = await open([question({ check: null, status: 'answered', answer: 'Bank transfer only.' })]);
    await TestBed.inject(Router).navigateByUrl(`/?id=${ID}`);
    await settle();
    expect(asked.at(-1)).toEqual({ path: '/api/admin/questions', params: { id: ID } });
    expect(q('only-one')!.textContent).toContain('Showing the one from the queue.');
    expect(q('question-check')).toBeNull();
  });
});
