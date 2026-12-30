import { isPlatformBrowser } from '@angular/common';
import { HttpContextToken, HttpErrorResponse, HttpResponse, type HttpEvent, type HttpHandlerFn, type HttpInterceptorFn, type HttpRequest } from '@angular/common/http';
import { DestroyRef, Injectable, InjectionToken, PLATFORM_ID, REQUEST_CONTEXT, computed, inject, signal } from '@angular/core';
import type { NavigationError } from '@angular/router';
import { NEVER, Observable, Subject, catchError, defer, filter, finalize, firstValueFrom, fromEvent, merge, mergeMap, of, race, switchMap, take, takeWhile, tap, throwError, timer } from 'rxjs';
import { STEADY, noAnswer, oldBy, pressAgain, pressSaid, saysNothing, waitBefore } from '@/lib/steady';
import { clockAhead, clockSaid, clockTuned, type ClockRange } from '@/lib/serverClock';

/** Something a page does without when it doesn't come (a row of extras, what's on in a menu): asked once, and no page is held up or given up on for it. */
export const EXTRA = new HttpContextToken<boolean>(() => false);
/** Something asked again every few seconds anyway (a live price): its next time round is soon enough. */
export const POLL = new HttpContextToken<boolean>(() => false);

/** What the server drawing a page is told by it (server.ts): something it's about got no answer, so what was drawn isn't true; and how old what it's about is (seconds). */
export interface Drawing { unanswered: boolean; behind: number }
/** How the server drawing a page asks the API (core/steady.server.ts), which is nothing the browser needs to carry. */
export const ON_SERVER = new InjectionToken<HttpInterceptorFn>('how the server asks the API');

/** What isn't somebody's own press, or has no name to be told apart by: counting a visit, an error sent to us, a view of an ad. */
const QUIET = /^\/api\/(?:t|errors|ads\/seen|lots\/\d+\/view)$/;
/** Logging in is never told apart by a name (the API keeps no answers to it), so it's never sent twice by itself. */
const NAMELESS = /^\/api\/auth\//;

const ours = (url: string): string | null => {
  try {
    const path = new URL(url, 'https://tyrebiter.invalid').pathname;
    return path.startsWith('/api/') ? path : null;
  } catch {
    return null;
  }
};

/** Whether we said there's no such thing, rather than that we couldn't say: only then is a page "not found", or a list empty. */
export const notThere = (e: unknown): boolean => e instanceof HttpErrorResponse && (e.status === 404 || e.status === 410 || e.status === 400);

/** An answer's headers, however it was asked for. */
type Answered = { headers: { get(name: string): string | null } | null };

/** How old an answer is (seconds) when it's a last good copy: src/lib/steady.ts. */
export const agedBy = (res: Answered): number => oldBy(res.headers?.get('X-Old-Copy'), res.headers?.get('Age'));

/**
 * Whether Tyrebiter's answering, as this page has found: what the strip across the top says (shared/trouble-strip.ts), and when
 * each thing that's had no answer is asked for again.
 */
@Injectable({ providedIn: 'root' })
export class Steady {
  readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly drawing = inject(REQUEST_CONTEXT, { optional: true }) as Drawing | null;

  /** nothing's had an answer for a little while */
  private readonly lost = signal(false);
  /** how many things on this page have been asked for again and again for a little while */
  private readonly stuck = signal(0);
  /** we've only just started answering again, and what was waiting is on its way */
  private readonly just = signal(false);
  /** something on this page went wrong on our side, however often it was asked for */
  private readonly broken = signal(false);
  readonly offline = signal(false);
  readonly state = computed<'reaching' | 'some' | 'broken' | null>(() => (this.lost() ? 'reaching' : this.broken() ? 'broken' : this.stuck() > 0 && !this.just() ? 'some' : null));

  /** when the page itself was drawn, if that was a while before it was opened: the edge's last good copy */
  private readonly drawn = signal<number | null>(null);
  /** and each answer on it that was a last good copy, old enough to say so, with when it was from */
  private readonly copies = signal<ReadonlyMap<string, number>>(new Map());
  /** when we last had an answer, once there aren't any */
  private readonly since = signal<number | null>(null);
  /** how old the oldest thing on this page is (milliseconds, by the server's clock); null while it's all new */
  readonly from = computed(() => {
    const all = [...this.copies().values()];
    if (this.drawn() !== null) all.push(this.drawn()!);
    if ((this.lost() || this.offline()) && this.since() !== null) all.push(this.since()!);
    return all.length ? Math.min(...all) : null;
  });

