import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { CHAT_WORDS, DEALER_CHAT_PAGE, type ChatDoc, type ChatMessage } from '@/lib/chatWords';
import { Api } from '../core/api';
import { ChatThread, type ChatStore } from './chat-thread';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const store = { name: 'Westside Trucks', slug: 'westside', logo_path: null, logo_url: null, colour: '#2F5BFF', online: false, greeting: 'Hi! Ask us anything.', on: true };
const msg = (id: number, from: ChatMessage['from'], body: string, o: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id, from, name: from === 'team' ? 'Sam' : null, body, kind: 'text', at: '2026-12-25T04:00:00Z', mine: false, ...o });
const doc = (o: Partial<ChatDoc> = {}): ChatDoc => ({
  id: 9, role: 'buyer', status: 'open', started_at: '2026-12-25T04:00:00Z', last_at: '2026-12-25T04:00:00Z', last_by: 'buyer', closed_at: null, closed_by: null,
  shared: false, store, listing: { id: 501, title: '2019 Mazda CX-5', status: 'live', method: 'classified', price: 28990, cover_path: null, stock_ref: 'C5' },
  buyer: null, answered_by: null, lead: null, read: { buyer: 0, team: 0 }, reported: false, messages: [], last: 0, ...o,
});

interface Call { method: 'get' | 'post'; path: string; body?: Record<string, unknown>; params?: Record<string, string> }

function open(o: { side?: 'buyer' | 'team'; chatId?: number | null; lotId?: number | null; initial?: ChatDoc | null; store?: ChatStore | null;
  get?: (path: string, params?: Record<string, string>) => Observable<unknown>; post?: (path: string, body: Record<string, unknown>) => Observable<unknown>; canRestart?: boolean } = {}) {
  const calls: Call[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: fakeApi({
        get: (path: string, params?: Record<string, string>) => { calls.push({ method: 'get', path, params }); return o.get?.(path, params) ?? of(doc()); },
        post: (path: string, body: Record<string, unknown>) => { calls.push({ method: 'post', path, body }); return o.post?.(path, body) ?? of(doc()); },
      }) },
    ],
  });
  const fixture = TestBed.createComponent(ChatThread);
  fixture.componentRef.setInput('side', o.side ?? 'buyer');
  fixture.componentRef.setInput('chatId', o.chatId ?? null);
  fixture.componentRef.setInput('lotId', o.lotId ?? null);
  fixture.componentRef.setInput('initial', o.initial ?? null);
  fixture.componentRef.setInput('store', o.store ?? null);
  fixture.componentRef.setInput('canRestart', o.canRestart ?? false);
  let changed = 0;
  let restarted = 0;
  fixture.componentInstance.changed.subscribe(() => changed++);
  fixture.componentInstance.restart.subscribe(() => restarted++);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (text: string) => {
    const box = q('chat-input') as HTMLTextAreaElement;
    box.value = text;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return box;
  };
  return { fixture, el, q, calls, settle, type, changed: () => changed, restarted: () => restarted };
}

