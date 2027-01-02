import { AngularNodeAppEngine, createNodeRequestHandler, isMainModule } from '@angular/ssr/node';
import express from 'express';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import cluster from 'node:cluster';
import { createHash, timingSafeEqual } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { directorySitemap, marketSitemap, newSitemap, readingSitemap, robotsTxt, sitemapXml, type SitemapRows, vehicleSitemap } from '@/lib/sitemap';
import { SECURITY_HEADERS, contentSecurityPolicy, inlineScripts, ourScripts } from '@/lib/webSecurity';
import { appleAppSiteAssociation, assetLinks, securityTxt } from '@/lib/appLinks';
import { SITE_FILE, SITE_FILE_KEPT, siteFileType } from '@/lib/siteFiles';
import { statusPageFor } from '@/lib/steady';
import { isBot } from '@/lib/traffic';
import { TROUBLE_SCRIPT, troublePage } from '@/lib/troublePage';
import type { Drawing } from './app/core/steady';
import { builtHere, fingerprint } from './built';
import { hold } from './connections';
import { KeptPages, onlySaysWhereNext, squeezed, type Page } from './kept';
import { Pace } from './pace';
import { kindOf, Numbers } from './numbers';

// The website's server (Cloud Run, behind Fastly). It renders every page on the server and says how long Fastly may
// keep it; /api never reaches it in production (Fastly sends that to the API), except where API_PROXY is set for a
// local or preview run.
const browserDistFolder = join(import.meta.dirname, '../browser');
const list = (v: string | undefined, d: string[]) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : d);

const app = express();
app.disable('x-powered-by');
// Every answer, pages and files alike: no framing by another site, no guessing what a file is, no camera, location or
// payment access (src/lib/webSecurity.ts). Fastly adds HTTPS-only (HSTS); each page gets its content security policy
// where it's sent, below.
// And that it's ours, so the edge knows our own words about something going wrong from ones that only say we couldn't be
// reached (infra/fastly.tf).
app.use((_req, res, next) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  res.setHeader('X-Tyrebiter', 'web');
  next();
});
const angularApp = new AngularNodeAppEngine({
  // only our own hosts are rendered for (Angular's guard against forged Host headers)
  allowedHosts: list(process.env['NG_ALLOWED_HOSTS'], ['localhost', '127.0.0.1', 'tyrebiter.com.au', 'www.tyrebiter.com.au']),
  // Fastly and Google's front end say which host and scheme the visitor used
  trustProxyHeaders: list(process.env['NG_TRUST_PROXY_HEADERS'], ['x-forwarded-host', 'x-forwarded-proto']),
});

app.get('/healthz', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.send('ok'); });

// Which version this is (the commit it was built from), for the updater, which tries each one before anyone's sent to it, and on
// every page, so one that's left open knows its own (shared/afresh.ts) and a fault in a browser says whose it was.
const release = /^[0-9a-f]{7,40}$/.test(process.env['RELEASE'] || '') ? process.env['RELEASE']!.slice(0, 7) : 'local';
app.get('/healthz/version', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.type('text/plain').send(release); });

// Only Fastly may reach the website: in production it adds the edge secret (made by Terraform, kept in Secret Manager)
// to every request, and anything without it is refused, so nobody can go around the edge's cache and firewall by
// calling Cloud Run's own address. The health check above stays open (Cloud Run calls it directly); with no secret set
// (development, previews) everything is open.
const edgeSecret = Buffer.from(process.env['EDGE_SECRET'] || '');
if (edgeSecret.length) {
  app.use((req, res, next) => {
    const given = Buffer.from(String(req.headers['x-edge-secret'] || ''));
    if (given.length === edgeSecret.length && timingSafeEqual(given, edgeSecret)) return next();
    res.status(403).end();
  });
}