  private pageAt: number | null = null;
  private heardAt: number | null = null;
  /** how far our clock is ahead of the browser's steady one, whether that's from more than an ordinary date (to the second), and
   *  how far apart the device's own clock and its steady one were then */
  private clock: ClockRange | null = null;
  private exact = false;
  private apart = 0;
  private looking: ReturnType<typeof setTimeout> | null = null;
  private checking = false;
  private round = 0;
  private over = false;
  private readonly soon = new Subject<void>();
  /** presses we never heard back about, and what each was called */
  private readonly unheard = new Map<string, { name: string; at: number }>();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.over = true;
      this.round++;
      if (this.looking !== null) clearTimeout(this.looking);
      this.soon.complete();
    });
  }

  /** The time by our clock, whatever the device's says (src/lib/serverClock.ts): every countdown goes by it. */
  now(): number {
    return this.clock ? performance.now() + clockAhead(this.clock) + (this.slept() ? this.missed() : 0) : Date.now();
  }
  /** Whether that's to a few thousandths of a second: not before we've said, nor since the device has been asleep, when its steady clock stops. */
  sure(): boolean {
    return this.exact && !this.slept();
  }
  private slept(): boolean {
    return this.clock !== null && this.missed() > 2_000;
  }
  private missed(): number {
    return Date.now() - performance.now() - this.apart;
  }

  /** Once, after the first render in the browser (the app's root). `turns`: each time another page is opened. */
  start(turns: Observable<unknown>): void {
    const at = Date.parse(document.documentElement.dataset['drawn'] ?? '');
    if (!Number.isNaN(at)) this.pageAt = this.heardAt = at;
    // drawn a while ago, by this clock at least: looked into, as nothing on the page may ask us anything
    if (Date.now() - at >= STEADY.old * 60_000) this.doubt();
    if (navigator.onLine === false) this.dropped();
    addEventListener('offline', () => this.dropped());
    addEventListener('online', () => { this.offline.set(false); this.tryNow(); });
    let here = location.pathname + location.search;
    turns.subscribe(() => {
      const to = location.pathname + location.search;
      if (to === here) return;
      here = to;
      // nothing on it is the first one's
      this.pageAt = null;
      this.drawn.set(null);
      this.copies.set(new Map());
      this.broken.set(false);
    });
  }

  private dropped(): void {
    this.since.set(this.heardAt);
    this.offline.set(true);
  }

  /** Everything that's waiting is asked for again now. */
  tryNow(): void {
    this.soon.next();
  }

  /** Something tiny, asked for to find out whether we're answering at all: no, when we say our own database is away; null when nothing comes back. */
  private async answering(): Promise<boolean | null> {
    const sent = performance.now();
    try {
      const r = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(STEADY.look * 1000) });
      this.told(r.headers, sent);
      const why = r.ok ? 'fine' : /"reason":"(\w+)"/.exec(await r.text())?.[1];
      return why ? why !== 'database' : null;
    } catch {
      return null;
    }
  }

  /** What an answer says the time is, to a question sent at `sent` (performance.now()). */
  private told(headers: { get(name: string): string | null }, sent: number): number | null {
    const said = clockSaid(headers.get('X-Now'), headers.get('Date'));
    if (!said) return null;
    // (once one's said it exactly, an ordinary date adds nothing; and one the browser's let keep may be its own, from a while ago)
    if ((said.exact || !this.exact) && !/max-age=[1-9]/.test(headers.get('Cache-Control') ?? '')) {
      this.clock = clockTuned(said.exact !== this.exact || this.slept() ? null : this.clock, sent, performance.now(), said);
      this.apart = Date.now() - performance.now();
      this.exact = said.exact;
    }
    this.aged();
    return said.left;
  }

  /** Something got no answer, or hasn't had one for a while. Nobody's told unless nothing else gets one either: something tiny is asked for first. */
  doubt(): void {
    if (this.over || this.lost() || this.looking !== null) return;
    this.looking = setTimeout(() => void this.look(), STEADY.quiet * 1000);
  }

  private async look(): Promise<void> {
    const mine = ++this.round;
    const before = this.heardAt;
    const up = await this.answering();
    this.looking = null;
    // (nothing came back from this one, but something else has since)
    if (mine !== this.round || up || (up === null && this.heardAt !== before)) return;
    this.lost.set(true);
    this.since.set(this.heardAt);
    this.aged();
    for (let tries = 1; mine === this.round && this.lost(); tries++) {
      await firstValueFrom(this.rest(waitBefore('reads', tries, Math.random())!), { defaultValue: null });
      if (mine === this.round && this.lost() && (await this.answering())) this.back();
    }
  }

  /** Something came while nothing was: whether everything does again (our database can be away while what we have by heart still comes). */
  private async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    const up = await this.answering();
    this.checking = false;
    if (up !== false) this.back();
  }

  /** We're answering: whatever's waiting is asked for at once. */
  private back(): void {
    if (this.over || !this.lost()) return;
    this.just.set(true);
    setTimeout(() => this.just.set(false), STEADY.quiet * 1000);
    this.lost.set(false);
    this.soon.next();
  }

  /** `asked` (sent at `sent`) was answered: with something new, or (its header says) with the last good copy the edge or we ourselves had. */
  heard(res: Answered, asked: string, sent = performance.now()): void {
    const behind = agedBy(res);
    const old = behind >= STEADY.old * 60;
    if (old || this.copies().has(asked))
      this.copies.update((c) => { const now = new Map(c); if (old) now.set(asked, this.now() - behind * 1000); else now.delete(asked); return now; });
    if (behind) return this.doubt();
    // (what the server drew the page with is given to it again as it starts: no date, and it says nothing about now)
    if (!res.headers?.get('Date')) return;
    if ((Number(res.headers.get('Age')) || 0) <= 60) this.heardAt = this.told(res.headers, sent) ?? this.heardAt;
    if (this.lost()) void this.check();
  }

  /** The page's own age, by the first clock there is: ours, or theirs when we can't be reached. */
  private aged(): void {
    if (this.pageAt === null) return;
    this.drawn.set(this.now() - this.pageAt >= STEADY.old * 60_000 ? this.pageAt : null);
    this.pageAt = null;
  }

  /** Something's being asked for again until it comes: said once it's gone on a little while. Call what's given back when it's over. */
  waiting(): () => void {
    let counted = false;
    const say = setTimeout(() => { counted = true; this.stuck.update((n) => n + 1); }, STEADY.quiet * 1000);
    return () => {
      clearTimeout(say);
      if (counted) this.stuck.update((n) => n - 1);
      counted = false;
    };
  }

  /** Something went wrong on our side every time it was asked for. */
  broke(): void {
    this.broken.set(true);
  }

  /** So many seconds, or sooner when there's a reason to; and never while nobody's looking at the page. */
  rest(seconds: number): Observable<unknown> {
    if (this.over) return NEVER;
    const looked = defer(() => (document.hidden ? fromEvent(document, 'visibilitychange').pipe(filter(() => !document.hidden), take(1)) : of(0)));
    return race(timer(seconds * 1000).pipe(switchMap(() => looked)), this.soon.pipe(take(1)));
  }

  /** What to call this press: the name it had last time when we never heard back about that, else a new one. */
  name(press: string): string {
    const now = Date.now();
    for (const [k, v] of this.unheard) if (now - v.at > STEADY.same * 60_000) this.unheard.delete(k);
    return this.unheard.get(press)?.name ?? crypto.randomUUID();
  }

  unsure(press: string, name: string): void {
    this.unheard.set(press, { name, at: Date.now() });
  }

  settled(press: string): void {
    this.unheard.delete(press);
  }

  /** On the server: the page being drawn is about something nobody answered. */
  unanswered(): void {
    if (this.drawing) this.drawing.unanswered = true;
  }

  /** Or about something this many seconds old. */
  behind(seconds: number): void {
    if (this.drawing && seconds > this.drawing.behind) this.drawing.behind = seconds;
  }
}

