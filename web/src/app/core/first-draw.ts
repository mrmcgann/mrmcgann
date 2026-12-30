import { Injectable, afterNextRender, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

/**
 * How much of a long list is drawn before the page is running. The server draws the top of it (each card costs it a
 * millisecond, and most of a page of forty-eight is off the screen), the browser takes that over as it is and draws the
 * rest straight after. Going from page to page in the browser, all of it's drawn at once, so going back lands where you were.
 */
@Injectable({ providedIn: 'root' })
export class FirstDraw {
  private readonly first = signal(!inject(Router).navigated);

  constructor() {
    if (this.first()) afterNextRender(() => this.first.set(false));
  }

  /** The top of a list while the page is new; all of it from then on. */
  of<T>(list: T[], top = 12): T[] {
    return this.first() && list.length > top ? list.slice(0, top) : list;
  }
}
