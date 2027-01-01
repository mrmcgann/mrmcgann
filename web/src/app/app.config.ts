import { ApplicationConfig, ErrorHandler, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withNavigationErrorHandler } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideClientHydration, withEventReplay, withHttpTransferCacheOptions } from '@angular/platform-browser';
import { routes } from './app.routes';
import { firstThings, refreshExpired } from './core/refresh';
import { pageDidntCome, steady } from './core/steady';
import { ReportingErrorHandler } from './core/counters';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // errors in the browser go to Site health too (core/counters.ts), as the first website's ErrorReporter sends them
    { provide: ErrorHandler, useClass: ReportingErrorHandler },
    provideRouter(routes, withComponentInputBinding(), withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
      withNavigationErrorHandler(pageDidntCome)),
    // a member's pass is refreshed when it runs out, and the request tried again (core/refresh.ts); and whatever has no answer is
    // asked for again until it has, a press always under the same name (core/steady.ts). One that needs something first is sent again after it
    provideHttpClient(withFetch(), withInterceptors([firstThings, refreshExpired, steady])),
    // what the server fetched is handed to the browser with the page, so nothing is fetched twice
    provideClientHydration(withEventReplay(), withHttpTransferCacheOptions({ includePostRequests: false })),
  ],
};
