// The whole of Tyrebiter on this machine, as tests/attacks puts it up, with two differences: it isn't the live site (so the companies we haven't
// chosen yet have their practice stand-ins, and their pages have something on them), and the API's saved answers are laid over a few addresses
// (saved.mjs). Photos are all one of two pictures nobody's in.
import fs from 'node:fs';
import http from 'node:http';
import { ROOT } from '../load/lib.mjs';
import { Stage, AT, sleep } from '../attacks/stage.mjs';
import { Browser } from '../attacks/browser.mjs';
import { answer, saved } from './saved.mjs';

const ANSWERS = 5475, API = 5471;
export { AT, sleep };

const PICTURES = ['article-1.jpg', 'article-2.jpg'].map((f) => fs.readFileSync(`${ROOT}/tests/fixtures/api/${f}`));
const MAP = { light: fs.readFileSync(`${ROOT}/tests/fixtures/api/map-light.webp`), dark: fs.readFileSync(`${ROOT}/tests/fixtures/api/map-dark.webp`) };

export async function open(log = () => undefined) {
  const over = saved(); // address → what's said there
  // in front of the API, for the website's own server and everybody's browser alike
  const line = new http.Agent({ keepAlive: true, maxSockets: 256 });
  const front = http.createServer((req, res) => {
    const path = req.url.split('?')[0];
    const mine = /(?:^|; )saved=([a-z-]+)/.exec(req.headers.cookie ?? '')?.[1];
    const said = (req.method === 'GET' && (front.mine.get(mine)?.[path] ?? over[path])) || null;
    if (said) return void res.writeHead(200, { 'content-type': 'application/json', 'x-tyrebiter': 'api', 'cache-control': 'private, no-store' }).end(said);
    const up = http.request({ host: '127.0.0.1', port: API, path: req.url, method: req.method, headers: req.headers, agent: line }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.on('error', () => up.destroy());
    req.pipe(up);
  }).listen(ANSWERS, '127.0.0.1');
  front.mine = new Map();
  const practice = { Site__TestMode: 'true', Checks__Supplier: 'test', Checks__Reports: 'test', Checks__Valuer: 'test', Couriers__Supplier: 'test', Fuel__Guide: 'test', NewCars__Supplier: 'test', Early__On: 'false' };
  const s = await Stage.make(log, { kind: 'Development', api: practice, apiAt: ANSWERS });
  s.front2 = front;
  s.serve = (req, res) => {
    const path = req.url.split('?')[0];
    if (/^\/media\/.*map.*\.(webp|png)$|^\/api\/maps?\//.test(path)) return void res.writeHead(200, { 'content-type': 'image/webp' }).end(/dark/.test(req.url) ? MAP.dark : MAP.light) ?? true;
    if (path.startsWith('/media/')) return void res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=600' }).end(PICTURES[path.length % 2]) ?? true;
    return false;
  };
  s.chrome = await Browser.open({ trust: s.certs.fingerprint });
  /** These answers, for a browser that says so (`as(who, 'selling')`). */
  s.laid = (name, answers) => front.mine.set(name, Object.fromEntries(Object.entries(answers).map(([at, file]) => [at, answer(file)])));
  const close = s.close.bind(s);
  s.close = async () => { await s.chrome.close(); await close(); front.closeAllConnections(); front.close(); };
  return s;
}

/** How a page is looked at: a computer's screen, a phone's, and 320 wide, which is a computer's page at four times its size. */
export const SHAPES = {
  wide: { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
  phone: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
  narrow: { width: 320, height: 640, deviceScaleFactor: 1, mobile: false },
};
export const shape = (p, name) => p.send('Emulation.setDeviceMetricsOverride', SHAPES[name]);

/** What a browser was left holding, for the next one they open: being logged in is traded for a new one every quarter of an hour, and the old one's no good after. */
export async function keep(p, who) {
  if (!who) return;
  const { cookies } = await p.send('Network.getAllCookies');
  for (const c of cookies) if (who.v.jar.has(c.name)) who.v.jar.set(c.name, { ...who.v.jar.get(c.name), value: c.value });
}

/** A browser of somebody's own: theirs if they're a member here, and nobody's if not. */
export async function as(s, who, laid) {
  const p = await s.chrome.page({ apart: true });
  const cookie = (name, value, path = '/', flags = []) => p.send('Network.setCookie', { name, value, url: `${AT}${path}`, path, secure: true, httpOnly: flags.includes('httponly'), ...(flags.includes('samesite') ? { sameSite: 'Strict' } : {}) });
  if (who) {
    // (they may have logged in a while ago: a log-in's good for a quarter of an hour at a time)
    const r = await who.v.post('/api/auth/refresh');
    if (r.status !== 200) throw new Error(`${who.email} couldn't stay logged in: ${r.status} ${r.text.slice(0, 200)}`);
    await p.send('Network.setExtraHTTPHeaders', { headers: { 'X-From': who.v.from } });
    for (const [name, c] of who.v.jar) await cookie(name, c.value, c.path, c.flags);
  }
  if (laid) await cookie('saved', laid);
  return p;
}