// A browser says what it wants a file for. Only what we built is ever given to one as a script, whatever else is at our address: not a
// photo somebody uploaded, nor an answer of ours with their words in it (the edge says the same for the rest of it: infra/fastly.tf).
app.use((req, res, next) => {
  if (/^(?:script|worker|sharedworker|serviceworker|audioworklet|paintworklet|xslt|embed|object)$/.test(String(req.headers['sec-fetch-dest'] || '')) && !SITE_FILE.test(req.path)) {
    res.status(404).setHeader('Cache-Control', 'no-store').end();
    return;
  }
  next();
});

// For search engines: robots.txt, the sitemap and IndexNow's key, from the website's own rules (src/lib/sitemap.ts, the
// first website's too) and the API's data, fetched straight from the API with the edge secret (never through a browser).
const apiOrigin = (process.env['API_ORIGIN'] || 'http://localhost:3000').replace(/\/$/, '');
const publicOrigin = (process.env['PUBLIC_ORIGIN'] || 'http://localhost:4000').replace(/\/$/, '');
const photoBase = (process.env['PHOTO_BASE'] || '').replace(/\/$/, '');
const photo = (path: string) => (/^https?:\/\//.test(path) || path.startsWith('/') ? path : `${photoBase}/lot-photos/${path}`);
async function fromApi(path: string): Promise<Response> {
  const secret = process.env['EDGE_SECRET'];
  const r = await fetch(`${apiOrigin}${path}`, { headers: secret ? { 'X-Edge-Secret': secret } : {}, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r;
}
// what this server's drawn, sent to be written down with the API's own numbers (numbers.ts)
const numbers = new Numbers(process.env['K_REVISION'] || release, async (body, ms) => {
  const secret = process.env['EDGE_SECRET'];
  const r = await fetch(`${apiOrigin}/api/numbers`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Edge-Secret': secret } : {}) }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`/api/numbers: ${r.status}`);
});
// (and what this version's made of, so our own robot can hold what anybody's given to it: built.ts)
const built = builtHere();
const rules = { https: publicOrigin.startsWith('https://'), media: [photoBase] };
numbers.built = built && release !== 'local' ? { release, files: built.files, scripts: [...built.scripts].map(fingerprint), policy: contentSecurityPolicy([], rules) } : null;
/** Every file's fingerprint, as the build writes them into a page. */
const EVERY_FILE = /<script type="importmap">[\s\S]*?<\/script>\s*/;
/** A search engine, a link's preview or the like, by its own account of itself. */
const bot = (req: express.Request) => isBot(req.headers['user-agent']);
/** Something of ours having a look (the updater, our own rounds): nobody's waiting for it. */
const ours = (req: express.Request) => /^Tyrebiter(-|HealthCheck)/.test(String(req.headers['user-agent'] || ''));
/** Fastly keeps it for `seconds` and serves the old copy while it fetches a new one (or while the API is down). */
const edgeFor = (res: express.Response, seconds: number) => {
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.setHeader('Surrogate-Control', `max-age=${seconds}, stale-while-revalidate=${seconds * 6}, stale-if-error=86400`);
};

app.get('/robots.txt', (_req, res) => {
  edgeFor(res, 3600);
  res.type('text/plain; charset=utf-8').send(robotsTxt(publicOrigin));
});
app.get('/sitemap.xml', async (_req, res) => {
  try {
    const rows = (await (await fromApi('/api/sitemap')).json()) as SitemapRows;
    // the pages beside a vehicle, while they're on (left out when it can't be asked)
    const on = await fromApi('/api/app/config').then((r) => r.json() as Promise<{ vehicle?: Parameters<typeof vehicleSitemap>[0]; value?: { shown?: boolean } }>).catch(() => null);
    edgeFor(res, 600);
    res.type('application/xml; charset=utf-8').send(sitemapXml([...marketSitemap(rows, publicOrigin, photo), ...newSitemap(publicOrigin), ...directorySitemap(rows, publicOrigin), ...readingSitemap(rows, publicOrigin), ...vehicleSitemap(on && { ...on.vehicle, value: on.value?.shown }, publicOrigin)]));
  } catch {
    res.status(503).setHeader('Cache-Control', 'no-store');
    res.end();
  }
});
// the key the clock names (the API's SeoEngine.KeyLocation): the API's own, at the site's root
app.get('/indexnow-key.txt', async (_req, res) => {
  try {
    const key = await (await fromApi('/api/indexnow-key.txt')).text();
    edgeFor(res, 86400);
    res.type('text/plain; charset=utf-8').send(key);
  } catch (e) {
    // (not found only when the API says there isn't one: a search engine that's told that stops trusting us)
    res.status(String(e).endsWith(': 404') ? 404 : 503).setHeader('Cache-Control', 'no-store');
    res.end();
  }
});

// The files that let links to our pages open the phone apps (src/lib/appLinks.ts): not found until the apps' ids are
// set, so Apple and Google never keep a wrong one. And security.txt, for reporting a hole to us privately.
const notSet = (res: express.Response) => { res.status(404).setHeader('Cache-Control', 'no-store'); res.end(); };
app.get('/.well-known/apple-app-site-association', (_req, res) => {
  const body = appleAppSiteAssociation(process.env['APPLE_TEAM_ID']);
  if (!body) return notSet(res);
  edgeFor(res, 3600);
  res.type('application/json').send(JSON.stringify(body));
});
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const body = assetLinks(process.env['ANDROID_CERT_SHA256']);
  if (!body) return notSet(res);
  edgeFor(res, 3600);
  res.type('application/json').send(JSON.stringify(body));
});
app.get('/.well-known/security.txt', (_req, res) => {
  edgeFor(res, 86400);
  res.type('text/plain; charset=utf-8').send(securityTxt(process.env['SECURITY_EMAIL'] || process.env['SUPPORT_EMAIL'] || 'help@tyrebiter.com.au', publicOrigin));
});

// Local and preview runs only: /api, /go, a creator's link (/c) and the sample photos pass through to the API.
const proxyTo = process.env['API_PROXY'];
if (proxyTo) {
  const target = new URL(proxyTo);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  app.use(['/api', '/sample-photos', '/go', '/c'], (req, res) => {
    const up = send({ protocol: target.protocol, hostname: target.hostname, port: target.port, method: req.method, path: req.originalUrl,
      headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
}

// Built files have hashed names: cached for a year everywhere.
app.use(express.static(browserDistFolder, { maxAge: '1y', immutable: true, index: false, redirect: false }));

// One this server hasn't got is another version's (src/lib/siteFiles.ts): it's where every version's are kept. One that isn't there
// either is never kept, as it may only be a moment early; and no page is drawn to say so.
const filesBase = (process.env['FILES_BASE'] || '').replace(/\/$/, '');
app.get(SITE_FILE, async (req, res) => {
  const file = filesBase ? await fetch(`${filesBase}${req.path}`, { signal: AbortSignal.timeout(8_000) }).then(async (r) => ({ status: r.status, body: r.ok ? Buffer.from(await r.arrayBuffer()) : null })).catch(() => null) : { status: 404, body: null };
  if (file?.body) {
    res.setHeader('Content-Type', siteFileType(req.path)!).setHeader('Cache-Control', SITE_FILE_KEPT).end(file.body);
    return;
  }
  const status = file && file.status < 500 ? 404 : 503;
  if (!ours(req) && !bot(req)) numbers.file(status);
  res.status(status).setHeader('Cache-Control', 'no-store').end();
});

// Pages only for the person on them (signing in, joining, an emailed link, an alert's /u/ link, their account and
// listings, a business's dealer dashboard, two-step sign-in and the staff pages): never kept at the edge or in a
// browser's cache, so an address carrying a code (a link's, or Stripe's on the way back) isn't stored.
export const PRIVATE_PAGES = /^\/(?:signin|join|forgot|reset|auth|oauth|account|watchlist|u|not-me|admin|security|dealer)(?:\/|$)|^\/sell\/(?:new|dashboard|agreement|shipping-templates)(?:\/|$)/;
/** Never an old copy: what's working and what isn't, which is what an old copy would get wrong. */
const NEVER_OLD = /^\/status\/?$/;
// Public, but kept out of search engines: a member's profile (member names can be people's own).
export const NOINDEX_PAGES = /^\/members\//;

// Drawn a moment ago, a page is given again as it is (kept.ts). One of the pages only for the person on them is the same for
// everyone too, as nothing of theirs is drawn here: those with nothing in their address but where to go next are kept in this
// server's memory a minute (everyone logs in or joins at once when it matters most), never at the edge or in a browser.
const kept = new KeptPages();

// And one machine asking for page after page is held to so many drawn a minute (pace.ts): over it, they get this page of ours, which opens the
// one they wanted by itself a little later.
const pace = new Pace(240);

// When the API didn't answer about what a page is for, the page would say that isn't there, or that there's nothing for sale. So
// that's never sent: the edge gives its last good copy instead (infra/fastly.tf), or this page of ours, which opens the one they
// wanted as soon as it can. Nor is anyone kept waiting: a page that isn't drawn in time gets the same.
const LONGEST = 10_000;
const troubleHtml = Buffer.from(troublePage({ status: statusPageFor(publicOrigin), scriptHash: createHash('sha256').update(TROUBLE_SCRIPT, 'utf8').digest('base64') }), 'utf8');
const trouble = (status: 429 | 500 | 503): Page => ({
  status, html: troubleHtml,
  headers: [['content-type', 'text/html; charset=utf-8'], ['cache-control', 'no-store'], ['retry-after', '10'], ['x-robots-tag', 'noindex']],
});

async function draw(req: express.Request): Promise<Page | null> {
  const drawing: Drawing = { unanswered: false, behind: 0, bot: bot(req) };
  let late: ReturnType<typeof setTimeout> | undefined;
  const response = await Promise.race([
    angularApp.handle(req, drawing),
    new Promise<'late'>((ok) => { late = setTimeout(() => ok('late'), LONGEST); }),
  ]).finally(() => clearTimeout(late));
  if (response === 'late' || drawing.unanswered) return trouble(503);
  if (!response) return null;
  // Pages are the same for everyone (members' own parts load in the browser): Fastly keeps them for 15 seconds and
  // serves the old copy for a minute while it fetches a new one; browsers always ask again.
  const ok = response.status === 200;
  if (PRIVATE_PAGES.test(req.path)) {
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.delete('Surrogate-Control');
  } else {
    response.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    response.headers.set('Surrogate-Control', !ok ? 'max-age=5' : NEVER_OLD.test(req.path) ? 'max-age=15, stale-while-revalidate=60' : 'max-age=15, stale-while-revalidate=60, stale-if-error=86400');
  }
  if (NOINDEX_PAGES.test(req.path)) response.headers.set('X-Robots-Tag', 'noindex, follow');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // when what's on it was so goes with it, so one the edge gives out later can say how old it is (core/steady.ts). And each page's own files
  // say what they have to be (their fingerprints, in the tags: a browser runs nothing else), but not the other 290, which is all the map is:
  // it'd weigh as much as the page, and they can't be changed where they're kept (infra/update.tf)
  const html = (await response.text()).replace(EVERY_FILE, '').replace('<html', `<html data-release="${release}" data-drawn="${new Date(Date.now() - drawing.behind * 1000).toISOString()}"`);
  // a page's content security policy: our own address, and the scripts we wrote into this page by their fingerprints. Any other that's in
  // it isn't given one, so no browser runs it, and our team hears (it's something typed that got through as it was)
  if ((response.headers.get('content-type') || '').includes('text/html')) {
    const { ours, others } = built ? ourScripts(html, built.scripts) : { ours: inlineScripts(html), others: [] };
    for (const code of others) numbers.strange(req.path, code);
    response.headers.set('Content-Security-Policy', contentSecurityPolicy(ours.map(fingerprint), rules));
  }
  response.headers.delete('content-length');
  return { status: response.status, headers: [...response.headers], html: Buffer.from(html, 'utf8'), nowhere: drawing.nowhere };
}

app.use(async (req, res, next) => {
  // counted once it's been sent (not the updater's own looking, and not one nobody waited for; and a search engine's isn't
  // among what people do: it reads every page there is on some nights, and none on others)
  const from = performance.now();
  let drew = false, nowhere = false;
  if (!ours(req)) res.on('finish', () => { if (res.statusCode !== 429) numbers.count(res.statusCode, drew ? performance.now() - from : null, bot(req) ? null : kindOf(req.path, PRIVATE_PAGES.test(req.path), nowhere)); });
  const drawn = async () => {
    if (!pace.one(String(req.headers['fastly-client-ip'] ?? '') || undefined)) return trouble(429);
    drew = true;
    return draw(req);
  };
  try {
    const mine = PRIVATE_PAGES.test(req.path);
    const seconds = req.method !== 'GET' && req.method !== 'HEAD' ? 0 : !mine ? 10 : onlySaysWhereNext(req.originalUrl) ? 60 : 0;
    const page = seconds > 0 ? await kept.get(`${req.headers['x-forwarded-host'] || req.headers.host} ${req.originalUrl}`, seconds, drawn) : await drawn();
    if (!page) return next();
    nowhere = !!page.nowhere;
    const { body, encoding } = await squeezed(page, String(req.headers['accept-encoding'] || ''));
    res.status(page.status);
    for (const [k, v] of page.headers) res.setHeader(k, v);
    res.setHeader('Vary', 'Accept-Encoding');
    if (encoding) res.setHeader('Content-Encoding', encoding);
    res.setHeader('Content-Length', body.length);
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (e) {
    if (res.headersSent) return next(e);
    // (an address is anybody's to write: said in one line, whatever's in it)
    console.error("%s couldn't be drawn", JSON.stringify(req.path.slice(0, 300)), e);
    const page = trouble(500);
    res.status(page.status);
    for (const [k, v] of page.headers) res.setHeader(k, v);
    res.end(req.method === 'HEAD' ? undefined : page.html);
  }
});

function listen() {
  const port = process.env['PORT'] || 4000;
  const server = app.listen(port, (error) => {
    if (error) throw error;
    console.log(`Tyrebiter website listening on http://localhost:${port}`);
  });
  const stop = hold(server);
  void numbers.save();
  setInterval(() => void numbers.save(), 5_000).unref();
  // told to stop (a new version, or fewer needed): what's being drawn is finished first, and what's been counted sent
  process.on('SIGTERM', () => {
    numbers.told = true;
    void numbers.save(1_000);
    const go = () => void numbers.save(1_000).finally(() => process.exit(0));
    stop(go);
    setTimeout(go, 8_000).unref();
  });
}

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  // Drawing a page is all processor, and a process only ever uses one: so there's one for each the machine has. One that
  // stops is started again; if they keep stopping, all of it does, and Cloud Run starts a new one
  const processes = Number(process.env['WEB_PROCESSES']) || availableParallelism();
  if (processes > 1 && cluster.isPrimary) {
    const stopped: number[] = [];
    let ending = false;
    for (let i = 0; i < processes; i++) cluster.fork();
    cluster.on('exit', (_worker, code, signal) => {
      if (ending) {
        if (!Object.keys(cluster.workers ?? {}).length) process.exit(0);
        return;
      }
      console.error(`One of the website's processes stopped (${signal || code})`);
      stopped.push(Date.now());
      if (stopped.filter((at) => Date.now() - at < 60_000).length > 5 * processes) process.exit(1);
      cluster.fork();
    });
    process.on('SIGTERM', () => {
      ending = true;
      for (const w of Object.values(cluster.workers ?? {})) w?.kill('SIGTERM');
    });
  } else {
    listen();
  }
}

export const reqHandler = createNodeRequestHandler(app);
