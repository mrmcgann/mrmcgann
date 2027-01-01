// What this server has drawn, ten seconds at a time: how many pages, how many it couldn't, and how long they took. A new version is
// held to the one before by these while it goes up (migration 178; CLAUDE.md, "Safe updates"). The API writes them down with its own,
// so they're sent to it every few seconds, and kept here while it can't be reached. With them goes that this server's still here: one
// that goes without having said it was told to has stopped by itself.

/** Counted by the first of these (thousandths of a second) each was done within: version_times() in the database. */
export const WITHIN = [25, 50, 100, 200, 400, 800, 1600, 3200, 6400];

interface Slot { asked: number; failed: number; times: number[] }

/** What kind of page it is, and the website's own files (its scripts and styles): what people do here is counted by these too, minute by minute (the API's Early/Journeys.cs). */
export type Kind = 'home' | 'search' | 'listing' | 'member' | 'rest' | 'files';

/** Slower than this is a slow page, and longer than the other is as good as none (the API's JourneyList and JourneyRules.CrawlMs). */
export const SLOW_PAGE = 1_600;
export const CRAWLING = 3_200;

const KINDS: [RegExp, Kind][] = [
  [/^\/$/, 'home'],
  [/^\/(?:auctions|for-sale)(?:\/|$)/, 'search'],
  [/^\/lot\//, 'listing'],
];

/** Null for an address there never was: scanners ask for those by the hundred, every night, and nobody came for them. (One of the main pages that isn't there any more is a fault of ours.) */
export const kindOf = (path: string, mine: boolean, nowhere = false): Kind | null => (mine ? 'member' : KINDS.find(([at]) => at.test(path))?.[1] ?? (nowhere ? null : 'rest'));

interface Pages { asked: number; missing: number; failed: number; slow: number; crawl: number; ms: number }

export class Numbers {
  private slots = new Map<number, Slot>();
  private pages = new Map<string, Pages>();
  /** Whether this server's been told to stop. */
  told = false;
  private readonly id = crypto.randomUUID();
  private readonly version: string;
  private readonly send: (body: string, ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(version: string, send: (body: string, ms: number) => Promise<void>, now = () => Date.now()) {
    this.version = version;
    this.send = send;
    this.now = now;
  }

  /** A page that's been sent. `ms`: how long it took to draw, or null for one that didn't have to be (it was drawn a moment ago). */
  count(status: number, ms: number | null, kind: Kind | null = 'rest') {
    const s = this.at(Math.floor(this.now() / 10_000) * 10);
    s.asked += 1;
    if (status >= 500) s.failed += 1;
    else if (ms != null) s.times[this.slot(ms)] += 1;
    if (!kind) return;
    const p = this.page(Math.floor(this.now() / 60_000) * 60, kind);
    p.asked += 1;
    if (status >= 500) p.failed += 1;
    else {
      if (status >= 400) p.missing += 1;
      if ((ms ?? 0) > SLOW_PAGE) p.slow += 1;
      if ((ms ?? 0) > CRAWLING) p.crawl += 1;
      p.ms += Math.round(ms ?? 0);
    }
  }

  /** One of the website's own files that couldn't be given: a page that's missing its scripts looks right and does nothing. */
  file(status: number) {
    const p = this.page(Math.floor(this.now() / 60_000) * 60, 'files');
    p.asked += 1;
    if (status >= 500) p.failed += 1;
    else p.missing += 1;
  }

  private page(minute: number, kind: string): Pages {
    const key = `${minute} ${kind}`;
    let p = this.pages.get(key);
    if (!p) this.pages.set(key, (p = { asked: 0, missing: 0, failed: 0, slow: 0, crawl: 0, ms: 0 }));
    return p;
  }

  private slot(ms: number) {
    const i = WITHIN.findIndex((w) => ms <= w);
    return i < 0 ? WITHIN.length : i;
  }

  private at(second: number): Slot {
    let s = this.slots.get(second);
    if (!s) this.slots.set(second, (s = { asked: 0, failed: 0, times: Array(WITHIN.length + 1).fill(0) }));
    return s;
  }

  /** Sends what's been counted since the last time, and that it's still here, waiting so long for an answer. What couldn't be sent goes with the next. */
  async save(ms = 4_000): Promise<void> {
    const taken = this.slots, pages = this.pages;
    this.slots = new Map();
    this.pages = new Map();
    try {
      await this.send(JSON.stringify({ id: this.id, version: this.version, told: this.told, slots: [...taken].map(([at, s]) => ({ at, ...s })),
        pages: [...pages].map(([key, p]) => ({ at: Number(key.split(' ')[0]), part: key.split(' ')[1], ...p })) }), ms);
    } catch {
      // (an hour's worth at most: nobody asks about longer ago)
      const least = this.now() / 1000 - 3600;
      for (const [at, was] of taken) {
        if (at < least) continue;
        const s = this.at(at);
        s.asked += was.asked;
        s.failed += was.failed;
        was.times.forEach((n, i) => { s.times[i] += n; });
      }
      for (const [key, was] of pages) {
        const [minute, kind] = key.split(' ');
        if (Number(minute) < least) continue;
        const p = this.page(Number(minute), kind);
        for (const k of Object.keys(was) as (keyof Pages)[]) p[k] += was[k];
      }
    }
  }
}
