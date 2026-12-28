import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { INBOX_PAGE, type InboxLead, type InboxList, type LeadView } from '@/lib/dealerWords';
import { Api } from '../../core/api';
import { DealerInboxPage } from './inbox';

const wait = () => new Promise((r) => setTimeout(r, 0));
const bea: InboxLead = {
  id: 12, lot: 501, title: '2018 Bloomfield Statesman', stock_ref: 'F1', first_name: 'Bea', handle: 'beab', email: 'bea@example.com',
  preview: 'Is the float still for sale? Could I see it Saturday?', status: 'new', read: false, noted: false, deleted: false, at: '2026-12-20T03:00:00Z',
};
const cal: InboxLead = { ...bea, id: 11, first_name: 'Cal', handle: null, email: 'cal@example.com', preview: 'Does it have a spare?', status: 'contacted', read: true, at: '2026-12-19T03:00:00Z' };
const page = (o: Partial<InboxList> = {}): InboxList => ({ counts: { all: 2, new: 1, contacted: 1, sold: 0, lost: 0 }, questions: 1, leads: [bea, cal], more: false, ...o });
const view = (o: Partial<LeadView> = {}): LeadView => ({
  ...bea, read: true, message: 'Is the float still for sale?\nCould I see it Saturday?', note: null, read_at: '2026-12-20T03:05:00Z', contacted_at: null, status_at: null,
  listing: { id: 501, title: '2018 Bloomfield Statesman', status: 'live', method: 'classified', price: 15000, stock_ref: 'F1', cover_url: 'https://media.example/lot-photos/f.jpg' },
  others: [{ id: 9, title: '2017 Bloomfield Classic', status: 'sold', at: '2026-12-01T00:00:00Z' }], ...o,
});

