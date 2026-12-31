// What this server has drawn, ten seconds at a time: how many pages, how many it couldn't, and how long they took. A new version is
// held to the one before by these while it goes up (migration 178; CLAUDE.md, "Safe updates"). The API writes them down with its own,
// so they're sent to it every few seconds, and kept here while it can't be reached. With them goes that this server's still here: one
// that goes without having said it was told to has stopped by itself.

/** Counted by the first of these (thousandths of a second) each was done within: version_times() in the database. */
export const WITHIN = [25, 50, 100, 200, 400, 800, 1600, 3200, 6400];

interface Slot { asked: number; failed: number; times: number[] }

export class Numbers {
  private slots = new Map<number, Slot>();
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
  count(status: number, ms: number | null) {
    const s = this.at(Math.floor(this.now() / 10_000) * 10);
    s.asked += 1;
    if (status >= 500) s.failed += 1;
    else if (ms != null) s.times[this.slot(ms)] += 1;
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
    const taken = this.slots;
    this.slots = new Map();
    try {
      await this.send(JSON.stringify({ id: this.id, version: this.version, told: this.told, slots: [...taken].map(([at, s]) => ({ at, ...s })) }), ms);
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
    }
  }
}
