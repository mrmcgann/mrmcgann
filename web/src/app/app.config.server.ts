import { mergeApplicationConfig, ApplicationConfig, REQUEST, inject } from '@angular/core';
import { HTTP_TRANSFER_CACHE_ORIGIN_MAP } from '@angular/common/http';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';
import { SERVER_SITE_CONFIG, type SiteConfig } from './core/site';
import { EDGE_SECRET } from './core/api';

const env = (k: string, d = '') => process.env[k] || d;

/** The site's settings, from the server's environment (on Google Cloud: Cloud Run's environment and Secret Manager). */
function siteConfig(): SiteConfig {
  const req = inject(REQUEST, { optional: true });
  return {
    apiOrigin: env('API_ORIGIN', 'http://localhost:3000').replace(/\/$/, ''),
    publicOrigin: req ? new URL(req.url).origin : env('PUBLIC_ORIGIN', 'http://localhost:4000'),
    photoBase: env('PHOTO_BASE', '').replace(/\/$/, ''),
    testMode: env('TEST_MODE') === 'true',
    legalName: env('LEGAL_NAME', 'Tyrebiter'),
    abn: env('ABN'),
    phone: env('PHONE'),
    email: env('SUPPORT_EMAIL', 'help@tyrebiter.com.au'),
    address: env('ADDRESS'),
    securityEmail: env('SECURITY_EMAIL') || env('SUPPORT_EMAIL', 'help@tyrebiter.com.au'),
  };
}

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    { provide: SERVER_SITE_CONFIG, useFactory: siteConfig },
    { provide: EDGE_SECRET, useValue: env('EDGE_SECRET') },
    // the server calls the API directly; the browser calls the page's own origin: the same response, found again
    { provide: HTTP_TRANSFER_CACHE_ORIGIN_MAP, useFactory: () => { const c = inject(SERVER_SITE_CONFIG); return { [c.apiOrigin]: c.publicOrigin }; } },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