function open(gets: Record<string, (params?: Record<string, string>) => Observable<unknown>>, posts: Record<string, (body: Record<string, unknown>) => Observable<unknown>> = {}) {
  const asked: string[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: Api,
        useValue: {
          get: (path: string, params?: Record<string, string>) => {
            asked.push(`${path}${params && Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`);
            return (gets[path] ?? gets['*'])(params);
          },
          post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return posts[path]?.(body) ?? of({}); },
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(DealerInboxPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const go = async (queryParams: Record<string, unknown>) => { await TestBed.inject(Router).navigate([], { queryParams }); await settle(); };
  return { fixture, el, q, asked, sent, settle, go };
}

describe('leads inbox', () => {
  it('lists the emails newest first, with where each is up to, and finds them', async () => {
    const { q, el, asked, settle } = open({ '/api/dealer/inbox': (p) => of(p?.['q'] === 'nothing' ? page({ leads: [] }) : page()) });
    await settle();
    expect(asked[0]).toBe('/api/dealer/inbox');
    const row = q('inbox-row-12')!;
    expect(row.classList).toContain('unread');
    expect(row.textContent).toContain('Bea (beab)');
    expect(row.textContent).toContain('Stock number F1');
    expect(row.querySelector('.ib-pill')!.textContent).toBe('New');
    expect(q('inbox-row-11')!.querySelector('.ib-pill')!.textContent).toBe('Contacted');
    expect(q('inbox-tab-emails')!.textContent).toContain('1');
    expect(q('inbox-tab-questions')!.textContent).toContain('1');
    expect(q('inbox-step-all')!.textContent).toContain('2');
    expect(q('inbox-pick')!.textContent).toContain(INBOX_PAGE.pick);
    // where it's up to, then a search
    q('inbox-step-contacted')!.click();
    await settle();
    expect(asked.at(-1)).toBe('/api/dealer/inbox?status=contacted');
    expect(q('inbox-step-contacted')!.getAttribute('aria-pressed')).toBe('true');
    q('inbox-step-all')!.click();
    const find = q('inbox-find') as HTMLInputElement;
    find.value = 'nothing';
    find.dispatchEvent(new Event('input'));
    (el.querySelector('form.ib-find') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle();
    expect(asked.at(-1)).toBe('/api/dealer/inbox?q=nothing');
    expect(q('inbox-none')!.textContent).toBe(INBOX_PAGE.noneFound);
    q('inbox-find-clear')!.click();
    await settle();
    expect(asked.at(-1)).toBe('/api/dealer/inbox');
  });

  it('opens one beside the list: reply by email, where it is up to, a private note', async () => {
    const { q, el, sent, settle, go } = open(
      { '/api/dealer/inbox': () => of(page()), '/api/dealer/inbox/12': () => of(view()) },
      { '/api/dealer/inbox/12': (b) => of(view({ status: (b['status'] as LeadView['status']) ?? 'new', note: (b['note'] as string) || null, noted: !!b['note'] })) },
    );
    await settle();
    await go({ lead: 12 });
    expect(q('inbox-lead-12')).not.toBeNull();
    expect(q('inbox-message')!.textContent).toBe('Is the float still for sale?\nCould I see it Saturday?');
    expect(q('inbox-email')!.textContent).toBe('bea@example.com');
    expect(q('inbox-listing')!.textContent).toContain('Stock number F1 · $15,000');
    expect(q('inbox-listing')!.getAttribute('href')).toBe('/lot/501');
    const reply = q('inbox-reply')!.getAttribute('href')!;
    expect(reply.startsWith('mailto:bea@example.com?subject=Your%20enquiry%20about%20the%202018%20Bloomfield%20Statesman&body=')).toBe(true);
    expect(decodeURIComponent(reply.split('&body=')[1])).toContain('> Is the float still for sale?\r\n> Could I see it Saturday?');
    expect(q('inbox-others')!.textContent).toContain('2017 Bloomfield Classic');
    // read now, in the list too
    expect(q('inbox-row-12')!.classList).not.toContain('unread');
    // where it's up to: saved, said, and the list and its counts follow
    q('lead-step-sold')!.click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/dealer/inbox/12', body: { status: 'sold' } });
    expect(q('lead-said')!.textContent).toBe('Marked sold.');
    expect(q('lead-step-sold')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('inbox-row-12')!.querySelector('.ib-pill')!.textContent).toBe('Sold');
    expect(q('inbox-step-new')!.textContent).toContain('0');
    expect(q('inbox-step-sold')!.textContent).toContain('1');
    // a private note
    expect(q('lead-note-save')!.hasAttribute('disabled')).toBe(true);
    const note = q('lead-note') as HTMLTextAreaElement;
    note.value = 'Rang back: Saturday 10am';
    note.dispatchEvent(new Event('input'));
    await settle();
    (el.querySelector('form.ib-note') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle();
    expect(sent[1]).toEqual({ path: '/api/dealer/inbox/12', body: { note: 'Rang back: Saturday 10am' } });
    expect(q('lead-said')!.textContent).toBe(INBOX_PAGE.noteSaved);
    // back to the list
    await go({ lead: null });
    expect(q('inbox-pick')).not.toBeNull();
  });

  it('a member who deleted their account, and an email that is no longer there', async () => {
    const gone = view({ id: 11, deleted: true, first_name: null, handle: null, email: null, message: '', others: [] });
    const { q, settle, go } = open({
      '/api/dealer/inbox': () => of(page()),
      '/api/dealer/inbox/11': () => of(gone),
      '/api/dealer/inbox/40': () => throwError(() => new HttpErrorResponse({ status: 404, error: { error: "That email isn't in your inbox any more." } })),
    });
    await settle();
    await go({ lead: 11 });
    expect(q('inbox-deleted')!.textContent).toBe(INBOX_PAGE.deleted);
    expect(q('inbox-reply')).toBeNull();
    expect(q('inbox-lead-11')!.textContent).toContain(INBOX_PAGE.deletedName);
    await go({ lead: 40 });
    expect(q('inbox-lead-failed')!.textContent).toBe("That email isn't in your inbox any more.");
  });

  it('shows the questions on the listings, to answer there', async () => {
    const { q, asked, go } = open({
      '/api/dealer/inbox': () => of(page()),
      '/api/dealer/questions': () => of({ questions: [{ id: 'q1', lot_id: 501, title: '2018 Bloomfield Statesman', question: 'Have the bearings been done?', answer: null, status: 'open', at: '2026-12-20T01:00:00Z', answered_at: null }] }),
      '*': () => of({ new: 1, questions: 1 }),
    });
    await go({ tab: 'questions' });
    expect(asked).toContain('/api/dealer/questions');
    expect(q('inbox-tab-questions')!.getAttribute('aria-current')).toBe('page');
    expect(q('question-q1')!.textContent).toContain('Have the bearings been done?');
    expect(q('inbox-list')).toBeNull();
  });

  it('shows what each email is about: a viewing request and a trade-in, found by kind', async () => {
    const viewing: InboxLead = { ...bea, id: 21, preview: '', kind: 'viewing', viewing_at: '2027-01-02T00:30:00Z', viewing_state: 'QLD', trade_in: null };
    const trade: InboxLead = { ...cal, id: 22, preview: 'Happy to bring it in.', kind: 'trade_in', trade_in: { year: 2015, make: 'Toyota', model: 'Corolla', km: 120500, rego: 'ABC 123' } };
    const { q, asked, go, settle } = open({
      '/api/dealer/inbox': (p) => of(page({ leads: p?.['kind'] === 'viewing' ? [viewing] : [viewing, trade], kinds: { general: 1, viewing: 1, trade_in: 1, finance: 0, chat: 0 } })),
      '/api/dealer/inbox/21': () => of(view({ ...viewing, read: true, message: '', phone: '0491 570 079', replied_at: '2026-12-20T03:00:01Z',
        others: [{ id: 22, title: '2018 Bloomfield Statesman', status: 'new', kind: 'trade_in', at: '2026-12-20T02:00:00Z' }] })),
      '/api/dealer/inbox/22': () => of(view({ ...trade, read: true, message: 'Happy to bring it in.', others: [] })),
      '*': () => of({ new: 1, questions: 0 }),
    });
    await settle();
    expect(q('inbox-tag-21')!.textContent).toBe('Viewing');
    expect(q('inbox-row-21')!.querySelector('.ib-preview')!.textContent).toBe('Saturday 2 January at 10:30 am (Brisbane time)');
    expect(q('inbox-row-22')!.querySelector('.ib-preview')!.textContent).toBe('2015 Toyota Corolla · Happy to bring it in.');
    const kind = q('inbox-kind') as HTMLSelectElement;
    expect([...kind.options].map((o) => o.textContent)).toEqual(['Everything', 'Emails (1)', 'Viewing requests (1)', 'Trade-ins (1)', 'Finance enquiries (0)', 'Live chats (0)']);
    kind.value = 'viewing';
    kind.dispatchEvent(new Event('change'));
    await settle();
    expect(asked.at(-1)).toBe('/api/dealer/inbox?kind=viewing');
    // the viewing request: when, that it isn't booked yet, their mobile, and that the business's reply went
    await go({ lead: 21 });
    expect(q('inbox-viewing')!.textContent).toContain('Asked to see it on Saturday 2 January at 10:30 am (Brisbane time).');
    expect(q('inbox-viewing')!.textContent).toContain(INBOX_PAGE.viewingHint);
    expect(q('inbox-message')).toBeNull();
    expect(q('inbox-phone')!.querySelector('a')!.getAttribute('href')).toBe('tel:+61491570079');
    expect(q('inbox-replied')!.textContent).toBe(INBOX_PAGE.replied);
    expect(q('inbox-others')!.textContent).toContain('Trade-in · New');
    expect(decodeURIComponent(q('inbox-reply')!.getAttribute('href')!)).toContain('> Asked to see it on Saturday 2 January at 10:30 am (Brisbane time).');
    // the trade-in: what it is, a line each
    await go({ lead: 22 });
    expect(q('inbox-trade')!.textContent).toContain(INBOX_PAGE.tradeHead);
    expect([...q('inbox-trade')!.querySelectorAll('span')].slice(1).map((s) => s.textContent)).toEqual(['2015 Toyota Corolla', 'Kilometres: 120,500', 'Rego: ABC 123']);
    expect(q('inbox-message')!.textContent).toBe('Happy to bring it in.');
    expect(q('inbox-phone')).toBeNull();
  });

  it('shows the finance offer a buyer asked about, as it was then (migration 163)', async () => {
    const asked: InboxLead = { ...bea, id: 41, preview: '', kind: 'finance', offer: 'Low-rate finance on late models (7.99% p.a. over 5 years, Saltbush Motor Finance)' };
    const { q, go, settle } = open({
      '/api/dealer/inbox': () => of(page({ leads: [asked], kinds: { general: 0, viewing: 0, trade_in: 0, finance: 1, chat: 0 } })),
      '/api/dealer/inbox/41': () => of(view({ ...asked, read: true, message: '', others: [] })),
      '*': () => of({ new: 1, questions: 0, chats: 0 }),
    });
    await settle();
    expect(q('inbox-tag-41')!.textContent).toBe('Finance');
    expect(q('inbox-list')!.textContent).toContain(asked.offer);
    await go({ lead: 41 });
    expect(q('inbox-finance')!.textContent).toBe(INBOX_PAGE.financeHead + asked.offer);
    expect(q('inbox-reply')).not.toBeNull();
  });

  it('opens a live chat from its lead, with no reply by email until the buyer shares their details', async () => {
    const chat: InboxLead = { ...bea, id: 31, email: null, preview: 'Is it still available?', kind: 'chat', chat: 9 };
    const { q, go, settle } = open({
      '/api/dealer/inbox': () => of(page({ leads: [chat], kinds: { general: 0, viewing: 0, trade_in: 0, finance: 0, chat: 1 } })),
      '/api/dealer/inbox/31': () => of(view({ ...chat, read: true, message: 'Is it still available?', others: [] })),
      '*': () => of({ new: 1, questions: 0, chats: 1 }),
    });
    await settle();
    expect(q('inbox-tag-31')!.textContent).toBe('Live chat');
    await go({ lead: 31 });
    expect(q('inbox-chat')!.getAttribute('href')).toBe('/dealer/chat?c=9');
    expect(q('inbox-chat')!.textContent).toBe(INBOX_PAGE.openChat);
    expect(q('inbox-reply')).toBeNull();
  });

  it('says so when the inbox does not load', async () => {
    const { q, settle } = open({ '/api/dealer/inbox': () => throwError(() => new HttpErrorResponse({ status: 500 })) });
    await settle();
    expect(q('inbox-failed')!.textContent).toContain(INBOX_PAGE.failed);
  });
});
