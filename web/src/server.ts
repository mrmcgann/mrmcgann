import { AngularNodeAppEngine, createNodeRequestHandler, isMainModule, writeResponseToNodeResponse } from '@angular/ssr/node';
import express from 'express';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHash, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { directorySitemap, marketSitemap, readingSitemap, robotsTxt, sitemapXml, type SitemapRows, vehicleSitemap } from '@/lib/sitemap';
import { SECURITY_HEADERS, contentSecurityPolicy, inlineScripts } from '@/lib/webSecurity';
import { appleAppSiteAssociation, assetLinks, securityTxt } from '@/lib/appLinks';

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
app.use((_req, res, next) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  next();
});
const angularApp = new AngularNodeAppEngine({
  // only our own hosts are rendered for (Angular's guard against forged Host headers)
  allowedHosts: list(process.env['NG_ALLOWED_HOSTS'], ['localhost', '127.0.0.1', 'tyrebiter.com.au', 'www.tyrebiter.com.au']),
  // Fastly and Google's front end say which host and scheme the visitor used
  trustProxyHeaders: list(process.env['NG_TRUST_PROXY_HEADERS'], ['x-forwarded-host', 'x-forwarded-proto']),
});

app.get('/healthz', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.send('ok'); });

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
    res.type('application/xml; charset=utf-8').send(sitemapXml([...marketSitemap(rows, publicOrigin, photo), ...directorySitemap(rows, publicOrigin), ...readingSitemap(rows, publicOrigin), ...vehicleSitemap(on && { ...on.vehicle, value: on.value?.shown }, publicOrigin)]));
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
  } catch {
    res.status(404).setHeader('Cache-Control', 'no-store');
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

// Pages only for the person on them (signing in, joining, an emailed link, an alert's /u/ link, their account and
// listings, a business's dealer dashboard, two-step sign-in and the staff pages): never kept at the edge or in a
// browser's cache, so an address carrying a code (a link's, or Stripe's on the way back) isn't stored.
export const PRIVATE_PAGES = /^\/(?:signin|join|forgot|reset|auth|oauth|account|watchlist|u|admin|security|dealer)(?:\/|$)|^\/sell\/(?:new|dashboard|agreement|shipping-templates)(?:\/|$)/;
// Public, but kept out of search engines: a member's profile (member names can be people's own).
export const NOINDEX_PAGES = /^\/members\//;

app.use((req, res, next) => {
  angularApp.handle(req)
    .then(async (response) => {
      if (!response) return next();
      // Pages are the same for everyone (members' own parts load in the browser): Fastly keeps them for 15 seconds and
      // serves the old copy for a minute while it fetches a new one; browsers always ask again.
      const ok = response.status === 200;
      if (PRIVATE_PAGES.test(req.path)) {
        response.headers.set('Cache-Control', 'private, no-store');
        response.headers.delete('Surrogate-Control');
      } else {
        response.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
        response.headers.set('Surrogate-Control', ok ? 'max-age=15, stale-while-revalidate=60, stale-if-error=86400' : 'max-age=5');
      }
      if (NOINDEX_PAGES.test(req.path)) response.headers.set('X-Robots-Tag', 'noindex, follow');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      // a page's content security policy: our own address, and this page's own inline scripts by fingerprint
      if ((response.headers.get('content-type') || '').includes('text/html')) {
        const html = await response.text();
        const hashes = inlineScripts(html).map((code) => createHash('sha256').update(code, 'utf8').digest('base64'));
        response.headers.set('Content-Security-Policy', contentSecurityPolicy(hashes, { https: publicOrigin.startsWith('https://'), media: [photoBase] }));
        response.headers.delete('content-length');
        return writeResponseToNodeResponse(new Response(html, { status: response.status, statusText: response.statusText, headers: response.headers }), res);
      }
      return writeResponseToNodeResponse(response, res);
    })
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) throw error;
    console.log(`Tyrebiter website listening on http://localhost:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
