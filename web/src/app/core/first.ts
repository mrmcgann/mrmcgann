import { ApplicationRef, EnvironmentInjector, Injector, createComponent } from '@angular/core';
import type { HttpErrorResponse, HttpRequest } from '@angular/common/http';
import { puzzleOf, puzzleSolve } from '@/lib/puzzle';
import { FreshCheck } from '../shared/fresh-check';

/** The check that's being asked for now: two things pressed at once are one check. */
let asking: Promise<boolean> | null = null;

/** Shows the check over whatever page they're on, and says whether they passed it. `staff`: for the staff pages, which take nothing but a passkey. */
export function ask(injector: Injector, staff = false): Promise<boolean> {
  return (asking ??= new Promise<boolean>((done) => {
    const app = injector.get(ApplicationRef);
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const ref = createComponent(FreshCheck, { environmentInjector: injector.get(EnvironmentInjector), elementInjector: injector });
    ref.setInput('staff', staff);
    app.attachView(ref.hostView);
    document.body.appendChild(ref.location.nativeElement);
    ref.instance.over.subscribe((ok) => {
      app.detachView(ref.hostView);
      ref.destroy();
      if (back?.isConnected) back.focus();
      done(ok);
    });
  }).finally(() => { asking = null; }));
}

/**
 * What the API wanted before it did this (core/refresh.ts): the request to send again once that's been seen to, or null when they said no.
 * A puzzle is a small sum for a device we don't know, while somebody's trying a lot of other people's passwords: it's worked out here
 * without them doing anything. A fresh check is them showing it's them again, before something that matters.
 */
export async function first(req: HttpRequest<unknown>, e: HttpErrorResponse, injector: Injector): Promise<HttpRequest<unknown> | null> {
  const puzzle = puzzleOf((e.error as { puzzle?: unknown }).puzzle);
  if (puzzle) return req.clone({ body: { ...(req.body as object), puzzle: await puzzleSolve(puzzle) } });
  return (await ask(injector, (e.error as { staff?: unknown }).staff === true)) ? req : null;
}
