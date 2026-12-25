import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { BehaviorSubject, of } from 'rxjs';
import { CHAT_WORDS, type ChatDoc } from '@/lib/chatWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { ChatsPage } from './chats';

const wait = () => new Promise((r) => setTimeout(r, 0));
const list = {
  unread: 1,
  chats: [
    { id: 9, status: 'open', lot: 501, title: '2019 Mazda CX-5', cover_path: null, cover_url: null, started_at: '2026-12-25T03:00:00Z', last_at: '2026-12-25T04:00:00Z',
      last_by: 'team', unread: 1, store: { name: 'Westside Trucks', slug: 'westside', logo_path: null, logo_url: null, colour: '#2F5BFF' },
      last: { from: 'team', name: 'Sam', body: 'Come and see it Saturday?', kind: 'text', at: '2026-12-25T04:00:00Z' } },
    { id: 7, status: 'closed', lot: 499, title: 'Isuzu NPR 400', cover_path: null, cover_url: null, started_at: '2026-12-20T03:00:00Z', last_at: '2026-12-20T04:00:00Z',
      last_by: 'buyer', unread: 0, store: { name: 'Stella Motors', slug: 'stella', logo_path: null, logo_url: null, colour: null },
      last: { from: 'note', name: null, body: 'buyer', kind: 'ended', at: '2026-12-20T04:00:00Z' } },
  ],
};
const chat = { id: 9, role: 'buyer', status: 'open', started_at: '', last_at: '', last_by: 'team', closed_at: null, closed_by: null, shared: false,
  store: { name: 'Westside Trucks', slug: 'westside', logo_path: null, colour: null, online: true, greeting: null, on: true },
  listing: { id: 501, title: '2019 Mazda CX-5', status: 'live', method: 'classified', price: 28990, cover_path: null, stock_ref: null },
  buyer: null, answered_by: null, lead: null, read: { buyer: 0, team: 0 }, reported: false, messages: [], last: 0 } as ChatDoc;

function open(id: string | null) {
  const asked: string[] = [];
  const params = new BehaviorSubject(convertToParamMap(id ? { id } : {}));
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { paramMap: params.value, queryParamMap: convertToParamMap({}) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, hasCookie: () => true, load: async () => null } },
      { provide: Api, useValue: { get: (path: string) => { asked.push(path); return of(path === '/api/chats' ? list : chat); }, post: () => of(chat) } }],
  });
  const fixture = TestBed.createComponent(ChatsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (t: string) => el.querySelector(`[data-testid="${t}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, asked, settle, fixture };
}

describe('Chats', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists their chats with the last thing said and how many answers they haven\'t read', async () => {
    const { el, q, settle, fixture } = open(null);
    await settle();
    expect(el.querySelector('h1')!.textContent).toBe('Chats.');
    expect(q('chats-row-9')!.textContent).toContain('Westside Trucks');
    expect(q('chats-row-9')!.textContent).toContain('2019 Mazda CX-5');
    expect(q('chats-row-9')!.textContent).toContain('Sam: Come and see it Saturday?');
    expect(q('chats-unread-9')!.textContent).toContain('1 new');
    expect(q('chats-row-7')!.textContent).toContain('You ended the chat.');
    expect(q('chats-row-7')!.textContent).toContain(CHAT_WORDS.ended);
    expect(q('chats-row-9')!.getAttribute('href')).toBe('/account/chats/9');
    expect(el.querySelector('tb-chat-thread')).toBeNull();
    fixture.destroy();
  });

  it('opens one beside the list', async () => {
    const { el, asked, settle, fixture } = open('9');
    await settle();
    expect(el.querySelector('tb-chat-thread')).not.toBeNull();
    expect(asked).toContain('/api/chats/9');
    fixture.destroy();
  });

  it('says there are none yet, and how to start one', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]),
        { provide: Session, useValue: { me: signal(null), member: async () => true, hasCookie: () => true, load: async () => null } },
        { provide: Api, useValue: { get: () => of({ unread: 0, chats: [] }), post: () => of({}) } }],
    });
    const fixture = TestBed.createComponent(ChatsPage);
    fixture.detectChanges();
    for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); }
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="chats-none"]')!.textContent).toContain(CHAT_WORDS.none);
    fixture.destroy();
  });
});
