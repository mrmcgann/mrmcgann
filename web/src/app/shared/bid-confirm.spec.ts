import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BidConfirm } from './bid-confirm';

async function confirm(typed: number, minNext: number) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(BidConfirm);
  f.componentRef.setInput('title', 'Test Piper Cub');
  f.componentRef.setInput('typed', typed);
  f.componentRef.setInput('minNext', minNext);
  f.componentRef.setInput('sellerType', 'private');
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const tick = async (id: string) => {
    const box = el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await f.whenStable();
  };
  const place = () => el.querySelector('[data-testid="confirm-place"]') as HTMLButtonElement;
  return { el, tick, place };
}

describe('BidConfirm', () => {
  it("places nothing until the listing's been read", async () => {
    const { el, tick, place } = await confirm(1200, 1100);
    expect(el.textContent).toContain('Confirm your maximum: $1,200');
    expect(el.querySelector('[data-testid="confirm-market"]')?.textContent).toContain('No buyer fees.');
    expect(el.querySelector('[data-testid="confirm-sure"]')).toBeNull();
    expect(place().disabled).toBe(true);
    await tick('confirm-ack');
    expect(place().disabled).toBe(false);
    expect(place().textContent).toContain('Place bid of up to $1,200');
  });

  it('asks again for a maximum far above the next bid', async () => {
    const { el, tick, place } = await confirm(60_000, 1_100);
    await tick('confirm-ack');
    expect(place().disabled).toBe(true);
    expect(el.textContent).toContain('the next bid of $1,100');
    await tick('confirm-sure');
    expect(place().disabled).toBe(false);
  });

  it("says a private seller's sale is the consumer guarantees' way", async () => {
    const { el } = await confirm(1200, 1100);
    expect(el.querySelector('[data-testid="rights-auction"]')?.textContent?.length).toBeGreaterThan(20);
    expect(el.textContent).not.toMatch(/vehicle/i);
  });
});
