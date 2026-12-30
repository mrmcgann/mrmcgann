import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { DEALER_CHAT_PAGE, type DealerChats } from '@/lib/chatWords';
import { Api } from '../../core/api';
import { DealerChatPage } from './chat';
import { fakeApi } from '../../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const page = (o: Partial<DealerChats> = {}): DealerChats => ({
  store: { id: 4, name: 'Westside Trucks', slug: 'westside' },
  settings: { on: true, greeting: 'Hi! Ask us anything.', live: true },
  manage: true, me: { available: false }, online: ['Sam Smith'],
  counts: { waiting: 1, open: 2, closed: 5 },
  chats: [
    { id: 9, status: 'open', title: '2019 Mazda CX-5', lot: 501, started_at: '2026-12-25T03:00:00Z', last_at: '2026-12-25T04:00:00Z', last_by: 'buyer', closed_by: null,
      buyer: { first_name: 'Cal', member: 'cal88', forgotten: false }, last: { from: 'buyer', name: null, body: 'Is it still available?', kind: 'text', at: '2026-12-25T04:00:00Z' },
      unread: 1, here: true, answered_by: null },
  ],
  blocked: [{ chat: 3, first_name: 'Rex', member: null, at: '2026-12-20T00:00:00Z', why: 'Kept asking for gift cards.' }],
  ...o,
});

function open(o: { query?: Record<string, string>; data?: DealerChats } = {}) {
  const gets: [string, Record<string, string> | undefined][] = [];
  const posts: [string, Record<string, unknown>][] = [];
  const query = new BehaviorSubject(convertToParamMap(o.query ?? {}));
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: query, snapshot: { queryParamMap: query.value, paramMap: convertToParamMap({}) } } },
      { provide: Api, useValue: fakeApi({
        get: (path: string, params?: Record<string, string>) => { gets.push([path, params]); return of(o.data ?? page()); },
        post: (path: string, body: Record<string, unknown>) => { posts.push([path, body]); return of(path === '/api/dealer/chat-settings' ? { on: body['on'], greeting: body['greeting'] } : { available: body['available'] }); },
      }) }],
  });
  const fixture = TestBed.createComponent(DealerChatPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (t: string) => el.querySelector(`[data-testid="${t}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, gets, posts, settle, fixture, query };
}

describe('Live chat (dealer dashboard)', () => {
  beforeEach(() => { try { localStorage.removeItem('tb-chat-answering'); } catch { /* none */ } });
  afterEach(() => TestBed.resetTestingModule());

  it('shows the chats waiting on an answer, who\'s online, and the members stopped', async () => {
    const { el, q, gets, settle, fixture } = open();
    await settle();
    expect(gets[0]).toEqual(['/api/dealer/chats', { show: 'waiting' }]);
    expect(q('dchat-online')!.textContent).toBe('Online now: Sam Smith.');
    expect(q('dchat-tab-waiting')!.textContent).toContain('1');
    expect(q('dchat-row-9')!.textContent).toContain('Cal');
    expect(q('dchat-row-9')!.textContent).toContain('Cal: Is it still available?');
    expect(q('dchat-row-9')!.getAttribute('href')).toContain('c=9');
    expect(q('dchat-blocked')!.textContent).toContain('Kept asking for gift cards.');
    expect(q('dchat-pick')!.textContent).toBe(DEALER_CHAT_PAGE.pick);
    expect(el.querySelector('tb-chat-thread')).toBeNull();
    fixture.destroy();
  });

  it('says they\'re answering every 30 seconds while the switch is on, and not once they leave', async () => {
    const { q, posts, settle, fixture } = open();
    await settle();
    const box = q('dchat-available') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(posts[0]).toEqual(['/api/dealer/chats', { op: 'here', available: true }]);
    expect(localStorage.getItem('tb-chat-answering')).toBe('1');
    fixture.destroy();
    expect(posts.at(-1)).toEqual(['/api/dealer/chats', { op: 'here', available: false }]);
  });

  it('opens a chat beside the list, and lets the owner turn live chat on with a greeting', async () => {
    const { el, q, posts, settle, fixture } = open({ query: { c: '9' } });
    await settle();
    expect(el.querySelector('tb-chat-thread')).not.toBeNull();
    const greeting = q('dchat-greeting') as HTMLInputElement;
    greeting.value = '  Hi!   Ask us   anything. ';
    greeting.dispatchEvent(new Event('input'));
    q('dchat-save')!.click();
    await settle();
    expect(posts.find(([p]) => p === '/api/dealer/chat-settings')).toEqual(['/api/dealer/chat-settings', { on: true, greeting: 'Hi! Ask us anything.' }]);
    expect(q('dchat-said')!.textContent).toBe(DEALER_CHAT_PAGE.saved);
    fixture.destroy();
  });

  it('tells someone on the team who can\'t change it that it\'s off, without the settings', async () => {
    const { q, settle, fixture } = open({ data: page({ manage: false, settings: { on: false, greeting: null, live: true }, online: [], blocked: [] }) });
    await settle();
    expect(q('dchat-off')!.textContent).toBe(DEALER_CHAT_PAGE.offTeam);
    expect(q('dchat-online')!.textContent).toBe(DEALER_CHAT_PAGE.nobody);
    expect(q('dchat-settings')).toBeNull();
    fixture.destroy();
  });
});