/** One try, that counts as no answer once it's taken this long. */
export const within = (req: HttpRequest<unknown>, next: HttpHandlerFn, ms: number): Observable<HttpEvent<unknown>> =>
  merge(next(req), timer(ms).pipe(mergeMap(() => throwError(() => new HttpErrorResponse({ status: 0, statusText: `No answer in ${ms / 1000} seconds`, url: req.url })))))
    .pipe(takeWhile((e) => !(e instanceof HttpResponse), true));

/** One try in the browser, and what it says about whether we're answering; one that's slow to come is looked into before it's given up on. */
function tried(req: HttpRequest<unknown>, next: HttpHandlerFn, keep: Steady, seconds: number | null, slow?: () => void): Observable<HttpEvent<unknown>> {
  const asked = `${req.method} ${req.urlWithParams}`;
  return defer(() => {
    const sent = performance.now();
    const long = setTimeout(() => { keep.doubt(); slow?.(); }, STEADY.slow * 1000);
    return (seconds === null ? next(req) : within(req, next, seconds * 1000)).pipe(
      tap({
        next: (e) => { if (e instanceof HttpResponse) keep.heard(e, asked, sent); },
        error: (e: unknown) => {
          if (!(e instanceof HttpErrorResponse)) return;
          if (noAnswer(e.status, e.error)) keep.doubt();
          else keep.heard(e, asked, sent);
        },
      }),
      finalize(() => clearTimeout(long)),
    );
  });
}

