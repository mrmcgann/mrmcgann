import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { type Observable, of, throwError } from 'rxjs';
import { Api } from '../../core/api';
import { AdminLeadsPage } from './leads';

const wait = () => new Promise((r) => setTimeout(r, 0));

async function open(answer: () => Observable<unknown>) {
  const sent: string[] = [];
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({ rows: [] }), post: (path: string) => { sent.push(path); return answer(); } } }] });
  const f = TestBed.createComponent(AdminLeadsPage);
  const leave = vi.spyOn(f.componentInstance, 'leave').mockImplementation(() => undefined);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const q = (id: string) => (f.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  q('leads-sheet')!.click();
  await settle();
  return { q, sent, leave };
}

describe("the partners' file (migration 182)", () => {
  it('asks for their passkey first, then goes on to the download', async () => {
    const { sent, leave, q } = await open(() => of({ ok: true }));
    expect(sent).toEqual(['/api/admin/leads-file']);
    expect(leave).toHaveBeenCalledExactlyOnceWith('/api/admin-export/leads?kind=all');
    expect(q('leads-file-error')).toBeNull();
  });

  it("stays where it is when that's refused", async () => {
    const { leave, q } = await open(() => throwError(() => new HttpErrorResponse({ status: 403, error: { error: 'Use your passkey first.' } })));
    expect(leave).not.toHaveBeenCalled();
    expect(q('leads-file-error')!.textContent).toBe('Use your passkey first.');
  });
});
