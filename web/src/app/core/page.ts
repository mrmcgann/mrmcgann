import { DestroyRef, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

/**
 * A page only for the person on it (signing in, a code, their account): its title, and kept out of search engines
 * (robots.txt keeps them off the account pages too). Call in a page's constructor.
 */
export function privatePage(title: string): void {
  inject(Title).setTitle(`${title} · Tyrebiter`);
  const meta = inject(Meta);
  meta.updateTag({ name: 'robots', content: 'noindex' });
  inject(DestroyRef).onDestroy(() => meta.removeTag('name="robots"'));
}
