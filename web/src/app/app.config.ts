import { ApplicationConfig, ErrorHandler, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideClientHydration, withEventReplay, withHttpTransferCacheOptions } from '@angular/platform-browser';
import { routes } from './app.routes';
import { refreshExpired } from './core/refresh';
import { ReportingErrorHandler } from './core/counters';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // errors in the browser go to Site health too (core/counters.ts), as the first website's ErrorReporter sends them
    { provide: ErrorHandler, useClass: ReportingErrorHandler },
    provideRouter(routes, withComponentInputBinding(), withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' })),
    // a member's pass is refreshed when it runs out, and the request tried again (core/refresh.ts)
    provideHttpClient(withFetch(), withInterceptors([refreshExpired])),
    // what the server fetched is handed to the browser with the page, so nothing is fetched twice
    provideClientHydration(withEventReplay(), withHttpTransferCacheOptions({ includePostRequests: false })),
  ],
};
