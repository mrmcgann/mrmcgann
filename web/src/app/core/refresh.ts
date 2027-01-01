import { HttpErrorResponse, HttpResponse, type HttpInterceptorFn, type HttpRequest } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { catchError, from, switchMap, tap, throwError } from 'rxjs';
import { Session } from './session';
import { orAfter } from './steady';

/** Our API's own requests (any address whose path starts /api/), except logging in, joining and the rest that nobody has to be logged in for. */
export function refreshable(url: string): boolean {
  let path: string;
  try { path = new URL(url, 'https://tyrebiter.invalid').pathname; } catch { return false; }
  return /^\/api\/(?!auth\/(?:signin|join|forgot|callback|refresh|signout|passkey|not-me|device|keys))/.test(path);
}

/** How long something pressed waits for a fresh pass before whoever pressed it hears it hasn't been sent (milliseconds). */
const PRESS_WAITS = 12_000;

/**
 * A member's pass lasts a quarter of an hour (the tb_access cookie); the refresh cookie gets a new one. When the API says "sign in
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

/**
 * The word our API gave this page when somebody showed it who they are, sent with what the page asks from then on. It's kept here, in the
 * page's own memory, and nowhere else: a copy of what the browser keeps to stay logged in doesn't have it, so what matters can't be changed
 * with one. A page that's loaded again has none, and they're asked again. (Only ever in a browser: the server never logs anybody in.)
 */
let here = '';
const withHere = <T>(req: HttpRequest<T>) => (here && refreshable(req.url) ? req.clone({ setHeaders: { 'X-Here': here } }) : req);

/**
 * Something's wanted before a press is done: that they show it's them again ("fresh"), or a small sum on a device we don't know while
 * somebody's trying a lot of passwords ("puzzle"). It's seen to over the page they're on (core/first.ts, loaded only then), and the same
 * press is sent again, so no page has to know.
 */
export const firstThings: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);
  const ask = (r: HttpRequest<unknown>) => next(withHere(r)).pipe(tap((x) => {
    if (x instanceof HttpResponse && req.url.includes('/api/auth/') && typeof (x.body as { here?: unknown } | null)?.here === 'string') here = (x.body as { here: string }).here;
  }));
  return ask(req).pipe(
    catchError((e: unknown) =>
      e instanceof HttpErrorResponse && e.status === 403 && /^(fresh|puzzle)$/.test(e.error?.code)
        ? from(import('./first').then((m) => m.first(req, e, injector))).pipe(switchMap((again) => (again ? ask(again) : throwError(() => e))))
        : throwError(() => e)),
  );
};
