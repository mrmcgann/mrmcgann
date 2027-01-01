import { mergeApplicationConfig, ApplicationConfig, REQUEST, inject } from '@angular/core';
import { HTTP_TRANSFER_CACHE_ORIGIN_MAP } from '@angular/common/http';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';
import { SERVER_SITE_CONFIG, type SiteConfig } from './core/site';
import { EDGE_SECRET } from './core/api';
import { ON_SERVER } from './core/steady';
import { onServer } from './core/steady.server';

const env = (k: string, d = '') => process.env[k] || d;

// What the menus show beside a vehicle (history reports, inspections, mechanics), Value my car, couriers, Reviews & advice and the
// New Car Showroom: the API's word on what's on, asked for once a minute whoever's being served, and never waited for (until it has answered, the menus leave them out).
let vehicle: SiteConfig['vehicle'];
let value: SiteConfig['value'];
let couriers: SiteConfig['couriers'];
let reading: SiteConfig['reading'];
let showroom: SiteConfig['showroom'];
let vehicleAt = 0;
function askVehicle(api: string): void {
  if (Date.now() - vehicleAt < 60_000) return;
  vehicleAt = Date.now();
  const secret = env('EDGE_SECRET');
  // (our own server asking, not anybody who came: the API's VersionNumbers.Ours())
  void fetch(`${api}/api/app/config`, { headers: { 'User-Agent': 'Tyrebiter-Website', ...(secret ? { 'X-Edge-Secret': secret } : {}) }, signal: AbortSignal.timeout(10_000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ vehicle?: { report?: number | null; inspections?: boolean; mechanics?: boolean }; value?: { shown?: boolean }; couriers?: boolean; reading?: boolean; showroom?: SiteConfig['showroom'] }>) : null))
    .then((c) => {
      if (!c) return;
      vehicle = { report: c.vehicle?.report != null, inspections: c.vehicle?.inspections === true, mechanics: c.vehicle?.mechanics === true };
      value = c.value?.shown === true;
      couriers = c.couriers === true;
      reading = c.reading === true;
      // only a partner's https address is ever put in a menu
      showroom = c.showroom?.show === 'ours' || (c.showroom?.show === 'partner' && /^https:\/\//.test(c.showroom.url)) ? c.showroom : null;
    })
    .catch(() => undefined);
}

/** The site's settings, from the server's environment (on Google Cloud: Cloud Run's environment and Secret Manager). */
function siteConfig(): SiteConfig {
  const req = inject(REQUEST, { optional: true });
  const apiOrigin = env('API_ORIGIN', 'http://localhost:3000').replace(/\/$/, '');
  askVehicle(apiOrigin);
  return {
    apiOrigin,
    publicOrigin: req ? new URL(req.url).origin : env('PUBLIC_ORIGIN', 'http://localhost:4000'),
    photoBase: env('PHOTO_BASE', '').replace(/\/$/, ''),
    testMode: env('TEST_MODE') === 'true',
    legalName: env('LEGAL_NAME', 'Tyrebiter'),
    abn: env('ABN'),
    phone: env('PHONE'),
    email: env('SUPPORT_EMAIL', 'help@tyrebiter.com.au'),
    address: env('ADDRESS'),
    securityEmail: env('SECURITY_EMAIL') || env('SUPPORT_EMAIL', 'help@tyrebiter.com.au'),
    vehicle,
    value,
    couriers,
    reading,
    showroom,
  };
}

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    { provide: SERVER_SITE_CONFIG, useFactory: siteConfig },
    { provide: EDGE_SECRET, useValue: env('EDGE_SECRET') },
    // how long a page waits for the API, and what happens when it doesn't answer
    { provide: ON_SERVER, useValue: onServer },
    // the server calls the API directly; the browser calls the page's own origin: the same response, found again
    { provide: HTTP_TRANSFER_CACHE_ORIGIN_MAP, useFactory: () => { const c = inject(SERVER_SITE_CONFIG); return { [c.apiOrigin]: c.publicOrigin }; } },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
