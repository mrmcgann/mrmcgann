// What the website's server can do: each kind of page by itself, as Fastly asks for the ones it hasn't got.
//   API_ORIGIN=… PORT=4300 node web/dist/web/server/server.mjs    (README.md)
//   node tests/load/site.mjs [--seconds 8] [--people 16]
import fs from 'node:fs';
import http from 'node:http';
import { LOT0, SIZE, pick, stats } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const SITE = new URL(process.env.LOAD_SITE || 'http://127.0.0.1:4300');
const SECONDS = Number(option('seconds', 8));
const PEOPLE = Number(option('people', 16));
const only = option('only', null);
const agent = new http.Agent({ keepAlive: true, maxSockets: 4096 });

const get = (path) => new Promise((done) => {
  const from = performance.now();
  http.get({ host: SITE.hostname, port: SITE.port, path, agent, headers: { Accept: 'text/html', 'User-Agent': 'load' } }, (res) => {
    let bytes = 0;
    res.on('data', (d) => (bytes += d.length));
    res.on('end', () => done({ status: res.statusCode, ms: performance.now() - from, bytes }));
  }).on('error', () => done({ status: 0, ms: performance.now() - from, bytes: 0 }));
});

/** The processor time every one of the website's processes has used, in milliseconds. */
function used() {
  let ms = 0;
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (!fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('server/server.mjs')) continue;
      const line = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const f = line.slice(line.lastIndexOf(')') + 2).split(' ');
      ms += (Number(f[11]) + Number(f[12])) * 10;
    } catch { /* it ended while we looked */ }
  }
  return ms;
}

const cats = ['cars', 'motorbikes', 'trucks', 'boats', 'caravans', 'car-parts'];
const pages = {
  'the home page': () => '/',
  'a listing': () => `/lot/${LOT0 + 1 + pick(SIZE.LIVE)}`,
  'a search': () => `/auctions?cat=${cats[pick(cats.length)]}&max=${1000 * (1 + pick(90))}`,
  'joining': () => '/join',
  'logging in': () => `/signin?next=%2Flot%2F${LOT0 + 1 + pick(SIZE.LIVE)}`,
  'my watchlist': () => '/watchlist',
  'help': () => '/help',
};
for (const [kind, path] of Object.entries(pages)) {
  if (only && !kind.includes(only)) continue;
  for (let i = 0; i < 30; i++) await get(path()); // warm
  const times = [];
  const said = {};
  let going = true;
  let bytes = 0;
  setTimeout(() => (going = false), SECONDS * 1000);
  const before = used();
  const from = performance.now();
  await Promise.all(Array.from({ length: PEOPLE }, async () => {
    while (going) {
      const r = await get(path());
      times.push(r.ms);
      bytes += r.bytes;
      said[r.status] = (said[r.status] ?? 0) + 1;
    }
  }));
  const s = stats(times);
  const seconds = (performance.now() - from) / 1000;
  console.log(`${kind.padEnd(16)} ${(s.n / seconds).toFixed(0).padStart(5)} a second, ${((used() - before) / s.n).toFixed(1).padStart(5)} ms of processor each, half in ${s.p50} ms, 99% in ${s.p99} ms, ${(bytes / s.n / 1024).toFixed(0)} KB, ${JSON.stringify(said)}`);
}
