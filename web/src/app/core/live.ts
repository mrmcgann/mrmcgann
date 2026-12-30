import { Injectable, inject, signal, type Signal, type WritableSignal } from '@angular/core';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import { LIVE, askAgainIn, canMove, liveAddress, livePick, lookAddress, lookAgainIn, lookAsWell, toFollow, type Followable, type LiveDoc } from '@/lib/livePrices';
import { Api } from './api';
import { Steady } from './steady';

/** What a part of a page follows, and what it does when there's news of it. */
export interface Following {
  /** the listings it shows, each with the copy it has (its rev), as they are when it's asked */
  lots: () => readonly Followable[];
  /** they're one listing's own page, or a member's own list: all that can move, not only what closes within the hour */
  own?: boolean;
  /** with each one's last ten bids */
  bids?: boolean;
  /** the page can do without it: the first to go when there are too many of us */
  extra?: boolean;
  news: (docs: LiveDoc[]) => void;
}

/** A listing as the page was given it, with what's been told of it since. */
export const newest = <T extends { id: number; rev?: number | null }>(was: T, now: LiveDoc | null | undefined): T =>
  now && now.id === was.id && now.rev > Number(was.rev ?? 0) ? { ...was, ...livePick(now) } : was;

type News = { lots: LiveDoc[] };

/** How long it goes without looking at what there is to follow again, when there's nothing (seconds): a listing in a list comes within the hour by itself. */
const IDLE = 60;

/**
 * Asks, and waits until there's something to say (GET /api/live). Apart from everything else a page asks for: Angular counts a page as
 * loading until all of that's been answered, and this has nearly always been asked and not answered yet. One that doesn't come says
 * nothing about whether we're answering: what's asked instead does.
 */
@Injectable({ providedIn: 'root' })
export class Held {
  private readonly steady = inject(Steady);

  /** Whether we know what time it is by our own clock, or only by the device's (core/steady.ts). */
  sure(): boolean {
    return this.steady.sure();
  }

  async ask(path: string, stop: AbortSignal): Promise<News> {
    const sent = performance.now();
    // (nobody's name is on it, their sign-in's cookie included: it's the same question from everyone, and that's all we need to know)
    const r = await fetch(path, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.any([stop, AbortSignal.timeout(LIVE.wait * 1000)]) });
    if (!r.ok) throw new Error(`${r.status}`);
    const news = (await r.json()) as News;
    this.steady.heard(r, `GET ${path}`, sent);
    return news;
  }
}

/**
 * Live prices (src/lib/livePrices.ts): a bid is on the page as soon as it's made. Each part of a page that shows prices follows them here,
 * one question at a time: it's kept waiting until something's changed, gives the page the news, and asks again. When it can't be told, it
 * looks for itself every few seconds, and tries again to be told in a while, looking as well until it has been. In an auction's last
 * two minutes it always does both: a live service that's stuck can't say that it is. Never while nobody's looking at the page.
 */
@Injectable({ providedIn: 'root' })
export class Live {
  private readonly api = inject(Api);
  private readonly held = inject(Held);
  private readonly steady = inject(Steady);

