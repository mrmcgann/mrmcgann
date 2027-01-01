// The edge, for trying things here: a small front door that keeps answers and gives out old ones as Fastly's set up to
// (infra/fastly.tf: the same rules, in the same order), so what people get when we can't be reached can be seen without it.
//
//   node tests/breaks/edge.mjs            on 8090, the API at 127.0.0.1:5080, the website at :4300 and live prices at :5090
//   EDGE=8091 API=127.0.0.1:5081 WEB=127.0.0.1:4301 LIVE=127.0.0.1:5091 node tests/breaks/edge.mjs
//
// With a second city (CITIES, where each city's three are: the backup city's rehearsal, tests/cities), everyone's sent to the one it was last
// told is in charge, as the list Fastly keeps says:  curl -X MOVE 127.0.0.1:8091/melbourne
//
// What it did is in each answer: X-Edge says "kept", "kept, being renewed", "asked", "old copy" or "our page". It forgets
// everything it's kept when it's told to:  curl -X PURGE 127.0.0.1:8090/
//
// The whole site's shut and opened by hand as the list Fastly keeps would (docs/break-in.md):  curl -X SHUT 127.0.0.1:8090/yes   (or /no)
import http from 'node:http';
import fs from 'node:fs';

const at = (v, d) => { const [host, port] = (v || d).split(':'); return { host, port: Number(port) }; };
const API = at(process.env.API, '127.0.0.1:5080'), WEB = at(process.env.WEB, '127.0.0.1:4300'), LIVE = at(process.env.LIVE, '127.0.0.1:5090');
const tf = fs.readFileSync(new URL('../../infra/fastly.tf', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../../infra/trouble.html', import.meta.url), 'utf8').replace('__STATUS__', 'https://status.example.com');
const words = tf.match(/synthetic \{"(\{ "error".*? \})"\};/)[1];
const seconds = (name) => Number(tf.match(new RegExp(`name\\s+= "${name}"\\n\\s+address[\\s\\S]*?first_byte_timeout\\s+= (\\d+)`))[1]);
const WAIT = { api: seconds('api'), web: seconds('web'), live: seconds('live'), old: Number(tf.match(/bereq\.first_byte_timeout = (\d+)s/)[1]) * 1000 };

// the edge's first rules: how something may be asked for, what's never a script, and what nobody may say about themselves
const METHODS = new RegExp(/req\.method !~ "([^"]+)"/.exec(tf)[1]), SITE_FILE = new RegExp(/site_file = "([^"]+)"/.exec(tf)[1].replaceAll('\\\\', '\\'));
const AS_SCRIPT = new RegExp(/Sec-Fetch-Dest ~ "([^"]+)"/.exec(tf)[1]);
const NOT_THEIRS = [...tf.matchAll(/unset req\.http\.((?!X-Fastly)[A-Za-z-]+);/g)].map((m) => m[1].toLowerCase());
const COMES_THROUGH = new RegExp(/table\.lookup\(doors, "shut", "no"\) == "yes" && req\.url\.path !~ "([^"]+)"/.exec(tf)[1]);
// (and what every answer says, whoever's it is: keep to https from now on)
const KEEP_TO_HTTPS = /destination = "http\.Strict-Transport-Security"\s+source\s+= "\\"([^"\\]+)\\""/.exec(tf)[1];
let shut = false;
const refuse = (res, status) => res.writeHead(status, { 'x-tyrebiter': 'edge', 'x-edge': 'refused', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }).end();

const CITIES = JSON.parse(process.env.CITIES || 'null'); // { sydney: { api, web, live }, melbourne: { … } }
let inCharge = CITIES && Object.keys(CITIES)[0];
const SECRET = process.env.EDGE_SECRET || ''; // what the API and live prices know a request that came through here by
const kept = new Map(); // key → { status, headers, body, at, ttl, swr, sie, age }
const asking = new Map();
const number = (from, name) => Number(new RegExp(`(?:^|[,\\s])${name}=(\\d+)`).exec(from || '')?.[1] ?? 0);

/** One request to the website, the API or live prices. Rejects when it can't be reached or the first byte's too long coming. */
function origin(req, body, wait) {
  const to = /^\/api\/live(\?|$)/.test(req.url) ? 'live' : /^\/(api|go|c)\//.test(req.url) ? 'api' : 'web';
  return new Promise((ok, no) => {
    const headers = { ...req.headers, 'x-forwarded-proto': process.env.PROTO || 'http', 'x-forwarded-host': req.headers.host, 'x-received': String(req.received), ...(SECRET ? { 'x-edge-secret': SECRET } : {}) };
    const up = http.request({ ...(CITIES ? at(CITIES[inCharge][to]) : { api: API, web: WEB, live: LIVE }[to]), path: req.url, method: req.method, headers }, (r) => {
      clearTimeout(late);
      const parts = [];
      r.on('data', (d) => parts.push(d)).on('error', no).on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) }));
    });
    const late = setTimeout(() => up.destroy(new Error('first byte timeout')), wait ?? WAIT[to]);
    up.on('error', (e) => { clearTimeout(late); no(e); });
    up.end(body);
  });
}

