// People on the site while everyone's moved from one city to the other, or one of them goes: the update rehearsals' crowd, but each waits and
// asks again as a page and an app really do (src/lib/steady.ts), since for a minute or two here nothing can be sent. What counts as wrong is
// what one of them would call wrong: a page that never comes, being told something isn't there or that they've to log in, something they were
// told had gone in that hasn't. Being told to try again in a moment isn't, and is timed.
import { randomUUID } from 'node:crypto';
import { TROUBLE, noAnswer, oldBy, pressAgain, saysNothing, STEADY, waitBefore } from '../../src/lib/steady.ts';
import { chance, pick, popular, tokenFor, uid } from '../load/lib.mjs';
import { Crowd } from '../updates/crowd.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const read = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

export class People extends Crowd {
  constructor(how) {
    super(how);
    this.waits = []; // { t, what, ms }: how long somebody had to wait for something to go in, or a page to come, when it didn't at once
    this.presses = []; // { t, what, who, id, price, ref, at }: what each was told had gone in, and when they were told
    this.said = this.said.bind(this);
  }

  /** What a page or an app asks for: again by itself, a little later each time, for as long as anybody would sit there. */
  async asks(what, path, opts = {}, most = 240_000) {
    const from = Date.now();
    for (let tries = 1; ; tries++) {
      const r = await this.call('GET', path, { timeout: (/^\/api\/live\?/.test(path) ? 35 : STEADY.tries.read) * 1000, ...opts });
      if (!saysNothing(r.status, read(r.text))) {
        if (tries > 1) this.waits.push({ t: from, what, ms: Date.now() - from });
        return r;
      }
      this.missed.push({ t: Date.now(), what, path, status: r.status, ms: Math.round(r.ms), why: r.why ?? r.text.replace(/\s+/g, ' ').slice(0, 160), edge: r.headers?.['x-edge'] });
      if (!this.going || Date.now() - from > most) return { ...r, gaveUp: Date.now() - from > most };
      await sleep(waitBefore('reads', tries, chance(), r.headers?.['retry-after']) * 1000);
    }
  }

  /** Something pressed: sent again under the same name while they watch, and pressed again a few seconds after they're told to. */
  async press(what, path, member, body, most = 240_000) {
    const from = Date.now(), name = randomUUID();
    for (let go = 1; ; go++) {
      const began = Date.now();
      for (let tries = 1; ; tries++) {
        const r = await this.call('POST', path, { member, body, name, timeout: STEADY.tries.press * 1000 });
        if (!pressAgain(r.status, read(r.text))) {
          if (go > 1 || tries > 1) this.waits.push({ t: from, what, ms: Date.now() - from });
          return { ...r, name, from };
        }
        this.missed.push({ t: Date.now(), what, path, status: r.status, ms: Math.round(r.ms), why: r.why ?? r.text.slice(0, 160), edge: r.headers?.['x-edge'] });
        const wait = Date.now() - began > STEADY.enough * 1000 ? null : waitBefore('presses', tries, chance(), r.headers?.['retry-after']);
        if (wait === null) { this.told.push({ t: Date.now(), words: noAnswer(r.status) && !read(r.text)?.error ? TROUBLE.unsure : read(r.text)?.error }); break; }
        await sleep(wait * 1000);
      }
      if (!this.going || Date.now() - from > most) return { status: 0, why: 'they gave up', text: '', headers: {}, ms: 0, name, from, gaveUp: Date.now() - from > most };
      await sleep(3000 + pick(3000));
    }
  }
  told = [];
  missed = []; // every try that had no answer, for looking into

  call(method, path, { name, ...opts } = {}) { return super.call(method, path, { ...opts, headers: name ? { 'Idempotency-Key': name } : undefined }); }

  /** Kept as it was for whoever asked: wrong only when it's an answer nobody should have had (`wrong`: what, or false when it's fine). */
  note(what, r, wrong) {
    const old = oldBy(r.headers?.['x-old-copy'], r.headers?.age);
    const bad = wrong ?? (r.gaveUp ? `gave up on it (${r.status} ${r.why ?? ''})` : !saysNothing(r.status, read(r.text)) && r.status >= 400 ? `${r.status} ${String(read(r.text)?.error ?? '').slice(0, 90)}` : null);
    this.seen.push({ t: Date.now(), what, status: r.status, ms: r.ms, wrong: bad, kept: old > 0, old });
    return r;
  }

  /** A page, whole, and the files it names. */
  async page(path, what) {
    const r = await this.asks(what, path, { accept: 'text/html' });
    this.note(what, r, r.status === 200 && !(r.text.includes('</html>') && r.text.includes('<main')) ? 'not a whole page' : undefined);
    return r;
  }

