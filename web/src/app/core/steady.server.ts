import { HttpErrorResponse, HttpResponse, type HttpEvent, type HttpInterceptorFn } from '@angular/common/http';
import { REQUEST_CONTEXT, inject } from '@angular/core';
import { Observable, catchError, defer, switchMap, tap, throwError, timer } from 'rxjs';
import { noAnswer, saysNothing } from '@/lib/steady';
import { EXTRA, Steady, agedBy, within, type Drawing } from './steady';

/**
 * How long the server gives the API (milliseconds): each try at what a page is about, all of them together, and something it
 * can do without. After so many in a row with no answer, one's asked every so often to see, and no page waits for the rest.
 */
const SERVER = { read: 3_000, whole: 5_500, extra: 1_500, few: 4, again: 2_000 } as const;
/** (this server's: every page it's drawing goes by the same one) */
const api = { missed: 0, asked: 0 };

/**
 * On the server: a page is only waited for so long, and one that's about something nobody answered is never sent as if it
 * weren't there (server.ts sends the edge an error instead, and it has the last good copy).
 */
export const onServer: HttpInterceptorFn = (asked, next) => {
  if (asked.method !== 'GET') return next(asked);
  // (a page for a search engine: the API doesn't count it among what people do)
  const req = (inject(REQUEST_CONTEXT, { optional: true }) as Drawing | null)?.bot ? asked.clone({ setHeaders: { 'X-For': 'bot' } }) : asked;
  const keep = inject(Steady);
  const extra = req.context.get(EXTRA);
  const began = Date.now();
  const once = (ms: number): Observable<HttpEvent<unknown>> => defer(() => {
    if (api.missed >= SERVER.few && Date.now() - api.asked < SERVER.again)
      return throwError(() => new HttpErrorResponse({ status: 0, statusText: "Not asked: the API isn't answering", url: req.url }));
    api.asked = Date.now();
    return within(req, next, ms).pipe(tap({
      next: (e) => {
        if (!(e instanceof HttpResponse)) return;
        api.missed = 0;
        if (!extra) keep.behind(agedBy(e));
      },
      error: (e: unknown) => { api.missed = e instanceof HttpErrorResponse && noAnswer(e.status, e.error) ? api.missed + 1 : 0; },
    }));
  });
  if (extra) return once(SERVER.extra);
  const go = (again: boolean): Observable<HttpEvent<unknown>> => once(SERVER.read).pipe(
    catchError((e: unknown) => {
      if (!(e instanceof HttpErrorResponse) || !saysNothing(e.status, e.error)) return throwError(() => e);
      if (again && noAnswer(e.status, e.error) && api.missed < SERVER.few && Date.now() - began < SERVER.whole - SERVER.read)
        return timer(150 + Math.random() * 200).pipe(switchMap(() => go(false)));
      keep.unanswered();
      return throwError(() => e);
    }),
  );
  return go(true);
};
