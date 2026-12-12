import { AngularNodeAppEngine, createNodeRequestHandler, isMainModule, writeResponseToNodeResponse } from '@angular/ssr/node';
import express from 'express';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

// The website's server (Cloud Run, behind Fastly). It renders every page on the server and says how long Fastly may
// keep it; /api never reaches it in production (Fastly sends that to the API), except where API_PROXY is set for a
// local or preview run.
const browserDistFolder = join(import.meta.dirname, '../browser');
const list = (v: string | undefined, d: string[]) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : d);

const app = express();
app.disable('x-powered-by');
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

// Local and preview runs only: /api and the sample photos pass through to the API.
const proxyTo = process.env['API_PROXY'];
if (proxyTo) {
  const target = new URL(proxyTo);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  app.use(['/api', '/sample-photos', '/go'], (req, res) => {
    const up = send({ protocol: target.protocol, hostname: target.hostname, port: target.port, method: req.method, path: req.originalUrl,
      headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
}

// Built files have hashed names: cached for a year everywhere.
app.use(express.static(browserDistFolder, { maxAge: '1y', immutable: true, index: false, redirect: false }));

app.use((req, res, next) => {
  angularApp.handle(req)
    .then((response) => {
      if (!response) return next();
      // Pages are the same for everyone (members' own parts load in the browser): Fastly keeps them for 15 seconds and
      // serves the old copy for a minute while it fetches a new one; browsers always ask again.
      const ok = response.status === 200;
      response.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
      response.headers.set('Surrogate-Control', ok ? 'max-age=15, stale-while-revalidate=60, stale-if-error=86400' : 'max-age=5');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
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
