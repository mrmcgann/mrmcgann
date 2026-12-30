import { afterEach, describe, expect, it } from 'vitest';
import { DeferBlockState, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CHAT_WHY, CHAT_WORDS, type ChatOpen } from '@/lib/chatWords';
import type { StoreCard } from '@/lib/stores';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { ChatCard } from './chat-card';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const store = { slug: 'westside', name: 'Westside Trucks', logo_path: null, colour: '#2F5BFF', licence: null, chat: { greeting: 'Hi! Ask us anything.', online: true } } as StoreCard;
const chatStore = { name: 'Westside Trucks', slug: 'westside', logo_path: null, logo_url: null, colour: '#2F5BFF', online: true, greeting: 'Hi! Ask us anything.', on: true };

function open(o: { signedIn?: boolean | null; user?: boolean; state?: ChatOpen } = {}) {
  const asked: string[] = [];
  const went: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Session, useValue: { signedIn: signal(o.signedIn === undefined ? true : o.signedIn), load: () => Promise.resolve(o.user === false ? { user: null } : { user: { id: 'u1' } }) } },
      { provide: Api, useValue: fakeApi({ get: (path: string) => { asked.push(path); return of(o.state ?? { can: true, why: null, store: chatStore, chat: null }); }, post: () => of({}) }) },
    ],
  });
  const router = TestBed.inject(Router);
  router.navigate = ((cmd: unknown, extras: unknown) => { went.push([cmd, extras]); return Promise.resolve(true); }) as Router['navigate'];
  const fixture = TestBed.createComponent(ChatCard);
  fixture.componentRef.setInput('lotId', 501);
  fixture.componentRef.setInput('store', store);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, asked, went, settle, fixture };
}

describe('ChatCard', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows whether anyone\'s answering, and opens the chat in place for a member', async () => {
    const { el, q, asked, settle, fixture } = open();
    expect(q('lot-chat-open')!.textContent).toBe('Chat with Westside Trucks');
    expect(q('lot-chat-online')!.textContent).toContain(CHAT_WORDS.online);
    expect(el.textContent).toContain('People from Westside Trucks answer here, never a bot.');
    q('lot-chat-open')!.click();
    await settle();
    expect(asked).toEqual(['/api/chats/lot/501']);
    expect(q('lot-chat-open')).toBeNull();
    // the chat's code loads only now, then the chat shows in place
    const [defer] = await fixture.getDeferBlocks();
    await defer.render(DeferBlockState.Complete);
    fixture.detectChanges();
    expect(el.querySelector('tb-chat-thread')).not.toBeNull();
    expect(el.querySelector('[data-testid="chat-greeting"]')!.textContent).toContain('Hi! Ask us anything.');
  });

  it('sends someone logged out to log in first, and back to the listing after', async () => {
    const { q } = open({ signedIn: false });
    expect(q('lot-chat-login')!.getAttribute('href')).toBe('/signin?next=%2Flot%2F501');
  });

  it('says why a member can\'t chat with the business', async () => {
    const { q, settle } = open({ state: { can: false, why: 'blocked', store: chatStore, chat: null } });
    q('lot-chat-open')!.click();
    await settle();
    expect(q('lot-chat-why')!.textContent).toBe(CHAT_WHY.blocked);
  });

  it('goes to log in when the pass has run out by the time they ask', async () => {
    const { q, went, asked, settle } = open({ user: false });
    q('lot-chat-open')!.click();
    await settle();
    expect(asked).toEqual([]);
    expect(went[0]).toEqual([['/signin'], { queryParams: { next: '/lot/501' } }]);
  });
});