describe('ChatThread', () => {
  it('a message that reads like a known scam says so under it, in the chat itself (migration 186)', async () => {
    const t = open({ chatId: 9, initial: doc({ messages: [msg(1, 'buyer', 'Is it still for sale?', { mine: true }), msg(2, 'team', 'Yes! Upgrade your PayID first.', { warning: { id: 5, signs: ['payid'] } })], last: 2 }) });
    await t.settle();
    expect(t.q('chat-msg-2')!.querySelector('[data-testid="scam-warning"]')!.textContent).toContain('PayID is free');
    expect(t.q('chat-msg-1')!.querySelector('[data-testid="scam-warning"]')).toBeNull();
    expect(t.q('chat-log')!.contains(t.q('scam-warning'))).toBe(true);
  });

  beforeEach(() => Object.defineProperty(document, 'hidden', { configurable: true, value: false }));
  afterEach(() => { vi.useRealTimers(); TestBed.resetTestingModule(); });

  it('lets a buyer write the first message about a listing, which starts the chat, then asks only for what\'s new', async () => {
    const started = doc({ messages: [msg(31, 'buyer', 'Is it still available?', { mine: true })], last: 31 });
    const { q, el, calls, settle, type, changed } = open({ lotId: 501, store: { name: 'Westside Trucks', online: false, greeting: 'Hi! Ask us anything.' },
      post: (path) => (path === '/api/chats' ? of(started) : of(doc())),
      get: () => of(doc({ messages: [msg(32, 'team', 'Yes it is. Come and see it Saturday?')], last: 32, read: { buyer: 31, team: 31 } })) });
    expect(el.textContent).toContain('Chat with Westside Trucks');
    expect(q('chat-online')!.textContent).toContain(CHAT_WORDS.offline);
    expect(q('chat-greeting')!.textContent).toContain('Hi! Ask us anything.');
    expect(q('chat-away')!.textContent).toBe(CHAT_WORDS.away);
    expect(el.textContent).toContain('People from Westside Trucks answer here, never a bot.');
    // Shift+Enter is a new line; Enter sends
    const box = type('Is it still available?');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    await settle();
    expect(calls.filter((c) => c.method === 'post').length).toBe(0);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(calls.find((c) => c.method === 'post')).toEqual({ method: 'post', path: '/api/chats', body: { lotId: 501, body: 'Is it still available?' } });
    expect(q('chat-msg-31')!.textContent).toContain(CHAT_WORDS.you);
    expect((q('chat-input') as HTMLTextAreaElement).value).toBe('');
    expect(changed()).toBe(1);
  });

  it('asks every 3 seconds for only what\'s new while it\'s open, and shows the answer under its writer\'s name', async () => {
    vi.useFakeTimers();
    let n = 0;
    const { q, calls, fixture } = open({ chatId: 9, initial: doc({ messages: [msg(31, 'buyer', 'Is it still available?', { mine: true })], last: 31 }),
      get: () => of(n++ === 0 ? doc({ messages: [msg(32, 'team', 'Yes it is. Come and see it Saturday?')], last: 32, read: { buyer: 31, team: 31 } }) : doc({ last: 32, read: { buyer: 32, team: 31 } })) });
    expect(calls.length).toBe(0);
    await vi.advanceTimersByTimeAsync(3100);
    fixture.detectChanges();
    expect(calls).toEqual([{ method: 'get', path: '/api/chats/9', params: { after: '31' } }]);
    expect(q('chat-msg-32')!.textContent).toContain('Sam at Westside Trucks');
    expect(q('chat-seen')!.textContent).toBe(CHAT_WORDS.seen);
    await vi.advanceTimersByTimeAsync(3100);
    expect(calls.at(-1)).toEqual({ method: 'get', path: '/api/chats/9', params: { after: '32' } });
    fixture.destroy();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.length).toBe(2);
  });

  it('says a message is too long before sending it, and the database\'s refusal in its words', async () => {
    const { q, calls, settle, type } = open({ initial: doc({ messages: [msg(31, 'buyer', 'Hi', { mine: true })], last: 31, read: { buyer: 31, team: 31 } }), chatId: 9,
      post: () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'Slow down a little: wait a minute, then send it again.' } })) });
    expect(q('chat-seen')!.textContent).toBe(CHAT_WORDS.seen);
    type('x'.repeat(1001));
    expect(q('chat-count')!.textContent).toContain('1001 / 1,000');
    (q('chat-send') as HTMLButtonElement).click();
    await settle();
    expect(q('chat-error')!.textContent).toBe('A message is up to 1,000 characters.');
    expect(calls.filter((c) => c.method === 'post').length).toBe(0);
    type('Thanks');
    (q('chat-send') as HTMLButtonElement).click();
    await settle();
    expect(calls.find((c) => c.method === 'post')).toEqual({ method: 'post', path: '/api/chats/9', body: { op: 'send', body: 'Thanks', after: 31 } });
    expect(q('chat-error')!.textContent).toBe('Slow down a little: wait a minute, then send it again.');
  });

  it('asks on the page before the buyer shares their details, ends it or reports it', async () => {
    const posts: Record<string, unknown>[] = [];
    const { q, el, settle } = open({ chatId: 9, initial: doc({ messages: [msg(31, 'buyer', 'Hi', { mine: true })], last: 31 }),
      post: (_p, body) => {
        posts.push(body);
        if (body['op'] === 'share') return of(doc({ shared: true, messages: [msg(32, 'note', 'Mobile: 0412 345 678\nEmail: cal@example.com', { kind: 'shared', mine: true })], last: 32 }));
        if (body['op'] === 'report') return of(doc({ shared: true, reported: true, last: 32 }));
        return of(doc({ status: 'closed', closed_by: 'buyer', shared: true, reported: true, messages: [msg(33, 'note', 'buyer', { kind: 'ended', mine: true })], last: 33 }));
      } });
    q('chat-share')!.click();
    await settle();
    expect(q('chat-ask-share')!.textContent).toContain('Share your mobile and email with Westside Trucks?');
    expect(posts.length).toBe(0);
    q('chat-share-yes')!.click();
    await settle();
    expect(posts[0]).toEqual({ op: 'share', after: 31 });
    expect(q('chat-note-shared')!.textContent).toContain('Mobile: 0412 345 678');
    expect(q('chat-shared')!.textContent).toBe(CHAT_WORDS.shared);
    q('chat-report')!.click();
    await settle();
    expect((q('chat-report-send') as HTMLButtonElement).disabled).toBe(true);
    (q('chat-reason-scam') as HTMLInputElement).click();
    const note = q('chat-report-note') as HTMLTextAreaElement;
    note.value = 'Asked for a gift card.';
    note.dispatchEvent(new Event('input'));
    await settle();
    q('chat-report-send')!.click();
    await settle();
    expect(posts[1]).toEqual({ op: 'report', after: 32, reason: 'scam', note: 'Asked for a gift card.' });
    expect(q('chat-reported')!.textContent).toBe(CHAT_WORDS.reported);
    q('chat-end')!.click();
    await settle();
    expect(q('chat-ask-end')!.textContent).toContain(CHAT_WORDS.endAsk);
    q('chat-end-yes')!.click();
    await settle();
    expect(posts[2]).toEqual({ op: 'close', after: 32 });
    expect(q('chat-note-ended')!.textContent).toBe('You ended the chat.');
    expect(q('chat-input')).toBeNull();
    expect(el.textContent).not.toContain(CHAT_WORDS.newChat);
  });

  it('offers a new chat once it has ended, when the listing\'s still live', async () => {
    const { q, settle, restarted } = open({ chatId: 9, canRestart: true, initial: doc({ status: 'closed', closed_by: 'team', messages: [msg(40, 'note', 'team', { kind: 'ended' })], last: 40 }) });
    expect(q('chat-note-ended')!.textContent).toBe('Westside Trucks ended the chat.');
    q('chat-new')!.click();
    await settle();
    expect(restarted()).toBe(1);
  });

  it('shows the team the buyer by first name and lets them answer, end it or stop the member chatting with them', async () => {
    const team = doc({ role: 'team', lead: 77, answered_by: 'Sam Smith', buyer: { first_name: 'Cal', member: 'cal88', here: true, blocked: false, forgotten: false },
      messages: [msg(31, 'buyer', 'Is it still available?'), msg(32, 'team', 'Yes it is.', { mine: true, name: 'Sam' })], last: 32, read: { buyer: 32, team: 31 } });
    const posts: [string, Record<string, unknown>][] = [];
    const { q, el, settle } = open({ side: 'team', chatId: 9, get: () => of(team),
      post: (path, body) => { posts.push([path, body]); return of({ ...team, buyer: { ...team.buyer!, blocked: true }, status: 'closed', closed_by: 'team' } as ChatDoc); } });
    await settle();
    expect(q('chat-buyer')!.textContent).toBe('Cal');
    expect(el.textContent).toContain('Member name: cal88');
    expect(q('chat-here')!.textContent).toContain(DEALER_CHAT_PAGE.here);
    expect(q('chat-inbox')!.getAttribute('href')).toContain('/dealer/inbox?lead=77');
    expect(q('chat-answered')!.textContent).toBe('Answered by Sam Smith');
    expect(q('chat-msg-31')!.textContent).toContain('Cal');
    expect(q('chat-msg-32')!.textContent).toContain('Sam');
    expect(q('chat-seen')!.textContent).toBe(CHAT_WORDS.seen);
    expect(q('chat-greeting')).toBeNull();
    q('chat-block')!.click();
    await settle();
    expect(q('chat-ask-block')!.textContent).toContain(DEALER_CHAT_PAGE.blockAsk);
    const why = q('chat-block-why') as HTMLTextAreaElement;
    why.value = 'Kept asking for gift cards.';
    why.dispatchEvent(new Event('input'));
    await settle();
    q('chat-block-yes')!.click();
    await settle();
    expect(posts[0]).toEqual(['/api/dealer/chats', { op: 'block', id: 9, block: true, why: 'Kept asking for gift cards.' }]);
    expect(q('chat-blocked')!.textContent).toBe(DEALER_CHAT_PAGE.blocked);
    expect(q('chat-unblock')).not.toBeNull();
  });

  it('says when the chat couldn\'t be read, and tries again', async () => {
    let fail = true;
    const { q, settle } = open({ side: 'team', chatId: 12, get: () => (fail ? throwError(() => new HttpErrorResponse({ status: 404, error: { error: "We couldn't find that chat." } })) : of(doc({ id: 12, role: 'team' }))) });
    await settle();
    expect(q('chat-failed')!.textContent).toContain("We couldn't find that chat.");
    fail = false;
    (q('chat-failed')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(q('chat-failed')).toBeNull();
    expect(q('chat-log')).not.toBeNull();
  });
});
