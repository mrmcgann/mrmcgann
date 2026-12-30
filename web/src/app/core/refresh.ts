import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { Session } from './session';
import { orAfter } from './steady';

/** Our API's own requests (any address whose path starts /api/), except signing in itself. */
export function refreshable(url: string): boolean {
  let path: string;
  try { path = new URL(url, 'https://tyrebiter.invalid').pathname; } catch { return false; }
  return path.startsWith('/api/') && !path.startsWith('/api/auth/');
}

/** How long something pressed waits for a fresh pass before whoever pressed it hears it hasn't been sent (milliseconds). */
const PRESS_WAITS = 12_000;

/**
 * A member's pass lasts an hour (the tb_access cookie); the refresh cookie gets a new one. When the API says "sign in
 * first" to someone the tb_in cookie says is signed in, the pass is refreshed once and the request tried again; if we say
 * they have to sign in again, they're signed out (the API clears the cookies) and the page says so. While we aren't
 * answering, what a page shows waits for it, and something pressed is never sent long after it was.
 */
export const refreshExpired: HttpInterceptorFn = (req, next) => {
  const session = inject(Session);
  if (!session.browser || !refreshable(req.url)) return next(req);
  return next(req).pipe(
    catchError((e: unknown) =>
      e instanceof HttpErrorResponse && e.status === 401 && session.hasCookie()
        ? from<Promise<boolean | null>>(req.method === 'GET' ? session.refresh() : orAfter(session.refresh(), PRESS_WAITS, null)).pipe(
            switchMap((ok) => (ok ? next(req) : throwError(() => (ok === null ? new HttpErrorResponse({ status: 0, url: req.url }) : e)))))
        : throwError(() => e)),
  );
};