  /** From the first render on (never on the server), until it's stopped. `changed`: what there is to follow isn't what it was. */
  follow(f: Following): { changed: () => void; stop: () => void } {
    let over = false, asked = '', waiting = false, tries = 0;
    let nudge = () => undefined as void;
    const which = () => toFollow(f.lots(), this.steady.now(), !!f.own);
    const key = (list: readonly Followable[]) => list.map((l) => l.id).join();
    // what `work` comes to; null when something's different first (what there is to follow, or whether anybody's looking)
    const unless = <T>(work: (stop: AbortSignal) => Promise<T>): Promise<T | null> => {
      const stop = new AbortController();
      // (settled before it's stopped, or being stopped would look like not being answered)
      return Promise.race([work(stop.signal), new Promise<null>((ok) => { nudge = () => { ok(null); stop.abort(); }; })]);
    };
    const rest = (seconds: number) => (seconds <= 0 ? null : unless((stop) => new Promise<null>((ok) => {
      const t = setTimeout(() => ok(null), seconds * 1000);
      stop.addEventListener('abort', () => clearTimeout(t));
    })));

    const look = (list: readonly Followable[], stop?: AbortSignal) => {
      const answer = this.api.poll<News>(lookAddress(list, f));
      return firstValueFrom(stop ? answer.pipe(takeUntil(fromEvent(stop, 'abort'))) : answer);
    };

    const run = async () => {
      let hearAt = 0, looked = false;
      while (!over) {
        if (document.hidden) {
          await rest(3600);
          continue;
        }
        const list = which();
        asked = key(list);
        if (!list.length) {
          await rest(IDLE);
          continue;
        }
        // (while it isn't sure what time it is, it asks what's so now, once, before it waits to be told what's next)
        const began = performance.now(), sure = this.held.sure(), hear = began >= hearAt && (sure || looked);
        looked = !sure;
        try {
          waiting = hear;
          const a = await unless((stop) => (hear ? this.held.ask(liveAddress(list, f), stop) : look(list, stop)));
          waiting = false;
          if (over) return;
          if (!a) continue;
          if (a.lots.length) f.news(a.lots);
          const took = (performance.now() - began) / 1000;
          // (told: not more often than anyone could read. Looking for itself: every few seconds)
          if (!hear) await rest(hearAt > performance.now() ? lookAgainIn(which(), this.steady.now()) : LIVE.gap);
          else if (a.lots.length || took >= LIVE.gap) { tries = 0; await rest(LIVE.gap - took); }
          // "nothing new" at once isn't being kept waiting for news: whoever's saying it isn't who should be
          else hearAt = performance.now() + askAgainIn(++tries, Math.random()) * 1000;
        } catch {
          waiting = false;
          if (over) return;
          if (hear) hearAt = performance.now() + askAgainIn(++tries, Math.random()) * 1000;
          else await rest(lookAgainIn(list, this.steady.now()));
        }
      }
    };
    const onShow = () => nudge();
    document.addEventListener('visibilitychange', onShow);
    // (a device that wakes up with the page still showing)
    let sure = this.held.sure();
    const woke = setInterval(() => {
      const was = sure;
      sure = this.held.sure();
      if (was && !sure && !document.hidden) nudge();
    }, 2_000);
    const twice = setInterval(() => {
      const list = which();
      if (!waiting || document.hidden || !lookAsWell(list, this.steady.now(), tries)) return;
      look(list).then((a) => {
        const have = new Map(which().map((l) => [l.id, Number(l.rev ?? 0)])), missed = a.lots.filter((d) => d.rev > (have.get(d.id) ?? d.rev));
        if (over || !missed.length) return;
        f.news(missed);
        nudge();
      }, () => undefined);
    }, LIVE.else * 1000);
    void run();
    return {
      changed: () => { if (!over && key(which()) !== asked) nudge(); },
      stop: () => { over = true; clearInterval(woke); clearInterval(twice); document.removeEventListener('visibilitychange', onShow); nudge(); },
    };
  }

  // ---- the cards in lists: whichever are on the page, all in one question

  private readonly cards = new Map<number, { lot: () => Followable; now: WritableSignal<LiveDoc | null>; shown: number }>();
  private following: { changed: () => void; stop: () => void } | null = null;
  private settling: ReturnType<typeof setTimeout> | null = null;

  /** What a card's listing has come to since the page was given it (null until something has), until it's stopped. */
  card(lot: () => Followable): { now: Signal<LiveDoc | null>; stop: () => void } {
    const id = lot().id;
    const one = this.cards.get(id) ?? { lot, now: signal<LiveDoc | null>(null), shown: 0 };
    this.cards.set(id, one);
    one.shown++;
    this.settle();
    return {
      now: one.now.asReadonly(),
      stop: () => {
        if (--one.shown === 0) this.cards.delete(id);
        this.settle();
      },
    };
  }

  /** Cards come and go a page at a time: looked at once they have. */
  private settle(): void {
    if (this.settling !== null) return;
    this.settling = setTimeout(() => {
      this.settling = null;
      if (!this.cards.size) {
        this.following?.stop();
        this.following = null;
      } else if (this.following) this.following.changed();
      else this.following = this.follow({
        lots: () => [...this.cards.values()].map((c) => newest(c.lot(), c.now())).filter(canMove),
        extra: true,
        news: (docs) => { for (const d of docs) this.cards.get(d.id)?.now.set(d); },
      });
    }, 50);
  }
}
