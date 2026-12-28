import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import type { Background, SellerBackground } from '@/lib/background';
import { Api } from '../core/api';
import { BackgroundCheck } from './background-check';
import { SellerBackgroundBox } from './seller-background';

const wait = () => new Promise((r) => setTimeout(r, 0));
/** A finished check (lot_background(), migration 157): clear, with money owing checked on the same day. */
const done = (o: Partial<Background> = {}): Background => ({ state: 'done', at: '2026-12-28T00:10:00Z', owing_at: '2026-12-28T00:10:00Z', vin_end: '123456', stolen: false, written_off: 'none',
  registered: 'registered', rego_state: 'QLD', rego_until: '2027-03-14', owing: false, owing_waiting: false, ...o });

function show(check: Background, o: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(BackgroundCheck);
  f.componentRef.setInput('check', check);
  for (const [k, v] of Object.entries(o)) f.componentRef.setInput(k, v);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
}

describe("A vehicle's background check (migration 157)", () => {
  it('says each of the four things the records say, when they were read, and which one they\'re for', () => {
    const q = show(done());
    expect(q('background-stolen')!.textContent).toContain('Not recorded as stolen');
    expect(q('background-stolen')!.dataset['look']).toBe('ok');
    expect(q('background-written')!.textContent).toContain('Not recorded as written off');
    expect(q('background-registered')!.textContent).toContain('Registered in Queensland until 14 March 2027');
    expect(q('background-owing')!.textContent).toContain('No money owing recorded');
    expect([...q('background-foot')!.children].map((x) => x.textContent)).toEqual([
      'Read from the national vehicle and police records, and from the PPSR for money owing, on 28 December 2026.',
      "It's for the one with a VIN ending in 123456, so make sure that's what's on it.",
      "Records can be late or wrong, and this isn't an inspection. Search the PPSR yourself just before you pay.",
    ]);
    expect(q('background-ppsr')!.getAttribute('href')).toBe('https://www.ppsr.gov.au');
    expect(q('background-ppsr')!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(q('background-about')!.getAttribute('href')).toBe('/help#h-scams');
  });

  it('marks what a buyer should ask about, and what to walk away from, with what it means', () => {
    let q = show(done({ written_off: 'repairable', written_state: 'VIC', written_on: '2021-03-04', owing: null, owing_at: null }));
    expect(q('background-written')!.dataset['look']).toBe('note');
    expect(q('background-written')!.textContent).toContain('Recorded as a repairable write-off (Victoria, March 2021)');
    expect(q('background-owing')!.dataset['look']).toBe('none');
    expect(q('background-owing')!.textContent).toContain('Not checked');
    expect(q('background-foot')!.children[0].textContent).toBe('Read from the national vehicle and police records on 28 December 2026.');
    TestBed.resetTestingModule();
    q = show(done({ stolen: true }));
    expect(q('background-stolen')!.dataset['look']).toBe('bad');
    expect(q('background-stolen')!.textContent).toContain("Don't buy it.");
  });

  it('recorded as stolen: one thing to do, and nothing about buying it', () => {
    const q = show(done({ stolen: true, written_off: 'repairable', registered: 'unregistered', owing: null, owing_at: null }));
    expect(q('background-written')!.textContent!.trim()).toMatch(/Recorded as a repairable write-off$/);
    expect(q('background-registered')!.textContent!.trim()).toMatch(/Not registered$/);
    expect(q('background-owing')!.textContent!.trim()).toMatch(/Not checked$/);
    expect(q('background-foot')!.textContent).toContain('Records can be late or wrong');
    expect(q('background-foot')!.textContent).not.toContain('before you pay');
  });

  it('says why there isn\'t one, and still to search the PPSR', () => {
    const why = (b: Background) => { TestBed.resetTestingModule(); const q = show(b); return [q('background-why')!.textContent, q('background-rows'), q('background-foot')?.textContent ?? null, !!q('background-ppsr')]; };
    expect(why({ state: 'none', need: 'plate' })).toEqual(["There's no background check, because the seller hasn't given its number plate.", null, 'Search the PPSR yourself just before you pay.', true]);
    expect(why({ state: 'none', need: 'vin' })[0]).toBe("There's no background check, because the seller hasn't given its VIN.");
    expect(why({ state: 'unmatched' })[0]).toBe("We couldn't match it to the national records, so there's no background check. Ask the seller for its VIN.");
    expect(why({ state: 'failed' })[0]).toBe("We couldn't check this one.");
    expect(why({ state: 'waiting' })).toEqual(["We're checking it now. Have another look in a few minutes.", null, null, false]);
  });

  it('on a purchase, where searching the PPSR is said above it, only says what a check is', () => {
    const q = show(done(), { sale: true });
    expect(q('background-foot')!.children[2].textContent).toBe("Records can be late or wrong, and this isn't an inspection.");
  });
});

/** seller_background(): the same, with its seller's side. */
const mine = (o: Partial<SellerBackground> = {}): SellerBackground => ({ ...done(), plate: 'ABC12D', plate_state: 'QLD', vin: null, is: null, holders: null, says_registered: true, can_edit: true,
  owing_price: null, checking: false, again_left: 3, again_at: null, open: true, ...o });

function box(view: SellerBackground, post: () => Observable<unknown> = () => of(mine({ checking: true, again_left: 2 }))) {
  const sent: unknown[] = [];
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { post: (path: string, body: unknown) => { sent.push([path, body]); return post(); } } }] });
  const f = TestBed.createComponent(SellerBackgroundBox);
  f.componentRef.setInput('lotId', 901);
  f.componentRef.setInput('view', view);
  let add = 0, changed = 0;
  f.componentInstance.add.subscribe(() => add++);
  f.componentInstance.changed.subscribe(() => changed++);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); f.detectChanges(); await wait(); f.detectChanges(); };
  return { q, sent, settle, add: () => add, changed: () => changed };
}

