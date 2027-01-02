import { DestroyRef, Directive, ElementRef, afterNextRender, inject, input } from '@angular/core';

/** What opened a box that's just gone, until the keyboard's been given back to it: another box opened in the same breath gives it back instead. */
let waiting: HTMLElement[] | null = null;

/**
 * A box over the page (a dialog, the filters, the photo viewer): while it's there the keyboard and a screen reader stay in it, since everything that isn't it,
 * or round it, can't be reached or read (`inert`); as it goes, they're back on what opened it. If that's gone too (the button that was pressed is a line of
 * words now), they're where it was, so nobody starts again from the top of the page.
 *
 * Called once the box is drawn (anything that shuts it when it's pressed, like the shade round it, goes in it); what it gives back is called as the box goes.
 */
export function overPage(box: HTMLElement): () => void {
  const body = box.ownerDocument.body, shut: HTMLElement[] = [];
  const round: HTMLElement[] = waiting ?? [];
  if (!waiting) for (let at = box.ownerDocument.activeElement; at && at !== body; at = at.parentElement) round.push(at as HTMLElement);
  waiting = null;
  for (let at: HTMLElement | null = box; at && at !== body; at = at.parentElement) {
    for (const x of Array.from(at.parentElement?.children ?? [])) if (x !== at && x instanceof HTMLElement && !x.inert && x.dataset['testid'] !== 'said') { x.inert = true; shut.push(x); }
  }
  return () => {
    for (const x of shut) x.inert = false;
    waiting = round;
    // (once what comes after it is drawn)
    queueMicrotask(() => {
      if (waiting !== round) return;
      waiting = null;
      const back = round.find((x) => x.isConnected && !x.closest('[inert]'));
      if (!back) return;
      if (back !== round[0] && !back.hasAttribute('tabindex')) back.tabIndex = -1;
      back.focus({ preventScroll: true });
    });
  };
}

/** The same, on the box itself: the keyboard starts on what it names (its heading, which has a tabindex of -1). */
@Directive({ selector: '[tbOver]' })
export class Over {
  /** (said with no words of its own, it's the heading) */
  readonly tbOver = input('h2', { transform: (v: string) => v || 'h2' });

  constructor() {
    const box = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let back: (() => void) | undefined;
    afterNextRender(() => { back = overPage(box); box.querySelector<HTMLElement>(this.tbOver())?.focus(); });
    inject(DestroyRef).onDestroy(() => back?.());
  }
}
