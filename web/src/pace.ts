import { isIPv6 } from 'node:net';

/**
 * Drawing a page costs more than anything else a visitor can ask for, and a page nobody's asked for lately has to be drawn. So one machine that
 * asks for one after another as fast as it can, each a little different, is held to so many a minute: far more than a person reads, or an office of
 * them behind one address. A page that's been drawn already is given to anybody, however often. The API holds them to a pace of its own
 * (api/src/Tyrebiter.Api/Security/Floods.cs), and floods from thousands of machines at once are for the edge.
 */
export class Pace {
  private readonly seen = new Map<string, number>();
  private minute = -1;

  constructor(private readonly most: number, private readonly now: () => number = Date.now) {}

  /** One more for whoever's on this network: false when that's too many this minute. Somebody who isn't said to be anywhere (us, looking; a developer's own machine) is never held. */
  one(address: string | undefined): boolean {
    if (!address) return true;
    const minute = Math.floor(this.now() / 60_000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.seen.clear();
    }
    const who = network(address), n = (this.seen.get(who) ?? 0) + 1;
    this.seen.set(who, n);
    return n <= this.most;
  }
}

/** Somebody's network: their address, or the block of them an IPv6 home or phone has to itself. */
export function network(address: string): string {
  const at = address.trim();
  if (!isIPv6(at)) return at;
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(at)) return at.slice(7);
  const [head, tail = ''] = at.split('::'), front = head ? head.split(':') : [], back = at.includes('::') && tail ? tail.split(':') : [];
  const all = [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back];
  return `${all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':')}::/64`;
}