/** What a page shows: asked again until it comes, for as long as the page wants it. Anything that is an answer goes straight through. */
function read(req: HttpRequest<unknown>, next: HttpHandlerFn, keep: Steady): Observable<HttpEvent<unknown>> {
  if (req.context.get(EXTRA) || req.context.get(POLL)) return tried(req, next, keep, req.context.get(POLL) ? STEADY.tries.poll : STEADY.tries.read);
  let tries = 0;
  let wrong = 0;
  let over: (() => void) | null = null;
  const wait = () => { over ??= keep.waiting(); };
  const go = (): Observable<HttpEvent<unknown>> => tried(req, next, keep, STEADY.tries.read, wait).pipe(
    catchError((e: unknown) => {
      if (!(e instanceof HttpErrorResponse) || !saysNothing(e.status, e.error)) return throwError(() => e);
      if (e.status === 500 && ++wrong > STEADY.wrong) {
        keep.broke();
        return throwError(() => e);
      }
      wait();
      return keep.rest(waitBefore('reads', ++tries, Math.random(), e.headers.get('Retry-After'))!).pipe(switchMap(go));
    }),
  );
  return defer(go).pipe(finalize(() => over?.()));
}

/** Something pressed: sent again under the same name while whoever pressed it is still watching, so it's done once however often it's sent. */
function press(req: HttpRequest<unknown>, next: HttpHandlerFn, keep: Steady): Observable<HttpEvent<unknown>> {
  const what = `${req.method} ${req.urlWithParams} ${JSON.stringify(req.body)}`;
  const name = keep.name(what);
  const sent = req.clone({ setHeaders: { [STEADY.header]: name } });
  const heard: { status: number; said: unknown }[] = [];
  const began = Date.now();
  const go = (): Observable<HttpEvent<unknown>> => tried(sent, next, keep, STEADY.tries.press).pipe(
    tap((e) => { if (e instanceof HttpResponse) keep.settled(what); }),
    catchError((e: unknown) => {
      if (!(e instanceof HttpErrorResponse)) return throwError(() => e);
      if (!pressAgain(e.status, e.error)) {
        keep.settled(what);
        return throwError(() => e);
      }
      heard.push({ status: e.status, said: e.error });
      const wait = waitBefore('presses', heard.length, Math.random(), e.headers.get('Retry-After'));
      if (wait !== null && Date.now() - began < STEADY.enough * 1000) return timer(wait * 1000).pipe(switchMap(go));
      // enough: it's safe to press again, and called the same if they do
      keep.unsure(what, name);
      const code = (e.error as { code?: unknown } | null)?.code;
      return throwError(() => new HttpErrorResponse({ status: e.status, statusText: e.statusText, url: e.url ?? undefined, headers: e.headers,
        error: { error: pressSaid(heard), code: typeof code === 'string' ? code : 'unsure', unanswered: true } }));
    }),
  );
  return defer(go);
}

const passed: HttpInterceptorFn = (req, next) => next(req);

/** Every request to our own API goes through here: see src/lib/steady.ts. */
export const steady: HttpInterceptorFn = (req, next) => {
  const path = ours(req.url);
  if (!path) return next(req);
  const keep = inject(Steady);
  if (!keep.browser) return (inject(ON_SERVER, { optional: true }) ?? passed)(req, next);
  if (req.method === 'GET') return read(req, next, keep);
  if (QUIET.test(path)) return next(req);
  // a file, a password, or something the page sends by itself: sent once
  const file = typeof FormData !== 'undefined' && req.body instanceof FormData;
  if (file || NAMELESS.test(path) || req.context.get(EXTRA) || req.context.get(POLL)) return tried(req, next, keep, null);
  return press(req, next, keep);
};

/** What was waited for, or `then` once it's been this long. */
export const orAfter = <T, U>(what: Promise<T>, ms: number, then: U): Promise<T | U> =>
  Promise.race([what, new Promise<U>((ok) => setTimeout(() => ok(then), ms))]);

/**
 * A link was pressed and that page's own code didn't come (the line dropped, or a new version has gone up since this page was
 * opened, and the old one's files are gone): it's opened in full instead, so pressing a link is never met with nothing.
 */
export function pageDidntCome(e: NavigationError): void {
  const keep = inject(Steady);
  if (!keep.browser || !/module script|dynamically imported module/i.test(String((e.error as Error | null)?.message ?? ''))) return;
  if (navigator.onLine === false || e.url === location.pathname + location.search + location.hash) return;
  location.assign(e.url);
}