  async browse() {
    const r = chance();
    if (r < 0.25) await this.page(`/lot/${this.lot()}`, 'a page: a listing');
    else if (r < 0.4) await this.page(['/', '/auctions', '/auctions?cat=cars', '/auctions?cat=motorbikes', '/sell', '/help', '/stores'][pick(7)], 'a page');
    else if (r < 0.65) this.note('a search', await this.asks('a search', `/api/lots/search?cat=${['cars', 'motorbikes', 'boats', 'trucks'][pick(4)]}&max=${5000 * (1 + pick(12))}`));
    else if (r < 0.9) this.note('a listing', await this.asks('a listing', `/api/lots/${this.lot()}`));
    else this.note('the home page', await this.asks('the home page', '/api/home'));
  }

  /** Somebody with an auction open: told as the price changes. What they have never goes back to an older copy. */
  async follow() {
    const id = this.auctions[popular(this.auctions.length)];
    let rev = 0;
    for (let go = 0; go < 6 && this.going; go++) {
      const r = this.note('a price as it changes', await this.asks('a price as it changes', `/api/live?l=${id}.${rev}`));
      if (r.status !== 200) return sleep(1000);
      const now = read(r.text)?.lots?.[0];
      if (now && now.rev < rev) this.note('a price as it changes', r, `it went back to an older copy (${rev} to ${now.rev})`);
      rev = Math.max(now?.rev ?? 0, rev);
      if (now) this.screens.set(id, { rev, bid: Number(now.current_bid), t: Date.now() });
    }
  }
  screens = new Map(); // listing → the newest copy anybody's page has

  async bid() {
    const who = this.from + pick(this.many), member = tokenFor(uid(who), this.secret);
    const id = this.auctions[popular(this.auctions.length)];
    const now = this.note('a live price', await this.asks('a live price', `/api/lots/${id}/live`));
    if (now.status !== 200) return;
    const l = read(now.text);
    if (l?.status !== 'live') return;
    const price = Number(l.current_bid), step = price < 200 ? 1 : price < 1000 ? 5 : price < 5000 ? 10 : price < 25000 ? 50 : 100;
    const max = (Number(l.bid_count) === 0 ? Math.max(price, 1) : price + step) + step * pick(6);
    const r = await this.press('a bid', '/api/bid', member, { lotId: id, max, auto: chance() < 0.4 });
    // (somebody else's went in first, say: they're told, in words. None of these is about to close, or gone, and everyone's logged in)
    const fine = r.status === 200 || (r.status === 400 && !/log in|find|closed|open/i.test(read(r.text)?.error ?? ''));
    this.note('a bid', r, fine || (r.status === 0 && !r.gaveUp) ? false : undefined);
    if (r.status !== 200) return;
    const said = read(r.text);
    if (said?.live) {
      this.presses.push({ t: Date.now(), from: r.from, what: 'a bid', who, id, price: Number(said.live.current_bid), name: r.name });
      this.bids.set(id, Math.max(this.bids.get(id) ?? 0, Number(said.live.current_bid)));
    }
  }

  /** A top-up by PayID: it makes something with a number of its own, so whether it was done once, and to whom, can be seen afterwards. */
  async topUp() {
    const who = this.from + this.many + 1 + (this.next = (this.next ?? -1) + 1) % 55, member = tokenFor(uid(who), this.secret);
    const r = await this.press('a top-up', '/api/balance', member, { op: 'topup', amount: 20 + pick(200), method: 'bank' });
    this.note('a top-up', r, r.status === 0 && !r.gaveUp ? false : undefined);
    const ref = read(r.text)?.topup?.reference;
    if (r.status === 200) this.presses.push({ t: Date.now(), what: 'a top-up', who, ref, name: r.name });
    await sleep(1500);
  }

  /** Somebody logged in, looking at their own side of things: never told they aren't. */
  async mine() {
    const member = tokenFor(uid(this.from + pick(this.many)), this.secret);
    const what = ['/api/me', '/api/watchlist', '/api/balance'][pick(3)];
    this.note('their own page', await this.asks('their own page', what, { member }));
  }

  start() {
    this.going = true;
    const doing = [() => this.follow(), () => this.follow(), () => this.follow(), () => this.bid(), () => this.bid(), () => this.bid(), () => this.topUp(), () => this.mine()];
    this.all = Array.from({ length: this.people }, async (_, i) => { while (this.going) { await (doing[i]?.() ?? this.browse()); await sleep(100 + pick(400)); } });
  }

  /** How it was between two moments: the longest anybody had to wait for a page, and for something to go in. */
  how(from = 0, to = Infinity) {
    const s = this.said(from, to), w = this.waits.filter((x) => x.t + x.ms >= from && x.t < to), longest = (what) => Math.max(0, ...w.filter((x) => what.test(x.what)).map((x) => x.ms));
    return {
      ...s, waited: w.length, press: Math.round(longest(/^a (?:bid|top-up)$/) / 100) / 10, page: Math.round(longest(/^a page|^a search$|^a listing$|^the home page$/) / 100) / 10,
      live: Math.round(longest(/price/) / 100) / 10, theirs: Math.round(longest(/^their/) / 100) / 10, told: this.told.filter((x) => x.t >= from && x.t < to).length,
      old: Math.max(0, ...this.seen.filter((x) => x.t >= from && x.t < to && x.kept).map((x) => x.old)),
    };
  }
}
