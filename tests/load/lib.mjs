// What the full-size tests share: the database they run on, the made-up members, and the sums.
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The full-size database: a server of its own, so nothing else is slowed down or touched (README.md). */
export const DB = {
  host: process.env.LOAD_PGHOST || '/tmp',
  port: Number(process.env.LOAD_PGPORT || 5433),
  user: process.env.LOAD_PGUSER || 'postgres',
  database: process.env.LOAD_PGDATABASE || 'tyrebiter_scale',
};

/** Where the API being tested answers. */
export const API = process.env.LOAD_API || 'http://127.0.0.1:5080';
/** And live prices, on servers of their own (api.sh live), or the stand-in edge in front of them (tests/breaks/edge.mjs). */
export const LIVE = process.env.LOAD_LIVE || 'http://127.0.0.1:5090';

/** How big the made-up Tyrebiter is. Every count can be changed from outside, e.g. LIVE=20000. */
const n = (name, fallback) => Number(process.env[name] || fallback);
export const SIZE = {
  USERS: n('USERS', 600_000), //      members
  BUYERS: n('BUYERS', 300_000), //    of them, authenticated: they can bid, buy and sell
  STORES: n('STORES', 2_000), //      businesses with a store on show (the first members)
  LIVE: n('LIVE', 150_000), //        listings for sale at once
  PAST: n('PAST', 150_000), //        listings that sold or didn't, over two years
  WATCH: n('WATCH', 1_500_000), //    watchlist entries
  VIEWED: n('VIEWED', 1_000_000), //  recently viewed
  SEARCHES: n('SEARCHES', 200_000), // saved searches
  NOTICES: n('NOTICES', 1_000_000), // notifications
  EVENTS: n('EVENTS', 700_000), //    visits
};

export async function client() {
  const c = new pg.Client(DB);
  await c.connect();
  return c;
}

/** Member i's id, as seed.sql makes it: md5('u' || i)::uuid. */
export function uid(i) {
  const h = crypto.createHash('md5').update(`u${i}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A listing's number, as seed.sql counts them: the live ones first, then the past ones. */
export const LOT0 = 1_000_000;

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** A member's sign-in token, signed with the test API's own secret. */
export function tokenFor(id, secret, seconds = 6 * 3600, aal = 'aal1') {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', aud: 'authenticated', aal, iat: now, exp: now + seconds })}`;
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

/** The middle and the slow end of a list of times, in milliseconds. */
export function stats(times) {
  if (times.length === 0) return { n: 0 };
  const s = Float64Array.from(times).sort();
  const at = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 10) / 10;
  return { n: s.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: Math.round(s[s.length - 1] * 10) / 10 };
}

/** Anything from 0 up to 1. */
export const chance = () => crypto.randomInt(2 ** 32) / 2 ** 32;
export const pick = (count) => Math.floor(chance() * count);
/** A few get most of the attention, as real listings do. */
export const popular = (count) => Math.floor(count * chance() ** 3);
