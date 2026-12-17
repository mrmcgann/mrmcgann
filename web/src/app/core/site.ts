import { Injectable, InjectionToken, TransferState, inject, makeStateKey } from '@angular/core';

/** What the site needs to know at run time (set on the server from its environment, then handed to the browser). */
export interface SiteConfig {
  /** where the API is, for the server's own requests (the browser uses the page's origin) */
  apiOrigin: string;
  /** the public origin of this request (so the server's cached responses are found again in the browser) */
  publicOrigin: string;
  /** public storage, for listing photos stored by path */
  photoBase: string;
  testMode: boolean;
  legalName: string;
  abn: string;
  phone: string;
  email: string;
}

export const SERVER_SITE_CONFIG = new InjectionToken<SiteConfig>('Tyrebiter site config, on the server');
const KEY = makeStateKey<SiteConfig>('tb-site');
const DEFAULTS: SiteConfig = { apiOrigin: '', publicOrigin: '', photoBase: '', testMode: false, legalName: 'Tyrebiter', abn: '', phone: '', email: 'help@tyrebiter.com.au' };

@Injectable({ providedIn: 'root' })
export class Site {
  readonly config: SiteConfig;

  constructor() {
    const state = inject(TransferState);
    const server = inject(SERVER_SITE_CONFIG, { optional: true });
    if (server) {
      // never hand the browser the server's internal API address
      state.set(KEY, { ...server, apiOrigin: '' });
      this.config = server;
    } else {
      this.config = state.get(KEY, DEFAULTS);
    }
  }

  /** A store's logo or banner (migration 49), in the public store-images folder. */
  storeImage(path: string): string {
    return /^https?:\/\//.test(path) || path.startsWith('/') ? path : `${this.config.photoBase}/store-images/${path}`;
  }

  /** A listing photo's address: a full URL or a site path as it is, otherwise a path in the public photo store. */
  photo(path: string | null | undefined): string | null {
    if (!path) return null;
    return /^https?:\/\//.test(path) || path.startsWith('/') ? path : `${this.config.photoBase}/lot-photos/${path}`;
  }
}