function give(res, req, o, did, extra = {}) {
  const headers = { ...o.headers, ...extra, 'x-edge': did, ...(req.url.startsWith('/api/') ? { 'x-now': `${req.received} ${Date.now()}` } : {}) };
  delete headers['surrogate-control'];
  delete headers['transfer-encoding'];
  headers['content-length'] = o.body.length;
  res.writeHead(o.status, headers);
  res.end(req.method === 'HEAD' ? undefined : o.body);
}
const ageOf = (o) => Math.round(o.age + (Date.now() - o.at) / 1000);
const old = (o) => o && ageOf(o) < o.ttl + o.sie;

/** vcl_error: our own words, or our own page. */
function away(res, req) {
  const json = /^\/api\//.test(req.url) && !/text\/html/.test(req.headers.accept || '');
  give(res, req, { status: 503, headers: { 'x-tyrebiter': 'edge', 'cache-control': 'no-store', 'retry-after': '10', date: new Date().toUTCString(),
    'content-type': json ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8' }, body: Buffer.from(json ? words : page) }, 'our page');
}

/** Asked for once however many are waiting for it, and kept as long as it says. */
function ask(req, key, wait) {
  const already = key && asking.get(key);
  if (already) return already;
  const mine = origin(req, undefined, wait).then((r) => {
    const says = r.headers['surrogate-control'] || r.headers['cache-control'];
    const ttl = number(says, 'max-age'), private_ = /private|no-store/.test(r.headers['cache-control'] || '') || r.headers['set-cookie'];
    if (key && !private_ && r.status < 500 && r.status !== 429 && (ttl || r.headers['surrogate-control']))
      kept.set(key, { ...r, at: Date.now(), age: Number(r.headers.age) || 0, ttl, swr: number(says, 'stale-while-revalidate'), sie: number(says, 'stale-if-error') });
    return r;
  }).finally(() => { if (key) asking.delete(key); });
  if (key) asking.set(key, mine);
  return mine;
}

// (a real one's in no hurry to close a connection, and whoever's here isn't a browser, which asks again by itself when one's closed as it's used)
http.createServer({ keepAliveTimeout: 620_000 }, async (req, res) => {
  req.received = Date.now();
  res.setHeader('strict-transport-security', KEEP_TO_HTTPS);
  if (req.method === 'PURGE') return kept.clear(), res.end('forgotten\n');
  if (req.method === 'MOVE') {
    const to = Object.keys(CITIES ?? {}).find((c) => req.url === `/${c}`);
    if (to) inCharge = to;
    return res.writeHead(to ? 204 : 404).end();
  }
  // (the whole site shut by hand, and opened)
  if (req.method === 'LOCK' || req.method === 'UNLOCK') {
    shut = req.method === 'LOCK';
    return res.writeHead(204).end();
  }
  // (what nobody may ask for: strict_recv)
  const path = req.url.split('?')[0];
  if (!METHODS.test(req.method)) return refuse(res, 405);
  if (AS_SCRIPT.test(req.headers['sec-fetch-dest'] || '') && !SITE_FILE.test(path)) return refuse(res, 404);
  if (shut && !COMES_THROUGH.test(path)) return away(res, req);
  for (const h of NOT_THEIRS) delete req.headers[h];
  // (where somebody is, which the real edge knows for itself: here whoever's in front of this says it, "AU/QLD")
  const [country, region] = String(req.headers['x-seen-from'] ?? '').split('/');
  delete req.headers['x-seen-from'];
  if (country) Object.assign(req.headers, { 'x-geo-country': country }, region ? { 'x-geo-region': region } : {});
  const parts = [];
  for await (const d of req) parts.push(d);
  const get = req.method === 'GET' || req.method === 'HEAD';
  const takes = /\bbr\b/.test(req.headers['accept-encoding'] || '') ? 'br' : /\bgzip\b/.test(req.headers['accept-encoding'] || '') ? 'gzip' : '';
  const key = get ? `${req.headers.host} ${req.url} ${takes}` : null;
  const o = key && kept.get(key);
  if (o && ageOf(o) < o.ttl) return give(res, req, o, 'kept', { age: ageOf(o) });
  if (o && ageOf(o) < o.ttl + o.swr) {
    give(res, req, o, 'kept, being renewed', { age: ageOf(o) });
    ask(req, key).catch(() => undefined);
    return;
  }
  const copy = old(o) ? o : null;
  try {
    const r = key ? await ask(req, key, copy ? WAIT.old : undefined) : await origin(req, Buffer.concat(parts));
    if (r.status >= 500 || (r.status === 429 && !r.headers['x-tyrebiter'])) {
      if (copy) return give(res, req, copy, 'old copy', { age: ageOf(copy), 'x-old-copy': copy.headers['x-old-copy'] || '1' });
      if (!r.headers['x-tyrebiter']) return away(res, req);
    }
    give(res, req, r, 'asked');
  } catch {
    if (copy) give(res, req, copy, 'old copy', { age: ageOf(copy), 'x-old-copy': copy.headers['x-old-copy'] || '1' });
    else away(res, req);
  }
}).listen(Number(process.env.EDGE) || 8090, '127.0.0.1', () => console.log('the edge is on', process.env.EDGE || 8090));
