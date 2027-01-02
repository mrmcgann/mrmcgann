import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Steady } from '../core/steady';
import { Countdown } from './countdown';

/** (the device's own clock is four minutes slow) */
const slow = 240_000;
beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2027, 5, 1, 9, 0, 0, 250) }); });
afterEach(() => vi.useRealTimers());

describe('Countdown', () => {
  it('goes by our clock, a second at a time as each one starts, and says Closed on the second', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: Steady, useValue: { now: () => Date.now() + slow } }] });
    const f = TestBed.createComponent(Countdown);
    // 9:04:03 by us
    f.componentRef.setInput('endsAt', new Date(Date.UTC(2027, 5, 1, 9, 4, 3)).toISOString());
    f.detectChanges();
    const at = f.nativeElement as HTMLElement;
    const text = () => { f.detectChanges(); return (at.querySelector('[aria-hidden]') ?? at).textContent; };
    const pass = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); return text(); };
    // (part of a second left is a second left)
    const first = await pass(0);
    expect(first).toMatch(/0?3s$/);
    expect(await pass(700)).toBe(first);            // 9:04:00.95
    // "0m 03s" is read out as letters, so it's said in whole words
    expect(at.querySelector('.sr-only')!.textContent).toBe('0 minutes, 3 seconds');
    const second = await pass(100);                 // 9:04:01.05
    expect(second).toMatch(/0?2s$/);
    expect(await pass(1_900)).toMatch(/0?1s$/);     // 9:04:02.95: never none while it's open
    expect(await pass(60)).toBe('Closed');          // 9:04:03.01
    // a late bid moves it: it's open again
    f.componentRef.setInput('endsAt', new Date(Date.UTC(2027, 5, 1, 9, 6, 3)).toISOString());
    expect(text()).not.toBe('Closed');
  });

  it('stops when nothing on the page counts down', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: Steady, useValue: { now: () => Date.now() } }] });
    const f = TestBed.createComponent(Countdown);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    f.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
