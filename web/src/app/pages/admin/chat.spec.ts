import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { CHAT_STAFF } from '@/lib/chatWords';
import { Api } from '../../core/api';
import { AdminChatPage } from './chat';

const wait = () => new Promise((r) => setTimeout(r, 0));
const reported = (o: Record<string, unknown> = {}) => ({
  id: 9, status: 'open', started_at: '2026-12-25T03:00:00Z', last_at: '2026-12-25T04:00:00Z', closed_at: null, closed_by: null, title: '2019 Mazda CX-5', lot: 501,
  shared: false, forgotten: false, blocked: false,
  store: { id: 4, name: 'Westside Trucks', slug: 'westside', owner: 'o-1' },
  buyer: { id: 'b-1', name: 'Cal Chat', member: 'cal88' },
  messages: [
    { id: 31, from: 'buyer', name: null, body: 'Is it still available?', kind: 'text', at: '2026-12-25T03:00:00Z' },
    { id: 32, from: 'team', name: 'Sam Smith', body: 'Pay a deposit by gift card and it\'s yours.', kind: 'text', at: '2026-12-25T03:05:00Z' },
  ],
  reports: [{ id: 3, by: 'buyer', reason: 'scam', note: 'Asked for a gift card deposit.', at: '2026-12-25T03:10:00Z', status: 'open', outcome: null, dealt_at: null, dealt_note: null, dealt_by: null }],
  ...o,
});

function open(get: () => Observable<unknown>) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '9' }), queryParamMap: convertToParamMap({}) } } },
      { provide: Api, useValue: { get, post: () => of({}) } }],
  });
  const fixture = TestBed.createComponent(AdminChatPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (t: string) => el.querySelector(`[data-testid="${t}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, settle };
}

describe('a reported chat (staff)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows what was said and the reports, with looks fine and end the chat while one waits', async () => {
    const { el, q, settle } = open(() => of(reported()));
    await settle();
    expect(el.textContent).toContain('Between Cal Chat and Westside Trucks');
    expect(q('admin-chat-buyer')!.getAttribute('href')).toBe('/admin/users/b-1');
    expect(q('admin-chat-listing')!.getAttribute('href')).toBe('/admin/listings/501');
    expect(q('admin-chat-msg-32')!.textContent).toContain('Sam Smith (Westside Trucks)');
    expect(q('admin-chat-msg-31')!.textContent).toContain('Cal Chat');
    expect(q('admin-chat-report-3')!.textContent).toContain('It looks like a scam, from the buyer');
    expect(q('admin-chat-report-3')!.textContent).toContain('Asked for a gift card deposit.');
    expect(el.querySelector('[data-testid="admin-chat-fine"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="admin-chat-close"]')).not.toBeNull();
  });

  it('says how it was dealt with, with nothing more to do', async () => {
    const { el, q, settle } = open(() => of(reported({ status: 'closed', closed_by: 'staff', closed_at: '2026-12-25T05:00:00Z',
      reports: [{ id: 3, by: 'team', reason: 'abuse', note: null, at: '2026-12-25T03:10:00Z', status: 'dealt', outcome: 'closed', dealt_at: '2026-12-25T05:00:00Z', dealt_note: 'Threats: ended.', dealt_by: 'Tess Safety' }] })));
    await settle();
    expect(q('admin-chat-status')!.textContent).toContain('Tyrebiter ended the chat.');
    expect(q('admin-chat-report-3')!.textContent).toContain('Ended: Tess Safety');
    expect(q('admin-chat-report-3')!.textContent).toContain('Threats: ended.');
    expect(el.querySelector('[data-testid="admin-chat-fine"]')).toBeNull();
  });

  it('says when it can\'t be read: nobody reported it, or it was long ago', async () => {
    const { q, settle } = open(() => throwError(() => new HttpErrorResponse({ status: 404, error: { error: 'x' } })));
    await settle();
    expect(q('admin-chat-missing')!.textContent).toBe(CHAT_STAFF.missing);
  });
});
