// Whoever comes to the site in this rehearsal: members of our own making on their own devices, and thieves, who've only what they've stolen. Each asks as
// the website's own pages do (cookies, and where the page is from) or as an app does, from an address and a device of their own.
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from 'node:crypto';
import https from 'node:https';
import { puzzleOf, puzzleSolve } from '../../src/lib/puzzle.ts';

const sha = (x) => createHash('sha256').update(x).digest();
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
export const place = () => `${11 + randomInt(180)}.${randomInt(256)}.${randomInt(256)}.${1 + randomInt(254)}`;

// ---- a passkey, in software: the same bytes a real one gives a browser

const head = (major, n) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
function cbor(v) {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

export class Passkey {
  constructor(origin) {
    Object.assign(this, { origin, id: randomBytes(32), used: 0 });
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.key = privateKey;
    const { x, y } = publicKey.export({ format: 'jwk' });
    this.cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')]]));
  }
  said(type, challenge) { return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false })); }
  data(rp, flags, more = Buffer.alloc(0)) {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(++this.used);
    return Buffer.concat([sha(rp), Buffer.from([flags]), n, more]);
  }
  /** Made, for navigator.credentials.create()'s options. */
  create(o) {
    const length = Buffer.from([0, this.id.length]), auth = this.data(o.rp.id, 0x45, Buffer.concat([Buffer.alloc(16), length, this.id, this.cose]));
    this.user = o.user.id;
    const id = this.id.toString('base64url');
    return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform', response: {
      clientDataJSON: this.said('webauthn.create', o.challenge).toString('base64url'), attestationObject: cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]])).toString('base64url'), transports: ['internal'] } };
  }
  /** Used, for navigator.credentials.get()'s. */
  get(o) {
    const auth = this.data(o.rpId, 0x05), said = this.said('webauthn.get', o.challenge), id = this.id.toString('base64url');
    return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform', response: {
      authenticatorData: auth.toString('base64url'), clientDataJSON: said.toString('base64url'), signature: sign('sha256', Buffer.concat([auth, sha(said)]), this.key).toString('base64url'), userHandle: this.user } };
  }
}

// ---- somebody at the door

export class Visitor {
  /** @param at the site's address; @param from the address they're on; @param country where that is; @param app whether it's one of our apps (tokens of its own, no cookies) */
  constructor({ at, from = place(), country = 'AU', agent = WINDOWS, app = false, ca }) {
    Object.assign(this, { at: new URL(at), from, country, agent, app, ca });
    this.word = null; // what our API gave this page when they showed it who they are: in the page's own memory, as web/src/app/core/refresh.ts keeps it
    this.jar = new Map(); // name → { value, path }
    this.line = new https.Agent({ keepAlive: true, maxSockets: 64, ca });
    this.device = app ? randomBytes(24).toString('base64url') : null;
  }

