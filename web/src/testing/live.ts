import type { LiveDoc } from '@/lib/livePrices';
import { Held } from '../app/core/live';

type Answer = { ok: (news: { lots: LiveDoc[] }) => void; no: (e: Error) => void };

/**
 * For the tests: what a page asks to be told of (core/live.ts), which nobody hears any more of until a test says so. `asked` is every
 * question so far; `tell()` answers the last one (with nothing, "nothing new"), and `away()` is the live service gone. It knows what
 * time it is unless it's told not to (`unsure()`).
 */
export function quietLive() {
  let sure = true;
  const asked: string[] = [];
  let last: Answer | null = null;
  const answer = (how: (a: Answer) => void) => { const a = last; last = null; if (a) how(a); };
  return {
    asked,
    waiting: () => !!last,
    unsure: (is = true) => { sure = !is; },
    provider: { provide: Held, useValue: { sure: () => sure, ask: (path: string, stop: AbortSignal) => {
      asked.push(path);
      return new Promise((ok, no) => { const mine: Answer = { ok, no }; last = mine; stop.addEventListener('abort', () => { if (last === mine) last = null; no(new Error('stopped')); }); });
    } } },
    tell: (...lots: Partial<LiveDoc>[]) => answer((a) => a.ok({ lots: lots as LiveDoc[] })),
    away: () => answer((a) => a.no(new Error('503'))),
  };
}