describe('Its seller\'s side, on My listings (migration 157)', () => {
  it('stays closed when there\'s nothing to do, saying so in a few words', () => {
    const { q } = box(mine());
    expect((q('mine-background-901') as HTMLDetailsElement).open).toBe(false);
    expect(q('mine-background-brief-901')!.textContent).toBe('Nothing recorded against it');
    expect(q('background-again-901')).not.toBeNull();
    expect(q('background-add-901')).toBeNull();
  });

  it('opens when there is: who\'s owed, and what to do about it', () => {
    const { q } = box(mine({ owing: true, holders: ['Sample Finance Pty Ltd'] }));
    expect((q('mine-background-901') as HTMLDetailsElement).open).toBe(true);
    expect(q('mine-background-brief-901')!.textContent).toBe('Money owing recorded');
    expect(q('background-note-owing')!.textContent).toBe("Recorded for Sample Finance Pty Ltd. If it's been paid off, ask them to take it off the PPSR, then check it again. If it hasn't, tell buyers how you'll pay it off.");
  });

  it('a Basic listing\'s can have a money owing check added, never on one recorded as stolen', () => {
    let x = box(mine({ owing: null, owing_at: null, owing_price: 3.3 }));
    expect(x.q('background-note-owing')!.textContent).toBe("Buyers see that money owing hasn't been checked. Add it for $3.30, or it's free with Standard and Premium.");
    x.q('background-add-901')!.click();
    expect(x.add()).toBe(1);
    TestBed.resetTestingModule();
    x = box(mine({ owing: null, owing_at: null, owing_price: 3.3, stolen: true }));
    expect(x.q('background-add-901')).toBeNull();
    expect(x.q('background-note-owing')).toBeNull();
    expect(x.q('background-note-stolen')!.textContent).toContain('Nobody can bid on it or buy it');
  });

  it('what a wrong plate belongs to, and none at all', () => {
    let x = box(mine({ state: 'unmatched', is: 'a 2009 Holden Commodore' }));
    expect(x.q('mine-background-line-901')!.textContent).toBe("The records say number plate ABC12D (QLD) is a 2009 Holden Commodore. Check it in Edit listing, and we'll look again.");
    // what buyers read about it ("Ask the seller for its VIN") isn't said to its seller
    expect(x.q('background-why')).toBeNull();
    TestBed.resetTestingModule();
    x = box(mine({ state: 'none', need: 'plate', plate: null }));
    expect(x.q('mine-background-line-901')!.textContent).toBe('Add its number plate in Edit listing, and buyers see a background check.');
    expect(x.q('background-again-901')).toBeNull();
  });

  it('checks it again: asked once, then says it\'s on its way, or why not', async () => {
    let x = box(mine());
    x.q('background-again-901')!.click();
    await x.settle();
    expect(x.sent).toEqual([['/api/seller/background', { lotId: 901 }]]);
    expect(x.changed()).toBe(1);
    expect(x.q('background-again-901')).toBeNull();
    expect(x.q('background-again-why-901')!.textContent).toBe("We're checking it again now.");
    TestBed.resetTestingModule();
    x = box(mine(), () => throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'You checked it in the last day. Try again tomorrow.' } })));
    x.q('background-again-901')!.click();
    await x.settle();
    expect(x.q('mine-background-901')!.textContent).toContain('You checked it in the last day. Try again tomorrow.');
    expect(x.changed()).toBe(0);
    TestBed.resetTestingModule();
    x = box(mine({ again_left: 0 }));
    expect(x.q('background-again-901')).toBeNull();
    expect(x.q('background-again-why-901')!.textContent).toBe("You've checked it again 3 times. If something's still wrong, contact us.");
  });
});