  /** What a browser sends to this path. */
  cookies(path) { return [...this.jar].filter(([, c]) => path === c.path || path.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`)).map(([k, c]) => `${k}=${c.value}`).join('; '); }

  ask(method, path, body, { headers = {}, raw, timeout = 40_000, bare = false } = {}) {
    return new Promise((done) => {
      const text = raw ?? (body === undefined ? null : JSON.stringify(body));
      const h = { Accept: 'application/json', 'User-Agent': this.agent, 'X-From': this.from, 'X-Country': this.country, Host: this.at.host };
      if (!this.app && !bare) {
        Object.assign(h, { Origin: this.at.origin, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' });
        const c = this.cookies(path.split('?')[0]);
        if (c) h.Cookie = c;
        if (this.word && path.startsWith('/api/')) h['X-Here'] = this.word;
      }
      if (this.app) {
        if (this.token) h.Authorization = `Bearer ${this.token}`;
        if (path.startsWith('/api/auth')) h['X-Device'] = this.device;
      }
      if (text !== null) Object.assign(h, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
      if (method !== 'GET' && method !== 'HEAD') h['Idempotency-Key'] = randomUUID();
      const began = performance.now();
      const req = https.request({ host: '127.0.0.1', servername: this.at.hostname, port: this.at.port, method, path, headers: { ...h, ...headers }, agent: this.line, timeout }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d)).on('error', () => done({ status: 0, text: '', said: null, headers: {} })).on('end', () => {
          if (!this.app && !bare) this.keep(res.headers['set-cookie']);
          const all = Buffer.concat(parts).toString();
          let said = null;
          try { said = JSON.parse(all); } catch { /* not JSON */ }
          if (!this.app && !bare && path.startsWith('/api/auth/') && typeof said?.here === 'string') this.word = said.here;
          done({ status: res.statusCode, text: all, said, headers: res.headers, ms: performance.now() - began });
        });
      });
      req.on('timeout', () => req.destroy(new Error('no answer'))).on('error', () => done({ status: 0, text: '', said: null, headers: {}, ms: performance.now() - began }));
      req.end(text ?? undefined);
    });
  }
  get(path, o) { return this.ask('GET', path, undefined, o); }
  post(path, body = {}, o) { return this.ask('POST', path, body, o); }

  keep(set = []) {
    for (const line of [set].flat()) {
      const [pair, ...rest] = line.split(';').map((s) => s.trim()), at = pair.indexOf('='), name = pair.slice(0, at), value = pair.slice(at + 1);
      const say = Object.fromEntries(rest.map((r) => { const i = r.indexOf('='); return i < 0 ? [r.toLowerCase(), true] : [r.slice(0, i).toLowerCase(), r.slice(i + 1)]; }));
      if (say['max-age'] === '0' || (say.expires && Date.parse(say.expires) < Date.now())) this.jar.delete(name);
      else this.jar.set(name, { value, path: say.path || '/', flags: Object.keys(say) });
    }
  }

  /** The same cookies or tokens, in somebody else's hands: on their machine, at their address. Never what a page has in its memory: nothing that's kept on the computer has that. */
  stolen(more = {}) {
    const v = new Visitor({ at: this.at.href, ca: this.ca, app: this.app, agent: this.agent, ...more });
    v.jar = new Map([...this.jar].map(([k, c]) => [k, { ...c }]));
    Object.assign(v, { token: this.token, refresh: this.refresh });
    return v;
  }

  // ---- getting in

  /** Logs in: { in: true }, or what it wants next. Does the sum if it's asked for one, unless it can't be bothered. */
  async login(email, password, { sum = true } = {}) {
    return this.after(await (sum ? this.summed('/api/auth/signin', { email, password }) : this.post('/api/auth/signin', { email, password })));
  }
  /** Pressed, doing the sum first if that's what it's asked for, as our own pages and apps do. */
  async summed(path, body) {
    const r = await this.post(path, body), puzzle = r.said?.code === 'puzzle' ? puzzleOf(r.said.puzzle) : null;
    return puzzle ? this.post(path, { ...body, puzzle: await puzzleSolve(puzzle) }) : r;
  }
  after(r) {
    if (r.said?.session) Object.assign(this, { token: r.said.session.access_token, refresh: r.said.session.refresh_token });
    return { in: r.status === 200 && !r.said?.check, check: r.said?.check, status: r.status, why: r.said?.code ?? r.said?.error, r };
  }
  async finish(check, method, more) { return this.after(await this.post('/api/auth/check', { ticket: check.ticket, method, ...more })); }

  async join(world, email, password) {
    const before = Date.now();
    const r = await this.summed('/api/auth/join', { email, password, terms: true });
    if (!r.said?.confirm) throw new Error(`${email} couldn't join: ${r.status} ${r.text.slice(0, 200)}`);
    const done = this.after(await this.post('/api/auth/join/verify', { email, code: await world.code(email, before) }));
    if (!done.in) throw new Error(`${email} couldn't finish joining: ${done.status} ${done.r.text.slice(0, 200)}`);
    return this;
  }

  /** Shows it's them again, with the code that's emailed (or their passkey, on the staff pages). */
  async again(world, email, { key } = {}) {
    const before = Date.now(), r = await this.post('/api/auth/fresh', key ? { staff: true } : {});
    if (!r.said?.check) return r;
    if (key) {
      const sent = await this.post('/api/auth/check/send', { ticket: r.said.check.ticket, method: 'passkey' });
      return this.post('/api/auth/check', { ticket: r.said.check.ticket, method: 'passkey', credential: key.get(sent.said.options) });
    }
    return this.post('/api/auth/check', { ticket: r.said.check.ticket, method: r.said.check.methods[0], code: await world.code(email, before) });
  }

  async addPasskey(origin, name) {
    const key = new Passkey(origin), start = await this.post('/api/auth/security', { op: 'passkey-start' });
    if (!start.said?.options) throw new Error(`No passkey could be added: ${start.status} ${start.text.slice(0, 200)}`);
    const r = await this.post('/api/auth/security', { op: 'passkey-finish', ticket: start.said.ticket, credential: key.create(start.said.options), name });
    if (r.status !== 200) throw new Error(`The passkey wasn't taken: ${r.status} ${r.text.slice(0, 200)}`);
    return key;
  }

  gone() { this.line.destroy(); }
}
