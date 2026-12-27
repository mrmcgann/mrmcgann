import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { BidSide } from '@/lib/bidding';
import { BidConfirm } from './bid-confirm';

/** Confirming [typed] on a listing at $1,000 with 4 bids, so the next bid is $1,010 ([side] changes any of it). */
async function confirm(typed: number, auto: boolean, side: Partial<BidSide> = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(BidConfirm);
  f.componentRef.setInput('title', 'Test Piper Cub');
  f.componentRef.setInput('typed', typed);
  f.componentRef.setInput('auto', auto);
  f.componentRef.setInput('side', { bid: 1000, bids: 4, start: 100, reserve: false, buyNow: null, leading: false, max: null, auto: false, ...side });
  f.componentRef.setInput('sellerType', 'private');
  let made = 0;
  f.componentInstance.makeAuto.subscribe(() => { made += 1; f.componentRef.setInput('auto', true); });
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const tick = async (id: string) => {
    const box = q(id) as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await f.whenStable();
  };
  const place = () => q('confirm-place') as HTMLButtonElement;
  return { f, el, q, tick, place, made: () => made };
}

describe('BidConfirm', () => {
  it("places nothing until the listing's been read", async () => {
    const { el, q, tick, place } = await confirm(1010, false);
    expect(el.textContent).toContain('Confirm your bid of $1,010');
    expect(q('confirm-lead')!.textContent).toBe('Test Piper Cub. All of it goes in as your bid. If another bidder has a higher auto-bid, they stay in front.');
    expect(q('confirm-market')!.textContent).toContain('If you win, you pay the seller');
    expect(q('confirm-market')!.textContent).toContain('No buyer fees.');
    expect(q('confirm-sure')).toBeNull();
    expect(q('confirm-spare')).toBeNull();   // the next bid is just what they're bidding
    expect(place().disabled).toBe(true);
    await tick('confirm-ack');
    expect(place().disabled).toBe(false);
    expect(place().textContent).toContain('Place bid of $1,010');
  });

  it('an auto-bid: the most it could cost, and only as far as it takes', async () => {
    const { el, q, place } = await confirm(1500, true);
    expect(el.textContent).toContain('Confirm your auto-bid of up to $1,500');
    expect(q('confirm-lead')!.textContent).toContain("We'll bid for you, one step at a time, only as far as it takes to keep you in front, up to $1,500.");
    expect(q('confirm-market')!.textContent).toContain('If you win at your full maximum, you pay the seller');
    expect(q('confirm-spare')).toBeNull();
    expect(place().textContent).toContain('Set auto-bid up to $1,500');
  });

  it('a bid above the next one: what they could save, and one press makes it an auto-bid', async () => {
    const { f, q, place, made } = await confirm(1500, false);
    expect(q('confirm-spare')!.textContent).toContain("The next bid is $1,010, so that's $490 more than you need to bid. An auto-bid only goes as far as it takes.");
    q('confirm-auto')!.click();
    await f.whenStable();
    expect(made()).toBe(1);
    expect(place().textContent).toContain('Set auto-bid up to $1,500');
    expect(q('confirm-spare')).toBeNull();
  });

  it('with a reserve still to meet: how an auto-bid goes in, and nothing about saving', async () => {
    const auto = await confirm(1500, true, { reserve: true });
    expect(auto.q('confirm-lead')!.textContent).toContain("The reserve isn't met yet. If $1,500 is at or below it, your bid goes in at the full $1,500.");
    TestBed.resetTestingModule();
    const plain = await confirm(1500, false, { reserve: true });
    expect(plain.q('confirm-spare')).toBeNull();
  });

  it('asks again for one far above the next bid, and sooner for a plain bid', async () => {
    const { el, tick, place } = await confirm(60_000, true);
    await tick('confirm-ack');
    expect(place().disabled).toBe(true);
    expect(el.textContent).toContain("That's 59× the next bid of $1,010. Tick to confirm $60,000 is right.");
    await tick('confirm-sure');
    expect(place().disabled).toBe(false);
    TestBed.resetTestingModule();
    expect((await confirm(2100, false)).q('confirm-sure')).not.toBeNull();
    TestBed.resetTestingModule();
    expect((await confirm(2100, true)).q('confirm-sure')).toBeNull();
  });

  it("says a private seller's sale is the consumer guarantees' way", async () => {
    const { el, q } = await confirm(1010, false);
    expect(q('rights-auction')?.textContent?.length).toBeGreaterThan(20);
    expect(el.textContent).not.toMatch(/vehicle/i);
  });
});
